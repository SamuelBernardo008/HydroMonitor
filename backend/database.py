"""Inicialização do banco (SQLite local ou PostgreSQL em nuvem) e persistência."""
import json
import re
import sqlite3
from datetime import datetime, timezone, timedelta

try:
    from zoneinfo import ZoneInfo
    FUSO_BRASILIA = ZoneInfo("America/Sao_Paulo")
except Exception:
    FUSO_BRASILIA = timezone(timedelta(hours=-3))

try:
    import psycopg2
    import psycopg2.extras
    import psycopg2.pool
    HAS_PSYCOPG2 = True
except ImportError:
    psycopg2 = None
    HAS_PSYCOPG2 = False

from config import (
    DB_FILE, DATABASE_URL, DISTANCIA_CHEIO_CM, PROFUNDIDADE_PADRAO_CM,
    LIMIAR_MUDANCA_DISTANCIA_CM, LIMIAR_MUDANCA_LUZ, LIMIAR_TAMPA_LUZ,
    IDS_SISTEMAS_PRINCIPAIS,
)

USAR_POSTGRES = bool(DATABASE_URL)

DB_INTEGRITY_ERRORS = (
    (sqlite3.IntegrityError, psycopg2.IntegrityError)
    if HAS_PSYCOPG2
    else (sqlite3.IntegrityError,)
)

_TABELAS_COM_ID = {
    "leituras",
    "dispositivos",
    "comandos",
    "usuarios",
    "codigos_recuperacao",
    "unidades_sp",
}

_pg_pool = None


def agora_brasilia_iso() -> str:
    """Retorna o carimbo de data/hora atual no fuso oficial de Brasília (UTC-3)."""
    return datetime.now(FUSO_BRASILIA).isoformat(timespec="seconds")


def _obter_pool_postgres():
    global _pg_pool
    if _pg_pool is None:
        _pg_pool = psycopg2.pool.ThreadedConnectionPool(
            minconn=1,
            maxconn=5,
            dsn=DATABASE_URL,
            connect_timeout=10,
        )
    return _pg_pool


class _PgRow(dict):
    """Linha compatível tanto com acesso por nome (`row['id']`) quanto índice (`row[0]`)."""

    def __getitem__(self, key):
        if isinstance(key, int):
            return list(self.values())[key]
        return super().__getitem__(key)


def _converter_placeholders_pg(sql: str) -> str:
    """Converte placeholders `?` do SQLite para `%s` do PostgreSQL fora de aspas."""
    out = []
    em_aspas = False
    i = 0
    n = len(sql)
    while i < n:
        ch = sql[i]
        if ch == "'":
            out.append(ch)
            if em_aspas and i + 1 < n and sql[i + 1] == "'":
                out.append("'")
                i += 2
                continue
            em_aspas = not em_aspas
        elif ch == "?" and not em_aspas:
            out.append("%s")
        else:
            out.append(ch)
        i += 1
    return "".join(out)


def _adaptar_sql_pg(sql: str) -> tuple[str, bool]:
    """Adapta sintaxe SQLite pontual para PostgreSQL e indica se retorna `id`."""
    texto = sql.strip()
    if texto.upper().startswith("PRAGMA"):
        return "", False

    retorna_id = False

    if re.match(r"^INSERT\s+OR\s+IGNORE\s+INTO\s+", texto, flags=re.IGNORECASE):
        texto = re.sub(
            r"^INSERT\s+OR\s+IGNORE\s+INTO\s+",
            "INSERT INTO ",
            texto,
            count=1,
            flags=re.IGNORECASE,
        )
        if "ON CONFLICT" not in texto.upper():
            texto = f"{texto.rstrip(';')} ON CONFLICT DO NOTHING"
    elif re.match(r"^INSERT\s+OR\s+REPLACE\s+INTO\s+cache_mananciais\b", texto, flags=re.IGNORECASE):
        texto = re.sub(
            r"^INSERT\s+OR\s+REPLACE\s+INTO\s+",
            "INSERT INTO ",
            texto,
            count=1,
            flags=re.IGNORECASE,
        )
        texto = (
            f"{texto.rstrip(';')} ON CONFLICT (id) DO UPDATE SET "
            "data_referencia = EXCLUDED.data_referencia, "
            "atualizado_em = EXCLUDED.atualizado_em, "
            "sistemas_json = EXCLUDED.sistemas_json"
        )
    else:
        match_insert = re.match(r"^INSERT\s+INTO\s+([a-zA-Z0-9_]+)", texto, flags=re.IGNORECASE)
        if match_insert and "RETURNING" not in texto.upper():
            tabela = match_insert.group(1).lower()
            if tabela in _TABELAS_COM_ID:
                texto = f"{texto.rstrip(';')} RETURNING id"
                retorna_id = True

    return _converter_placeholders_pg(texto), retorna_id


