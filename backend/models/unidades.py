"""Consultas e persistência dos vínculos geográficos."""
import sqlite3
from datetime import datetime
from config import DB_FILE, DISTANCIA_CHEIO_CM, PROFUNDIDADE_PADRAO_CM
from services.reservatorio_service import calcular_percentual_reservatorio


def verificar_cep_dispositivo_em_outra_conta(cursor, device_id: str, usuario_id: int) -> bool:
    """Retorna True se outra conta ativa já vinculou este device_id a um CEP no mapa."""
    dono_mapa = cursor.execute(
        """
        SELECT m.usuario_id
        FROM unidades_sp m
        INNER JOIN usuarios u ON u.id = m.usuario_id
        WHERE UPPER(m.device_id) = ? AND m.usuario_id != ?
        LIMIT 1
        """,
        (device_id, usuario_id),
    ).fetchone()
    return bool(dono_mapa)


def sincronizar_unidade_mapa(device_id: str, dados: dict):
    """Atualiza em tempo real o ponto georreferenciado no mapa de São Paulo via telemetria MQTT."""
    if not device_id:
        return

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()

    unidade = cursor.execute(
        """
        SELECT u.id, u.nivel_percentual, u.status
        FROM unidades_sp u
        INNER JOIN dispositivos d
            ON d.usuario_id = u.usuario_id
           AND UPPER(d.device_id) = UPPER(u.device_id)
           AND d.conectado = 1
        WHERE UPPER(u.device_id) = UPPER(?)
          AND u.cep IS NOT NULL
          AND TRIM(u.cep) != ''
        """,
        (device_id,),
    ).fetchone()

    if not unidade:
        conn.close()
        return

    distancia_cm = float(dados.get("distancia_cm", dados.get("distancia", 0)) or 0)
    nivel = int(dados.get("nivel", 0) or 0)

    profundidade_cm = None
    if dados.get("profundidade_cm") is not None:
        try:
            profundidade_cm = float(dados.get("profundidade_cm"))
        except (TypeError, ValueError):
            profundidade_cm = None

    if profundidade_cm is None or profundidade_cm <= DISTANCIA_CHEIO_CM:
        disp = cursor.execute(
            "SELECT profundidade_cm FROM dispositivos WHERE UPPER(device_id) = UPPER(?) AND conectado = 1 LIMIT 1",
            (device_id,),
        ).fetchone()
        profundidade_cm = (
            float(disp["profundidade_cm"])
            if disp and disp["profundidade_cm"]
            else PROFUNDIDADE_PADRAO_CM
        )

    percentual = calcular_percentual_reservatorio(distancia_cm, profundidade_cm, nivel)
    novo_status = "SEM_AGUA" if (nivel == 3 or (nivel != 0 and percentual <= 15)) else "NORMAL"

    if unidade["nivel_percentual"] != percentual or unidade["status"] != novo_status:
        agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        cursor.execute(
            """
            UPDATE unidades_sp
            SET nivel_percentual = ?, status = ?, atualizado_em = ?
            WHERE UPPER(device_id) = UPPER(?)
            """,
            (percentual, novo_status, agora, device_id),
        )
        conn.commit()

    conn.close()
