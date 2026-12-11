"""Ponto de entrada do HydroMonitor (execute python app.py)."""
import os
from flask import Flask
from flask_cors import CORS
from config import SECRET_KEY
from database import init_db
from services.mqtt_service import iniciar_mqtt
from routes import auth, usuarios, dispositivos, historico, comandos, unidades, public

app = Flask(__name__)
app.config["SECRET_KEY"] = SECRET_KEY
CORS(app)

init_db()

for modulo in (dispositivos, auth, usuarios, historico, comandos, unidades, public):
    app.register_blueprint(modulo.bp)


if __name__ == "__main__":
    port = int(os.environ.get("FLASK_PORT", 5000))
    debug = os.environ.get("FLASK_DEBUG", "True").lower() == "true"
    app.debug = debug
    iniciar_mqtt(app)
    app.run(host="0.0.0.0", port=port, debug=debug)
