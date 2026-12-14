"""Todas as rotas HTTP do HydroMonitor, agrupadas por assunto."""
import random
import re
import sqlite3
import uuid
from datetime import datetime, timedelta

import paho.mqtt.client as mqtt
import requests as http_requests
from flask import Blueprint, jsonify, request
from werkzeug.security import check_password_hash, generate_password_hash

from config import (
    GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET,
    PROFUNDIDADE_PADRAO_CM, PROFUNDIDADE_MIN_CM, PROFUNDIDADE_MAX_CM,
    MQTT_TOPIC_PREFIX, ZONAS_SP_VALIDAS,
    LIMIAR_ALERTA_ZONA_DISPOSITIVOS,
)
from database import (
    DB_INTEGRITY_ERRORS,
    get_db_connection,
    registrar_comando_enviado,
    registrar_ack_comando,
    obter_comando_por_id,
    verificar_cep_dispositivo_em_outra_conta,
    calcular_percentual_reservatorio,
    _salvar_cache_mananciais_db,
)
from services import mqtt as mqtt_service
from services import mapa as mapa_service
from services.auth import (
    serializer,
    obter_usuario_autenticado,
    autenticar_ou_criar_usuario_social,
    enviar_email_codigo,
)
from services.mqtt import obter_status_mqtt_dispositivo
from services.mapa import classificar_zona_por_cep_sp, obter_mananciais_rmsp

api = Blueprint("api", __name__)

_cache_cep: dict[str, dict] = {}


def _mesmo_usuario(valor_recebido, auth_user_id: int) -> bool:
    """Confere se um usuario_id opcional enviado pelo cliente coincide com o token."""
    if valor_recebido is None or valor_recebido == "":
        return True
    try:
        return int(valor_recebido) == int(auth_user_id)
    except (TypeError, ValueError):
        return False


# ==========================================
# DISPOSITIVOS
# ==========================================

def _serializar_dispositivo(row):
    return {
        "id": row["device_id"],
        "db_id": row["id"],
        "nome": row["apelido"],
        "profundidade": row["profundidade_cm"],
        "conectado": bool(row["conectado"]),
        "criado_em": row["criado_em"],
    }


@api.route("/api/dispositivos-fabrica", methods=["GET"])
def listar_dispositivos_fabrica():
    conn = get_db_connection(row_factory=sqlite3.Row)
    rows = conn.execute(
        """
        SELECT df.device_id, df.modelo, df.lote, u.zona AS zona_vinculada, u.bairro AS bairro_vinculado
        FROM dispositivos_fabrica df
        LEFT JOIN unidades_sp u ON UPPER(u.device_id) = UPPER(df.device_id)
        ORDER BY df.device_id ASC
        """
    ).fetchall()
    conn.close()
    return jsonify([dict(r) for r in rows]), 200


@api.route("/api/dispositivos", methods=["GET"])
def listar_dispositivos():
    auth_user = obter_usuario_autenticado()
    if not auth_user:
        return jsonify({"erro": "Sessão inválida ou expirada. Faça login novamente."}), 401

    usuario_param = request.args.get("usuario_id")
    if not _mesmo_usuario(usuario_param, auth_user["user_id"]):
        return jsonify({"erro": "Acesso negado aos dispositivos de outra conta."}), 403

    usuario_id = int(auth_user["user_id"])

    conn = get_db_connection(row_factory=sqlite3.Row)
    rows = conn.execute(
        """
        SELECT id, device_id, apelido, profundidade_cm, conectado, criado_em
        FROM dispositivos
        WHERE usuario_id = ?
        ORDER BY id ASC
        """,
        (usuario_id,),
    ).fetchall()
    conn.close()

    return jsonify({
        "dispositivos": [_serializar_dispositivo(r) for r in rows]
    }), 200


@api.route("/api/dispositivos", methods=["POST"])
def cadastrar_dispositivo():
    auth_user = obter_usuario_autenticado()
    if not auth_user:
        return jsonify({"erro": "Sessão inválida ou expirada. Faça login novamente."}), 401

    dados = request.get_json(silent=True) or {}
    if not _mesmo_usuario(dados.get("usuario_id"), auth_user["user_id"]):
        return jsonify({"erro": "Acesso negado para cadastrar dispositivo em outra conta."}), 403

    usuario_id = int(auth_user["user_id"])
    device_id = (dados.get("device_id") or "").strip().upper()
    apelido = (dados.get("apelido") or "").strip() or f"Reservatório ({device_id})"

    profundidade_informada = dados.get("profundidade_cm")
    try:
        profundidade_cm = (
            float(profundidade_informada)
            if profundidade_informada is not None
            else PROFUNDIDADE_PADRAO_CM
        )
    except (TypeError, ValueError):
        profundidade_cm = PROFUNDIDADE_PADRAO_CM

    if not device_id:
        return jsonify({"erro": "Informe o ID do dispositivo."}), 400

    if profundidade_cm < PROFUNDIDADE_MIN_CM or profundidade_cm > PROFUNDIDADE_MAX_CM:
        profundidade_cm = PROFUNDIDADE_PADRAO_CM

    conn = get_db_connection(row_factory=sqlite3.Row)
    cursor = conn.cursor()

    existe_fabrica = cursor.execute(
        "SELECT device_id FROM dispositivos_fabrica WHERE device_id = ?",
        (device_id,),
    ).fetchone()

    if not existe_fabrica:
        conn.close()
        return jsonify({
            "erro": f"Código '{device_id}' não encontrado na base de fábrica. Verifique a etiqueta do aparelho."
        }), 404

    if profundidade_informada is None:
        existente = cursor.execute(
            "SELECT profundidade_cm FROM dispositivos WHERE UPPER(device_id) = ? LIMIT 1",
            (device_id,),
        ).fetchone()
        if existente and existente["profundidade_cm"]:
            profundidade_cm = float(existente["profundidade_cm"])

    cursor.execute(
        "UPDATE dispositivos SET conectado = 0 WHERE usuario_id = ?",
        (usuario_id,),
    )

    agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    cursor.execute(
        """
        INSERT INTO dispositivos (usuario_id, device_id, apelido, profundidade_cm, conectado, criado_em)
        VALUES (?, ?, ?, ?, 1, ?)
        ON CONFLICT(usuario_id, device_id) DO UPDATE SET
            apelido = excluded.apelido,
            profundidade_cm = excluded.profundidade_cm,
            conectado = 1
        """,
        (usuario_id, device_id, apelido, profundidade_cm, agora),
    )
    conn.commit()

    row = cursor.execute(
        """
        SELECT id, device_id, apelido, profundidade_cm, conectado, criado_em
        FROM dispositivos
        WHERE usuario_id = ? AND UPPER(device_id) = ?
        """,
        (usuario_id, device_id),
    ).fetchone()
    conn.close()

    return jsonify({"dispositivo": _serializar_dispositivo(row)}), 201


