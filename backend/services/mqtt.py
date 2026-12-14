"""Cliente MQTT e estado compartilhado da conexão, telemetria e confirmação ACK."""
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
    COMANDO_ACK_TIMEOUT_S,
)
from database import (
    salvar_leitura_no_banco,
    sincronizar_unidade_mapa,
    registrar_ack_comando,
    obter_comando_por_id,
)


def _log_mqtt(mensagem: str):
    print(mensagem, file=sys.stderr, flush=True)


mqtt_client_global = None
ultimo_ping_mqtt_por_device: dict[str, float] = {}
_mqtt_iniciado = False
_worker_lock = threading.Lock()
_conectado_event = threading.Event()

_sub_lock = threading.Lock()
_dispositivos_conhecidos: set[str] = {"HS-001"}
_topicos_assinados_ativos: set[str] = set()

_ack_lock = threading.Lock()
_ack_eventos: dict[str, threading.Event] = {}
_ack_resultados: dict[str, str] = {}
_acks_processados: dict[str, float] = {}


def _assinar_topicos_exatos_locked(client, device_id: str):
    did = device_id.strip().upper()
    if not did or did in _topicos_assinados_ativos:
        return
    client.subscribe(f"{MQTT_TOPIC_PREFIX}/{did}/ack", qos=1)
    client.subscribe(f"{MQTT_TOPIC_PREFIX}/{did}/dados", qos=0)
    _topicos_assinados_ativos.add(did)
    _log_mqtt(f"[MQTT] Inscrito nos tópicos exatos de {did}")


def assinar_dispositivo(device_id: str):
    """Garante inscrição direta nos tópicos exatos do dispositivo (evita perda em wildcard público)."""
    if not device_id:
        return
    did = device_id.strip().upper()
    with _sub_lock:
        _dispositivos_conhecidos.add(did)
        if mqtt_client_global is not None and mqtt_client_global.is_connected():
            _assinar_topicos_exatos_locked(mqtt_client_global, did)


def on_connect(client, userdata, flags, reason_code, properties=None):
    _log_mqtt(f"[MQTT] Conectado ao broker {MQTT_BROKER} (código: {reason_code})")
    if reason_code == 0:
        client.subscribe(TOPICO_TELEMETRIA_WILDCARD, qos=0)
        client.subscribe(TOPICO_ACK_WILDCARD, qos=1)
        with _sub_lock:
            _topicos_assinados_ativos.clear()
            for did in list(_dispositivos_conhecidos):
                _assinar_topicos_exatos_locked(client, did)
        _conectado_event.set()


def on_subscribe(client, userdata, mid, reason_code_list, properties=None):
    _log_mqtt(f"[MQTT] Inscrição confirmada pelo broker (mid={mid}, códigos={reason_code_list})")


def on_disconnect(client, userdata, disconnect_flags=None, reason_code=None, properties=None):
    _log_mqtt(f"[MQTT] Desconectado do broker {MQTT_BROKER} (código: {reason_code})")
    _conectado_event.clear()
    ultimo_ping_mqtt_por_device.clear()
    with _sub_lock:
        _topicos_assinados_ativos.clear()


def on_message(client, userdata, msg):
    try:
        partes = msg.topic.split("/")
        if len(partes) != 3 or partes[0] != MQTT_TOPIC_PREFIX:
            return

        device_id = partes[1].strip().upper()
        canal = partes[2]
        payload_str = msg.payload.decode("utf-8", errors="ignore")

        if canal == "ack":
            _processar_mensagem_ack(device_id, payload_str)
            return

        if canal != "dados":
            return

        dados = json.loads(payload_str)

        if dados.get("ack_id") and dados.get("ack_status"):
            _processar_mensagem_ack(device_id, f"{dados['ack_id']}|{dados['ack_status']}")

        ultimo_ping_mqtt_por_device[device_id] = time.time()

        salvar_leitura_no_banco(device_id, dados)
        sincronizar_unidade_mapa(device_id, dados)
    except Exception as e:
        _log_mqtt(f"[MQTT] Erro ao processar mensagem ({msg.topic}): {e}")


def preparar_espera_ack(comando_id: str) -> threading.Event:
    """Registra o evento de espera antes de publicar o comando no broker."""
    cid = comando_id.strip().lower()
    evento = threading.Event()
    with _ack_lock:
        _ack_eventos[cid] = evento
        _ack_resultados.pop(cid, None)
    return evento


def aguardar_ack_comando(comando_id: str, timeout_s: float = COMANDO_ACK_TIMEOUT_S) -> str | None:
    """Aguarda a resposta `executado` ou `recusado` do ESP32 em memória ou no banco."""
    cid = comando_id.strip().lower()
    with _ack_lock:
        evento = _ack_eventos.get(cid)
    if evento is None:
        return None

    prazo = time.monotonic() + max(0.0, timeout_s)
    while True:
        restante = prazo - time.monotonic()
        if restante <= 0:
            break
        if evento.wait(timeout=min(1.5, restante)):
            break
        try:
            registro = obter_comando_por_id(cid)
            if registro and registro.get("status") in {"executado", "recusado"}:
                _notificar_ack_recebido(cid, registro["status"])
                break
        except Exception:
            pass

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
    assinar_dispositivo(device_id)
    if mqtt_client_global is None or not mqtt_client_global.is_connected():
        return False
    ultimo_ping = ultimo_ping_mqtt_por_device.get(device_id.strip().upper())
    if ultimo_ping is None:
        return False
    return (time.time() - ultimo_ping) <= MQTT_TELEMETRIA_TIMEOUT_S


def _processar_mensagem_ack(device_id: str, payload_str: str):
    payload_limpo = payload_str.replace("\x00", "").strip()
    partes_ack = payload_limpo.split("|", 1)
    if len(partes_ack) != 2:
        _log_mqtt(f"[MQTT] ACK ignorado (sem separador '|'): {payload_limpo!r}")
        return

    comando_id = partes_ack[0].strip().lower()
    resultado = partes_ack[1].strip().lower()
    if len(comando_id) != 32 or resultado not in {"executado", "recusado"}:
        _log_mqtt(
            f"[MQTT] ACK ignorado (len_id={len(comando_id)}, id={comando_id!r}, resultado={resultado!r})"
        )
        return

    agora = time.time()
    with _ack_lock:
        if comando_id in _acks_processados:
            return
        _acks_processados[comando_id] = agora
        if len(_acks_processados) > 200:
            expirados = [k for k, ts in _acks_processados.items() if agora - ts > 120]
            for k in expirados:
                _acks_processados.pop(k, None)

    _log_mqtt(f"[MQTT] ACK confirmado de {device_id}: {comando_id} -> {resultado}")
    _notificar_ack_recebido(comando_id, resultado)
    registrar_ack_comando(device_id, comando_id, resultado)


def _criar_cliente(transporte: str, porta: int) -> tuple[mqtt.Client, str]:
    client_id = f"hydromonitor-srv-{os.getpid()}-{uuid.uuid4().hex[:6]}"
    client = mqtt.Client(
        mqtt.CallbackAPIVersion.VERSION2,
        client_id=client_id,
        transport=transporte,
    )
    client.on_connect = on_connect
    client.on_subscribe = on_subscribe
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
    conectou = _conectado_event.wait(timeout=timeout_s)
    if conectou:
        time.sleep(0.15)
    return conectou


def iniciar_mqtt(app):
    if os.environ.get("WERKZEUG_RUN_MAIN") == "true" or not app.debug:
        _iniciar_thread_worker()