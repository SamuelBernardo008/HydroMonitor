from flask import Blueprint, jsonify, request
import sqlite3
from config import DB_FILE

bp = Blueprint("usuarios", __name__)


@bp.route("/api/usuarios/<int:usuario_id>", methods=["GET"])
def obter_perfil_usuario(usuario_id):
    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    usuario = conn.execute(
        "SELECT id, nome, email, foto_url FROM usuarios WHERE id = ?",
        (usuario_id,),
    ).fetchone()
    conn.close()

    if not usuario:
        return jsonify({"erro": "Usuário não encontrado."}), 404

    return jsonify({
        "usuario": {
            "id": usuario["id"],
            "nome": usuario["nome"],
            "email": usuario["email"],
            "foto_url": usuario["foto_url"],
        }
    }), 200


@bp.route("/api/usuarios/<int:usuario_id>/perfil", methods=["PATCH"])
def atualizar_perfil_usuario(usuario_id):
    dados = request.get_json(silent=True) or {}
    campos = []
    valores = []

    if "nome" in dados:
        novo_nome = (dados.get("nome") or "").strip()
        if len(novo_nome) < 2 or len(novo_nome) > 80:
            return jsonify({
                "erro": "O nome deve ter entre 2 e 80 caracteres."
            }), 400
        campos.append("nome = ?")
        valores.append(novo_nome)

    if "foto_url" in dados:
        nova_foto = dados.get("foto_url")
        if nova_foto is None or str(nova_foto).strip() == "":
            campos.append("foto_url = ?")
            valores.append(None)
        else:
            nova_foto_str = str(nova_foto).strip()
            if not (
                nova_foto_str.startswith("data:image/")
                or nova_foto_str.startswith("https://")
                or nova_foto_str.startswith("http://")
            ):
                return jsonify({"erro": "Formato de imagem inválido."}), 400
            if len(nova_foto_str) > 700_000:
                return jsonify({
                    "erro": "Imagem muito grande. Escolha uma foto menor."
                }), 413
            campos.append("foto_url = ?")
            valores.append(nova_foto_str)

    if not campos:
        return jsonify({"erro": "Nenhum campo informado para atualização."}), 400

    valores.append(usuario_id)

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()
    cursor.execute(
        f"UPDATE usuarios SET {', '.join(campos)} WHERE id = ?",
        tuple(valores),
    )
    alterados = cursor.rowcount
    conn.commit()

    usuario = cursor.execute(
        "SELECT id, nome, email, foto_url FROM usuarios WHERE id = ?",
        (usuario_id,),
    ).fetchone()
    conn.close()

    if alterados == 0 or not usuario:
        return jsonify({"erro": "Usuário não encontrado."}), 404

    return jsonify({
        "mensagem": "Perfil atualizado com sucesso.",
        "usuario": {
            "id": usuario["id"],
            "nome": usuario["nome"],
            "email": usuario["email"],
            "foto_url": usuario["foto_url"],
        },
    }), 200
