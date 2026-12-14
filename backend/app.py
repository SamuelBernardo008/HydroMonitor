"""Ponto de entrada: configura o Flask, registra as rotas e inicia o MQTT."""
import os
from flask import Flask, jsonify
from flask_cors import CORS

from config import SECRET_KEY, FLASK_HOST, FLASK_PORT, FLASK_DEBUG
from database import init_db
from routes import api
from services.mqtt import iniciar_mqtt

app = Flask(__name__)
app.config["SECRET_KEY"] = SECRET_KEY
CORS(app, max_age=86400)
app.register_blueprint(api)

init_db()


@app.get("/health")
def health_check():
    return jsonify({"status": "ok"}), 200


if not FLASK_DEBUG or os.environ.get("WERKZEUG_RUN_MAIN") == "true" or __name__ != "__main__":
    iniciar_mqtt(app)


if __name__ == "__main__":
    app.debug = FLASK_DEBUG
    app.run(host=FLASK_HOST, port=FLASK_PORT, debug=FLASK_DEBUG)