@api.route("/api/dispositivos/<path:device_id>/conexao", methods=["PATCH"])
def alternar_conexao_dispositivo(device_id):
    auth_user = obter_usuario_autenticado()
    if not auth_user:
        return jsonify({"erro": "Sessão inválida ou expirada. Faça login novamente."}), 401

    dados = request.get_json(silent=True) or {}
    if not _mesmo_usuario(dados.get("usuario_id"), auth_user["user_id"]):
        return jsonify({"erro": "Acesso negado ao dispositivo de outra conta."}), 403

    usuario_id = int(auth_user["user_id"])
    conectado = bool(dados.get("conectado"))
    device_id = device_id.strip().upper()

    conn = get_db_connection(row_factory=sqlite3.Row)
    cursor = conn.cursor()

    if conectado:
        cursor.execute(
            "UPDATE dispositivos SET conectado = 0 WHERE usuario_id = ?",
            (usuario_id,),
        )

    cursor.execute(
        """
        UPDATE dispositivos
        SET conectado = ?
        WHERE usuario_id = ? AND UPPER(device_id) = ?
        """,
        (1 if conectado else 0, usuario_id, device_id),
    )
    alterados = cursor.rowcount
    conn.commit()

    row = cursor.execute(
        """
        SELECT id, device_id, apelido, profundidade_cm, conectado, criado_em
        FROM dispositivos
        WHERE usuario_id = ? AND UPPER(device_id) = ?
        """,
        (usuario_id, device_id),
    ).fetchone()
    conn.close()

    if alterados == 0 or not row:
        return jsonify({"erro": "Dispositivo não encontrado para este usuário."}), 404

    return jsonify({"dispositivo": _serializar_dispositivo(row)}), 200


@api.route("/api/dispositivos/<path:device_id>/profundidade", methods=["PATCH"])
def atualizar_profundidade_dispositivo(device_id):
    auth_user = obter_usuario_autenticado()
    if not auth_user:
        return jsonify({"erro": "Sessão inválida ou expirada. Faça login novamente."}), 401

    dados = request.get_json(silent=True) or {}
    if not _mesmo_usuario(dados.get("usuario_id"), auth_user["user_id"]):
        return jsonify({"erro": "Acesso negado ao dispositivo de outra conta."}), 403

    usuario_id = int(auth_user["user_id"])
    device_id = device_id.strip().upper()

    try:
        profundidade_cm = float(dados.get("profundidade_cm"))
    except (TypeError, ValueError):
        return jsonify({"erro": "Profundidade inválida."}), 400

    if profundidade_cm < PROFUNDIDADE_MIN_CM or profundidade_cm > PROFUNDIDADE_MAX_CM:
        return jsonify({"erro": f"Dados inválidos (profundidade entre {PROFUNDIDADE_MIN_CM} e {PROFUNDIDADE_MAX_CM} cm)."}), 400

    conn = get_db_connection(row_factory=sqlite3.Row)
    cursor = conn.cursor()

    vinculo = cursor.execute(
        """
        SELECT id FROM dispositivos
        WHERE usuario_id = ? AND UPPER(device_id) = ?
        """,
        (usuario_id, device_id),
    ).fetchone()

    if not vinculo:
        conn.close()
        return jsonify({"erro": "Dispositivo não encontrado para este usuário."}), 404

    cursor.execute(
        """
        UPDATE dispositivos
        SET profundidade_cm = ?
        WHERE UPPER(device_id) = ?
        """,
        (profundidade_cm, device_id),
    )
    conn.commit()

    row = cursor.execute(
        """
        SELECT id, device_id, apelido, profundidade_cm, conectado, criado_em
        FROM dispositivos
        WHERE usuario_id = ? AND UPPER(device_id) = ?
        """,
        (usuario_id, device_id),
    ).fetchone()
    conn.close()

    return jsonify({"dispositivo": _serializar_dispositivo(row)}), 200


@api.route("/api/dispositivos/<path:device_id>", methods=["DELETE"])
def excluir_dispositivo(device_id):
    auth_user = obter_usuario_autenticado()
    if not auth_user:
        return jsonify({"erro": "Sessão inválida ou expirada. Faça login novamente."}), 401

    if not _mesmo_usuario(request.args.get("usuario_id"), auth_user["user_id"]):
        return jsonify({"erro": "Acesso negado ao dispositivo de outra conta."}), 403

    usuario_id = int(auth_user["user_id"])
    device_id = device_id.strip().upper()

    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute(
        "DELETE FROM dispositivos WHERE usuario_id = ? AND UPPER(device_id) = ?",
        (usuario_id, device_id),
    )
    removidos = cursor.rowcount

    cursor.execute(
        "DELETE FROM unidades_sp WHERE usuario_id = ? AND UPPER(device_id) = ?",
        (usuario_id, device_id),
    )

    conn.commit()
    conn.close()

    if removidos == 0:
        return jsonify({"erro": "Dispositivo não encontrado."}), 404

    return jsonify({"mensagem": "Dispositivo excluído com sucesso.", "device_id": device_id}), 200


