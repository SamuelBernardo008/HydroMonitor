from flask import Blueprint, jsonify, request
import sqlite3
from datetime import datetime
from config import DB_FILE, PROFUNDIDADE_PADRAO_CM

bp = Blueprint("dispositivos", __name__)


def _serializar_dispositivo(row):
    return {
        "id": row["device_id"],
        "db_id": row["id"],
        "nome": row["apelido"],
        "profundidade": row["profundidade_cm"],
        "conectado": bool(row["conectado"]),
        "criado_em": row["criado_em"],
    }


@bp.route("/api/dispositivos-fabrica", methods=["GET"])
def listar_dispositivos_fabrica():
    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        """
        SELECT df.device_id, df.modelo, df.lote, u.zona AS zona_vinculada, u.bairro AS bairro_vinculado
        FROM dispositivos_fabrica df
        LEFT JOIN unidades_sp u ON UPPER(u.device_id) = UPPER(df.device_id)
        ORDER BY df.device_id ASC
        """
    ).fetchall()
    conn.close()
    return jsonify([dict(r) for r in rows]), 200


@bp.route("/api/dispositivos", methods=["GET"])
def listar_dispositivos():
    usuario_id = request.args.get("usuario_id", type=int)
    if not usuario_id:
        return jsonify({"dispositivos": []}), 200

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        """
        SELECT id, device_id, apelido, profundidade_cm, conectado, criado_em
        FROM dispositivos
        WHERE usuario_id = ?
        ORDER BY id ASC
        """,
        (usuario_id,),
    ).fetchall()
    conn.close()

    return jsonify({
        "dispositivos": [_serializar_dispositivo(r) for r in rows]
    }), 200


@bp.route("/api/dispositivos", methods=["POST"])
def cadastrar_dispositivo():
    dados = request.get_json(silent=True) or {}
    usuario_id = dados.get("usuario_id")
    device_id = (dados.get("device_id") or "").strip().upper()
    apelido = (dados.get("apelido") or "").strip() or f"Reservatório ({device_id})"

    profundidade_informada = dados.get("profundidade_cm")
    try:
        profundidade_cm = (
            float(profundidade_informada)
            if profundidade_informada is not None
            else PROFUNDIDADE_PADRAO_CM
        )
    except (TypeError, ValueError):
        profundidade_cm = PROFUNDIDADE_PADRAO_CM

    if not usuario_id or not device_id:
        return jsonify({"erro": "Informe o ID do dispositivo."}), 400

    if profundidade_cm < 10.0 or profundidade_cm > 380.0:
        profundidade_cm = PROFUNDIDADE_PADRAO_CM

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()

    existe_fabrica = cursor.execute(
        "SELECT device_id FROM dispositivos_fabrica WHERE device_id = ?",
        (device_id,),
    ).fetchone()

    if not existe_fabrica:
        conn.close()
        return jsonify({
            "erro": f"Código '{device_id}' não encontrado na base de fábrica. Verifique a etiqueta do aparelho."
        }), 404

    # Reaproveita profundidade já calibrada para este dispositivo físico, se o usuário não informou outra
    if profundidade_informada is None:
        existente = cursor.execute(
            "SELECT profundidade_cm FROM dispositivos WHERE UPPER(device_id) = ? LIMIT 1",
            (device_id,),
        ).fetchone()
        if existente and existente["profundidade_cm"]:
            profundidade_cm = float(existente["profundidade_cm"])

    # Desativa apenas outros dispositivos da MESMA conta (1:N preservado entre contas)
    cursor.execute(
        "UPDATE dispositivos SET conectado = 0 WHERE usuario_id = ?",
        (usuario_id,),
    )

    agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    cursor.execute(
        """
        INSERT INTO dispositivos (usuario_id, device_id, apelido, profundidade_cm, conectado, criado_em)
        VALUES (?, ?, ?, ?, 1, ?)
        ON CONFLICT(usuario_id, device_id) DO UPDATE SET
            apelido = excluded.apelido,
            profundidade_cm = excluded.profundidade_cm,
            conectado = 1
        """,
        (usuario_id, device_id, apelido, profundidade_cm, agora),
    )
    conn.commit()

    row = cursor.execute(
        """
        SELECT id, device_id, apelido, profundidade_cm, conectado, criado_em
        FROM dispositivos
        WHERE usuario_id = ? AND UPPER(device_id) = ?
        """,
        (usuario_id, device_id),
    ).fetchone()
    conn.close()

    return jsonify({"dispositivo": _serializar_dispositivo(row)}), 201


