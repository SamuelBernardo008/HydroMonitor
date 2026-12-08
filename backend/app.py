import json
import os
import random
import re
import secrets
import smtplib
import sqlite3
import threading
import time
from datetime import datetime, timedelta
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText

import paho.mqtt.client as mqtt
import requests as http_requests
from dotenv import load_dotenv
from flask import Flask, jsonify, request
from flask_cors import CORS
from itsdangerous import URLSafeTimedSerializer
from werkzeug.security import check_password_hash, generate_password_hash

load_dotenv()

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")
os.makedirs(DATA_DIR, exist_ok=True)
DB_FILE = os.path.join(DATA_DIR, "hydrosaver.db")

GITHUB_CLIENT_ID = os.environ.get("GITHUB_CLIENT_ID", "")
GITHUB_CLIENT_SECRET = os.environ.get("GITHUB_CLIENT_SECRET", "")

SMTP_SERVER = os.environ.get("SMTP_SERVER", "smtp.gmail.com")
SMTP_PORT = int(os.environ.get("SMTP_PORT", 587))
SMTP_EMAIL = os.environ.get("SMTP_EMAIL", "")
SMTP_PASSWORD = os.environ.get("SMTP_PASSWORD", "")

# ==========================================
# CONFIGURAÇÕES MQTT (MOSQUITTO)
# ==========================================
MQTT_BROKER = "test.mosquitto.org"
MQTT_PORT = 1883
TOPICO_TELEMETRIA = "projeto/estacao/dados"
TOPICO_COMANDOS = "projeto/estacao/comandos"

# ==========================================
# ENDPOINTS OFICIAIS SABESP (API V4)
# ==========================================
SABESP_SISTEMAS_URL = os.environ.get(
    "SABESP_SISTEMAS_URL",
    "https://mananciais.sabesp.com.br/api/v4/sistemas",
).strip()

SABESP_RESUMO_DIARIO_URL = os.environ.get(
    "SABESP_RESUMO_DIARIO_URL",
    "https://mananciais.sabesp.com.br/api/v4/sistemas/dados/resumo-diario/{data}",
).strip()

# Apenas os 7 sistemas produtores principais da RMSP:
# 64: Cantareira, 65: Alto Tietê, 66: Guarapiranga, 67: Cotia,
# 68: Rio Grande, 69: Rio Claro, 72: São Lourenço
ORDEM_SISTEMAS_PRINCIPAIS = [64, 65, 66, 67, 68, 69, 72]
IDS_SISTEMAS_PRINCIPAIS = set(ORDEM_SISTEMAS_PRINCIPAIS)

ZONAS_SP_VALIDAS = [
    "Zona Norte",
    "Centro",
    "Zona Oeste",
    "Zona Leste",
    "Zona Sul",
    "Extremo Sul",
]

app = Flask(__name__)
app.config["SECRET_KEY"] = os.environ.get("SECRET_KEY", "hydrosaver-chave-secreta-2026")
CORS(app)

serializer = URLSafeTimedSerializer(app.config["SECRET_KEY"])