class _PgCursorWrapper:
    def __init__(self, raw_cursor):
        self._cur = raw_cursor
        self.lastrowid = None

    @property
    def rowcount(self):
        return self._cur.rowcount

    def execute(self, sql: str, params=()):
        adaptado, retorna_id = _adaptar_sql_pg(sql)
        if not adaptado:
            self.lastrowid = None
            return self
        self._cur.execute(adaptado, params or ())
        if retorna_id:
            row = self._cur.fetchone()
            self.lastrowid = row["id"] if row else None
        else:
            self.lastrowid = None
        return self

    def executemany(self, sql: str, seq_of_params):
        adaptado, _ = _adaptar_sql_pg(sql)
        if not adaptado:
            return self
        self._cur.executemany(adaptado, seq_of_params)
        return self

    def fetchone(self):
        row = self._cur.fetchone()
        return _PgRow(row) if row is not None else None

    def fetchall(self):
        return [_PgRow(r) for r in self._cur.fetchall()]


class _PgConnectionWrapper:
    def __init__(self, raw_conn, from_pool=False):
        self._conn = raw_conn
        self._from_pool = from_pool
        self._closed = False

    def cursor(self):
        return _PgCursorWrapper(
            self._conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        )

    def execute(self, sql: str, params=()):
        cur = self.cursor()
        cur.execute(sql, params)
        return cur

    def commit(self):
        self._conn.commit()

    def close(self):
        if self._closed:
            return
        self._closed = True
        if self._from_pool and _pg_pool is not None:
            try:
                self._conn.rollback()
                _pg_pool.putconn(self._conn)
                return
            except Exception:
                pass
        try:
            self._conn.close()
        except Exception:
            pass


def get_db_connection(row_factory=None):
    """Reaproveita conexões PostgreSQL via pool ou abre SQLite local."""
    if USAR_POSTGRES:
        if not HAS_PSYCOPG2:
            raise RuntimeError("DATABASE_URL definida, mas psycopg2-binary não está instalado.")
        pool = _obter_pool_postgres()
        raw_conn = pool.getconn()
        try:
            with raw_conn.cursor() as cur:
                cur.execute("SELECT 1")
        except Exception:
            try:
                pool.putconn(raw_conn, close=True)
            except Exception:
                pass
            raw_conn = pool.getconn()
        return _PgConnectionWrapper(raw_conn, from_pool=True)

    conn = sqlite3.connect(DB_FILE, timeout=15.0)
    if row_factory is not None:
        conn.row_factory = row_factory
    conn.execute("PRAGMA busy_timeout = 15000")
    return conn