@bp.route("/api/dispositivos/<path:device_id>/conexao", methods=["PATCH"])
def alternar_conexao_dispositivo(device_id):
    dados = request.get_json(silent=True) or {}
    usuario_id = dados.get("usuario_id")
    conectado = bool(dados.get("conectado"))
    device_id = device_id.strip().upper()

    if not usuario_id:
        return jsonify({"erro": "usuario_id é obrigatório."}), 400

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()

    if conectado:
        cursor.execute(
            "UPDATE dispositivos SET conectado = 0 WHERE usuario_id = ?",
            (usuario_id,),
        )

    cursor.execute(
        """
        UPDATE dispositivos
        SET conectado = ?
        WHERE usuario_id = ? AND UPPER(device_id) = ?
        """,
        (1 if conectado else 0, usuario_id, device_id),
    )
    alterados = cursor.rowcount
    conn.commit()

    row = cursor.execute(
        """
        SELECT id, device_id, apelido, profundidade_cm, conectado, criado_em
        FROM dispositivos
        WHERE usuario_id = ? AND UPPER(device_id) = ?
        """,
        (usuario_id, device_id),
    ).fetchone()
    conn.close()

    if alterados == 0 or not row:
        return jsonify({"erro": "Dispositivo não encontrado para este usuário."}), 404

    return jsonify({"dispositivo": _serializar_dispositivo(row)}), 200


@bp.route("/api/dispositivos/<path:device_id>/profundidade", methods=["PATCH"])
def atualizar_profundidade_dispositivo(device_id):
    dados = request.get_json(silent=True) or {}
    usuario_id = dados.get("usuario_id")
    device_id = device_id.strip().upper()

    try:
        profundidade_cm = float(dados.get("profundidade_cm"))
    except (TypeError, ValueError):
        return jsonify({"erro": "Profundidade inválida."}), 400

    if not usuario_id or profundidade_cm < 10.0 or profundidade_cm > 380.0:
        return jsonify({"erro": "Dados inválidos (profundidade entre 10 e 380 cm)."}), 400

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()

    vinculo = cursor.execute(
        """
        SELECT id FROM dispositivos
        WHERE usuario_id = ? AND UPPER(device_id) = ?
        """,
        (usuario_id, device_id),
    ).fetchone()

    if not vinculo:
        conn.close()
        return jsonify({"erro": "Dispositivo não encontrado para este usuário."}), 404

    cursor.execute(
        """
        UPDATE dispositivos
        SET profundidade_cm = ?
        WHERE UPPER(device_id) = ?
        """,
        (profundidade_cm, device_id),
    )
    conn.commit()

    row = cursor.execute(
        """
        SELECT id, device_id, apelido, profundidade_cm, conectado, criado_em
        FROM dispositivos
        WHERE usuario_id = ? AND UPPER(device_id) = ?
        """,
        (usuario_id, device_id),
    ).fetchone()
    conn.close()

    return jsonify({"dispositivo": _serializar_dispositivo(row)}), 200


@bp.route("/api/dispositivos/<path:device_id>", methods=["DELETE"])
def excluir_dispositivo(device_id):
    usuario_id = request.args.get("usuario_id", type=int)
    device_id = device_id.strip().upper()

    if not usuario_id:
        return jsonify({"erro": "usuario_id é obrigatório."}), 400

    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute(
        "DELETE FROM dispositivos WHERE usuario_id = ? AND UPPER(device_id) = ?",
        (usuario_id, device_id),
    )
    removidos = cursor.rowcount

    # Remove do mapa apenas se pertencer à mesma conta que está excluindo o aparelho
    cursor.execute(
        "DELETE FROM unidades_sp WHERE usuario_id = ? AND UPPER(device_id) = ?",
        (usuario_id, device_id),
    )

    conn.commit()
    conn.close()

    if removidos == 0:
        return jsonify({"erro": "Dispositivo não encontrado."}), 404

    return jsonify({"mensagem": "Dispositivo excluído com sucesso.", "device_id": device_id}), 200
