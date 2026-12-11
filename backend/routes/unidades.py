from flask import Blueprint, jsonify, request
import sqlite3
import re
from datetime import datetime
import requests as http_requests
from config import DB_FILE, PROFUNDIDADE_PADRAO_CM, ZONAS_SP_VALIDAS
from services.cep_service import classificar_zona_por_cep_sp
from services.reservatorio_service import calcular_percentual_reservatorio
from services.mqtt_service import obter_status_mqtt_dispositivo
from models.unidades import verificar_cep_dispositivo_em_outra_conta

bp = Blueprint("unidades", __name__)


@bp.route("/api/cep/<cep>", methods=["GET"])
def consultar_cep_sp(cep):
    cep_limpo = re.sub(r"\D", "", cep or "")
    if len(cep_limpo) != 8:
        return jsonify({"erro": "CEP inválido. Informe 8 dígitos."}), 400

    prefixo = int(cep_limpo[:3])
    if not ((10 <= prefixo <= 58) or (80 <= prefixo <= 84)):
        return jsonify({"erro": "Este CEP não pertence ao município de São Paulo/SP."}), 422

    logradouro = ""
    bairro = ""
    cidade = ""
    uf = ""

    try:
        resp = http_requests.get(f"https://viacep.com.br/ws/{cep_limpo}/json/", timeout=5)
        if resp.status_code == 200:
            data = resp.json()
            if data.get("erro"):
                return jsonify({"erro": "CEP não encontrado."}), 404
            logradouro = data.get("logradouro", "")
            bairro = data.get("bairro", "")
            cidade = data.get("localidade", "")
            uf = data.get("uf", "")
    except Exception:
        pass

    if not cidade:
        try:
            resp_br = http_requests.get(f"https://brasilapi.com.br/api/cep/v2/{cep_limpo}", timeout=5)
            if resp_br.status_code == 404:
                return jsonify({"erro": "CEP não encontrado."}), 404
            if resp_br.status_code == 200:
                br = resp_br.json()
                logradouro = br.get("street", "")
                bairro = br.get("neighborhood", "")
                cidade = br.get("city", "")
                uf = br.get("state", "")
        except Exception as e:
            return jsonify({"erro": f"Falha ao consultar serviço de CEP: {str(e)}"}), 502

    if uf.upper() != "SP" or cidade.lower() != "são paulo":
        return jsonify({
            "erro": f"CEP pertence a {cidade}/{uf}. Apenas São Paulo/SP está habilitado no mapa."
        }), 422

    cep_formatado = f"{cep_limpo[:5]}-{cep_limpo[5:]}"
    zona = classificar_zona_por_cep_sp(cep_limpo)

    return jsonify({
        "cep": cep_formatado,
        "logradouro": logradouro,
        "bairro": bairro or "Centro",
        "cidade": cidade,
        "uf": uf,
        "zona": zona,
    }), 200