def init_db():
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS leituras (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            timestamp TEXT,
            distancia_cm REAL,
            luz INTEGER,
            nivel INTEGER,
            alarme_silenciado BOOLEAN,
            modo_manual BOOLEAN,
            servo_angulo INTEGER
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS comandos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            comando TEXT,
            executado BOOLEAN DEFAULT 0
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS usuarios (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nome TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            senha_hash TEXT NOT NULL,
            criado_em TEXT
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS codigos_recuperacao (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email TEXT NOT NULL,
            codigo TEXT NOT NULL,
            expira_em TEXT NOT NULL,
            usado BOOLEAN DEFAULT 0
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS unidades_sp (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            usuario_id INTEGER,
            cep TEXT NOT NULL,
            logradouro TEXT,
            bairro TEXT NOT NULL,
            zona TEXT NOT NULL,
            nivel_percentual INTEGER DEFAULT 100,
            status TEXT DEFAULT 'NORMAL',
            atualizado_em TEXT
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS cache_mananciais (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            data_referencia TEXT,
            atualizado_em TEXT,
            sistemas_json TEXT NOT NULL
        )
    """)

    # Popula unidades iniciais nas 6 zonas caso a tabela esteja vazia
    total_unidades = cursor.execute("SELECT COUNT(*) FROM unidades_sp").fetchone()[0]
    if total_unidades == 0:
        agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        unidades_iniciais = [
            (None, "02011-200", "Rua Voluntários da Pátria", "Santana", "Zona Norte", 92, "NORMAL", agora),
            (None, "01310-100", "Avenida Paulista", "Bela Vista", "Centro", 88, "NORMAL", agora),
            (None, "05422-010", "Rua Teodoro Sampaio", "Pinheiros", "Zona Oeste", 95, "NORMAL", agora),
            (None, "08210-000", "Rua Virgínia Ferni", "Itaquera", "Zona Leste", 15, "SEM_AGUA", agora),
            (None, "03308-000", "Rua Tuiuti", "Tatuapé", "Zona Leste", 84, "NORMAL", agora),
            (None, "04750-000", "Avenida Adolfo Pinheiro", "Santo Amaro", "Zona Sul", 90, "NORMAL", agora),
            (None, "04849-000", "Avenida Dona Belmira Marin", "Grajaú", "Extremo Sul", 78, "NORMAL", agora),
        ]
        cursor.executemany(
            """
            INSERT INTO unidades_sp (usuario_id, cep, logradouro, bairro, zona, nivel_percentual, status, atualizado_em)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            unidades_iniciais,
        )

    conn.commit()
    conn.close()


init_db()


def salvar_leitura_no_banco(dados):
    """Salva o JSON recebido do ESP32 diretamente na tabela leituras do SQLite."""
    agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute(
        """
        INSERT INTO leituras (timestamp, distancia_cm, luz, nivel, alarme_silenciado, modo_manual, servo_angulo)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (
            agora,
            dados.get("distancia_cm", 0),
            dados.get("luz", 0),
            dados.get("nivel", 0),
            1 if dados.get("alarme_silenciado") else 0,
            1 if dados.get("modo_manual") else 0,
            dados.get("servo_angulo", 0),
        ),
    )
    conn.commit()
    conn.close()


# ==========================================
# CLIENTE MQTT EM SEGUNDO PLANO
# ==========================================
mqtt_client_global = None


def on_connect(client, userdata, flags, reason_code, properties=None):
    print(f"[MQTT] Conectado ao broker {MQTT_BROKER} (código: {reason_code})")
    client.subscribe(TOPICO_TELEMETRIA)


def on_message(client, userdata, msg):
    try:
        payload_str = msg.payload.decode("utf-8")
        dados = json.loads(payload_str)
        salvar_leitura_no_banco(dados)
    except Exception as e:
        print(f"[MQTT] Erro ao processar telemetria: {e}")


def loop_mqtt_worker():
    global mqtt_client_global
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
    client.on_connect = on_connect
    client.on_message = on_message
    client.reconnect_delay_set(min_delay=1, max_delay=15)
    mqtt_client_global = client
    try:
        client.connect(MQTT_BROKER, MQTT_PORT, 60)
        client.loop_forever()
    except Exception as e:
        print(f"[MQTT] Erro na thread de conexão MQTT: {e}")


def iniciar_mqtt():
    # Evita conectar duas vezes quando o reloader do Flask (debug=True) reinicia o processo
    if os.environ.get("WERKZEUG_RUN_MAIN") == "true" or not app.debug:
        thread = threading.Thread(target=loop_mqtt_worker, daemon=True)
        thread.start()


def autenticar_ou_criar_usuario_social(nome, email):
    """Localiza o usuário pelo e-mail no SQLite ou cria automaticamente e retorna token + dados."""
    email = email.strip().lower()
    nome = (nome or email.split("@")[0]).strip()
    agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()

    usuario = cursor.execute(
        "SELECT id, nome, email FROM usuarios WHERE email = ?",
        (email,),
    ).fetchone()

    if not usuario:
        senha_aleatoria_hash = generate_password_hash(secrets.token_hex(32))
        cursor.execute(
            "INSERT INTO usuarios (nome, email, senha_hash, criado_em) VALUES (?, ?, ?, ?)",
            (nome, email, senha_aleatoria_hash, agora),
        )
        conn.commit()
        user_id = cursor.lastrowid
    else:
        user_id = usuario["id"]
        nome = usuario["nome"]

    conn.close()

    token = serializer.dumps({"user_id": user_id, "email": email})
    return {
        "token": token,
        "usuario": {
            "id": user_id,
            "nome": nome,
            "email": email,
        },
    }


def enviar_email_codigo(destinatario, nome, codigo):
    """Envia um e-mail HTML com o código de recuperação de 6 dígitos via SMTP."""
    if not SMTP_EMAIL or not SMTP_PASSWORD:
        raise RuntimeError("SMTP_EMAIL ou SMTP_PASSWORD não configurados no .env.")

    msg = MIMEMultipart("alternative")
    msg["Subject"] = f"{codigo} é o seu código de recuperação - HydroMonitor"
    msg["From"] = f"HydroMonitor <{SMTP_EMAIL}>"
    msg["To"] = destinatario

    texto_simples = (
        f"Olá, {nome}!\n\n"
        f"Seu código de verificação para redefinir a senha no HydroMonitor é: {codigo}\n"
        f"Este código expira em 10 minutos.\n\n"
        f"Se você não solicitou essa alteração, ignore este e-mail."
    )

    html = f"""
    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 460px; margin: 0 auto; background: #0b1320; color: #e2e8f0; border-radius: 16px; padding: 32px; border: 1px solid rgba(0, 229, 255, 0.25);">
      <h2 style="margin: 0 0 8px; color: #00e5ff; letter-spacing: 1px;">HIDROMONITOR</h2>
      <p style="margin: 0 0 20px; font-size: 15px; color: #cbd5e1;">Olá, <strong>{nome}</strong>!</p>
      <p style="margin: 0 0 20px; font-size: 14px; line-height: 1.5; color: #94a3b8;">
        Recebemos uma solicitação para redefinir a senha da sua conta. Use o código abaixo para continuar:
      </p>
      <div style="background: rgba(0, 229, 255, 0.1); border: 1px solid rgba(0, 229, 255, 0.4); border-radius: 12px; padding: 18px; text-align: center; margin: 24px 0;">
        <span style="font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #ffffff; font-family: monospace;">{codigo}</span>
      </div>
      <p style="margin: 0; font-size: 13px; color: #64748b;">
        Este código expira em <strong>10 minutos</strong>. Se você não solicitou a troca de senha, apenas ignore esta mensagem.
      </p>
    </div>
    """

    msg.attach(MIMEText(texto_simples, "plain", "utf-8"))
    msg.attach(MIMEText(html, "html", "utf-8"))

    with smtplib.SMTP(SMTP_SERVER, SMTP_PORT, timeout=10) as server:
        server.starttls()
        server.login(SMTP_EMAIL, SMTP_PASSWORD)
        server.sendmail(SMTP_EMAIL, destinatario, msg.as_string())


# ==========================================
# HELPERS: MAPA SP, CEP & MANANCIAIS SABESP V4
# ==========================================
_cache_sistemas_catalogo = {"expira_em": 0, "mapa": {}}
_cache_mananciais = {"expira_em": 0, "payload": None}


def classificar_zona_por_cep_sp(cep_limpo: str) -> str:
    prefixo = int(cep_limpo[:3])
    if 10 <= prefixo <= 15:
        return "Centro"
    if 20 <= prefixo <= 29:
        return "Zona Norte"
    if (30 <= prefixo <= 39) or (80 <= prefixo <= 84):
        return "Zona Leste"
    if (48 <= prefixo <= 49) or prefixo == 58:
        return "Extremo Sul"
    if (40 <= prefixo <= 47) or (56 <= prefixo <= 57):
        return "Zona Sul"
    if 50 <= prefixo <= 55:
        return "Zona Oeste"
    return "Centro"


def _parse_float(valor, casas: int = 1):
    if valor is None or isinstance(valor, bool):
        return None
    if isinstance(valor, (int, float)):
        return round(float(valor), casas)
    texto = str(valor).strip().replace("%", "").replace(",", ".")
    try:
        return round(float(texto), casas)
    except ValueError:
        return None


def _headers_sabesp():
    return {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        ),
        "Accept": "application/json, text/plain, */*",
        "Accept-Language": "pt-BR,pt;q=0.9,en;q=0.8",
        "Referer": "https://mananciais.sabesp.com.br/",
        "Origin": "https://mananciais.sabesp.com.br",
    }


def _obter_catalogo_sistemas_sabesp(forcar: bool = False) -> dict:
    """Consulta /api/v4/sistemas e retorna um dicionário {idSistema: nome}."""
    agora_ts = time.time()
    if (
        not forcar
        and _cache_sistemas_catalogo["mapa"]
        and agora_ts < _cache_sistemas_catalogo["expira_em"]
    ):
        return _cache_sistemas_catalogo["mapa"]

    try:
        resp = http_requests.get(SABESP_SISTEMAS_URL, headers=_headers_sabesp(), timeout=8)
        if resp.status_code == 200:
            payload = resp.json()
            lista = payload.get("data") or []
            mapa = {}
            for item in lista:
                sid = item.get("id")
                nome = (item.get("name") or item.get("nome") or "").strip()
                if sid is not None and nome:
                    mapa[int(sid)] = nome
            if mapa:
                _cache_sistemas_catalogo["mapa"] = mapa
                _cache_sistemas_catalogo["expira_em"] = agora_ts + 86400  # 24 horas
                return mapa
    except Exception as e:
        print(f"[SABESP] Falha ao buscar catálogo /api/v4/sistemas: {e}")

    return _cache_sistemas_catalogo["mapa"]


def _salvar_cache_mananciais_db(data_referencia: str, sistemas: list):
    agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute(
        """
        INSERT OR REPLACE INTO cache_mananciais (id, data_referencia, atualizado_em, sistemas_json)
        VALUES (1, ?, ?, ?)
        """,
        (data_referencia, agora, json.dumps(sistemas, ensure_ascii=False)),
    )
    conn.commit()
    conn.close()


def _ler_cache_mananciais_db():
    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    row = conn.execute(
        "SELECT data_referencia, atualizado_em, sistemas_json FROM cache_mananciais WHERE id = 1"
    ).fetchone()
    conn.close()
    if not row:
        return None
    sistemas_salvos = [
        s for s in json.loads(row["sistemas_json"])
        if s.get("id") in IDS_SISTEMAS_PRINCIPAIS
    ]
    if not sistemas_salvos:
        return None
    return {
        "fonte": "Sabesp — Portal dos Mananciais (cache local)",
        "status": "cache_persistido",
        "data_referencia": row["data_referencia"],
        "atualizado_em": row["atualizado_em"],
        "sistemas": sistemas_salvos,
    }


def obter_mananciais_rmsp(forcar_atualizacao: bool = False):
    """Combina /api/v4/sistemas + /api/v4/sistemas/dados/resumo-diario/{data} com cache SQLite."""
    agora_ts = time.time()
    if (
        not forcar_atualizacao
        and _cache_mananciais["payload"]
        and agora_ts < _cache_mananciais["expira_em"]
    ):
        return _cache_mananciais["payload"]

    catalogo = _obter_catalogo_sistemas_sabesp(forcar=forcar_atualizacao)
    ultimo_erro = None

    for dias_atras in range(0, 4):
        data_consulta = (datetime.now() - timedelta(days=dias_atras)).strftime("%Y-%m-%d")
        url = SABESP_RESUMO_DIARIO_URL.replace("{data}", data_consulta)

        try:
            resp = http_requests.get(url, headers=_headers_sabesp(), timeout=8)
            if resp.status_code != 200:
                ultimo_erro = f"HTTP {resp.status_code} em {data_consulta}"
                continue

            payload = resp.json()
            registros = payload.get("data") or []
            if not registros:
                ultimo_erro = f"Sem dados publicados para {data_consulta}"
                continue

            sistemas = []
            data_boletim = data_consulta

            for item in registros:
                sid = item.get("idSistema")
                if sid is None or int(sid) not in IDS_SISTEMAS_PRINCIPAIS:
                    continue

                sid_int = int(sid)
                nome = catalogo.get(sid_int, f"Sistema {sid_int}")
                vol = _parse_float(item.get("volumeUtilArmazenadoPorcentagem"), casas=1)
                if vol is None:
                    continue

                if item.get("date"):
                    data_boletim = str(item["date"]).split("T")[0]

                sistemas.append({
                    "id": sid_int,
                    "nome": nome,
                    "volume_percentual": vol,
                    "variacao_dia": _parse_float(item.get("variacaoVolumeUtil"), casas=2),
                    "volume_util_hm3": _parse_float(item.get("volumeUtilArmazenadoHm3"), casas=2),
                    "chuva_dia_mm": _parse_float(item.get("chuva"), casas=1),
                    "chuva_mes_mm": _parse_float(item.get("chuvaAcumuladaNoMes"), casas=1),
                })

            if sistemas:
                sistemas.sort(key=lambda s: ORDEM_SISTEMAS_PRINCIPAIS.index(s["id"]))
                resultado = {
                    "fonte": "Sabesp — Portal dos Mananciais (API v4)",
                    "status": "online",
                    "data_referencia": data_boletim,
                    "atualizado_em": datetime.now().isoformat(timespec="seconds"),
                    "sistemas": sistemas,
                }
                _cache_mananciais["payload"] = resultado
                _cache_mananciais["expira_em"] = agora_ts + 1800  # 30 minutos
                _salvar_cache_mananciais_db(data_boletim, sistemas)
                return resultado

        except Exception as e:
            ultimo_erro = str(e)

    cache_db = _ler_cache_mananciais_db()
    if cache_db:
        _cache_mananciais["payload"] = cache_db
        _cache_mananciais["expira_em"] = agora_ts + 300
        return cache_db

    return {
        "fonte": "Sabesp — Portal dos Mananciais (API v4)",
        "status": "indisponivel",
        "data_referencia": None,
        "erro": ultimo_erro or "Boletim da Sabesp indisponível no momento.",
        "sistemas": [],
    }


# ==========================================
# ROTAS DE AUTENTICAÇÃO, OAUTH E RECUPERAÇÃO
# ==========================================

@app.route("/api/register", methods=["POST"])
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


@app.route("/api/login", methods=["POST"])
def login():
    dados = request.get_json(silent=True) or {}
    email = (dados.get("email") or "").strip().lower()
    senha = dados.get("senha") or ""

    if not email or not senha:
        return jsonify({"erro": "Informe e-mail e senha."}), 400

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    usuario = conn.execute(
        "SELECT id, nome, email, senha_hash FROM usuarios WHERE email = ?",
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
        },
    }), 200


@app.route("/api/forgot-password", methods=["POST"])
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


@app.route("/api/reset-password", methods=["POST"])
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


@app.route("/api/auth/google", methods=["POST"])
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

        if not email:
            return jsonify({"erro": "E-mail não retornado pela conta Google."}), 400

        resultado = autenticar_ou_criar_usuario_social(nome, email)
        return jsonify(resultado), 200

    except Exception as e:
        return jsonify({"erro": f"Erro ao autenticar com Google: {str(e)}"}), 500


@app.route("/api/auth/github", methods=["POST"])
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

        resultado = autenticar_ou_criar_usuario_social(nome, email)
        return jsonify(resultado), 200

    except Exception as e:
        return jsonify({"erro": f"Erro ao autenticar com GitHub: {str(e)}"}), 500


# ==========================================
# ROTAS DE HISTÓRICO E COMANDOS
# ==========================================

@app.route("/api/historico", methods=["GET"])
def get_historico():
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("""
        SELECT timestamp, distancia_cm, luz, nivel, alarme_silenciado, modo_manual, servo_angulo
        FROM leituras
        ORDER BY id DESC LIMIT 100
    """)
    rows = cursor.fetchall()
    conn.close()

    historico = []
    for r in reversed(rows):
        historico.append({
            "timestamp": r[0],
            "distancia_cm": r[1],
            "luz": r[2],
            "nivel": r[3],
            "alarme_silenciado": bool(r[4]),
            "modo_manual": bool(r[5]),
            "servo_angulo": r[6],
        })

    atual = historico[-1] if historico else None
    return jsonify({"atual": atual, "historico": historico})


@app.route("/api/comandos", methods=["POST"])
def enviar_comando():
    dados = request.get_json() or {}
    comando = dados.get("comando", "").strip().upper()
    if comando not in {"MUTE", "SERVO"}:
        return jsonify({"erro": "Comando inválido"}), 400

    if mqtt_client_global is None or not mqtt_client_global.is_connected():
        return jsonify({"erro": "Cliente MQTT do servidor ainda está conectando ao broker."}), 503

    info = mqtt_client_global.publish(TOPICO_COMANDOS, payload=comando, qos=1)
    if info.rc != mqtt.MQTT_ERR_SUCCESS:
        return jsonify({"erro": f"Falha ao publicar comando MQTT (rc={info.rc})"}), 502

    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("INSERT INTO comandos (comando, executado) VALUES (?, 1)", (comando,))
    conn.commit()
    conn.close()

    return jsonify({"status": "ok", "comando": comando}), 201


# ==========================================
# ROTAS DO MAPA 3D SP & API PÚBLICA
# ==========================================

@app.route("/api/cep/<cep>", methods=["GET"])
def consultar_cep_sp(cep):
    cep_limpo = re.sub(r"\D", "", cep or "")
    if len(cep_limpo) != 8:
        return jsonify({"erro": "CEP inválido. Informe 8 dígitos."}), 400

    prefixo = int(cep_limpo[:3])
    if not ((10 <= prefixo <= 58) or (80 <= prefixo <= 84)):
        return jsonify({"erro": "Este CEP não pertence ao município de São Paulo/SP."}), 422

    logradouro = ""
    bairro = ""
    cidade = ""
    uf = ""

    # 1. Consulta ViaCEP
    try:
        resp = http_requests.get(f"https://viacep.com.br/ws/{cep_limpo}/json/", timeout=5)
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

    # 2. Fallback BrasilAPI caso ViaCEP esteja indisponível
    if not cidade:
        try:
            resp_br = http_requests.get(f"https://brasilapi.com.br/api/cep/v2/{cep_limpo}", timeout=5)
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

    return jsonify({
        "cep": cep_formatado,
        "logradouro": logradouro,
        "bairro": bairro or "Centro",
        "cidade": cidade,
        "uf": uf,
        "zona": zona,
    }), 200


import json
import os
import random
import re
import secrets
import smtplib
import sqlite3
import threading
import time
from datetime import datetime, timedelta
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText

import paho.mqtt.client as mqtt
import requests as http_requests
from dotenv import load_dotenv
from flask import Flask, jsonify, request
from flask_cors import CORS
from itsdangerous import URLSafeTimedSerializer
from werkzeug.security import check_password_hash, generate_password_hash

load_dotenv()

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")
os.makedirs(DATA_DIR, exist_ok=True)
DB_FILE = os.path.join(DATA_DIR, "hydrosaver.db")

GITHUB_CLIENT_ID = os.environ.get("GITHUB_CLIENT_ID", "")
GITHUB_CLIENT_SECRET = os.environ.get("GITHUB_CLIENT_SECRET", "")

SMTP_SERVER = os.environ.get("SMTP_SERVER", "smtp.gmail.com")
SMTP_PORT = int(os.environ.get("SMTP_PORT", 587))
SMTP_EMAIL = os.environ.get("SMTP_EMAIL", "")
SMTP_PASSWORD = os.environ.get("SMTP_PASSWORD", "")

# ==========================================
# CONFIGURAÇÕES MQTT (MOSQUITTO)
# ==========================================
MQTT_BROKER = "test.mosquitto.org"
MQTT_PORT = 1883
TOPICO_TELEMETRIA = "projeto/estacao/dados"
TOPICO_COMANDOS = "projeto/estacao/comandos"

# Limiares para registrar apenas mudanças relevantes/bruscas no banco
LIMIAR_MUDANCA_DISTANCIA_CM = 1.5
LIMIAR_MUDANCA_LUZ = 50

# ==========================================
# ENDPOINTS OFICIAIS SABESP (API V4)
# ==========================================
SABESP_SISTEMAS_URL = os.environ.get(
    "SABESP_SISTEMAS_URL",
    "https://mananciais.sabesp.com.br/api/v4/sistemas",
).strip()

SABESP_RESUMO_DIARIO_URL = os.environ.get(
    "SABESP_RESUMO_DIARIO_URL",
    "https://mananciais.sabesp.com.br/api/v4/sistemas/dados/resumo-diario/{data}",
).strip()

# Apenas os 7 sistemas produtores principais da RMSP:
# 64: Cantareira, 65: Alto Tietê, 66: Guarapiranga, 67: Cotia,
# 68: Rio Grande, 69: Rio Claro, 72: São Lourenço
ORDEM_SISTEMAS_PRINCIPAIS = [64, 65, 66, 67, 68, 69, 72]
IDS_SISTEMAS_PRINCIPAIS = set(ORDEM_SISTEMAS_PRINCIPAIS)

ZONAS_SP_VALIDAS = [
    "Zona Norte",
    "Centro",
    "Zona Oeste",
    "Zona Leste",
    "Zona Sul",
    "Extremo Sul",
]

app = Flask(__name__)
app.config["SECRET_KEY"] = os.environ.get("SECRET_KEY", "hydrosaver-chave-secreta-2026")
CORS(app)

serializer = URLSafeTimedSerializer(app.config["SECRET_KEY"])


def init_db():
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS leituras (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            timestamp TEXT,
            distancia_cm REAL,
            luz INTEGER,
            nivel INTEGER,
            alarme_silenciado BOOLEAN,
            modo_manual BOOLEAN,
            servo_angulo INTEGER
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS comandos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            comando TEXT,
            executado BOOLEAN DEFAULT 0
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS usuarios (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nome TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            senha_hash TEXT NOT NULL,
            criado_em TEXT
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS codigos_recuperacao (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email TEXT NOT NULL,
            codigo TEXT NOT NULL,
            expira_em TEXT NOT NULL,
            usado BOOLEAN DEFAULT 0
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS unidades_sp (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            usuario_id INTEGER,
            cep TEXT NOT NULL,
            logradouro TEXT,
            bairro TEXT NOT NULL,
            zona TEXT NOT NULL,
            nivel_percentual INTEGER DEFAULT 100,
            status TEXT DEFAULT 'NORMAL',
            atualizado_em TEXT
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS cache_mananciais (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            data_referencia TEXT,
            atualizado_em TEXT,
            sistemas_json TEXT NOT NULL
        )
    """)

    # Popula unidades iniciais nas 6 zonas caso a tabela esteja vazia
    total_unidades = cursor.execute("SELECT COUNT(*) FROM unidades_sp").fetchone()[0]
    if total_unidades == 0:
        agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        unidades_iniciais = [
            (None, "02011-200", "Rua Voluntários da Pátria", "Santana", "Zona Norte", 92, "NORMAL", agora),
            (None, "01310-100", "Avenida Paulista", "Bela Vista", "Centro", 88, "NORMAL", agora),
            (None, "05422-010", "Rua Teodoro Sampaio", "Pinheiros", "Zona Oeste", 95, "NORMAL", agora),
            (None, "08210-000", "Rua Virgínia Ferni", "Itaquera", "Zona Leste", 15, "SEM_AGUA", agora),
            (None, "03308-000", "Rua Tuiuti", "Tatuapé", "Zona Leste", 84, "NORMAL", agora),
            (None, "04750-000", "Avenida Adolfo Pinheiro", "Santo Amaro", "Zona Sul", 90, "NORMAL", agora),
            (None, "04849-000", "Avenida Dona Belmira Marin", "Grajaú", "Extremo Sul", 78, "NORMAL", agora),
        ]
        cursor.executemany(
            """
            INSERT INTO unidades_sp (usuario_id, cep, logradouro, bairro, zona, nivel_percentual, status, atualizado_em)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            unidades_iniciais,
        )

    conn.commit()
    conn.close()


init_db()


def houve_mudanca_brusca(ultimo_registro, nova_distancia, nova_luz, novo_nivel, novo_alarme, novo_manual, novo_servo):
    """Retorna True apenas se houve alteração relevante em relação à última leitura gravada."""
    if ultimo_registro is None:
        return True

    ult_dist = float(ultimo_registro["distancia_cm"] or 0)
    ult_luz = int(ultimo_registro["luz"] or 0)
    ult_nivel = int(ultimo_registro["nivel"] or 0)
    ult_alarme = 1 if ultimo_registro["alarme_silenciado"] else 0
    ult_manual = 1 if ultimo_registro["modo_manual"] else 0
    ult_servo = int(ultimo_registro["servo_angulo"] or 0)

    # 1. Mudança brusca de distância (ex: >= 1.5 cm)
    if abs(nova_distancia - ult_dist) >= LIMIAR_MUDANCA_DISTANCIA_CM:
        return True

    # 2. Mudança de nível do reservatório (Cheio / Médio / Crítico / Fora de alcance)
    if novo_nivel != ult_nivel:
        return True

    # 3. Abertura ou fechamento da tampa (cruzamento do limiar LDR 200) ou variação brusca de luz
    tampa_antes = ult_luz > 200
    tampa_agora = nova_luz > 200
    if tampa_antes != tampa_agora or abs(nova_luz - ult_luz) >= LIMIAR_MUDANCA_LUZ:
        return True

    # 4. Mudança no estado da válvula, alarme silenciado ou modo manual
    if novo_servo != ult_servo or novo_alarme != ult_alarme or novo_manual != ult_manual:
        return True

    return False


def salvar_leitura_no_banco(dados):
    """Salva o JSON recebido do ESP32 no SQLite apenas quando houver mudança relevante/brusca."""
    nova_distancia = float(dados.get("distancia_cm", dados.get("distancia", 0)) or 0)
    nova_luz = int(dados.get("luz", 0) or 0)
    novo_nivel = int(dados.get("nivel", 0) or 0)
    novo_alarme = 1 if dados.get("alarme_silenciado") else 0
    novo_manual = 1 if dados.get("modo_manual") else 0
    novo_servo = int(dados.get("servo_angulo", dados.get("servo", 0)) or 0)

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()

    ultimo_registro = cursor.execute(
        """
        SELECT distancia_cm, luz, nivel, alarme_silenciado, modo_manual, servo_angulo
        FROM leituras
        ORDER BY id DESC
        LIMIT 1
        """
    ).fetchone()

    if not houve_mudanca_brusca(
        ultimo_registro,
        nova_distancia,
        nova_luz,
        novo_nivel,
        novo_alarme,
        novo_manual,
        novo_servo,
    ):
        conn.close()
        return False

    agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    cursor.execute(
        """
        INSERT INTO leituras (timestamp, distancia_cm, luz, nivel, alarme_silenciado, modo_manual, servo_angulo)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (
            agora,
            nova_distancia,
            nova_luz,
            novo_nivel,
            novo_alarme,
            novo_manual,
            novo_servo,
        ),
    )
    conn.commit()
    conn.close()
    return True


# ==========================================
# CLIENTE MQTT EM SEGUNDO PLANO
# ==========================================
mqtt_client_global = None


def on_connect(client, userdata, flags, reason_code, properties=None):
    print(f"[MQTT] Conectado ao broker {MQTT_BROKER} (código: {reason_code})")
    client.subscribe(TOPICO_TELEMETRIA)


def on_message(client, userdata, msg):
    try:
        payload_str = msg.payload.decode("utf-8")
        dados = json.loads(payload_str)
        salvar_leitura_no_banco(dados)
    except Exception as e:
        print(f"[MQTT] Erro ao processar telemetria: {e}")


def loop_mqtt_worker():
    global mqtt_client_global
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
    client.on_connect = on_connect
    client.on_message = on_message
    client.reconnect_delay_set(min_delay=1, max_delay=15)
    mqtt_client_global = client
    try:
        client.connect(MQTT_BROKER, MQTT_PORT, 60)
        client.loop_forever()
    except Exception as e:
        print(f"[MQTT] Erro na thread de conexão MQTT: {e}")


def iniciar_mqtt():
    # Evita conectar duas vezes quando o reloader do Flask (debug=True) reinicia o processo
    if os.environ.get("WERKZEUG_RUN_MAIN") == "true" or not app.debug:
        thread = threading.Thread(target=loop_mqtt_worker, daemon=True)
        thread.start()


def autenticar_ou_criar_usuario_social(nome, email):
    """Localiza o usuário pelo e-mail no SQLite ou cria automaticamente e retorna token + dados."""
    email = email.strip().lower()
    nome = (nome or email.split("@")[0]).strip()
    agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()

    usuario = cursor.execute(
        "SELECT id, nome, email FROM usuarios WHERE email = ?",
        (email,),
    ).fetchone()

    if not usuario:
        senha_aleatoria_hash = generate_password_hash(secrets.token_hex(32))
        cursor.execute(
            "INSERT INTO usuarios (nome, email, senha_hash, criado_em) VALUES (?, ?, ?, ?)",
            (nome, email, senha_aleatoria_hash, agora),
        )
        conn.commit()
        user_id = cursor.lastrowid
    else:
        user_id = usuario["id"]
        nome = usuario["nome"]

    conn.close()

    token = serializer.dumps({"user_id": user_id, "email": email})
    return {
        "token": token,
        "usuario": {
            "id": user_id,
            "nome": nome,
            "email": email,
        },
    }


def enviar_email_codigo(destinatario, nome, codigo):
    """Envia um e-mail HTML com o código de recuperação de 6 dígitos via SMTP."""
    if not SMTP_EMAIL or not SMTP_PASSWORD:
        raise RuntimeError("SMTP_EMAIL ou SMTP_PASSWORD não configurados no .env.")

    msg = MIMEMultipart("alternative")
    msg["Subject"] = f"{codigo} é o seu código de recuperação - HydroMonitor"
    msg["From"] = f"HydroMonitor <{SMTP_EMAIL}>"
    msg["To"] = destinatario

    texto_simples = (
        f"Olá, {nome}!\n\n"
        f"Seu código de verificação para redefinir a senha no HydroMonitor é: {codigo}\n"
        f"Este código expira em 10 minutos.\n\n"
        f"Se você não solicitou essa alteração, ignore este e-mail."
    )

    html = f"""
    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 460px; margin: 0 auto; background: #0b1320; color: #e2e8f0; border-radius: 16px; padding: 32px; border: 1px solid rgba(0, 229, 255, 0.25);">
      <h2 style="margin: 0 0 8px; color: #00e5ff; letter-spacing: 1px;">HIDROMONITOR</h2>
      <p style="margin: 0 0 20px; font-size: 15px; color: #cbd5e1;">Olá, <strong>{nome}</strong>!</p>
      <p style="margin: 0 0 20px; font-size: 14px; line-height: 1.5; color: #94a3b8;">
        Recebemos uma solicitação para redefinir a senha da sua conta. Use o código abaixo para continuar:
      </p>
      <div style="background: rgba(0, 229, 255, 0.1); border: 1px solid rgba(0, 229, 255, 0.4); border-radius: 12px; padding: 18px; text-align: center; margin: 24px 0;">
        <span style="font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #ffffff; font-family: monospace;">{codigo}</span>
      </div>
      <p style="margin: 0; font-size: 13px; color: #64748b;">
        Este código expira em <strong>10 minutos</strong>. Se você não solicitou a troca de senha, apenas ignore esta mensagem.
      </p>
    </div>
    """

    msg.attach(MIMEText(texto_simples, "plain", "utf-8"))
    msg.attach(MIMEText(html, "html", "utf-8"))

    with smtplib.SMTP(SMTP_SERVER, SMTP_PORT, timeout=10) as server:
        server.starttls()
        server.login(SMTP_EMAIL, SMTP_PASSWORD)
        server.sendmail(SMTP_EMAIL, destinatario, msg.as_string())


# ==========================================
# HELPERS: MAPA SP, CEP & MANANCIAIS SABESP V4
# ==========================================
_cache_sistemas_catalogo = {"expira_em": 0, "mapa": {}}
_cache_mananciais = {"expira_em": 0, "payload": None}


def classificar_zona_por_cep_sp(cep_limpo: str) -> str:
    prefixo = int(cep_limpo[:3])
    if 10 <= prefixo <= 15:
        return "Centro"
    if 20 <= prefixo <= 29:
        return "Zona Norte"
    if (30 <= prefixo <= 39) or (80 <= prefixo <= 84):
        return "Zona Leste"
    if (48 <= prefixo <= 49) or prefixo == 58:
        return "Extremo Sul"
    if (40 <= prefixo <= 47) or (56 <= prefixo <= 57):
        return "Zona Sul"
    if 50 <= prefixo <= 55:
        return "Zona Oeste"
    return "Centro"


def _parse_float(valor, casas: int = 1):
    if valor is None or isinstance(valor, bool):
        return None
    if isinstance(valor, (int, float)):
        return round(float(valor), casas)
    texto = str(valor).strip().replace("%", "").replace(",", ".")
    try:
        return round(float(texto), casas)
    except ValueError:
        return None


def _headers_sabesp():
    return {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        ),
        "Accept": "application/json, text/plain, */*",
        "Accept-Language": "pt-BR,pt;q=0.9,en;q=0.8",
        "Referer": "https://mananciais.sabesp.com.br/",
        "Origin": "https://mananciais.sabesp.com.br",
    }


def _obter_catalogo_sistemas_sabesp(forcar: bool = False) -> dict:
    """Consulta /api/v4/sistemas e retorna um dicionário {idSistema: nome}."""
    agora_ts = time.time()
    if (
        not forcar
        and _cache_sistemas_catalogo["mapa"]
        and agora_ts < _cache_sistemas_catalogo["expira_em"]
    ):
        return _cache_sistemas_catalogo["mapa"]

    try:
        resp = http_requests.get(SABESP_SISTEMAS_URL, headers=_headers_sabesp(), timeout=8)
        if resp.status_code == 200:
            payload = resp.json()
            lista = payload.get("data") or []
            mapa = {}
            for item in lista:
                sid = item.get("id")
                nome = (item.get("name") or item.get("nome") or "").strip()
                if sid is not None and nome:
                    mapa[int(sid)] = nome
            if mapa:
                _cache_sistemas_catalogo["mapa"] = mapa
                _cache_sistemas_catalogo["expira_em"] = agora_ts + 86400  # 24 horas
                return mapa
    except Exception as e:
        print(f"[SABESP] Falha ao buscar catálogo /api/v4/sistemas: {e}")

    return _cache_sistemas_catalogo["mapa"]


def _salvar_cache_mananciais_db(data_referencia: str, sistemas: list):
    agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute(
        """
        INSERT OR REPLACE INTO cache_mananciais (id, data_referencia, atualizado_em, sistemas_json)
        VALUES (1, ?, ?, ?)
        """,
        (data_referencia, agora, json.dumps(sistemas, ensure_ascii=False)),
    )
    conn.commit()
    conn.close()


def _ler_cache_mananciais_db():
    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    row = conn.execute(
        "SELECT data_referencia, atualizado_em, sistemas_json FROM cache_mananciais WHERE id = 1"
    ).fetchone()
    conn.close()
    if not row:
        return None
    sistemas_salvos = [
        s for s in json.loads(row["sistemas_json"])
        if s.get("id") in IDS_SISTEMAS_PRINCIPAIS
    ]
    if not sistemas_salvos:
        return None
    return {
        "fonte": "Sabesp — Portal dos Mananciais (cache local)",
        "status": "cache_persistido",
        "data_referencia": row["data_referencia"],
        "atualizado_em": row["atualizado_em"],
        "sistemas": sistemas_salvos,
    }


def obter_mananciais_rmsp(forcar_atualizacao: bool = False):
    """Combina /api/v4/sistemas + /api/v4/sistemas/dados/resumo-diario/{data} com cache SQLite."""
    agora_ts = time.time()
    if (
        not forcar_atualizacao
        and _cache_mananciais["payload"]
        and agora_ts < _cache_mananciais["expira_em"]
    ):
        return _cache_mananciais["payload"]

    catalogo = _obter_catalogo_sistemas_sabesp(forcar=forcar_atualizacao)
    ultimo_erro = None

    for dias_atras in range(0, 4):
        data_consulta = (datetime.now() - timedelta(days=dias_atras)).strftime("%Y-%m-%d")
        url = SABESP_RESUMO_DIARIO_URL.replace("{data}", data_consulta)

        try:
            resp = http_requests.get(url, headers=_headers_sabesp(), timeout=8)
            if resp.status_code != 200:
                ultimo_erro = f"HTTP {resp.status_code} em {data_consulta}"
                continue

            payload = resp.json()
            registros = payload.get("data") or []
            if not registros:
                ultimo_erro = f"Sem dados publicados para {data_consulta}"
                continue

            sistemas = []
            data_boletim = data_consulta

            for item in registros:
                sid = item.get("idSistema")
                if sid is None or int(sid) not in IDS_SISTEMAS_PRINCIPAIS:
                    continue

                sid_int = int(sid)
                nome = catalogo.get(sid_int, f"Sistema {sid_int}")
                vol = _parse_float(item.get("volumeUtilArmazenadoPorcentagem"), casas=1)
                if vol is None:
                    continue

                if item.get("date"):
                    data_boletim = str(item["date"]).split("T")[0]

                sistemas.append({
                    "id": sid_int,
                    "nome": nome,
                    "volume_percentual": vol,
                    "variacao_dia": _parse_float(item.get("variacaoVolumeUtil"), casas=2),
                    "volume_util_hm3": _parse_float(item.get("volumeUtilArmazenadoHm3"), casas=2),
                    "chuva_dia_mm": _parse_float(item.get("chuva"), casas=1),
                    "chuva_mes_mm": _parse_float(item.get("chuvaAcumuladaNoMes"), casas=1),
                })

            if sistemas:
                sistemas.sort(key=lambda s: ORDEM_SISTEMAS_PRINCIPAIS.index(s["id"]))
                resultado = {
                    "fonte": "Sabesp — Portal dos Mananciais (API v4)",
                    "status": "online",
                    "data_referencia": data_boletim,
                    "atualizado_em": datetime.now().isoformat(timespec="seconds"),
                    "sistemas": sistemas,
                }
                _cache_mananciais["payload"] = resultado
                _cache_mananciais["expira_em"] = agora_ts + 1800  # 30 minutos
                _salvar_cache_mananciais_db(data_boletim, sistemas)
                return resultado

        except Exception as e:
            ultimo_erro = str(e)

    cache_db = _ler_cache_mananciais_db()
    if cache_db:
        _cache_mananciais["payload"] = cache_db
        _cache_mananciais["expira_em"] = agora_ts + 300
        return cache_db

    return {
        "fonte": "Sabesp — Portal dos Mananciais (API v4)",
        "status": "indisponivel",
        "data_referencia": None,
        "erro": ultimo_erro or "Boletim da Sabesp indisponível no momento.",
        "sistemas": [],
    }


# ==========================================
# ROTAS DE AUTENTICAÇÃO, OAUTH E RECUPERAÇÃO
# ==========================================

@app.route("/api/register", methods=["POST"])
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


@app.route("/api/login", methods=["POST"])
def login():
    dados = request.get_json(silent=True) or {}
    email = (dados.get("email") or "").strip().lower()
    senha = dados.get("senha") or ""

    if not email or not senha:
        return jsonify({"erro": "Informe e-mail e senha."}), 400

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    usuario = conn.execute(
        "SELECT id, nome, email, senha_hash FROM usuarios WHERE email = ?",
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
        },
    }), 200