# ==========================================
# AUTENTICAÇÃO, PERFIL, OAUTH E RECUPERAÇÃO
# ==========================================

@api.route("/api/register", methods=["POST"])
def register():
    dados = request.get_json(silent=True) or {}
    nome = (dados.get("nome") or "").strip()
    email = (dados.get("email") or "").strip().lower()
    senha = dados.get("senha") or ""

    if not nome or not email or len(senha) < 6:
        return jsonify({
            "erro": "Preencha nome, e-mail e uma senha com pelo menos 6 caracteres."
        }), 400

    senha_hash = generate_password_hash(senha)
    agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    try:
        conn = get_db_connection()
        cursor = conn.cursor()
        cursor.execute(
            "INSERT INTO usuarios (nome, email, senha_hash, criado_em) VALUES (?, ?, ?, ?)",
            (nome, email, senha_hash, agora),
        )
        conn.commit()
        conn.close()
        return jsonify({"mensagem": "Usuário cadastrado com sucesso!"}), 201
    except DB_INTEGRITY_ERRORS:
        return jsonify({"erro": "Este e-mail já está cadastrado."}), 409
    except Exception as e:
        return jsonify({"erro": f"Erro ao cadastrar usuário: {str(e)}"}), 500


@api.route("/api/login", methods=["POST"])
def login():
    dados = request.get_json(silent=True) or {}
    email = (dados.get("email") or "").strip().lower()
    senha = dados.get("senha") or ""

    if not email or not senha:
        return jsonify({"erro": "Informe e-mail e senha."}), 400

    conn = get_db_connection(row_factory=sqlite3.Row)
    usuario = conn.execute(
        "SELECT id, nome, email, senha_hash, foto_url FROM usuarios WHERE email = ?",
        (email,),
    ).fetchone()
    conn.close()

    if not usuario or not check_password_hash(usuario["senha_hash"], senha):
        return jsonify({"erro": "E-mail ou senha inválidos."}), 401

    token = serializer.dumps({"user_id": usuario["id"], "email": usuario["email"]})

    return jsonify({
        "token": token,
        "usuario": {
            "id": usuario["id"],
            "nome": usuario["nome"],
            "email": usuario["email"],
            "foto_url": usuario["foto_url"],
        },
    }), 200


@api.route("/api/usuarios/<int:usuario_id>", methods=["GET"])
def obter_perfil_usuario(usuario_id):
    auth_user = obter_usuario_autenticado()
    if not auth_user:
        return jsonify({"erro": "Sessão inválida ou expirada. Faça login novamente."}), 401

    if int(usuario_id) != int(auth_user["user_id"]):
        return jsonify({"erro": "Acesso negado ao perfil de outro usuário."}), 403

    conn = get_db_connection(row_factory=sqlite3.Row)
    usuario = conn.execute(
        "SELECT id, nome, email, foto_url FROM usuarios WHERE id = ?",
        (usuario_id,),
    ).fetchone()
    conn.close()

    if not usuario:
        return jsonify({"erro": "Usuário não encontrado."}), 404

    return jsonify({
        "usuario": {
            "id": usuario["id"],
            "nome": usuario["nome"],
            "email": usuario["email"],
            "foto_url": usuario["foto_url"],
        }
    }), 200


@api.route("/api/usuarios/<int:usuario_id>/perfil", methods=["PATCH"])
def atualizar_perfil_usuario(usuario_id):
    auth_user = obter_usuario_autenticado()
    if not auth_user:
        return jsonify({"erro": "Sessão inválida ou expirada. Faça login novamente."}), 401

    if int(usuario_id) != int(auth_user["user_id"]):
        return jsonify({"erro": "Você só pode editar o seu próprio perfil."}), 403

    dados = request.get_json(silent=True) or {}
    campos = []
    valores = []

    if "nome" in dados:
        novo_nome = (dados.get("nome") or "").strip()
        if len(novo_nome) < 2 or len(novo_nome) > 80:
            return jsonify({
                "erro": "O nome deve ter entre 2 e 80 caracteres."
            }), 400
        campos.append("nome = ?")
        valores.append(novo_nome)

    if "foto_url" in dados:
        nova_foto = dados.get("foto_url")
        if nova_foto is None or str(nova_foto).strip() == "":
            campos.append("foto_url = ?")
            valores.append(None)
        else:
            nova_foto_str = str(nova_foto).strip()
            if not (
                nova_foto_str.startswith("data:image/")
                or nova_foto_str.startswith("https://")
                or nova_foto_str.startswith("http://")
            ):
                return jsonify({"erro": "Formato de imagem inválido."}), 400
            if len(nova_foto_str) > 700_000:
                return jsonify({
                    "erro": "Imagem muito grande. Escolha uma foto menor."
                }), 413
            campos.append("foto_url = ?")
            valores.append(nova_foto_str)

    if not campos:
        return jsonify({"erro": "Nenhum campo informado para atualização."}), 400

    valores.append(usuario_id)

    conn = get_db_connection(row_factory=sqlite3.Row)
    cursor = conn.cursor()
    cursor.execute(
        f"UPDATE usuarios SET {', '.join(campos)} WHERE id = ?",
        tuple(valores),
    )
    alterados = cursor.rowcount
    conn.commit()

    usuario = cursor.execute(
        "SELECT id, nome, email, foto_url FROM usuarios WHERE id = ?",
        (usuario_id,),
    ).fetchone()
    conn.close()

    if alterados == 0 or not usuario:
        return jsonify({"erro": "Usuário não encontrado."}), 404

    return jsonify({
        "mensagem": "Perfil atualizado com sucesso.",
        "usuario": {
            "id": usuario["id"],
            "nome": usuario["nome"],
            "email": usuario["email"],
            "foto_url": usuario["foto_url"],
        },
    }), 200


