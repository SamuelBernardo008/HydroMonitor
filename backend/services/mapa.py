"""Integração com Sabesp, classificação de CEP e cache dos mananciais."""
import time
from datetime import datetime, timedelta

import requests as http_requests

from config import SABESP_SISTEMAS_URL, SABESP_RESUMO_DIARIO_URL, ORDEM_SISTEMAS_PRINCIPAIS, IDS_SISTEMAS_PRINCIPAIS
from database import _salvar_cache_mananciais_db, _ler_cache_mananciais_db


_cache_sistemas_catalogo = {"expira_em": 0, "mapa": {}}
_cache_mananciais = {"expira_em": 0, "payload": None}


def classificar_zona_por_cep_sp(cep_limpo: str) -> str:
    prefixo = int(cep_limpo[:3])
    if 10 <= prefixo <= 15:
        return "Centro"
    if 20 <= prefixo <= 29:
        return "Zona Norte"
    if (30 <= prefixo <= 39) or (80 <= prefixo <= 84):
        return "Zona Leste"
    if (48 <= prefixo <= 49) or prefixo == 58:
        return "Extremo Sul"
    if (40 <= prefixo <= 47) or (56 <= prefixo <= 57):
        return "Zona Sul"
    if 50 <= prefixo <= 55:
        return "Zona Oeste"
    return "Centro"


def _parse_float(valor, casas: int = 1):
    if valor is None or isinstance(valor, bool):
        return None
    if isinstance(valor, (int, float)):
        return round(float(valor), casas)
    texto = str(valor).strip().replace("%", "").replace(",", ".")
    try:
        return round(float(texto), casas)
    except ValueError:
        return None


def _headers_sabesp():
    return {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        ),
        "Accept": "application/json, text/plain, */*",
        "Accept-Language": "pt-BR,pt;q=0.9,en;q=0.8",
        "Referer": "https://mananciais.sabesp.com.br/",
        "Origin": "https://mananciais.sabesp.com.br",
    }


def _obter_catalogo_sistemas_sabesp(forcar: bool = False) -> dict:
    agora_ts = time.time()
    if (
        not forcar
        and _cache_sistemas_catalogo["mapa"]
        and agora_ts < _cache_sistemas_catalogo["expira_em"]
    ):
        return _cache_sistemas_catalogo["mapa"]

    try:
        resp = http_requests.get(SABESP_SISTEMAS_URL, headers=_headers_sabesp(), timeout=8)
        if resp.status_code == 200:
            payload = resp.json()
            lista = payload.get("data") or []
            mapa = {}
            for item in lista:
                sid = item.get("id")
                nome = (item.get("name") or item.get("nome") or "").strip()
                if sid is not None and nome:
                    mapa[int(sid)] = nome
            if mapa:
                _cache_sistemas_catalogo["mapa"] = mapa
                _cache_sistemas_catalogo["expira_em"] = agora_ts + 86400
                return mapa
    except Exception as e:
        print(f"[SABESP] Falha ao buscar catálogo /api/v4/sistemas: {e}")

    return _cache_sistemas_catalogo["mapa"]


def obter_mananciais_rmsp(forcar_atualizacao: bool = False):
    agora_ts = time.time()
    if (
        not forcar_atualizacao
        and _cache_mananciais["payload"]
        and agora_ts < _cache_mananciais["expira_em"]
    ):
        return _cache_mananciais["payload"]

    catalogo = _obter_catalogo_sistemas_sabesp(forcar=forcar_atualizacao)
    ultimo_erro = None

    for dias_atras in range(0, 4):
        data_consulta = (datetime.now() - timedelta(days=dias_atras)).strftime("%Y-%m-%d")
        url = SABESP_RESUMO_DIARIO_URL.replace("{data}", data_consulta)

        try:
            resp = http_requests.get(url, headers=_headers_sabesp(), timeout=8)
            if resp.status_code != 200:
                ultimo_erro = f"HTTP {resp.status_code} em {data_consulta}"
                continue

            payload = resp.json()
            registros = payload.get("data") or []
            if not registros:
                ultimo_erro = f"Sem dados publicados para {data_consulta}"
                continue

            sistemas = []
            data_boletim = data_consulta

            for item in registros:
                sid = item.get("idSistema")
                if sid is None or int(sid) not in IDS_SISTEMAS_PRINCIPAIS:
                    continue

                sid_int = int(sid)
                nome = catalogo.get(sid_int, f"Sistema {sid_int}")
                vol = _parse_float(item.get("volumeUtilArmazenadoPorcentagem"), casas=1)
                if vol is None:
                    continue

                if item.get("date"):
                    data_boletim = str(item["date"]).split("T")[0]

                sistemas.append({
                    "id": sid_int,
                    "nome": nome,
                    "volume_percentual": vol,
                    "variacao_dia": _parse_float(item.get("variacaoVolumeUtil"), casas=2),
                    "volume_util_hm3": _parse_float(item.get("volumeUtilArmazenadoHm3"), casas=2),
                    "chuva_dia_mm": _parse_float(item.get("chuva"), casas=1),
                    "chuva_mes_mm": _parse_float(item.get("chuvaAcumuladaNoMes"), casas=1),
                })

            if sistemas:
                sistemas.sort(key=lambda s: ORDEM_SISTEMAS_PRINCIPAIS.index(s["id"]))
                resultado = {
                    "fonte": "Sabesp — Portal dos Mananciais (API v4)",
                    "status": "online",
                    "data_referencia": data_boletim,
                    "atualizado_em": datetime.now().isoformat(timespec="seconds"),
                    "sistemas": sistemas,
                }
                _cache_mananciais["payload"] = resultado
                _cache_mananciais["expira_em"] = agora_ts + 1800
                _salvar_cache_mananciais_db(data_boletim, sistemas)
                return resultado

        except Exception as e:
            ultimo_erro = str(e)

    cache_db = _ler_cache_mananciais_db()
    if cache_db:
        _cache_mananciais["payload"] = cache_db
        _cache_mananciais["expira_em"] = agora_ts + 300
        return cache_db

    return {
        "fonte": "Sabesp — Portal dos Mananciais (API v4)",
        "status": "indisponivel",
        "data_referencia": None,
        "erro": ultimo_erro or "Boletim da Sabesp indisponível no momento.",
        "sistemas": [],
    }