@app.route("/api/forgot-password", methods=["POST"])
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


@app.route("/api/reset-password", methods=["POST"])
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


@app.route("/api/auth/google", methods=["POST"])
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

        if not email:
            return jsonify({"erro": "E-mail não retornado pela conta Google."}), 400

        resultado = autenticar_ou_criar_usuario_social(nome, email)
        return jsonify(resultado), 200

    except Exception as e:
        return jsonify({"erro": f"Erro ao autenticar com Google: {str(e)}"}), 500


@app.route("/api/auth/github", methods=["POST"])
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

        resultado = autenticar_ou_criar_usuario_social(nome, email)
        return jsonify(resultado), 200

    except Exception as e:
        return jsonify({"erro": f"Erro ao autenticar com GitHub: {str(e)}"}), 500


# ==========================================
# ROTAS DE HISTÓRICO E COMANDOS
# ==========================================

@app.route("/api/historico", methods=["GET"])
def get_historico():
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("""
        SELECT timestamp, distancia_cm, luz, nivel, alarme_silenciado, modo_manual, servo_angulo
        FROM leituras
        ORDER BY id DESC LIMIT 100
    """)
    rows = cursor.fetchall()
    conn.close()

    historico = []
    for r in reversed(rows):
        historico.append({
            "timestamp": r[0],
            "distancia_cm": r[1],
            "luz": r[2],
            "nivel": r[3],
            "alarme_silenciado": bool(r[4]),
            "modo_manual": bool(r[5]),
            "servo_angulo": r[6],
        })

    atual = historico[-1] if historico else None
    return jsonify({"atual": atual, "historico": historico})


