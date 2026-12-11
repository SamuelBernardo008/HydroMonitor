"""Única instância compartilhada do cliente MQTT e callbacks."""
import json
import os
import threading
import time
import paho.mqtt.client as mqtt
from config import MQTT_BROKER, MQTT_PORT, MQTT_TELEMETRIA_TIMEOUT_S, TOPICO_TELEMETRIA_WILDCARD
from models.leituras import salvar_leitura_no_banco
from models.unidades import sincronizar_unidade_mapa

mqtt_client_global = None
ultimo_ping_mqtt_por_device: dict[str, float] = {}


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
    print(f"[MQTT] Conectado ao broker {MQTT_BROKER} (código: {reason_code})")
    client.subscribe(TOPICO_TELEMETRIA_WILDCARD)


def on_disconnect(client, userdata, disconnect_flags=None, reason_code=None, properties=None):
    print(f"[MQTT] Desconectado do broker {MQTT_BROKER} (código: {reason_code})")
    ultimo_ping_mqtt_por_device.clear()


def on_message(client, userdata, msg):
    try:
        partes = msg.topic.split("/")
        if len(partes) != 3 or partes[0] != "hydromonitor" or partes[2] != "dados":
            return

        device_id = partes[1].strip().upper()
        payload_str = msg.payload.decode("utf-8")
        dados = json.loads(payload_str)

        ultimo_ping_mqtt_por_device[device_id] = time.time()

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


def iniciar_mqtt(app):
    if os.environ.get("WERKZEUG_RUN_MAIN") == "true" or not app.debug:
        thread = threading.Thread(target=loop_mqtt_worker, daemon=True)
        thread.start()