@api.route("/api/forgot-password", methods=["POST"])
def forgot_password():
    dados = request.get_json(silent=True) or {}
    email = (dados.get("email") or "").strip().lower()

    if not email:
        return jsonify({"erro": "Informe o e-mail cadastrado."}), 400

    conn = get_db_connection(row_factory=sqlite3.Row)
    usuario = conn.execute(
        "SELECT id, nome FROM usuarios WHERE email = ?",
        (email,),
    ).fetchone()

    if not usuario:
        conn.close()
        return jsonify({"erro": "Nenhuma conta encontrada com este e-mail."}), 404

    codigo = f"{random.randint(0, 999999):06d}"
    expira_em = (datetime.now() + timedelta(minutes=10)).strftime("%Y-%m-%d %H:%M:%S")

    cursor = conn.cursor()
    cursor.execute(
        "UPDATE codigos_recuperacao SET usado = 1 WHERE email = ? AND usado = 0",
        (email,),
    )
    cursor.execute(
        "INSERT INTO codigos_recuperacao (email, codigo, expira_em) VALUES (?, ?, ?)",
        (email, codigo, expira_em),
    )
    conn.commit()
    conn.close()

    try:
        enviar_email_codigo(email, usuario["nome"], codigo)
        return jsonify({
            "mensagem": "Código enviado! Verifique sua caixa de entrada (ou spam)."
        }), 200
    except Exception as e:
        return jsonify({
            "erro": f"Falha ao enviar o e-mail de verificação: {str(e)}"
        }), 500


@api.route("/api/reset-password", methods=["POST"])
def reset_password():
    dados = request.get_json(silent=True) or {}
    email = (dados.get("email") or "").strip().lower()
    codigo = (dados.get("codigo") or "").strip()
    nova_senha = dados.get("nova_senha") or ""

    if not email or not codigo or len(nova_senha) < 6:
        return jsonify({
            "erro": "Preencha o código de 6 dígitos e uma nova senha com pelo menos 6 caracteres."
        }), 400

    conn = get_db_connection(row_factory=sqlite3.Row)
    registro = conn.execute(
        """
        SELECT id, codigo, expira_em
        FROM codigos_recuperacao
        WHERE email = ? AND usado = 0
        ORDER BY id DESC LIMIT 1
        """,
        (email,),
    ).fetchone()

    if not registro:
        conn.close()
        return jsonify({"erro": "Nenhum código ativo encontrado. Solicite um novo."}), 400

    expira_em = datetime.strptime(registro["expira_em"], "%Y-%m-%d %H:%M:%S")
    if datetime.now() > expira_em:
        conn.execute("UPDATE codigos_recuperacao SET usado = 1 WHERE id = ?", (registro["id"],))
        conn.commit()
        conn.close()
        return jsonify({"erro": "Este código expirou (limite de 10 minutos). Solicite um novo."}), 400

    if registro["codigo"] != codigo:
        conn.close()
        return jsonify({"erro": "Código de verificação incorreto."}), 401

    novo_hash = generate_password_hash(nova_senha)
    cursor = conn.cursor()
    cursor.execute(
        "UPDATE usuarios SET senha_hash = ? WHERE email = ?",
        (novo_hash, email),
    )
    cursor.execute(
        "UPDATE codigos_recuperacao SET usado = 1 WHERE id = ?",
        (registro["id"],),
    )
    conn.commit()
    conn.close()

    return jsonify({"mensagem": "Senha alterada com sucesso! Agora você já pode entrar."}), 200


@api.route("/api/auth/google", methods=["POST"])
def auth_google():
    dados = request.get_json(silent=True) or {}
    access_token = dados.get("access_token")

    if not access_token:
        return jsonify({"erro": "Token do Google não fornecido."}), 400

    try:
        resp = http_requests.get(
            "https://www.googleapis.com/oauth2/v3/userinfo",
            headers={"Authorization": f"Bearer {access_token}"},
            timeout=6,
        )

        if resp.status_code != 200:
            return jsonify({"erro": "Token do Google inválido ou expirado."}), 401

        google_info = resp.json()
        email = google_info.get("email")
        nome = google_info.get("name")
        foto = google_info.get("picture")

        if not email:
            return jsonify({"erro": "E-mail não retornado pela conta Google."}), 400

        resultado = autenticar_ou_criar_usuario_social(nome, email, foto)
        return jsonify(resultado), 200

    except Exception as e:
        return jsonify({"erro": f"Erro ao autenticar com Google: {str(e)}"}), 500


