"""Configurações compartilhadas do HydroMonitor."""
import os
from dotenv import load_dotenv

load_dotenv()

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")
os.makedirs(DATA_DIR, exist_ok=True)
DB_FILE = os.path.join(DATA_DIR, "hydrosaver.db")

# Banco em nuvem (PostgreSQL no Neon/Supabase). Se vazio, usa SQLite local.
_raw_db_url = os.environ.get("DATABASE_URL", "").strip()
if _raw_db_url.startswith("postgres://"):
    _raw_db_url = "postgresql://" + _raw_db_url[len("postgres://"):]
DATABASE_URL = _raw_db_url

GITHUB_CLIENT_ID = os.environ.get("GITHUB_CLIENT_ID", "")
GITHUB_CLIENT_SECRET = os.environ.get("GITHUB_CLIENT_SECRET", "")

SMTP_SERVER = os.environ.get("SMTP_SERVER", "smtp.gmail.com")
SMTP_PORT = int(os.environ.get("SMTP_PORT", 587))
SMTP_EMAIL = os.environ.get("SMTP_EMAIL", "")
SMTP_PASSWORD = os.environ.get("SMTP_PASSWORD", "")

# ==========================================
# CONFIGURAÇÕES MQTT (EMQX)
# ==========================================
MQTT_BROKER = os.environ.get("MQTT_BROKER", "broker.emqx.io")
MQTT_PORT = int(os.environ.get("MQTT_PORT", 1883))
MQTT_TOPIC_PREFIX = "hydromonitor"
TOPICO_TELEMETRIA_WILDCARD = f"{MQTT_TOPIC_PREFIX}/+/dados"
TOPICO_ACK_WILDCARD = f"{MQTT_TOPIC_PREFIX}/+/ack"
MQTT_TELEMETRIA_TIMEOUT_S = 30.0
COMANDO_ACK_TIMEOUT_S = 10.0

# Parâmetros físicos do reservatório HydroSaver
DISTANCIA_CHEIO_CM = 4.0
PROFUNDIDADE_PADRAO_CM = 28.0
PROFUNDIDADE_MIN_CM = 10
PROFUNDIDADE_MAX_CM = 380
LIMIAR_TAMPA_LUZ = 200

# Limiares para registrar apenas mudanças relevantes/bruscas no banco
LIMIAR_MUDANCA_DISTANCIA_CM = 1.5
LIMIAR_MUDANCA_LUZ = 50

# Quantidade mínima de HydroSavers críticos para ativar alerta regional no mapa
LIMIAR_ALERTA_ZONA_DISPOSITIVOS = int(os.environ.get("LIMIAR_ALERTA_ZONA_DISPOSITIVOS", 5))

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

FLASK_HOST = os.environ.get("FLASK_HOST", "0.0.0.0")
FLASK_PORT = int(os.environ.get("FLASK_PORT", 5000))
FLASK_DEBUG = os.environ.get("FLASK_DEBUG", "True").lower() == "true"

SECRET_KEY = os.environ.get("SECRET_KEY", "hydrosaver-chave-secreta-2026")