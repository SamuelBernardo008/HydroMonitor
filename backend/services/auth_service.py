import secrets
import sqlite3
from datetime import datetime
from itsdangerous import URLSafeTimedSerializer
from werkzeug.security import generate_password_hash
from config import DB_FILE, SECRET_KEY

serializer = URLSafeTimedSerializer(SECRET_KEY)


def autenticar_ou_criar_usuario_social(nome, email, foto_url=None):
    email = email.strip().lower()
    nome = (nome or email.split("@")[0]).strip()
    foto_inicial = (foto_url or "").strip() or None
    agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()

    usuario = cursor.execute(
        "SELECT id, nome, email, foto_url FROM usuarios WHERE email = ?",
        (email,),
    ).fetchone()

    if not usuario:
        senha_aleatoria_hash = generate_password_hash(secrets.token_hex(32))
        cursor.execute(
            "INSERT INTO usuarios (nome, email, senha_hash, foto_url, criado_em) VALUES (?, ?, ?, ?, ?)",
            (nome, email, senha_aleatoria_hash, foto_inicial, agora),
        )
        conn.commit()
        user_id = cursor.lastrowid
        foto_salva = foto_inicial
    else:
        user_id = usuario["id"]
        nome = usuario["nome"]
        foto_salva = usuario["foto_url"]

    conn.close()

    token = serializer.dumps({"user_id": user_id, "email": email})
    return {
        "token": token,
        "usuario": {
            "id": user_id,
            "nome": nome,
            "email": email,
            "foto_url": foto_salva,
        },
    }