@api.route("/api/auth/github", methods=["POST"])
def auth_github():
    dados = request.get_json(silent=True) or {}
    code = dados.get("code")

    if not code:
        return jsonify({"erro": "Código de autorização do GitHub não fornecido."}), 400

    if not GITHUB_CLIENT_ID or not GITHUB_CLIENT_SECRET:
        return jsonify({"erro": "Credenciais do GitHub não configuradas no servidor."}), 500

    try:
        token_resp = http_requests.post(
            "https://github.com/login/oauth/access_token",
            headers={"Accept": "application/json"},
            data={
                "client_id": GITHUB_CLIENT_ID,
                "client_secret": GITHUB_CLIENT_SECRET,
                "code": code,
            },
            timeout=6,
        )
        token_data = token_resp.json()
        access_token = token_data.get("access_token")

        if not access_token:
            return jsonify({"erro": "Não foi possível obter o token do GitHub."}), 401

        user_resp = http_requests.get(
            "https://api.github.com/user",
            headers={
                "Authorization": f"Bearer {access_token}",
                "Accept": "application/json",
            },
            timeout=6,
        )
        gh_user = user_resp.json()
        email = gh_user.get("email")
        nome = gh_user.get("name") or gh_user.get("login")
        foto = gh_user.get("avatar_url")

        if not email:
            emails_resp = http_requests.get(
                "https://api.github.com/user/emails",
                headers={
                    "Authorization": f"Bearer {access_token}",
                    "Accept": "application/json",
                },
                timeout=6,
            )
            if emails_resp.status_code == 200:
                emails_list = emails_resp.json()
                primary = next((e["email"] for e in emails_list if e.get("primary")), None)
                email = primary or (emails_list[0]["email"] if emails_list else None)

        if not email:
            return jsonify({"erro": "Não foi possível obter um e-mail da conta GitHub."}), 400

        resultado = autenticar_ou_criar_usuario_social(nome, email, foto)
        return jsonify(resultado), 200

    except Exception as e:
        return jsonify({"erro": f"Erro ao autenticar com GitHub: {str(e)}"}), 500


# ==========================================
# HISTÓRICO E COMANDOS
# ==========================================

@api.route("/api/historico", methods=["GET"])
def get_historico():
    auth_user = obter_usuario_autenticado()
    if not auth_user:
        return jsonify({"erro": "Sessão inválida ou expirada. Faça login novamente."}), 401

    device_id = (request.args.get("device_id") or "").strip().upper()
    if not device_id:
        return jsonify({"atual": None, "historico": []}), 200

    conn = get_db_connection()
    cursor = conn.cursor()

    vinculado = cursor.execute(
        "SELECT 1 FROM dispositivos WHERE usuario_id = ? AND UPPER(device_id) = ? LIMIT 1",
        (int(auth_user["user_id"]), device_id),
    ).fetchone()
    if not vinculado:
        conn.close()
        return jsonify({"erro": "Dispositivo não vinculado à sua conta."}), 403

    cursor.execute(
        """
        SELECT id, timestamp, distancia_cm, luz, nivel, alarme_silenciado, modo_manual, servo_angulo
        FROM leituras
        WHERE device_id = ?
        ORDER BY id DESC LIMIT 100
        """,
        (device_id,),
    )
    rows = cursor.fetchall()
    conn.close()

    historico = []
    for r in reversed(rows):
        ts_raw = str(r[1] or "").strip()
        ts_limpo = re.sub(r"([+-]\d{2}:?\d{2})[zZ]$", r"\1", ts_raw)
        tem_fuso = bool(re.search(r"(?:[zZ]|[+-]\d{2}:?\d{2})$", ts_limpo))
        ts_iso = (
            ts_limpo
            if not ts_limpo or tem_fuso
            else f"{ts_limpo.replace(' ', 'T')}Z"
        )
        historico.append({
            "id": r[0],
            "timestamp": ts_iso,
            "distancia_cm": r[2],
            "luz": r[3],
            "nivel": r[4],
            "alarme_silenciado": bool(r[5]),
            "modo_manual": bool(r[6]),
            "servo_angulo": r[7],
        })

    atual = historico[-1] if historico else None
    return jsonify({"atual": atual, "historico": historico})


@api.route("/api/comandos", methods=["POST"])
def enviar_comando():
    auth_user = obter_usuario_autenticado()
    if not auth_user:
        return jsonify({"erro": "Sessão inválida ou expirada. Faça login novamente."}), 401

    dados = request.get_json(silent=True) or {}
    comando = (dados.get("comando") or "").strip().upper()
    device_id = (dados.get("device_id") or "HS-001").strip().upper()

    if comando.startswith("PROFUNDIDADE:"):
        try:
            profundidade = float(comando.split(":", 1)[1])
        except (ValueError, TypeError):
            return jsonify({"erro": "Profundidade inválida."}), 400
        if not PROFUNDIDADE_MIN_CM <= profundidade <= PROFUNDIDADE_MAX_CM:
            return jsonify({"erro": f"Profundidade deve estar entre {PROFUNDIDADE_MIN_CM} e {PROFUNDIDADE_MAX_CM} cm."}), 400
    elif comando not in {"MUTE", "SERVO"}:
        return jsonify({"erro": "Comando inválido"}), 400

    conn = get_db_connection()
    cursor = conn.cursor()
    vinculado = cursor.execute(
        "SELECT 1 FROM dispositivos WHERE usuario_id = ? AND UPPER(device_id) = ? LIMIT 1",
        (int(auth_user["user_id"]), device_id),
    ).fetchone()
    conn.close()

    if not vinculado:
        return jsonify({"erro": "Você não tem permissão para enviar comandos a este dispositivo."}), 403

    if not mqtt_service.garantir_conexao_mqtt(timeout_s=5.0):
        return jsonify({"erro": "Cliente MQTT do servidor ainda está conectando ao broker."}), 503

    topico_destino = f"{MQTT_TOPIC_PREFIX}/{device_id}/comandos"

    if comando.startswith("PROFUNDIDADE:"):
        info = mqtt_service.mqtt_client_global.publish(topico_destino, payload=comando, qos=1)
        if info.rc != mqtt.MQTT_ERR_SUCCESS:
            return jsonify({"erro": f"Falha ao publicar comando MQTT (rc={info.rc})"}), 502
        return jsonify({
            "status": "ok",
            "device_id": device_id,
            "comando": comando,
            "ack_status": "confirmado_por_telemetria",
        }), 201

    comando_id = uuid.uuid4().hex
    payload_mqtt = f"{comando_id}|{comando}"

    registrar_comando_enviado(device_id, comando, comando_id)

    info = mqtt_service.mqtt_client_global.publish(topico_destino, payload=payload_mqtt, qos=1)
    if info.rc != mqtt.MQTT_ERR_SUCCESS:
        return jsonify({"erro": f"Falha ao publicar comando MQTT (rc={info.rc})"}), 502

    return jsonify({
        "status": "enviado",
        "ack_status": "aguardando_ws",
        "comando_id": comando_id,
        "device_id": device_id,
        "comando": comando,
    }), 202


