import sqlite3
from datetime import datetime
from config import DB_FILE
from services.reservatorio_service import houve_mudanca_brusca


def salvar_leitura_no_banco(device_id, dados):
    if not device_id:
        return False

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()

    dispositivo_ativo = cursor.execute(
        "SELECT id FROM dispositivos WHERE device_id = ? AND conectado = 1 LIMIT 1",
        (device_id,),
    ).fetchone()

    if not dispositivo_ativo:
        conn.close()
        return False

    nova_distancia = float(dados.get("distancia_cm", dados.get("distancia", 0)) or 0)
    nova_luz = int(dados.get("luz", 0) or 0)
    novo_nivel = int(dados.get("nivel", 0) or 0)
    novo_alarme = 1 if dados.get("alarme_silenciado") else 0
    novo_manual = 1 if dados.get("modo_manual") else 0
    novo_servo = int(dados.get("servo_angulo", dados.get("servo", 0)) or 0)

    ultimo_registro = cursor.execute(
        """
        SELECT distancia_cm, luz, nivel, alarme_silenciado, modo_manual, servo_angulo
        FROM leituras
        WHERE device_id = ?
        ORDER BY id DESC
        LIMIT 1
        """,
        (device_id,),
    ).fetchone()

    if not houve_mudanca_brusca(
        ultimo_registro,
        nova_distancia,
        nova_luz,
        novo_nivel,
        novo_alarme,
        novo_manual,
        novo_servo,
    ):
        conn.close()
        return False

    agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    cursor.execute(
        """
        INSERT INTO leituras (device_id, timestamp, distancia_cm, luz, nivel, alarme_silenciado, modo_manual, servo_angulo)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            device_id,
            agora,
            nova_distancia,
            nova_luz,
            novo_nivel,
            novo_alarme,
            novo_manual,
            novo_servo,
        ),
    )
    conn.commit()
    conn.close()
    return True
