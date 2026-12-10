import asyncio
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
import websockets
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
TOPICO_TELEMETRIA_WILDCARD = "hydrosaver/+/dados"
MQTT_TELEMETRIA_TIMEOUT_S = 20.0

# Parâmetros físicos do reservatório HydroSaver
DISTANCIA_CHEIO_CM = 4.0
PROFUNDIDADE_PADRAO_CM = 28.0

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
            device_id TEXT DEFAULT 'HS-001',
            timestamp TEXT,
            distancia_cm REAL,
            luz INTEGER,
            nivel INTEGER,
            alarme_silenciado BOOLEAN,
            modo_manual BOOLEAN,
            servo_angulo INTEGER
        )
    """)

    colunas_leituras = [
        row[1] for row in cursor.execute("PRAGMA table_info(leituras)").fetchall()
    ]
    if "device_id" not in colunas_leituras:
        cursor.execute("ALTER TABLE leituras ADD COLUMN device_id TEXT DEFAULT 'HS-001'")

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS dispositivos_fabrica (
            device_id TEXT PRIMARY KEY,
            modelo TEXT NOT NULL,
            lote TEXT NOT NULL,
            fabricado_em TEXT
        )
    """)

    agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    lote_fabrica = [
        ("HS-001", "HydroSaver v1 (Protótipo Físico)", "LOTE-2026-01", agora),
    ] + [
        (f"HS-{i:03d}", "HydroSaver v1 (Simulação Wokwi)", "LOTE-2026-02", agora)
        for i in range(2, 11)
    ]
    cursor.executemany(
        """
        INSERT OR IGNORE INTO dispositivos_fabrica (device_id, modelo, lote, fabricado_em)
        VALUES (?, ?, ?, ?)
        """,
        lote_fabrica,
    )

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS dispositivos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            usuario_id INTEGER NOT NULL,
            device_id TEXT NOT NULL,
            apelido TEXT NOT NULL,
            profundidade_cm REAL DEFAULT 28.0,
            conectado BOOLEAN DEFAULT 1,
            criado_em TEXT,
            UNIQUE(usuario_id, device_id)
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS comandos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            device_id TEXT,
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
            foto_url TEXT,
            criado_em TEXT
        )
    """)

    colunas_usuarios = [
        row[1] for row in cursor.execute("PRAGMA table_info(usuarios)").fetchall()
    ]
    if "foto_url" not in colunas_usuarios:
        cursor.execute("ALTER TABLE usuarios ADD COLUMN foto_url TEXT")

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
            device_id TEXT,
            tipo_imovel TEXT DEFAULT 'Residencial',
            cep TEXT NOT NULL,
            logradouro TEXT,
            bairro TEXT NOT NULL,
            zona TEXT NOT NULL,
            nivel_percentual INTEGER,
            status TEXT DEFAULT 'AGUARDANDO_DADOS',
            atualizado_em TEXT
        )
    """)

    colunas_unidades = [
        row[1] for row in cursor.execute("PRAGMA table_info(unidades_sp)").fetchall()
    ]
    if "device_id" not in colunas_unidades:
        cursor.execute("ALTER TABLE unidades_sp ADD COLUMN device_id TEXT")
    if "tipo_imovel" not in colunas_unidades:
        cursor.execute("ALTER TABLE unidades_sp ADD COLUMN tipo_imovel TEXT DEFAULT 'Residencial'")

    # Remove o índice único 1:1 da tabela dispositivos para restaurar o modelo 1:N entre contas
    cursor.execute("DROP INDEX IF EXISTS idx_dispositivos_device_unico")

    # Normaliza device_id em caixa alta e sem espaços nas duas tabelas
    cursor.execute("UPDATE dispositivos SET device_id = UPPER(TRIM(device_id))")
    cursor.execute(
        "UPDATE unidades_sp SET device_id = UPPER(TRIM(device_id)) WHERE device_id IS NOT NULL"
    )

    # Remove vínculos órfãos de usuários inexistentes
    cursor.execute(
        "DELETE FROM dispositivos WHERE usuario_id NOT IN (SELECT id FROM usuarios)"
    )

    # Garante apenas 1 vínculo por (usuario_id, device_id) em dispositivos (1:N)
    cursor.execute("""
        DELETE FROM dispositivos
        WHERE id NOT IN (
            SELECT MIN(id)
            FROM dispositivos
            GROUP BY usuario_id, UPPER(device_id)
        )
    """)

    cursor.execute("""
        DELETE FROM unidades_sp
        WHERE usuario_id IS NULL
           OR device_id IS NULL
           OR TRIM(device_id) = ''
           OR cep IS NULL
           OR TRIM(cep) = ''
           OR NOT EXISTS (
               SELECT 1 FROM dispositivos d
               WHERE d.usuario_id = unidades_sp.usuario_id
                 AND UPPER(d.device_id) = UPPER(unidades_sp.device_id)
                 AND d.conectado = 1
           )
    """)

    cursor.execute("""
        DELETE FROM unidades_sp
        WHERE id NOT IN (
            SELECT MIN(id)
            FROM unidades_sp
            GROUP BY UPPER(device_id)
        )
    """)

    # No mapa (unidades_sp), cada dispositivo físico ocupa apenas 1 endereço/CEP por vez
    cursor.execute("""
        CREATE UNIQUE INDEX IF NOT EXISTS idx_unidades_sp_device_unico
        ON unidades_sp (UPPER(device_id))
    """)

    cursor.execute("""
        UPDATE unidades_sp
        SET nivel_percentual = NULL,
            status = 'AGUARDANDO_DADOS'
        WHERE nivel_percentual = 100
          AND NOT EXISTS (
              SELECT 1 FROM leituras l
              WHERE UPPER(l.device_id) = UPPER(unidades_sp.device_id)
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

    conn.commit()
    conn.close()


init_db()


def verificar_cep_dispositivo_em_outra_conta(cursor, device_id: str, usuario_id: int) -> bool:
    """Retorna True se outra conta ativa já vinculou este device_id a um CEP no mapa."""
    dono_mapa = cursor.execute(
        """
        SELECT m.usuario_id
        FROM unidades_sp m
        INNER JOIN usuarios u ON u.id = m.usuario_id
        WHERE UPPER(m.device_id) = ? AND m.usuario_id != ?
        LIMIT 1
        """,
        (device_id, usuario_id),
    ).fetchone()
    return bool(dono_mapa)


def calcular_percentual_reservatorio(distancia_cm: float, profundidade_cm: float, nivel: int) -> int:
    if nivel == 0 or profundidade_cm <= DISTANCIA_CHEIO_CM:
        return 0
    faixa_util = profundidade_cm - DISTANCIA_CHEIO_CM
    bruto = ((profundidade_cm - distancia_cm) / faixa_util) * 100.0
    return max(0, min(100, round(bruto)))


def houve_mudanca_brusca(ultimo_registro, nova_distancia, nova_luz, novo_nivel, novo_alarme, novo_manual, novo_servo):
    if ultimo_registro is None:
        return True

    ult_dist = float(ultimo_registro["distancia_cm"] or 0)
    ult_luz = int(ultimo_registro["luz"] or 0)
    ult_nivel = int(ultimo_registro["nivel"] or 0)
    ult_alarme = 1 if ultimo_registro["alarme_silenciado"] else 0
    ult_manual = 1 if ultimo_registro["modo_manual"] else 0
    ult_servo = int(ultimo_registro["servo_angulo"] or 0)

    if abs(nova_distancia - ult_dist) >= LIMIAR_MUDANCA_DISTANCIA_CM:
        return True
    if novo_nivel != ult_nivel:
        return True

    tampa_antes = ult_luz > 200
    tampa_agora = nova_luz > 200
    if tampa_antes != tampa_agora or abs(nova_luz - ult_luz) >= LIMIAR_MUDANCA_LUZ:
        return True

    if novo_servo != ult_servo or novo_alarme != ult_alarme or novo_manual != ult_manual:
        return True

    return False


def salvar_leitura_no_banco(device_id, dados):
    if not device_id:
        return False

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()

    dispositivo_ativo = cursor.execute(
        "SELECT id FROM dispositivos WHERE device_id = ? AND conectado = 1 LIMIT 1",
        (device_id,),
    ).fetchone()

    if not dispositivo_ativo:
        conn.close()
        return False

    nova_distancia = float(dados.get("distancia_cm", dados.get("distancia", 0)) or 0)
    nova_luz = int(dados.get("luz", 0) or 0)
    novo_nivel = int(dados.get("nivel", 0) or 0)
    novo_alarme = 1 if dados.get("alarme_silenciado") else 0
    novo_manual = 1 if dados.get("modo_manual") else 0
    novo_servo = int(dados.get("servo_angulo", dados.get("servo", 0)) or 0)

    ultimo_registro = cursor.execute(
        """
        SELECT distancia_cm, luz, nivel, alarme_silenciado, modo_manual, servo_angulo
        FROM leituras
        WHERE device_id = ?
        ORDER BY id DESC
        LIMIT 1
        """,
        (device_id,),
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
        INSERT INTO leituras (device_id, timestamp, distancia_cm, luz, nivel, alarme_silenciado, modo_manual, servo_angulo)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            device_id,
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


def sincronizar_unidade_mapa(device_id: str, dados: dict):
    """Atualiza em tempo real o ponto georreferenciado no mapa de São Paulo via telemetria MQTT."""
    if not device_id:
        return

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()

    unidade = cursor.execute(
        """
        SELECT u.id, u.nivel_percentual, u.status
        FROM unidades_sp u
        INNER JOIN dispositivos d
            ON d.usuario_id = u.usuario_id
           AND UPPER(d.device_id) = UPPER(u.device_id)
           AND d.conectado = 1
        WHERE UPPER(u.device_id) = UPPER(?)
          AND u.cep IS NOT NULL
          AND TRIM(u.cep) != ''
        """,
        (device_id,),
    ).fetchone()

    if not unidade:
        conn.close()
        return

    distancia_cm = float(dados.get("distancia_cm", dados.get("distancia", 0)) or 0)
    nivel = int(dados.get("nivel", 0) or 0)

    profundidade_cm = None
    if dados.get("profundidade_cm") is not None:
        try:
            profundidade_cm = float(dados.get("profundidade_cm"))
        except (TypeError, ValueError):
            profundidade_cm = None

    if profundidade_cm is None or profundidade_cm <= DISTANCIA_CHEIO_CM:
        disp = cursor.execute(
            "SELECT profundidade_cm FROM dispositivos WHERE UPPER(device_id) = UPPER(?) AND conectado = 1 LIMIT 1",
            (device_id,),
        ).fetchone()
        profundidade_cm = (
            float(disp["profundidade_cm"])
            if disp and disp["profundidade_cm"]
            else PROFUNDIDADE_PADRAO_CM
        )

    percentual = calcular_percentual_reservatorio(distancia_cm, profundidade_cm, nivel)
    novo_status = "SEM_AGUA" if (nivel == 3 or (nivel != 0 and percentual <= 15)) else "NORMAL"

    if unidade["nivel_percentual"] != percentual or unidade["status"] != novo_status:
        agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        cursor.execute(
            """
            UPDATE unidades_sp
            SET nivel_percentual = ?, status = ?, atualizado_em = ?
            WHERE UPPER(device_id) = UPPER(?)
            """,
            (percentual, novo_status, agora, device_id),
        )
        conn.commit()

    conn.close()


# ==========================================
# CLIENTE MQTT E SERVIDOR WEBSOCKET LOCAL
# ==========================================
mqtt_client_global = None
ultimo_ping_mqtt_por_device: dict[str, float] = {}

WS_PORT = int(os.environ.get("WS_PORT", 8085))
ws_clientes = set()
ws_loop = None


def obter_status_mqtt_dispositivo(device_id: str) -> bool:
    """Retorna True somente se o broker MQTT está conectado e houve telemetria recente."""
    if not device_id:
        return False
    if mqtt_client_global is None or not mqtt_client_global.is_connected():
        return False
    ultimo_ping = ultimo_ping_mqtt_por_device.get(device_id.strip().upper())
    if ultimo_ping is None:
        return False
    return (time.time() - ultimo_ping) <= MQTT_TELEMETRIA_TIMEOUT_S


def transmitir_telemetria_ws(device_id, topico, dados):
    if ws_loop is None or not ws_clientes:
        return

    pacote = json.dumps(
        {
            "type": "telemetria",
            "device_id": device_id,
            "topic": topico,
            "dados": dados,
        },
        ensure_ascii=False,
    )

    for ws in list(ws_clientes):
        asyncio.run_coroutine_threadsafe(ws.send(pacote), ws_loop)


def transmitir_status_mqtt_ws(conectado: bool):
    if ws_loop is None or not ws_clientes:
        return

    pacote = json.dumps(
        {"type": "mqtt_status", "conectado": bool(conectado)},
        ensure_ascii=False,
    )

    for ws in list(ws_clientes):
        asyncio.run_coroutine_threadsafe(ws.send(pacote), ws_loop)


async def _ws_handler(websocket):
    ws_clientes.add(websocket)
    print(f"[WS] Dashboard conectado ({len(ws_clientes)} ativo(s))")
    try:
        mqtt_ok = bool(mqtt_client_global and mqtt_client_global.is_connected())
        await websocket.send(
            json.dumps({"type": "mqtt_status", "conectado": mqtt_ok}, ensure_ascii=False)
        )

        async for mensagem in websocket:
            try:
                pacote = json.loads(mensagem)
                comando = (pacote.get("comando") or pacote.get("payload") or "").strip().upper()
                device_id = (pacote.get("device_id") or "").strip().upper()
                topico = (pacote.get("topic") or "").strip()

                if not device_id and topico.startswith("hydrosaver/"):
                    partes = topico.split("/")
                    if len(partes) >= 2:
                        device_id = partes[1].strip().upper()

                if not device_id:
                    device_id = "HS-001"

                comando_valido = comando in {"MUTE", "SERVO"} or comando.startswith("PROFUNDIDADE:")
                if comando_valido and mqtt_client_global and mqtt_client_global.is_connected():
                    topico_destino = topico or f"hydrosaver/{device_id}/comandos"
                    mqtt_client_global.publish(topico_destino, payload=comando, qos=1)

                    if comando in {"MUTE", "SERVO"}:
                        conn = sqlite3.connect(DB_FILE)
                        cursor = conn.cursor()
                        cursor.execute(
                            "INSERT INTO comandos (device_id, comando, executado) VALUES (?, ?, 1)",
                            (device_id, comando),
                        )
                        conn.commit()
                        conn.close()
                    print(f"[WS -> MQTT] Comando {comando} enviado para {device_id}")
            except Exception as err:
                print(f"[WS] Erro ao processar comando do dashboard: {err}")
    except websockets.exceptions.ConnectionClosed:
        pass
    finally:
        ws_clientes.discard(websocket)
        print(f"[WS] Dashboard desconectado ({len(ws_clientes)} ativo(s))")


def _loop_ws_worker():
    global ws_loop

    async def main():
        global ws_loop
        ws_loop = asyncio.get_running_loop()
        async with websockets.serve(_ws_handler, "0.0.0.0", WS_PORT):
            print(f"[WS] Servidor WebSocket ativo em ws://localhost:{WS_PORT}")
            await asyncio.Future()

    asyncio.run(main())


def iniciar_ws():
    if os.environ.get("WERKZEUG_RUN_MAIN") == "true" or not app.debug:
        thread = threading.Thread(target=_loop_ws_worker, daemon=True)
        thread.start()


def on_connect(client, userdata, flags, reason_code, properties=None):
    print(f"[MQTT] Conectado ao broker {MQTT_BROKER} (código: {reason_code})")
    client.subscribe(TOPICO_TELEMETRIA_WILDCARD)
    transmitir_status_mqtt_ws(True)


def on_disconnect(client, userdata, disconnect_flags=None, reason_code=None, properties=None):
    print(f"[MQTT] Desconectado do broker {MQTT_BROKER} (código: {reason_code})")
    ultimo_ping_mqtt_por_device.clear()
    transmitir_status_mqtt_ws(False)


def on_message(client, userdata, msg):
    try:
        partes = msg.topic.split("/")
        if len(partes) != 3 or partes[0] != "hydrosaver" or partes[2] != "dados":
            return

        device_id = partes[1].strip().upper()
        payload_str = msg.payload.decode("utf-8")
        dados = json.loads(payload_str)

        ultimo_ping_mqtt_por_device[device_id] = time.time()

        transmitir_telemetria_ws(device_id, msg.topic, dados)
        salvar_leitura_no_banco(device_id, dados)
        sincronizar_unidade_mapa(device_id, dados)
    except Exception as e:
        print(f"[MQTT] Erro ao processar telemetria: {e}")


def loop_mqtt_worker():
    global mqtt_client_global
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
    client.on_connect = on_connect
    client.on_disconnect = on_disconnect
    client.on_message = on_message
    client.reconnect_delay_set(min_delay=1, max_delay=15)
    mqtt_client_global = client
    try:
        client.connect(MQTT_BROKER, MQTT_PORT, 60)
        client.loop_forever()
    except Exception as e:
        print(f"[MQTT] Erro na thread de conexão MQTT: {e}")


def iniciar_mqtt():
    if os.environ.get("WERKZEUG_RUN_MAIN") == "true" or not app.debug:
        thread = threading.Thread(target=loop_mqtt_worker, daemon=True)
        thread.start()


def autenticar_ou_criar_usuario_social(nome, email, foto_url=None):
    email = email.strip().lower()
    nome = (nome or email.split("@")[0]).strip()
    foto_inicial = (foto_url or "").strip() or None
    agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()

    usuario = cursor.execute(
        "SELECT id, nome, email, foto_url FROM usuarios WHERE email = ?",
        (email,),
    ).fetchone()

    if not usuario:
        senha_aleatoria_hash = generate_password_hash(secrets.token_hex(32))
        cursor.execute(
            "INSERT INTO usuarios (nome, email, senha_hash, foto_url, criado_em) VALUES (?, ?, ?, ?, ?)",
            (nome, email, senha_aleatoria_hash, foto_inicial, agora),
        )
        conn.commit()
        user_id = cursor.lastrowid
        foto_salva = foto_inicial
    else:
        user_id = usuario["id"]
        nome = usuario["nome"]
        foto_salva = usuario["foto_url"]

    conn.close()

    token = serializer.dumps({"user_id": user_id, "email": email})
    return {
        "token": token,
        "usuario": {
            "id": user_id,
            "nome": nome,
            "email": email,
            "foto_url": foto_salva,
        },
    }


def enviar_email_codigo(destinatario, nome, codigo):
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
# ROTAS DE DISPOSITIVOS (FÁBRICA + CONTA 1:N)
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


@app.route("/api/dispositivos-fabrica", methods=["GET"])
def listar_dispositivos_fabrica():
    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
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


@app.route("/api/dispositivos", methods=["GET"])
def listar_dispositivos():
    usuario_id = request.args.get("usuario_id", type=int)
    if not usuario_id:
        return jsonify({"dispositivos": []}), 200

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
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


@app.route("/api/dispositivos", methods=["POST"])
def cadastrar_dispositivo():
    dados = request.get_json(silent=True) or {}
    usuario_id = dados.get("usuario_id")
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

    if not usuario_id or not device_id:
        return jsonify({"erro": "Informe o ID do dispositivo."}), 400

    if profundidade_cm < 10.0 or profundidade_cm > 380.0:
        profundidade_cm = PROFUNDIDADE_PADRAO_CM

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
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

    # Reaproveita profundidade já calibrada para este dispositivo físico, se o usuário não informou outra
    if profundidade_informada is None:
        existente = cursor.execute(
            "SELECT profundidade_cm FROM dispositivos WHERE UPPER(device_id) = ? LIMIT 1",
            (device_id,),
        ).fetchone()
        if existente and existente["profundidade_cm"]:
            profundidade_cm = float(existente["profundidade_cm"])

    # Desativa apenas outros dispositivos da MESMA conta (1:N preservado entre contas)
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


@app.route("/api/dispositivos/<path:device_id>/conexao", methods=["PATCH"])
def alternar_conexao_dispositivo(device_id):
    dados = request.get_json(silent=True) or {}
    usuario_id = dados.get("usuario_id")
    conectado = bool(dados.get("conectado"))
    device_id = device_id.strip().upper()

    if not usuario_id:
        return jsonify({"erro": "usuario_id é obrigatório."}), 400

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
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


@app.route("/api/dispositivos/<path:device_id>/profundidade", methods=["PATCH"])
def atualizar_profundidade_dispositivo(device_id):
    dados = request.get_json(silent=True) or {}
    usuario_id = dados.get("usuario_id")
    device_id = device_id.strip().upper()

    try:
        profundidade_cm = float(dados.get("profundidade_cm"))
    except (TypeError, ValueError):
        return jsonify({"erro": "Profundidade inválida."}), 400

    if not usuario_id or profundidade_cm < 10.0 or profundidade_cm > 380.0:
        return jsonify({"erro": "Dados inválidos (profundidade entre 10 e 380 cm)."}), 400

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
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


@app.route("/api/dispositivos/<path:device_id>", methods=["DELETE"])
def excluir_dispositivo(device_id):
    usuario_id = request.args.get("usuario_id", type=int)
    device_id = device_id.strip().upper()

    if not usuario_id:
        return jsonify({"erro": "usuario_id é obrigatório."}), 400

    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute(
        "DELETE FROM dispositivos WHERE usuario_id = ? AND UPPER(device_id) = ?",
        (usuario_id, device_id),
    )
    removidos = cursor.rowcount

    # Remove do mapa apenas se pertencer à mesma conta que está excluindo o aparelho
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
                _cache_sistemas_catalogo["expira_em"] = agora_ts + 86400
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
                _cache_mananciais["expira_em"] = agora_ts + 1800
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
# ROTAS DE AUTENTICAÇÃO, PERFIL, OAUTH E RECUPERAÇÃO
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


@app.route("/api/usuarios/<int:usuario_id>", methods=["GET"])
def obter_perfil_usuario(usuario_id):
    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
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


@app.route("/api/usuarios/<int:usuario_id>/perfil", methods=["PATCH"])
def atualizar_perfil_usuario(usuario_id):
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

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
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
        foto = google_info.get("picture")

        if not email:
            return jsonify({"erro": "E-mail não retornado pela conta Google."}), 400

        resultado = autenticar_ou_criar_usuario_social(nome, email, foto)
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
# ROTAS DE HISTÓRICO E COMANDOS
# ==========================================

@app.route("/api/historico", methods=["GET"])
def get_historico():
    device_id = (request.args.get("device_id") or "").strip().upper()
    if not device_id:
        return jsonify({"atual": None, "historico": []}), 200

    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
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
        historico.append({
            "id": r[0],
            "timestamp": r[1],
            "distancia_cm": r[2],
            "luz": r[3],
            "nivel": r[4],
            "alarme_silenciado": bool(r[5]),
            "modo_manual": bool(r[6]),
            "servo_angulo": r[7],
        })

    atual = historico[-1] if historico else None
    return jsonify({"atual": atual, "historico": historico})


@app.route("/api/comandos", methods=["POST"])
def enviar_comando():
    dados = request.get_json() or {}
    comando = (dados.get("comando") or "").strip().upper()
    device_id = (dados.get("device_id") or "HS-001").strip().upper()

    if comando not in {"MUTE", "SERVO"}:
        return jsonify({"erro": "Comando inválido"}), 400

    if mqtt_client_global is None or not mqtt_client_global.is_connected():
        return jsonify({"erro": "Cliente MQTT do servidor ainda está conectando ao broker."}), 503

    topico_destino = f"hydrosaver/{device_id}/comandos"
    info = mqtt_client_global.publish(topico_destino, payload=comando, qos=1)
    if info.rc != mqtt.MQTT_ERR_SUCCESS:
        return jsonify({"erro": f"Falha ao publicar comando MQTT (rc={info.rc})"}), 502

    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute(
        "INSERT INTO comandos (device_id, comando, executado) VALUES (?, ?, 1)",
        (device_id, comando),
    )
    conn.commit()
    conn.close()

    return jsonify({"status": "ok", "device_id": device_id, "comando": comando}), 201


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
    device_id = (dados.get("device_id") or "").strip().upper()
    tipo_imovel = (dados.get("tipo_imovel") or "Residencial").strip()
    cep = (dados.get("cep") or "").strip()
    logradouro = (dados.get("logradouro") or "").strip()
    bairro = (dados.get("bairro") or "").strip()
    zona = (dados.get("zona") or "").strip()

    if not usuario_id:
        return jsonify({"erro": "Faça login para vincular um dispositivo ao mapa."}), 401

    cep_digitos = re.sub(r"\D", "", cep)
    if not device_id or len(cep_digitos) != 8 or not bairro or zona not in ZONAS_SP_VALIDAS:
        return jsonify({"erro": "Selecione um dispositivo conectado e um CEP válido de São Paulo."}), 400

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()

    # No mapa 3D, cada aparelho físico pode ter apenas 1 localização (CEP) cadastrada por vez
    if verificar_cep_dispositivo_em_outra_conta(cursor, device_id, usuario_id):
        conn.close()
        return jsonify({
            "erro": f"O dispositivo '{device_id}' já está vinculado a um CEP por outra conta no mapa."
        }), 409

    dispositivo_conectado = cursor.execute(
        """
        SELECT profundidade_cm
        FROM dispositivos
        WHERE usuario_id = ?
          AND UPPER(device_id) = ?
          AND conectado = 1
        LIMIT 1
        """,
        (usuario_id, device_id),
    ).fetchone()

    if not dispositivo_conectado:
        conn.close()
        return jsonify({
            "erro": f"O dispositivo '{device_id}' não está conectado na sua conta. Conecte-o no painel principal antes de vincular um CEP."
        }), 403

    # Atualiza apenas o registro do PRÓPRIO dono, nunca apagando vínculos de terceiros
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
            float(dispositivo_conectado["profundidade_cm"])
            if dispositivo_conectado["profundidade_cm"]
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
    except sqlite3.IntegrityError:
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


@app.route("/api/unidades/<int:unidade_id>", methods=["DELETE"])
def excluir_unidade_sp(unidade_id):
    dados = request.get_json(silent=True) or {}
    usuario_id = request.args.get("usuario_id", type=int) or dados.get("usuario_id")

    if not usuario_id:
        return jsonify({"erro": "Identificação da conta obrigatória para excluir."}), 401

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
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
    usuario_solicitante = request.args.get("usuario_id", type=int)

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row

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
           AND d.conectado = 1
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
                usuario_solicitante is not None
                and r["usuario_id"] is not None
                and int(r["usuario_id"]) == int(usuario_solicitante)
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
    broker_conectado = bool(mqtt_client_global and mqtt_client_global.is_connected())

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


if __name__ == "__main__":
    iniciar_mqtt()
    iniciar_ws()
    port = int(os.environ.get("FLASK_PORT", 5000))
    debug = os.environ.get("FLASK_DEBUG", "True").lower() == "true"
    app.run(host="0.0.0.0", port=port, debug=debug)