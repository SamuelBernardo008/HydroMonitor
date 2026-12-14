"""Cliente MQTT e estado compartilhado da conexão, telemetria e confirmação ACK."""
import json
import os
import ssl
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


mqtt_client_global = None
ultimo_ping_mqtt_por_device: dict[str, float] = {}
_mqtt_iniciado = False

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


def on_connect(client, userdata, flags, reason_code, properties=None):
    print(f"[MQTT] Conectado ao broker {MQTT_BROKER}:{MQTT_PORT} (código: {reason_code})", flush=True)
    client.subscribe(TOPICO_TELEMETRIA_WILDCARD)
    client.subscribe(TOPICO_ACK_WILDCARD, qos=1)


def on_disconnect(client, userdata, disconnect_flags=None, reason_code=None, properties=None):
    print(f"[MQTT] Desconectado do broker {MQTT_BROKER}:{MQTT_PORT} (código: {reason_code})", flush=True)
    ultimo_ping_mqtt_por_device.clear()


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
        print(f"[MQTT] Erro ao processar mensagem ({msg.topic}): {e}", flush=True)


def loop_mqtt_worker():
    global mqtt_client_global
    porta = int(MQTT_PORT)
    usuario_mqtt = os.getenv("MQTT_USERNAME") or os.getenv("MQTT_USER")
    senha_mqtt = os.getenv("MQTT_PASSWORD") or os.getenv("MQTT_PASS")

    while True:
        try:
            client_id = f"hydromonitor-srv-{uuid.uuid4().hex[:8]}"
            client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=client_id)
            client.on_connect = on_connect
            client.on_disconnect = on_disconnect
            client.on_message = on_message
            client.reconnect_delay_set(min_delay=1, max_delay=15)

            if usuario_mqtt:
                client.username_pw_set(usuario_mqtt, senha_mqtt)

            if porta == 8883:
                client.tls_set(cert_reqs=ssl.CERT_REQUIRED)

            mqtt_client_global = client
            print(f"[MQTT] Conectando em {MQTT_BROKER}:{porta} (client_id={client_id})...", flush=True)
            client.connect(MQTT_BROKER, porta, 60)
            client.loop_forever()
        except Exception as e:
            print(f"[MQTT] Falha na conexão com {MQTT_BROKER}:{porta} -> {e}. Tentando novamente em 5s...", flush=True)
            time.sleep(5)


def iniciar_mqtt(app):
    global _mqtt_iniciado
    if _mqtt_iniciado:
        return
    if os.environ.get("WERKZEUG_RUN_MAIN") == "true" or not app.debug:
        _mqtt_iniciado = True
        thread = threading.Thread(target=loop_mqtt_worker, daemon=True)
        thread.start()