@bp.route("/api/unidades", methods=["POST"])
def cadastrar_unidade_sp():
    dados = request.get_json(silent=True) or {}
    usuario_id = dados.get("usuario_id")
    device_id = (dados.get("device_id") or "").strip().upper()
    tipo_imovel = (dados.get("tipo_imovel") or "Residencial").strip()
    cep = (dados.get("cep") or "").strip()
    logradouro = (dados.get("logradouro") or "").strip()
    bairro = (dados.get("bairro") or "").strip()
    zona = (dados.get("zona") or "").strip()

    if not usuario_id:
        return jsonify({"erro": "Faça login para vincular um dispositivo ao mapa."}), 401

    cep_digitos = re.sub(r"\D", "", cep)
    if not device_id or len(cep_digitos) != 8 or not bairro or zona not in ZONAS_SP_VALIDAS:
        return jsonify({"erro": "Selecione um dispositivo conectado e um CEP válido de São Paulo."}), 400

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()

    # No mapa 3D, cada aparelho físico pode ter apenas 1 localização (CEP) cadastrada por vez
    if verificar_cep_dispositivo_em_outra_conta(cursor, device_id, usuario_id):
        conn.close()
        return jsonify({
            "erro": f"O dispositivo '{device_id}' já está vinculado a um CEP por outra conta no mapa."
        }), 409

    dispositivo_conectado = cursor.execute(
        """
        SELECT profundidade_cm
        FROM dispositivos
        WHERE usuario_id = ?
          AND UPPER(device_id) = ?
          AND conectado = 1
        LIMIT 1
        """,
        (usuario_id, device_id),
    ).fetchone()

    if not dispositivo_conectado:
        conn.close()
        return jsonify({
            "erro": f"O dispositivo '{device_id}' não está conectado na sua conta. Conecte-o no painel principal antes de vincular um CEP."
        }), 403

    # Atualiza apenas o registro do PRÓPRIO dono, nunca apagando vínculos de terceiros
    cursor.execute(
        "DELETE FROM unidades_sp WHERE UPPER(device_id) = ? AND usuario_id = ?",
        (device_id, usuario_id),
    )

    nivel_percentual = None
    status = "AGUARDANDO_DADOS"

    ultima_leitura = cursor.execute(
        """
        SELECT distancia_cm, nivel
        FROM leituras
        WHERE UPPER(device_id) = ?
        ORDER BY id DESC LIMIT 1
        """,
        (device_id,),
    ).fetchone()

    if ultima_leitura:
        prof = (
            float(dispositivo_conectado["profundidade_cm"])
            if dispositivo_conectado["profundidade_cm"]
            else PROFUNDIDADE_PADRAO_CM
        )
        nivel_sensor = int(ultima_leitura["nivel"] or 0)
        nivel_percentual = calcular_percentual_reservatorio(
            float(ultima_leitura["distancia_cm"] or 0),
            prof,
            nivel_sensor,
        )
        status = (
            "SEM_AGUA"
            if (nivel_sensor == 3 or (nivel_sensor != 0 and nivel_percentual <= 15))
            else "NORMAL"
        )

    agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    try:
        cursor.execute(
            """
            INSERT INTO unidades_sp (usuario_id, device_id, tipo_imovel, cep, logradouro, bairro, zona, nivel_percentual, status, atualizado_em)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (usuario_id, device_id, tipo_imovel, cep, logradouro, bairro, zona, nivel_percentual, status, agora),
        )
        unidade_id = cursor.lastrowid
        conn.commit()
    except sqlite3.IntegrityError:
        conn.close()
        return jsonify({
            "erro": f"O dispositivo '{device_id}' já está vinculado a um CEP por outra conta no mapa."
        }), 409

    conn.close()

    mqtt_online = obter_status_mqtt_dispositivo(device_id)

    return jsonify({
        "mensagem": f"Dispositivo {device_id} ({tipo_imovel}) em {bairro} ({zona}) vinculado ao mapa 3D!",
        "unidade": {
            "id": unidade_id,
            "unidade_codigo": f"UN-{unidade_id:03d}",
            "eh_proprietario": True,
            "device_id": device_id,
            "tipo_imovel": tipo_imovel,
            "cep": cep,
            "logradouro": logradouro,
            "bairro": bairro,
            "zona": zona,
            "nivel_percentual": nivel_percentual,
            "status": status,
            "mqtt_online": mqtt_online,
            "mqtt_status": "AO_VIVO" if mqtt_online else "DESCONECTADO",
        },
    }), 201


@bp.route("/api/unidades/<int:unidade_id>", methods=["DELETE"])
def excluir_unidade_sp(unidade_id):
    dados = request.get_json(silent=True) or {}
    usuario_id = request.args.get("usuario_id", type=int) or dados.get("usuario_id")

    if not usuario_id:
        return jsonify({"erro": "Identificação da conta obrigatória para excluir."}), 401

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()

    unidade = cursor.execute(
        "SELECT id, usuario_id, device_id, bairro FROM unidades_sp WHERE id = ?",
        (unidade_id,),
    ).fetchone()

    if not unidade:
        conn.close()
        return jsonify({"erro": "Ponto de monitoramento não encontrado."}), 404

    proprietario_id = unidade["usuario_id"]
    device_id = (unidade["device_id"] or "").strip().upper()

    pertence_a_conta = (
        proprietario_id is not None and int(proprietario_id) == int(usuario_id)
    )

    if not pertence_a_conta or not device_id:
        conn.close()
        return jsonify({
            "erro": "Você só pode excluir dispositivos vinculados à sua própria conta."
        }), 403

    cursor.execute("DELETE FROM unidades_sp WHERE id = ?", (unidade_id,))
    conn.commit()
    conn.close()

    return jsonify({
        "mensagem": f"Dispositivo {device_id} ({unidade['bairro']}) removido do mapa.",
        "id": unidade_id,
    }), 200
