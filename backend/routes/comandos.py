from flask import Blueprint, jsonify, request
import sqlite3
import paho.mqtt.client as mqtt
from config import DB_FILE
from services import mqtt_service

bp = Blueprint("comandos", __name__)


@bp.route("/api/comandos", methods=["POST"])
def enviar_comando():
    dados = request.get_json() or {}
    comando = (dados.get("comando") or "").strip().upper()
    device_id = (dados.get("device_id") or "HS-001").strip().upper()

    if comando.startswith("PROFUNDIDADE:"):
        try:
            profundidade = float(comando.split(":", 1)[1])
        except (ValueError, TypeError):
            return jsonify({"erro": "Profundidade inválida."}), 400
        if not 10 <= profundidade <= 380:
            return jsonify({"erro": "Profundidade deve estar entre 10 e 380 cm."}), 400
    elif comando not in {"MUTE", "SERVO"}:
        return jsonify({"erro": "Comando inválido"}), 400

    if mqtt_service.mqtt_client_global is None or not mqtt_service.mqtt_client_global.is_connected():
        return jsonify({"erro": "Cliente MQTT do servidor ainda está conectando ao broker."}), 503

    topico_destino = f"hydromonitor/{device_id}/comandos"
    info = mqtt_service.mqtt_client_global.publish(topico_destino, payload=comando, qos=1)
    if info.rc != mqtt.MQTT_ERR_SUCCESS:
        return jsonify({"erro": f"Falha ao publicar comando MQTT (rc={info.rc})"}), 502

    if comando in {"MUTE", "SERVO"}:
        conn = sqlite3.connect(DB_FILE)
        cursor = conn.cursor()
        cursor.execute(
            "INSERT INTO comandos (device_id, comando, executado) VALUES (?, ?, 1)",
            (device_id, comando),
        )
        conn.commit()
        conn.close()

    return jsonify({"status": "ok", "device_id": device_id, "comando": comando}), 201