def _init_db_postgres():
    conn = get_db_connection()
    cursor = conn.cursor()

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS leituras (
            id SERIAL PRIMARY KEY,
            device_id TEXT DEFAULT 'HS-001',
            timestamp TEXT,
            distancia_cm DOUBLE PRECISION,
            luz INTEGER,
            nivel INTEGER,
            alarme_silenciado INTEGER,
            modo_manual INTEGER,
            servo_angulo INTEGER
        )
    """)

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS dispositivos_fabrica (
            device_id TEXT PRIMARY KEY,
            modelo TEXT NOT NULL,
            lote TEXT NOT NULL,
            fabricado_em TEXT
        )
    """)

    agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    lote_fabrica = [
        ("HS-001", "HydroSaver v1 (Protótipo Físico)", "LOTE-2026-01", agora),
    ] + [
        (f"HS-{i:03d}", "HydroSaver v1 (Simulação Wokwi)", "LOTE-2026-02", agora)
        for i in range(2, 11)
    ]
    cursor.executemany(
        """
        INSERT INTO dispositivos_fabrica (device_id, modelo, lote, fabricado_em)
        VALUES (?, ?, ?, ?)
        ON CONFLICT (device_id) DO NOTHING
        """,
        lote_fabrica,
    )

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS dispositivos (
            id SERIAL PRIMARY KEY,
            usuario_id INTEGER NOT NULL,
            device_id TEXT NOT NULL,
            apelido TEXT NOT NULL,
            profundidade_cm DOUBLE PRECISION DEFAULT 28.0,
            conectado INTEGER DEFAULT 1,
            criado_em TEXT,
            UNIQUE(usuario_id, device_id)
        )
    """)

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS comandos (
            id SERIAL PRIMARY KEY,
            device_id TEXT,
            comando TEXT,
            comando_id TEXT,
            executado INTEGER DEFAULT 0,
            status TEXT DEFAULT 'pendente',
            criado_em TEXT,
            respondido_em TEXT
        )
    """)

    cursor.execute("""
        CREATE INDEX IF NOT EXISTS idx_comandos_comando_id
        ON comandos (comando_id)
    """)

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS usuarios (
            id SERIAL PRIMARY KEY,
            nome TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            senha_hash TEXT NOT NULL,
            foto_url TEXT,
            criado_em TEXT
        )
    """)

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS codigos_recuperacao (
            id SERIAL PRIMARY KEY,
            email TEXT NOT NULL,
            codigo TEXT NOT NULL,
            expira_em TEXT NOT NULL,
            usado INTEGER DEFAULT 0
        )
    """)

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS unidades_sp (
            id SERIAL PRIMARY KEY,
            usuario_id INTEGER,
            device_id TEXT,
            tipo_imovel TEXT DEFAULT 'Residencial',
            cep TEXT NOT NULL,
            logradouro TEXT,
            bairro TEXT NOT NULL,
            zona TEXT NOT NULL,
            nivel_percentual INTEGER,
            status TEXT DEFAULT 'AGUARDANDO_DADOS',
            atualizado_em TEXT
        )
    """)

    cursor.execute("DROP INDEX IF EXISTS idx_dispositivos_device_unico")
    cursor.execute("UPDATE dispositivos SET device_id = UPPER(TRIM(device_id))")
    cursor.execute(
        "UPDATE unidades_sp SET device_id = UPPER(TRIM(device_id)) WHERE device_id IS NOT NULL"
    )
    cursor.execute(
        "DELETE FROM dispositivos WHERE usuario_id NOT IN (SELECT id FROM usuarios)"
    )
    cursor.execute("""
        DELETE FROM unidades_sp
        WHERE usuario_id IS NULL
           OR device_id IS NULL
           OR TRIM(device_id) = ''
           OR cep IS NULL
           OR TRIM(cep) = ''
           OR NOT EXISTS (
               SELECT 1 FROM dispositivos d
               WHERE d.usuario_id = unidades_sp.usuario_id
                 AND UPPER(d.device_id) = UPPER(unidades_sp.device_id)
           )
    """)
    cursor.execute("""
        CREATE UNIQUE INDEX IF NOT EXISTS idx_unidades_sp_device_unico
        ON unidades_sp (UPPER(device_id))
    """)

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS cache_mananciais (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            data_referencia TEXT,
            atualizado_em TEXT,
            sistemas_json TEXT NOT NULL
        )
    """)

    conn.commit()
    conn.close()


