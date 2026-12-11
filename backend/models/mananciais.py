import sqlite3
import json
from datetime import datetime
from config import DB_FILE, IDS_SISTEMAS_PRINCIPAIS


def _salvar_cache_mananciais_db(data_referencia: str, sistemas: list):
    agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute(
        """
        INSERT OR REPLACE INTO cache_mananciais (id, data_referencia, atualizado_em, sistemas_json)
        VALUES (1, ?, ?, ?)
        """,
        (data_referencia, agora, json.dumps(sistemas, ensure_ascii=False)),
    )
    conn.commit()
    conn.close()


def _ler_cache_mananciais_db():
    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    row = conn.execute(
        "SELECT data_referencia, atualizado_em, sistemas_json FROM cache_mananciais WHERE id = 1"
    ).fetchone()
    conn.close()
    if not row:
        return None
    sistemas_salvos = [
        s for s in json.loads(row["sistemas_json"])
        if s.get("id") in IDS_SISTEMAS_PRINCIPAIS
    ]
    if not sistemas_salvos:
        return None
    return {
        "fonte": "Sabesp — Portal dos Mananciais (cache local)",
        "status": "cache_persistido",
        "data_referencia": row["data_referencia"],
        "atualizado_em": row["atualizado_em"],
        "sistemas": sistemas_salvos,
    }