@app.route("/api/comandos", methods=["POST"])
def enviar_comando():
    dados = request.get_json() or {}
    comando = dados.get("comando", "").strip().upper()
    if comando not in {"MUTE", "SERVO"}:
        return jsonify({"erro": "Comando inválido"}), 400

    if mqtt_client_global is None or not mqtt_client_global.is_connected():
        return jsonify({"erro": "Cliente MQTT do servidor ainda está conectando ao broker."}), 503

    info = mqtt_client_global.publish(TOPICO_COMANDOS, payload=comando, qos=1)
    if info.rc != mqtt.MQTT_ERR_SUCCESS:
        return jsonify({"erro": f"Falha ao publicar comando MQTT (rc={info.rc})"}), 502

    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("INSERT INTO comandos (comando, executado) VALUES (?, 1)", (comando,))
    conn.commit()
    conn.close()

    return jsonify({"status": "ok", "comando": comando}), 201


# ==========================================
# ROTAS DO MAPA 3D SP & API PÚBLICA
# ==========================================

@app.route("/api/cep/<cep>", methods=["GET"])
def consultar_cep_sp(cep):
    cep_limpo = re.sub(r"\D", "", cep or "")
    if len(cep_limpo) != 8:
        return jsonify({"erro": "CEP inválido. Informe 8 dígitos."}), 400

    prefixo = int(cep_limpo[:3])
    if not ((10 <= prefixo <= 58) or (80 <= prefixo <= 84)):
        return jsonify({"erro": "Este CEP não pertence ao município de São Paulo/SP."}), 422

    logradouro = ""
    bairro = ""
    cidade = ""
    uf = ""

    # 1. Consulta ViaCEP
    try:
        resp = http_requests.get(f"https://viacep.com.br/ws/{cep_limpo}/json/", timeout=5)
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

    # 2. Fallback BrasilAPI caso ViaCEP esteja indisponível
    if not cidade:
        try:
            resp_br = http_requests.get(f"https://brasilapi.com.br/api/cep/v2/{cep_limpo}", timeout=5)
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

    return jsonify({
        "cep": cep_formatado,
        "logradouro": logradouro,
        "bairro": bairro or "Centro",
        "cidade": cidade,
        "uf": uf,
        "zona": zona,
    }), 200


