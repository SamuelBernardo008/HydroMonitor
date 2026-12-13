"""Ponto de entrada: configura o Flask, registra as rotas e inicia o MQTT."""
from flask import Flask
from flask_cors import CORS

from config import SECRET_KEY, FLASK_HOST, FLASK_PORT, FLASK_DEBUG
from database import init_db
from routes import api
from services.mqtt import iniciar_mqtt

app = Flask(__name__)
app.config["SECRET_KEY"] = SECRET_KEY
CORS(app)
app.register_blueprint(api)

init_db()


if __name__ == "__main__":
    app.debug = FLASK_DEBUG
    iniciar_mqtt(app)
    app.run(host=FLASK_HOST, port=FLASK_PORT, debug=FLASK_DEBUG)
