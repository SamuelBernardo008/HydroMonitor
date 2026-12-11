from flask import Blueprint, jsonify, request
import sqlite3
from datetime import datetime
from config import DB_FILE, ZONAS_SP_VALIDAS
from services import mqtt_service
from services.mqtt_service import obter_status_mqtt_dispositivo
from services.sabesp_service import obter_mananciais_rmsp, _cache_mananciais
from models.mananciais import _salvar_cache_mananciais_db

bp = Blueprint("public", __name__)


@bp.route("/api/public/mananciais", methods=["GET", "POST"])
def api_publica_mananciais():
    if request.method == "POST":
        dados = request.get_json(silent=True) or {}
        sistemas = dados.get("sistemas") or []
        data_ref = dados.get("data_referencia") or datetime.now().strftime("%Y-%m-%d")
        if not sistemas:
            return jsonify({"erro": "Envie uma lista 'sistemas' válida."}), 400
        _salvar_cache_mananciais_db(data_ref, sistemas)
        _cache_mananciais["payload"] = None
        return jsonify({"mensagem": "Boletim dos mananciais salvo!", "total": len(sistemas)}), 201

    forcar = request.args.get("refresh") == "1"
    dados = obter_mananciais_rmsp(forcar_atualizacao=forcar)
    status_code = 200 if dados["sistemas"] else 503
    return jsonify(dados), status_code


@bp.route("/api/public/abastecimento", methods=["GET"])
def api_publica_abastecimento():
    filtro_zona = (request.args.get("zona") or "").strip()
    forcar_sabesp = request.args.get("refresh") == "1"
    usuario_solicitante = request.args.get("usuario_id", type=int)

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row

    rows = conn.execute(
        """
        SELECT DISTINCT
            u.id,
            u.usuario_id,
            u.device_id,
            u.tipo_imovel,
            u.cep,
            u.logradouro,
            u.bairro,
            u.zona,
            u.nivel_percentual,
            u.status,
            u.atualizado_em
        FROM unidades_sp u
        INNER JOIN dispositivos d
            ON d.usuario_id = u.usuario_id
           AND UPPER(d.device_id) = UPPER(u.device_id)
           AND d.conectado = 1
        WHERE u.cep IS NOT NULL
          AND TRIM(u.cep) != ''
          AND u.device_id IS NOT NULL
          AND TRIM(u.device_id) != ''
        ORDER BY u.id ASC
        """
    ).fetchall()
    conn.close()

    zonas_alvo = (
        [z for z in ZONAS_SP_VALIDAS if z.lower() == filtro_zona.lower()]
        if filtro_zona
        else ZONAS_SP_VALIDAS
    )

    agrupado = {z: [] for z in zonas_alvo}
    for r in rows:
        z = r["zona"]
        if z in agrupado:
            mqtt_online = obter_status_mqtt_dispositivo(r["device_id"])
            eh_proprietario = bool(
                usuario_solicitante is not None
                and r["usuario_id"] is not None
                and int(r["usuario_id"]) == int(usuario_solicitante)
            )
            cep_bruto = r["cep"] or ""
            cep_mascarado = f"{cep_bruto[:5]}-***" if len(cep_bruto) >= 5 else "***"

            unidade_payload = {
                "id": r["id"],
                "unidade_codigo": f"UN-{int(r['id']):03d}",
                "eh_proprietario": eh_proprietario,
                "device_id": r["device_id"] if eh_proprietario else None,
                "tipo_imovel": r["tipo_imovel"] or "Residencial",
                "cep": cep_bruto if eh_proprietario else cep_mascarado,
                "bairro": r["bairro"],
                "zona": z,
                "nivel_percentual": r["nivel_percentual"],
                "status": r["status"],
                "mqtt_online": mqtt_online,
                "mqtt_status": "AO_VIVO" if mqtt_online else "DESCONECTADO",
                "atualizado_em": r["atualizado_em"],
            }
            if eh_proprietario and r["logradouro"]:
                unidade_payload["logradouro"] = r["logradouro"]

            agrupado[z].append(unidade_payload)

    regioes = []
    alertas = []

    for zona in zonas_alvo:
        unidades = agrupado[zona]
        sem_agua_list = [u for u in unidades if u["status"] == "SEM_AGUA"]
        casas_sem_agua = len(sem_agua_list)
        bairros_afetados = sorted(list({u["bairro"] for u in sem_agua_list}))
        status_zona = "ALERTA_DISTRIBUICAO" if casas_sem_agua > 0 else "NORMAL"

        regioes.append({
            "zona": zona,
            "status": status_zona,
            "total_casas_monitoradas": len(unidades),
            "casas_sem_agua": casas_sem_agua,
            "bairros_afetados": bairros_afetados,
            "unidades": unidades,
        })

        if casas_sem_agua > 0:
            alertas.append({
                "zona": zona,
                "bairros": bairros_afetados,
                "casas_afetadas": casas_sem_agua,
                "mensagem": f"{zona} ({', '.join(bairros_afetados)}): {casas_sem_agua} unidade(s) sem água",
            })

    sabesp = obter_mananciais_rmsp(forcar_atualizacao=forcar_sabesp)
    broker_conectado = bool(mqtt_service.mqtt_client_global and mqtt_service.mqtt_client_global.is_connected())

    return jsonify({
        "fonte": "HydroMonitor SP — API Pública de Monitoramento Hídrico",
        "municipio": "São Paulo - SP",
        "atualizado_em": datetime.now().isoformat(timespec="seconds"),
        "mqtt_broker_conectado": broker_conectado,
        "total_alertas_ativos": len(alertas),
        "alertas": alertas,
        "mananciais_meta": {
            "fonte": sabesp["fonte"],
            "status": sabesp["status"],
            "data_referencia": sabesp["data_referencia"],
            "erro": sabesp.get("erro"),
        },
        "mananciais": sabesp["sistemas"],
        "regioes": regioes,
    }), 200
