"""Inicialização e migrações existentes do SQLite."""
import sqlite3
from datetime import datetime
from config import DB_FILE


def init_db():
    conn = sqlite3.connect(DB_FILE)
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
            executado BOOLEAN DEFAULT 0
        )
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

    # Remove o índice único 1:1 da tabela dispositivos para restaurar o modelo 1:N entre contas
    cursor.execute("DROP INDEX IF EXISTS idx_dispositivos_device_unico")

    # Normaliza device_id em caixa alta e sem espaços nas duas tabelas
    cursor.execute("UPDATE dispositivos SET device_id = UPPER(TRIM(device_id))")
    cursor.execute(
        "UPDATE unidades_sp SET device_id = UPPER(TRIM(device_id)) WHERE device_id IS NOT NULL"
    )

    # Remove vínculos órfãos de usuários inexistentes
    cursor.execute(
        "DELETE FROM dispositivos WHERE usuario_id NOT IN (SELECT id FROM usuarios)"
    )

    # Garante apenas 1 vínculo por (usuario_id, device_id) em dispositivos (1:N)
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
                 AND d.conectado = 1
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

    # No mapa (unidades_sp), cada dispositivo físico ocupa apenas 1 endereço/CEP por vez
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