def init_db():
    if USAR_POSTGRES:
        _init_db_postgres()
        return

    conn = get_db_connection()
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA synchronous = NORMAL")
    cursor = conn.cursor()
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS leituras (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            device_id TEXT DEFAULT 'HS-001',
            timestamp TEXT,
            distancia_cm REAL,
            luz INTEGER,
            nivel INTEGER,
            alarme_silenciado BOOLEAN,
            modo_manual BOOLEAN,
            servo_angulo INTEGER
        )
    """)

    colunas_leituras = [
        row[1] for row in cursor.execute("PRAGMA table_info(leituras)").fetchall()
    ]
    if "device_id" not in colunas_leituras:
        cursor.execute("ALTER TABLE leituras ADD COLUMN device_id TEXT DEFAULT 'HS-001'")

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS dispositivos_fabrica (
            device_id TEXT PRIMARY KEY,
            modelo TEXT NOT NULL,
            lote TEXT NOT NULL,
            fabricado_em TEXT
        )
    """)

    agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    lote_fabrica = [
        ("HS-001", "HydroSaver v1 (Protótipo Físico)", "LOTE-2026-01", agora),
    ] + [
        (f"HS-{i:03d}", "HydroSaver v1 (Simulação Wokwi)", "LOTE-2026-02", agora)
        for i in range(2, 11)
    ]
    cursor.executemany(
        """
        INSERT OR IGNORE INTO dispositivos_fabrica (device_id, modelo, lote, fabricado_em)
        VALUES (?, ?, ?, ?)
        """,
        lote_fabrica,
    )

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS dispositivos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            usuario_id INTEGER NOT NULL,
            device_id TEXT NOT NULL,
            apelido TEXT NOT NULL,
            profundidade_cm REAL DEFAULT 28.0,
            conectado BOOLEAN DEFAULT 1,
            criado_em TEXT,
            UNIQUE(usuario_id, device_id)
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS comandos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            device_id TEXT,
            comando TEXT,
            comando_id TEXT,
            executado BOOLEAN DEFAULT 0,
            status TEXT DEFAULT 'pendente',
            criado_em TEXT,
            respondido_em TEXT
        )
    """)

    colunas_comandos = [
        row[1] for row in cursor.execute("PRAGMA table_info(comandos)").fetchall()
    ]
    if "device_id" not in colunas_comandos:
        cursor.execute("ALTER TABLE comandos ADD COLUMN device_id TEXT")
    if "comando_id" not in colunas_comandos:
        cursor.execute("ALTER TABLE comandos ADD COLUMN comando_id TEXT")
    if "status" not in colunas_comandos:
        cursor.execute("ALTER TABLE comandos ADD COLUMN status TEXT DEFAULT 'pendente'")
    if "criado_em" not in colunas_comandos:
        cursor.execute("ALTER TABLE comandos ADD COLUMN criado_em TEXT")
    if "respondido_em" not in colunas_comandos:
        cursor.execute("ALTER TABLE comandos ADD COLUMN respondido_em TEXT")

    cursor.execute("""
        CREATE INDEX IF NOT EXISTS idx_comandos_comando_id
        ON comandos (comando_id)
    """)

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS usuarios (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nome TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            senha_hash TEXT NOT NULL,
            foto_url TEXT,
            criado_em TEXT
        )
    """)

    colunas_usuarios = [
        row[1] for row in cursor.execute("PRAGMA table_info(usuarios)").fetchall()
    ]
    if "foto_url" not in colunas_usuarios:
        cursor.execute("ALTER TABLE usuarios ADD COLUMN foto_url TEXT")

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS codigos_recuperacao (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email TEXT NOT NULL,
            codigo TEXT NOT NULL,
            expira_em TEXT NOT NULL,
            usado BOOLEAN DEFAULT 0
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS unidades_sp (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            usuario_id INTEGER,
            device_id TEXT,
            tipo_imovel TEXT DEFAULT 'Residencial',
            cep TEXT NOT NULL,
            logradouro TEXT,
            bairro TEXT NOT NULL,
            zona TEXT NOT NULL,
            nivel_percentual INTEGER,
            status TEXT DEFAULT 'AGUARDANDO_DADOS',
            atualizado_em TEXT
        )
    """)

    colunas_unidades = [
        row[1] for row in cursor.execute("PRAGMA table_info(unidades_sp)").fetchall()
    ]
    if "device_id" not in colunas_unidades:
        cursor.execute("ALTER TABLE unidades_sp ADD COLUMN device_id TEXT")
    if "tipo_imovel" not in colunas_unidades:
        cursor.execute("ALTER TABLE unidades_sp ADD COLUMN tipo_imovel TEXT DEFAULT 'Residencial'")

    cursor.execute("DROP INDEX IF EXISTS idx_dispositivos_device_unico")

    cursor.execute("UPDATE dispositivos SET device_id = UPPER(TRIM(device_id))")
    cursor.execute(
        "UPDATE unidades_sp SET device_id = UPPER(TRIM(device_id)) WHERE device_id IS NOT NULL"
    )

    cursor.execute(
        "DELETE FROM dispositivos WHERE usuario_id NOT IN (SELECT id FROM usuarios)"
    )

    cursor.execute("""
        DELETE FROM dispositivos
        WHERE id NOT IN (
            SELECT MIN(id)
            FROM dispositivos
            GROUP BY usuario_id, UPPER(device_id)
        )
    """)

    cursor.execute("""
        DELETE FROM unidades_sp
        WHERE usuario_id IS NULL
           OR device_id IS NULL
           OR TRIM(device_id) = ''
           OR cep IS NULL
           OR TRIM(cep) = ''
           OR NOT EXISTS (
               SELECT 1 FROM dispositivos d
               WHERE d.usuario_id = unidades_sp.usuario_id
                 AND UPPER(d.device_id) = UPPER(unidades_sp.device_id)
           )
    """)

    cursor.execute("""
        DELETE FROM unidades_sp
        WHERE id NOT IN (
            SELECT MIN(id)
            FROM unidades_sp
            GROUP BY UPPER(device_id)
        )
    """)

    cursor.execute("""
        CREATE UNIQUE INDEX IF NOT EXISTS idx_unidades_sp_device_unico
        ON unidades_sp (UPPER(device_id))
    """)

    cursor.execute("""
        UPDATE unidades_sp
        SET nivel_percentual = NULL,
            status = 'AGUARDANDO_DADOS'
        WHERE nivel_percentual = 100
          AND NOT EXISTS (
              SELECT 1 FROM leituras l
              WHERE UPPER(l.device_id) = UPPER(unidades_sp.device_id)
          )
    """)

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS cache_mananciais (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            data_referencia TEXT,
            atualizado_em TEXT,
            sistemas_json TEXT NOT NULL
        )
    """)

    conn.commit()
    conn.close()