@api.route("/api/comandos/<comando_id>/confirmar", methods=["POST"])
def confirmar_comando_frontend(comando_id):
    auth_user = obter_usuario_autenticado()
    if not auth_user:
        return jsonify({"erro": "Sessão inválida ou expirada. Faça login novamente."}), 401

    dados = request.get_json(silent=True) or {}
    device_id = (dados.get("device_id") or "HS-001").strip().upper()
    status_ack = (dados.get("status") or "executado").strip().lower()

    if status_ack not in {"executado", "recusado"}:
        return jsonify({"erro": "Status inválido."}), 400

    conn = get_db_connection()
    vinculado = conn.execute(
        "SELECT 1 FROM dispositivos WHERE usuario_id = ? AND UPPER(device_id) = ? LIMIT 1",
        (int(auth_user["user_id"]), device_id),
    ).fetchone()
    conn.close()

    if not vinculado:
        return jsonify({"erro": "Acesso negado a este dispositivo."}), 403

    atualizado = registrar_ack_comando(device_id, comando_id, status_ack)
    return jsonify({"confirmado": atualizado, "status": status_ack}), 200


@api.route("/api/comandos/<comando_id>", methods=["GET"])
def consultar_status_comando(comando_id):
    auth_user = obter_usuario_autenticado()
    if not auth_user:
        return jsonify({"erro": "Sessão inválida ou expirada. Faça login novamente."}), 401

    registro = obter_comando_por_id(comando_id)
    if not registro:
        return jsonify({"erro": "Comando não encontrado."}), 404

    conn = get_db_connection()
    vinculado = conn.execute(
        "SELECT 1 FROM dispositivos WHERE usuario_id = ? AND UPPER(device_id) = ? LIMIT 1",
        (int(auth_user["user_id"]), registro["device_id"]),
    ).fetchone()
    conn.close()

    if not vinculado:
        return jsonify({"erro": "Acesso negado a este comando."}), 403

    return jsonify({"comando": registro}), 200


# ==========================================
# MAPA 3D SP E API PÚBLICA
# ==========================================

@api.route("/api/cep/<cep>", methods=["GET"])
def consultar_cep_sp(cep):
    cep_limpo = re.sub(r"\D", "", cep or "")
    if len(cep_limpo) != 8:
        return jsonify({"erro": "CEP inválido. Informe 8 dígitos."}), 400

    if cep_limpo in _cache_cep:
        return jsonify(_cache_cep[cep_limpo]), 200

    prefixo = int(cep_limpo[:3])
    if not ((10 <= prefixo <= 58) or (80 <= prefixo <= 84)):
        return jsonify({"erro": "Este CEP não pertence ao município de São Paulo/SP."}), 422

    logradouro = ""
    bairro = ""
    cidade = ""
    uf = ""

    try:
        resp = http_requests.get(f"https://viacep.com.br/ws/{cep_limpo}/json/", timeout=4)
        if resp.status_code == 200:
            data = resp.json()
            if data.get("erro"):
                return jsonify({"erro": "CEP não encontrado."}), 404
            logradouro = data.get("logradouro", "")
            bairro = data.get("bairro", "")
            cidade = data.get("localidade", "")
            uf = data.get("uf", "")
    except Exception:
        pass

    if not cidade:
        try:
            resp_br = http_requests.get(f"https://brasilapi.com.br/api/cep/v2/{cep_limpo}", timeout=4)
            if resp_br.status_code == 404:
                return jsonify({"erro": "CEP não encontrado."}), 404
            if resp_br.status_code == 200:
                br = resp_br.json()
                logradouro = br.get("street", "")
                bairro = br.get("neighborhood", "")
                cidade = br.get("city", "")
                uf = br.get("state", "")
        except Exception as e:
            return jsonify({"erro": f"Falha ao consultar serviço de CEP: {str(e)}"}), 502

    if uf.upper() != "SP" or cidade.lower() != "são paulo":
        return jsonify({
            "erro": f"CEP pertence a {cidade}/{uf}. Apenas São Paulo/SP está habilitado no mapa."
        }), 422

    cep_formatado = f"{cep_limpo[:5]}-{cep_limpo[5:]}"
    zona = classificar_zona_por_cep_sp(cep_limpo)

    resultado = {
        "cep": cep_formatado,
        "logradouro": logradouro,
        "bairro": bairro or "Centro",
        "cidade": cidade,
        "uf": uf,
        "zona": zona,
    }
    _cache_cep[cep_limpo] = resultado
    return jsonify(resultado), 200