@app.route("/api/unidades", methods=["POST"])
def cadastrar_unidade_sp():
    dados = request.get_json(silent=True) or {}
    usuario_id = dados.get("usuario_id")
    cep = (dados.get("cep") or "").strip()
    logradouro = (dados.get("logradouro") or "").strip()
    bairro = (dados.get("bairro") or "").strip()
    zona = (dados.get("zona") or "").strip()
    nivel_percentual = int(dados.get("nivel_percentual", 100))

    if not cep or not bairro or zona not in ZONAS_SP_VALIDAS:
        return jsonify({"erro": "Dados incompletos ou zona de São Paulo inválida."}), 400

    agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    status = "SEM_AGUA" if nivel_percentual <= 10 else "NORMAL"

    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute(
        """
        INSERT INTO unidades_sp (usuario_id, cep, logradouro, bairro, zona, nivel_percentual, status, atualizado_em)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (usuario_id, cep, logradouro, bairro, zona, nivel_percentual, status, agora),
    )
    unidade_id = cursor.lastrowid
    conn.commit()
    conn.close()

    return jsonify({
        "mensagem": f"Unidade em {bairro} ({zona}) adicionada ao mapa 3D!",
        "unidade": {
            "id": unidade_id,
            "cep": cep,
            "logradouro": logradouro,
            "bairro": bairro,
            "zona": zona,
            "nivel_percentual": nivel_percentual,
            "status": status,
        },
    }), 201


@app.route("/api/unidades/<int:unidade_id>/status", methods=["PATCH"])
def alternar_status_unidade_sp(unidade_id):
    dados = request.get_json(silent=True) or {}
    sem_agua = bool(dados.get("sem_agua"))
    novo_status = "SEM_AGUA" if sem_agua else "NORMAL"
    novo_nivel = 0 if sem_agua else 95
    agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute(
        """
        UPDATE unidades_sp
        SET status = ?, nivel_percentual = ?, atualizado_em = ?
        WHERE id = ?
        """,
        (novo_status, novo_nivel, agora, unidade_id),
    )
    alterados = cursor.rowcount
    conn.commit()
    conn.close()

    if alterados == 0:
        return jsonify({"erro": "Unidade não encontrada."}), 404

    return jsonify({
        "id": unidade_id,
        "status": novo_status,
        "nivel_percentual": novo_nivel,
    }), 200


@app.route("/api/public/mananciais", methods=["GET", "POST"])
def api_publica_mananciais():
    if request.method == "POST":
        dados = request.get_json(silent=True) or {}
        sistemas = dados.get("sistemas") or []
        data_ref = dados.get("data_referencia") or datetime.now().strftime("%Y-%m-%d")
        if not sistemas:
            return jsonify({"erro": "Envie uma lista 'sistemas' válida."}), 400
        _salvar_cache_mananciais_db(data_ref, sistemas)
        _cache_mananciais["payload"] = None
        return jsonify({"mensagem": "Boletim dos mananciais salvo!", "total": len(sistemas)}), 201

    forcar = request.args.get("refresh") == "1"
    dados = obter_mananciais_rmsp(forcar_atualizacao=forcar)
    status_code = 200 if dados["sistemas"] else 503
    return jsonify(dados), status_code


@app.route("/api/public/abastecimento", methods=["GET"])
def api_publica_abastecimento():
    filtro_zona = (request.args.get("zona") or "").strip()
    forcar_sabesp = request.args.get("refresh") == "1"

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        """
        SELECT id, cep, logradouro, bairro, zona, nivel_percentual, status, atualizado_em
        FROM unidades_sp
        ORDER BY id ASC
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
            agrupado[z].append({
                "id": r["id"],
                "cep": r["cep"],
                "logradouro": r["logradouro"] or "",
                "bairro": r["bairro"],
                "zona": z,
                "nivel_percentual": r["nivel_percentual"],
                "status": r["status"],
                "atualizado_em": r["atualizado_em"],
            })

    regioes = []
    alertas = []

    for zona in zonas_alvo:
        unidades = agrupado[zona]
        sem_agua_list = [u for u in unidades if u["status"] == "SEM_AGUA"]
        casas_sem_agua = len(sem_agua_list)
        bairros_afetados = sorted(list({u["bairro"] for u in sem_agua_list}))
        status_zona = "ALERTA_DISTRIBUICAO" if casas_sem_agua > 0 else "NORMAL"

        regioes.append({
            "zona": zona,
            "status": status_zona,
            "total_casas_monitoradas": len(unidades),
            "casas_sem_agua": casas_sem_agua,
            "bairros_afetados": bairros_afetados,
            "unidades": unidades,
        })

        if casas_sem_agua > 0:
            alertas.append({
                "zona": zona,
                "bairros": bairros_afetados,
                "casas_afetadas": casas_sem_agua,
                "mensagem": f"{zona} ({', '.join(bairros_afetados)}): {casas_sem_agua} unidade(s) sem água",
            })

    sabesp = obter_mananciais_rmsp(forcar_atualizacao=forcar_sabesp)

    return jsonify({
        "fonte": "HydroMonitor SP — API Pública de Monitoramento Hídrico",
        "municipio": "São Paulo - SP",
        "atualizado_em": datetime.now().isoformat(timespec="seconds"),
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


if __name__ == "__main__":
    iniciar_mqtt()
    port = int(os.environ.get("FLASK_PORT", 5000))
    debug = os.environ.get("FLASK_DEBUG", "True").lower() == "true"
    app.run(host="0.0.0.0", port=port, debug=debug)