def registrar_comando_enviado(device_id: str, comando: str, comando_id: str | None = None) -> int:
    """Registra o envio de um comando MQTT aguardando confirmação (ACK) do dispositivo."""
    agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute(
        """
        INSERT INTO comandos (device_id, comando, comando_id, executado, status, criado_em)
        VALUES (?, ?, ?, 0, 'enviado', ?)
        """,
        (device_id.strip().upper(), comando, comando_id, agora),
    )
    row_id = cursor.lastrowid
    conn.commit()
    conn.close()
    return row_id


def registrar_ack_comando(device_id: str, comando_id: str, status_ack: str) -> bool:
    """Atualiza no banco a confirmação (`executado` ou `recusado`) publicada pelo ESP32."""
    if not device_id or not comando_id or status_ack not in {"executado", "recusado"}:
        return False

    agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    executado_flag = 1 if status_ack == "executado" else 0

    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute(
        """
        UPDATE comandos
        SET executado = ?, status = ?, respondido_em = ?
        WHERE comando_id = ? AND UPPER(device_id) = UPPER(?)
        """,
        (executado_flag, status_ack, agora, comando_id.strip().lower(), device_id.strip().upper()),
    )
    alterados = cursor.rowcount
    conn.commit()
    conn.close()
    return alterados > 0


def obter_comando_por_id(comando_id: str) -> dict | None:
    """Consulta o estado atual de um comando pelo seu identificador hexadecimal."""
    if not comando_id:
        return None
    conn = get_db_connection(row_factory=sqlite3.Row)
    row = conn.execute(
        """
        SELECT id, device_id, comando, comando_id, executado, status, criado_em, respondido_em
        FROM comandos
        WHERE comando_id = ?
        ORDER BY id DESC
        LIMIT 1
        """,
        (comando_id.strip().lower(),),
    ).fetchone()
    conn.close()
    if not row:
        return None
    return {
        "id": row["id"],
        "device_id": row["device_id"],
        "comando": row["comando"],
        "comando_id": row["comando_id"],
        "executado": bool(row["executado"]),
        "status": row["status"],
        "criado_em": row["criado_em"],
        "respondido_em": row["respondido_em"],
    }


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


