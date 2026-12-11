from flask import Blueprint, jsonify, request
import sqlite3
import random
from datetime import datetime, timedelta
import requests as http_requests
from werkzeug.security import check_password_hash, generate_password_hash
from config import DB_FILE, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET
from services.auth_service import serializer, autenticar_ou_criar_usuario_social
from services.email_service import enviar_email_codigo

bp = Blueprint("auth", __name__)


@bp.route("/api/register", methods=["POST"])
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
        conn = sqlite3.connect(DB_FILE)
        cursor = conn.cursor()
        cursor.execute(
            "INSERT INTO usuarios (nome, email, senha_hash, criado_em) VALUES (?, ?, ?, ?)",
            (nome, email, senha_hash, agora),
        )
        conn.commit()
        conn.close()
        return jsonify({"mensagem": "Usuário cadastrado com sucesso!"}), 201
    except sqlite3.IntegrityError:
        return jsonify({"erro": "Este e-mail já está cadastrado."}), 409
    except Exception as e:
        return jsonify({"erro": f"Erro ao cadastrar usuário: {str(e)}"}), 500


@bp.route("/api/login", methods=["POST"])
def login():
    dados = request.get_json(silent=True) or {}
    email = (dados.get("email") or "").strip().lower()
    senha = dados.get("senha") or ""

    if not email or not senha:
        return jsonify({"erro": "Informe e-mail e senha."}), 400

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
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


@bp.route("/api/forgot-password", methods=["POST"])
def forgot_password():
    dados = request.get_json(silent=True) or {}
    email = (dados.get("email") or "").strip().lower()

    if not email:
        return jsonify({"erro": "Informe o e-mail cadastrado."}), 400

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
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


@bp.route("/api/reset-password", methods=["POST"])
def reset_password():
    dados = request.get_json(silent=True) or {}
    email = (dados.get("email") or "").strip().lower()
    codigo = (dados.get("codigo") or "").strip()
    nova_senha = dados.get("nova_senha") or ""

    if not email or not codigo or len(nova_senha) < 6:
        return jsonify({
            "erro": "Preencha o código de 6 dígitos e uma nova senha com pelo menos 6 caracteres."
        }), 400

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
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


@bp.route("/api/auth/google", methods=["POST"])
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


@bp.route("/api/auth/github", methods=["POST"])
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