@api.route("/api/unidades", methods=["POST"])
def cadastrar_unidade_sp():
    auth_user = obter_usuario_autenticado()
    if not auth_user:
        return jsonify({"erro": "Faça login para vincular um dispositivo ao mapa."}), 401

    dados = request.get_json(silent=True) or {}
    if not _mesmo_usuario(dados.get("usuario_id"), auth_user["user_id"]):
        return jsonify({"erro": "Acesso negado para vincular unidades em outra conta."}), 403

    usuario_id = int(auth_user["user_id"])
    device_id = (dados.get("device_id") or "").strip().upper()
    tipo_imovel = (dados.get("tipo_imovel") or "Residencial").strip()
    cep = (dados.get("cep") or "").strip()
    logradouro = (dados.get("logradouro") or "").strip()
    bairro = (dados.get("bairro") or "").strip()
    zona = (dados.get("zona") or "").strip()

    cep_digitos = re.sub(r"\D", "", cep)
    if not device_id or len(cep_digitos) != 8 or not bairro or zona not in ZONAS_SP_VALIDAS:
        return jsonify({"erro": "Selecione um dispositivo cadastrado na sua conta e um CEP válido de São Paulo."}), 400

    conn = get_db_connection(row_factory=sqlite3.Row)
    cursor = conn.cursor()

    if verificar_cep_dispositivo_em_outra_conta(cursor, device_id, usuario_id):
        conn.close()
        return jsonify({
            "erro": f"O dispositivo '{device_id}' já está vinculado a um CEP por outra conta no mapa."
        }), 409

    dispositivo_usuario = cursor.execute(
        """
        SELECT profundidade_cm
        FROM dispositivos
        WHERE usuario_id = ?
          AND UPPER(device_id) = ?
        LIMIT 1
        """,
        (usuario_id, device_id),
    ).fetchone()

    if not dispositivo_usuario:
        conn.close()
        return jsonify({
            "erro": f"O dispositivo '{device_id}' não está cadastrado na sua conta. Adicione-o no painel principal antes de vincular um CEP."
        }), 403

    cursor.execute(
        "DELETE FROM unidades_sp WHERE UPPER(device_id) = ? AND usuario_id = ?",
        (device_id, usuario_id),
    )

    nivel_percentual = None
    status = "AGUARDANDO_DADOS"

    ultima_leitura = cursor.execute(
        """
        SELECT distancia_cm, nivel
        FROM leituras
        WHERE UPPER(device_id) = ?
        ORDER BY id DESC LIMIT 1
        """,
        (device_id,),
    ).fetchone()

    if ultima_leitura:
        prof = (
            float(dispositivo_usuario["profundidade_cm"])
            if dispositivo_usuario["profundidade_cm"]
            else PROFUNDIDADE_PADRAO_CM
        )
        nivel_sensor = int(ultima_leitura["nivel"] or 0)
        nivel_percentual = calcular_percentual_reservatorio(
            float(ultima_leitura["distancia_cm"] or 0),
            prof,
            nivel_sensor,
        )
        status = (
            "SEM_AGUA"
            if (nivel_sensor == 3 or (nivel_sensor != 0 and nivel_percentual <= 15))
            else "NORMAL"
        )

    agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    try:
        cursor.execute(
            """
            INSERT INTO unidades_sp (usuario_id, device_id, tipo_imovel, cep, logradouro, bairro, zona, nivel_percentual, status, atualizado_em)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (usuario_id, device_id, tipo_imovel, cep, logradouro, bairro, zona, nivel_percentual, status, agora),
        )
        unidade_id = cursor.lastrowid
        conn.commit()
    except DB_INTEGRITY_ERRORS:
        conn.close()
        return jsonify({
            "erro": f"O dispositivo '{device_id}' já está vinculado a um CEP por outra conta no mapa."
        }), 409

    conn.close()

    mqtt_online = obter_status_mqtt_dispositivo(device_id)

    return jsonify({
        "mensagem": f"Dispositivo {device_id} ({tipo_imovel}) em {bairro} ({zona}) vinculado ao mapa 3D!",
        "unidade": {
            "id": unidade_id,
            "unidade_codigo": f"UN-{unidade_id:03d}",
            "eh_proprietario": True,
            "device_id": device_id,
            "tipo_imovel": tipo_imovel,
            "cep": cep,
            "logradouro": logradouro,
            "bairro": bairro,
            "zona": zona,
            "nivel_percentual": nivel_percentual,
            "status": status,
            "mqtt_online": mqtt_online,
            "mqtt_status": "AO_VIVO" if mqtt_online else "DESCONECTADO",
        },
    }), 201


@api.route("/api/unidades/<int:unidade_id>", methods=["DELETE"])
def excluir_unidade_sp(unidade_id):
    auth_user = obter_usuario_autenticado()
    if not auth_user:
        return jsonify({"erro": "Identificação da conta obrigatória para excluir."}), 401

    dados = request.get_json(silent=True) or {}
    usuario_informado = request.args.get("usuario_id", type=int) or dados.get("usuario_id")
    if not _mesmo_usuario(usuario_informado, auth_user["user_id"]):
        return jsonify({"erro": "Você só pode excluir dispositivos vinculados à sua própria conta."}), 403

    usuario_id = int(auth_user["user_id"])

    conn = get_db_connection(row_factory=sqlite3.Row)
    cursor = conn.cursor()

    unidade = cursor.execute(
        "SELECT id, usuario_id, device_id, bairro FROM unidades_sp WHERE id = ?",
        (unidade_id,),
    ).fetchone()

    if not unidade:
        conn.close()
        return jsonify({"erro": "Ponto de monitoramento não encontrado."}), 404

    proprietario_id = unidade["usuario_id"]
    device_id = (unidade["device_id"] or "").strip().upper()

    pertence_a_conta = (
        proprietario_id is not None and int(proprietario_id) == int(usuario_id)
    )

    if not pertence_a_conta or not device_id:
        conn.close()
        return jsonify({
            "erro": "Você só pode excluir dispositivos vinculados à sua própria conta."
        }), 403

    cursor.execute("DELETE FROM unidades_sp WHERE id = ?", (unidade_id,))
    conn.commit()
    conn.close()

    return jsonify({
        "mensagem": f"Dispositivo {device_id} ({unidade['bairro']}) removido do mapa.",
        "id": unidade_id,
    }), 200


@api.route("/api/public/mananciais", methods=["GET", "POST"])
def api_publica_mananciais():
    if request.method == "POST":
        auth_user = obter_usuario_autenticado()
        if not auth_user:
            return jsonify({"erro": "Autenticação obrigatória para atualizar o boletim."}), 401

        dados = request.get_json(silent=True) or {}
        sistemas = dados.get("sistemas") or []
        data_ref = dados.get("data_referencia") or datetime.now().strftime("%Y-%m-%d")
        if not sistemas:
            return jsonify({"erro": "Envie uma lista 'sistemas' válida."}), 400
        _salvar_cache_mananciais_db(data_ref, sistemas)
        mapa_service._cache_mananciais["payload"] = None
        return jsonify({"mensagem": "Boletim dos mananciais salvo!", "total": len(sistemas)}), 201

    forcar = request.args.get("refresh") == "1"
    dados = obter_mananciais_rmsp(forcar_atualizacao=forcar)
    status_code = 200 if dados["sistemas"] else 503
    return jsonify(dados), status_code


@api.route("/api/public/abastecimento", methods=["GET"])
def api_publica_abastecimento():
    filtro_zona = (request.args.get("zona") or "").strip()
    forcar_sabesp = request.args.get("refresh") == "1"
    usuario_solicitante = request.args.get("usuario_id", type=int)

    auth_user = obter_usuario_autenticado()
    usuario_autenticado_id = int(auth_user["user_id"]) if auth_user else None

    conn = get_db_connection(row_factory=sqlite3.Row)

    rows = conn.execute(
        """
        SELECT DISTINCT
            u.id,
            u.usuario_id,
            u.device_id,
            u.tipo_imovel,
            u.cep,
            u.logradouro,
            u.bairro,
            u.zona,
            u.nivel_percentual,
            u.status,
            u.atualizado_em
        FROM unidades_sp u
        INNER JOIN dispositivos d
            ON d.usuario_id = u.usuario_id
           AND UPPER(d.device_id) = UPPER(u.device_id)
        WHERE u.cep IS NOT NULL
          AND TRIM(u.cep) != ''
          AND u.device_id IS NOT NULL
          AND TRIM(u.device_id) != ''
        ORDER BY u.id ASC
        """
    ).fetchall()
    conn.close()

    zonas_alvo = (
        [z for z in ZONAS_SP_VALIDAS if z.lower() == filtro_zona.lower()]
        if filtro_zona
        else ZONAS_SP_VALIDAS
    )

    agrupado = {z: [] for z in zonas_alvo}
    for r in rows:
        z = r["zona"]
        if z in agrupado:
            mqtt_online = obter_status_mqtt_dispositivo(r["device_id"])
            eh_proprietario = bool(
                usuario_autenticado_id is not None
                and (usuario_solicitante is None or int(usuario_solicitante) == usuario_autenticado_id)
                and r["usuario_id"] is not None
                and int(r["usuario_id"]) == usuario_autenticado_id
            )
            cep_bruto = r["cep"] or ""
            cep_mascarado = f"{cep_bruto[:5]}-***" if len(cep_bruto) >= 5 else "***"

            unidade_payload = {
                "id": r["id"],
                "unidade_codigo": f"UN-{int(r['id']):03d}",
                "eh_proprietario": eh_proprietario,
                "device_id": r["device_id"] if eh_proprietario else None,
                "tipo_imovel": r["tipo_imovel"] or "Residencial",
                "cep": cep_bruto if eh_proprietario else cep_mascarado,
                "bairro": r["bairro"],
                "zona": z,
                "nivel_percentual": r["nivel_percentual"],
                "status": r["status"],
                "mqtt_online": mqtt_online,
                "mqtt_status": "AO_VIVO" if mqtt_online else "DESCONECTADO",
                "atualizado_em": r["atualizado_em"],
            }
            if eh_proprietario and r["logradouro"]:
                unidade_payload["logradouro"] = r["logradouro"]

            agrupado[z].append(unidade_payload)

    regioes = []
    alertas = []

    for zona in zonas_alvo:
        unidades = agrupado[zona]
        sem_agua_list = [u for u in unidades if u["status"] == "SEM_AGUA"]
        casas_sem_agua = len(sem_agua_list)
        bairros_afetados = sorted(list({u["bairro"] for u in sem_agua_list}))
        em_alerta_regional = casas_sem_agua >= LIMIAR_ALERTA_ZONA_DISPOSITIVOS
        status_zona = "ALERTA_DISTRIBUICAO" if em_alerta_regional else "NORMAL"

        regioes.append({
            "zona": zona,
            "status": status_zona,
            "total_casas_monitoradas": len(unidades),
            "casas_sem_agua": casas_sem_agua,
            "bairros_afetados": bairros_afetados,
            "unidades": unidades,
        })

        if em_alerta_regional:
            alertas.append({
                "zona": zona,
                "bairros": bairros_afetados,
                "casas_afetadas": casas_sem_agua,
                "mensagem": f"{zona} ({', '.join(bairros_afetados)}): {casas_sem_agua} de {len(unidades)} HydroSaver(s) com nível baixo/crítico",
            })

    sabesp = obter_mananciais_rmsp(forcar_atualizacao=forcar_sabesp)
    broker_conectado = bool(mqtt_service.mqtt_client_global and mqtt_service.mqtt_client_global.is_connected())

    return jsonify({
        "fonte": "HydroMonitor SP — API Pública de Monitoramento Hídrico",
        "municipio": "São Paulo - SP",
        "atualizado_em": datetime.now().isoformat(timespec="seconds"),
        "mqtt_broker_conectado": broker_conectado,
        "total_alertas_ativos": len(alertas),
        "alertas": alertas,
        "mananciais_meta": {
            "fonte": sabesp["fonte"],
            "status": sabesp["status"],
            "data_referencia": sabesp["data_referencia"],
            "erro": sabesp.get("erro"),
        },
        "mananciais": sabesp["sistemas"],
        "regioes": regioes,
    }), 200