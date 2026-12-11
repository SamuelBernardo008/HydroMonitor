"""Configurações existentes, centralizadas sem alterar os valores."""
import os
from dotenv import load_dotenv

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
# CONFIGURAÇÕES MQTT (EMQX)
# ==========================================
MQTT_BROKER = "broker.emqx.io"
MQTT_PORT = 1883
TOPICO_TELEMETRIA_WILDCARD = "hydromonitor/+/dados"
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

SECRET_KEY = os.environ.get("SECRET_KEY", "hydrosaver-chave-secreta-2026")
