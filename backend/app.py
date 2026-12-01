import json
import os
import random
import secrets
import smtplib
import sqlite3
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
TOPICO_TELEMETRIA = "tcc_reservatorio_mokxi/tanque1/telemetria"
TOPICO_COMANDOS = "tcc_reservatorio_mokxi/tanque1/comandos"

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


mqtt_client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
mqtt_client.on_connect = on_connect
mqtt_client.on_message = on_message


def iniciar_mqtt():
    # Evita conectar duas vezes quando o reloader do Flask (debug=True) reinicia o processo
    if os.environ.get("WERKZEUG_RUN_MAIN") == "true" or not app.debug:
        try:
            mqtt_client.connect(MQTT_BROKER, MQTT_PORT, 60)
            mqtt_client.loop_start()
        except Exception as e:
            print(f"[MQTT] Falha na conexão inicial com o broker: {e}")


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
# ROTAS DE TELEMETRIA, HISTÓRICO E COMANDOS
# ==========================================

@app.route("/api/telemetria", methods=["POST"])
def receber_telemetria():
    dados = request.get_json() or {}
    salvar_leitura_no_banco(dados)

    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    pendentes = cursor.execute(
        "SELECT id, comando FROM comandos WHERE executado = 0 ORDER BY id ASC"
    ).fetchall()
    lista_comandos = [row[1] for row in pendentes]

    if pendentes:
        ids = [row[0] for row in pendentes]
        placeholders = ",".join("?" for _ in ids)
        cursor.execute(f"UPDATE comandos SET executado = 1 WHERE id IN ({placeholders})", ids)

    conn.commit()
    conn.close()

    return jsonify({"status": "ok", "comandos": lista_comandos})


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

    # Traduz para a letra que o ESP32 espera ('M' ou 'S') e publica direto no Mosquitto
    letra_comando = "M" if comando == "MUTE" else "S"
    mqtt_client.publish(TOPICO_COMANDOS, letra_comando)

    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("INSERT INTO comandos (comando, executado) VALUES (?, 1)", (comando,))
    conn.commit()
    conn.close()

    return jsonify({"status": "ok", "comando": comando}), 201


if __name__ == "__main__":
    iniciar_mqtt()
    port = int(os.environ.get("FLASK_PORT", 5000))
    debug = os.environ.get("FLASK_DEBUG", "True").lower() == "true"
    app.run(host="0.0.0.0", port=port, debug=debug)