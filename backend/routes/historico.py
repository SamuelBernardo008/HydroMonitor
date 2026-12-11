from flask import Blueprint, jsonify, request
import sqlite3
from config import DB_FILE

bp = Blueprint("historico", __name__)


@bp.route("/api/historico", methods=["GET"])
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
