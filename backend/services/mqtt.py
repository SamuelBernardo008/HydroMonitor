"""Cliente MQTT e estado compartilhado da conexão, telemetria e confirmação ACK."""
import json
import os
import ssl
import sys
import threading
import time
import uuid

import paho.mqtt.client as mqtt

from config import (
    MQTT_BROKER,
    MQTT_PORT,
    MQTT_TOPIC_PREFIX,
    TOPICO_TELEMETRIA_WILDCARD,
    TOPICO_ACK_WILDCARD,
    MQTT_TELEMETRIA_TIMEOUT_S,
    COMANDO_ACK_TIMEOUT_S,
)
from database import (
    salvar_leitura_no_banco,
    sincronizar_unidade_mapa,
    registrar_ack_comando,
)


def _log_mqtt(mensagem: str):
    print(mensagem, file=sys.stderr, flush=True)


def on_connect(client, userdata, flags, reason_code, properties=None):
    _log_mqtt(f"[MQTT] Conectado ao broker {MQTT_BROKER} (código: {reason_code})")
    client.subscribe(TOPICO_TELEMETRIA_WILDCARD)
    client.subscribe(TOPICO_ACK_WILDCARD, qos=1)


def on_disconnect(client, userdata, disconnect_flags=None, reason_code=None, properties=None):
    _log_mqtt(f"[MQTT] Desconectado do broker {MQTT_BROKER} (código: {reason_code})")
    ultimo_ping_mqtt_por_device.clear()


def on_message(client, userdata, msg):
    try:
        partes = msg.topic.split("/")
        if len(partes) != 3 or partes[0] != MQTT_TOPIC_PREFIX:
            return

        device_id = partes[1].strip().upper()
        canal = partes[2]
        payload_str = msg.payload.decode("utf-8")

        if canal == "ack":
            _processar_mensagem_ack(device_id, payload_str)
            return

        if canal != "dados":
            return

        dados = json.loads(payload_str)

        ultimo_ping_mqtt_por_device[device_id] = time.time()

        salvar_leitura_no_banco(device_id, dados)
        sincronizar_unidade_mapa(device_id, dados)
    except Exception as e:
        _log_mqtt(f"[MQTT] Erro ao processar mensagem ({msg.topic}): {e}")


# Instanciado já no import para que routes.py nunca receba None
_client_id_servidor = f"hydromonitor-srv-{uuid.uuid4().hex[:8]}"
mqtt_client_global = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=_client_id_servidor)
mqtt_client_global.on_connect = on_connect
mqtt_client_global.on_disconnect = on_disconnect
mqtt_client_global.on_message = on_message
mqtt_client_global.reconnect_delay_set(min_delay=1, max_delay=15)

_usuario_mqtt = os.getenv("MQTT_USERNAME") or os.getenv("MQTT_USER")
_senha_mqtt = os.getenv("MQTT_PASSWORD") or os.getenv("MQTT_PASS")
if _usuario_mqtt:
    mqtt_client_global.username_pw_set(_usuario_mqtt, _senha_mqtt)

ultimo_ping_mqtt_por_device: dict[str, float] = {}
_mqtt_iniciado = False
_tls_configurado = False

_ack_lock = threading.Lock()
_ack_eventos: dict[str, threading.Event] = {}
_ack_resultados: dict[str, str] = {}


def preparar_espera_ack(comando_id: str) -> threading.Event:
    """Registra o evento de espera antes de publicar o comando no broker."""
    cid = comando_id.strip().lower()
    evento = threading.Event()
    with _ack_lock:
        _ack_eventos[cid] = evento
        _ack_resultados.pop(cid, None)
    return evento


def aguardar_ack_comando(comando_id: str, timeout_s: float = COMANDO_ACK_TIMEOUT_S) -> str | None:
    """Aguarda a resposta `executado` ou `recusado` do ESP32 até o limite de tempo."""
    cid = comando_id.strip().lower()
    with _ack_lock:
        evento = _ack_eventos.get(cid)
    if evento is None:
        return None

    evento.wait(timeout=timeout_s)
    with _ack_lock:
        _ack_eventos.pop(cid, None)
        return _ack_resultados.pop(cid, None)


def _notificar_ack_recebido(comando_id: str, resultado: str):
    cid = comando_id.strip().lower()
    with _ack_lock:
        evento = _ack_eventos.get(cid)
        if evento is not None:
            _ack_resultados[cid] = resultado
            evento.set()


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


def _processar_mensagem_ack(device_id: str, payload_str: str):
    partes_ack = payload_str.strip().split("|", 1)
    if len(partes_ack) != 2:
        return

    comando_id = partes_ack[0].strip().lower()
    resultado = partes_ack[1].strip().lower()
    if len(comando_id) != 32 or resultado not in {"executado", "recusado"}:
        return

    registrar_ack_comando(device_id, comando_id, resultado)
    _notificar_ack_recebido(comando_id, resultado)


def loop_mqtt_worker():
    global _tls_configurado
    porta_padrao = int(MQTT_PORT)
    portas_tentativa = [porta_padrao, 8883] if porta_padrao == 1883 else [porta_padrao]
    indice = 0

    while True:
        porta = portas_tentativa[indice % len(portas_tentativa)]
        indice += 1
        try:
            if porta == 8883 and not _tls_configurado:
                mqtt_client_global.tls_set(cert_reqs=ssl.CERT_REQUIRED)
                _tls_configurado = True

            _log_mqtt(f"[MQTT] Conectando em {MQTT_BROKER}:{porta} (client_id={_client_id_servidor})...")
            mqtt_client_global.connect(MQTT_BROKER, porta, 60)
            mqtt_client_global.loop_forever()
        except Exception as e:
            _log_mqtt(f"[MQTT] Falha em {MQTT_BROKER}:{porta} -> {e}. Tentando novamente em 3s...")
            time.sleep(3)


def iniciar_mqtt(app):
    global _mqtt_iniciado
    if _mqtt_iniciado:
        return
    if os.environ.get("WERKZEUG_RUN_MAIN") == "true" or not app.debug:
        _mqtt_iniciado = True
        thread = threading.Thread(target=loop_mqtt_worker, daemon=True)
        thread.start()