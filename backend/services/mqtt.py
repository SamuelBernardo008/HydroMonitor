"""Cliente MQTT e estado compartilhado da conexão e telemetria."""
import json
import os
import socket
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
)
from database import (
    salvar_leitura_no_banco,
    sincronizar_unidade_mapa,
    registrar_ack_comando,
)


def _log_mqtt(mensagem: str):
    print(mensagem, file=sys.stderr, flush=True)


mqtt_client_global = None
ultimo_ping_mqtt_por_device: dict[str, float] = {}
_mqtt_iniciado = False
_worker_lock = threading.Lock()
_conectado_event = threading.Event()


def on_connect(client, userdata, flags, reason_code, properties=None):
    _log_mqtt(f"[MQTT] Conectado ao broker {MQTT_BROKER} (código: {reason_code})")
    if reason_code == 0:
        client.subscribe(TOPICO_TELEMETRIA_WILDCARD, qos=0)
        client.subscribe(TOPICO_ACK_WILDCARD, qos=1)
        _conectado_event.set()


def on_disconnect(client, userdata, disconnect_flags=None, reason_code=None, properties=None):
    _log_mqtt(f"[MQTT] Desconectado do broker {MQTT_BROKER} (código: {reason_code})")
    _conectado_event.clear()
    ultimo_ping_mqtt_por_device.clear()


def on_message(client, userdata, msg):
    try:
        partes = msg.topic.split("/")
        if len(partes) != 3 or partes[0] != MQTT_TOPIC_PREFIX:
            return

        device_id = partes[1].strip().upper()
        canal = partes[2]
        payload_str = msg.payload.decode("utf-8", errors="ignore")

        if canal == "ack":
            _registrar_ack_passivo(device_id, payload_str)
            return

        if canal != "dados":
            return

        dados = json.loads(payload_str)

        if dados.get("ack_id") and dados.get("ack_status"):
            _registrar_ack_passivo(device_id, f"{dados['ack_id']}|{dados['ack_status']}")

        ultimo_ping_mqtt_por_device[device_id] = time.time()

        salvar_leitura_no_banco(device_id, dados)
        sincronizar_unidade_mapa(device_id, dados)
    except Exception as e:
        _log_mqtt(f"[MQTT] Erro ao processar mensagem ({msg.topic}): {e}")


def _registrar_ack_passivo(device_id: str, payload_str: str):
    partes_ack = payload_str.replace("\x00", "").strip().split("|", 1)
    if len(partes_ack) != 2:
        return
    comando_id = partes_ack[0].strip().lower()
    resultado = partes_ack[1].strip().lower()
    if len(comando_id) == 32 and resultado in {"executado", "recusado"}:
        registrar_ack_comando(device_id, comando_id, resultado)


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


def _criar_cliente(transporte: str, porta: int) -> tuple[mqtt.Client, str]:
    client_id = f"hydromonitor-srv-{os.getpid()}-{uuid.uuid4().hex[:6]}"
    client = mqtt.Client(
        mqtt.CallbackAPIVersion.VERSION2,
        client_id=client_id,
        transport=transporte,
    )
    client.on_connect = on_connect
    client.on_disconnect = on_disconnect
    client.on_message = on_message
    client.reconnect_delay_set(min_delay=1, max_delay=15)

    usuario_mqtt = os.getenv("MQTT_USERNAME") or os.getenv("MQTT_USER")
    senha_mqtt = os.getenv("MQTT_PASSWORD") or os.getenv("MQTT_PASS")
    if usuario_mqtt:
        client.username_pw_set(usuario_mqtt, senha_mqtt)

    if transporte == "websockets":
        client.ws_set_options(path="/mqtt")
        client.tls_set(cert_reqs=ssl.CERT_REQUIRED)
    elif porta == 8883:
        client.tls_set(cert_reqs=ssl.CERT_REQUIRED)

    return client, client_id


def loop_mqtt_worker():
    global mqtt_client_global
    porta_padrao = int(MQTT_PORT)
    if porta_padrao == 1883:
        if os.getenv("RENDER"):
            modos = [("websockets", 8084), ("tcp", 8883), ("tcp", 1883)]
        else:
            modos = [("tcp", 1883), ("websockets", 8084), ("tcp", 8883)]
    elif porta_padrao in (8084, 8884):
        modos = [("websockets", porta_padrao)]
    else:
        modos = [("tcp", porta_padrao)]

    indice = 0
    while True:
        transporte, porta = modos[indice % len(modos)]
        indice += 1
        try:
            client, client_id = _criar_cliente(transporte, porta)
            mqtt_client_global = client
            _log_mqtt(f"[MQTT] Conectando em {MQTT_BROKER}:{porta} via {transporte} (client_id={client_id})...")

            socket.setdefaulttimeout(4.0)
            try:
                client.connect(MQTT_BROKER, porta, 60)
            finally:
                socket.setdefaulttimeout(None)

            client.loop_forever()
        except Exception as e:
            _conectado_event.clear()
            _log_mqtt(f"[MQTT] Falha em {MQTT_BROKER}:{porta} ({transporte}) -> {e}")
            time.sleep(1)


def _iniciar_thread_worker():
    global _mqtt_iniciado
    with _worker_lock:
        if _mqtt_iniciado:
            return
        _mqtt_iniciado = True
        thread = threading.Thread(target=loop_mqtt_worker, daemon=True)
        thread.start()


def garantir_conexao_mqtt(timeout_s: float = 5.0) -> bool:
    """Garante que a thread MQTT está rodando e aguarda a conexão ficar pronta."""
    _iniciar_thread_worker()
    if mqtt_client_global is not None and mqtt_client_global.is_connected():
        return True
    return _conectado_event.wait(timeout=timeout_s)


def iniciar_mqtt(app):
    if os.environ.get("WERKZEUG_RUN_MAIN") == "true" or not app.debug:
        _iniciar_thread_worker()