def calcular_percentual_reservatorio(distancia_cm: float, profundidade_cm: float, nivel: int) -> int:
    if nivel == 0 or profundidade_cm <= DISTANCIA_CHEIO_CM:
        return 0
    faixa_util = profundidade_cm - DISTANCIA_CHEIO_CM
    bruto = ((profundidade_cm - distancia_cm) / faixa_util) * 100.0
    return max(0, min(100, round(bruto)))


def houve_mudanca_brusca(ultimo_registro, nova_distancia, nova_luz, novo_nivel, novo_alarme, novo_manual, novo_servo):
    if ultimo_registro is None:
        return True

    ult_dist = float(ultimo_registro["distancia_cm"] or 0)
    ult_luz = int(ultimo_registro["luz"] or 0)
    ult_nivel = int(ultimo_registro["nivel"] or 0)
    ult_alarme = 1 if ultimo_registro["alarme_silenciado"] else 0
    ult_manual = 1 if ultimo_registro["modo_manual"] else 0
    ult_servo = int(ultimo_registro["servo_angulo"] or 0)

    if abs(nova_distancia - ult_dist) >= LIMIAR_MUDANCA_DISTANCIA_CM:
        return True
    if novo_nivel != ult_nivel:
        return True

    tampa_antes = ult_luz > LIMIAR_TAMPA_LUZ
    tampa_agora = nova_luz > LIMIAR_TAMPA_LUZ
    if tampa_antes != tampa_agora or abs(nova_luz - ult_luz) >= LIMIAR_MUDANCA_LUZ:
        return True

    if novo_servo != ult_servo or novo_alarme != ult_alarme or novo_manual != ult_manual:
        return True

    return False


def _telemetria_tem_sensor_valido(dados: dict) -> bool:
    """Verifica se a telemetria traz uma medição válida do ultrassônico."""
    sensor_valido = dados.get("sensor_valido")
    if isinstance(sensor_valido, bool):
        return sensor_valido

    try:
        nivel = int(dados.get("nivel", 0) or 0)
        distancia = float(dados.get("distancia_cm", dados.get("distancia", 0)) or 0)
    except (TypeError, ValueError):
        return False

    return nivel > 0 and distancia > 0


def salvar_leitura_no_banco(device_id, dados):
    if not device_id or not isinstance(dados, dict):
        return False

    if not _telemetria_tem_sensor_valido(dados):
        return False

    device_id_norm = str(device_id).strip().upper()

    conn = get_db_connection(row_factory=sqlite3.Row)
    cursor = conn.cursor()

    dispositivo_cadastrado = cursor.execute(
        "SELECT id FROM dispositivos WHERE UPPER(device_id) = ? LIMIT 1",
        (device_id_norm,),
    ).fetchone()

    if not dispositivo_cadastrado:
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
        WHERE UPPER(device_id) = ?
        ORDER BY id DESC
        LIMIT 1
        """,
        (device_id_norm,),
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

    agora = agora_brasilia_iso()
    cursor.execute(
        """
        INSERT INTO leituras (device_id, timestamp, distancia_cm, luz, nivel, alarme_silenciado, modo_manual, servo_angulo)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            device_id_norm,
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


def sincronizar_unidade_mapa(device_id: str, dados: dict):
    """Atualiza em tempo real o ponto georreferenciado no mapa de São Paulo via telemetria MQTT."""
    if not device_id or not isinstance(dados, dict):
        return

    if not _telemetria_tem_sensor_valido(dados):
        return

    conn = get_db_connection(row_factory=sqlite3.Row)
    cursor = conn.cursor()

    unidade = cursor.execute(
        """
        SELECT u.id, u.nivel_percentual, u.status
        FROM unidades_sp u
        INNER JOIN dispositivos d
            ON d.usuario_id = u.usuario_id
           AND UPPER(d.device_id) = UPPER(u.device_id)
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
            "SELECT profundidade_cm FROM dispositivos WHERE UPPER(device_id) = UPPER(?) LIMIT 1",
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


def _salvar_cache_mananciais_db(data_referencia: str, sistemas: list):
    agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    conn = get_db_connection()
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
    conn = get_db_connection(row_factory=sqlite3.Row)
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