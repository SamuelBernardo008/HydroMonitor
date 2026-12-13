"""Funções compartilhadas de autenticação, tokens e recuperação de senha."""
import html
import secrets
import smtplib
import sqlite3
from datetime import datetime
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText

from flask import request
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer
from werkzeug.security import generate_password_hash

from config import SECRET_KEY, SMTP_SERVER, SMTP_PORT, SMTP_EMAIL, SMTP_PASSWORD
from database import get_db_connection

serializer = URLSafeTimedSerializer(SECRET_KEY)
TOKEN_MAX_AGE_SECONDS = 60 * 60 * 24 * 7  # 7 dias


def verificar_token(token: str, max_age: int = TOKEN_MAX_AGE_SECONDS) -> dict | None:
    """Valida a assinatura e a validade temporal de um token emitido no login."""
    if not token:
        return None
    try:
        dados = serializer.loads(token, max_age=max_age)
    except (BadSignature, SignatureExpired, Exception):
        return None

    if not isinstance(dados, dict) or not dados.get("user_id"):
        return None
    return dados


def obter_usuario_autenticado() -> dict | None:
    """Extrai e valida o token Bearer do cabeçalho Authorization da requisição atual."""
    auth_header = (request.headers.get("Authorization") or "").strip()
    if not auth_header.lower().startswith("bearer "):
        return None
    token = auth_header[7:].strip()
    return verificar_token(token)


def autenticar_ou_criar_usuario_social(nome, email, foto_url=None):
    email = email.strip().lower()
    nome = (nome or email.split("@")[0]).strip()
    foto_inicial = (foto_url or "").strip() or None
    agora = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    conn = get_db_connection(row_factory=sqlite3.Row)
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


def enviar_email_codigo(destinatario, nome, codigo):
    if not SMTP_EMAIL or not SMTP_PASSWORD:
        raise RuntimeError("SMTP_EMAIL ou SMTP_PASSWORD não configurados no .env.")

    nome_seguro = html.escape(str(nome or ""))
    codigo_seguro = html.escape(str(codigo or ""))

    msg = MIMEMultipart("alternative")
    msg["Subject"] = f"{codigo} é o seu código de recuperação - HydroMonitor"
    msg["From"] = f"HydroMonitor <{SMTP_EMAIL}>"
    msg["To"] = destinatario

    texto_simples = (
        f"Olá, {nome}!\n\n"
        f"Seu código de verificação para redefinir a senha no HydroMonitor é: {codigo}\n"
        f"Este código expira em 10 minutos.\n\n"
        f"Se você não solicitou essa alteração, ignore este e-mail."
    )

    html_corpo = f"""
    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 460px; margin: 0 auto; background: #0b1320; color: #e2e8f0; border-radius: 16px; padding: 32px; border: 1px solid rgba(0, 229, 255, 0.25);">
      <h2 style="margin: 0 0 8px; color: #00e5ff; letter-spacing: 1px;">HYDROMONITOR</h2>
      <p style="margin: 0 0 20px; font-size: 15px; color: #cbd5e1;">Olá, <strong>{nome_seguro}</strong>!</p>
      <p style="margin: 0 0 20px; font-size: 14px; line-height: 1.5; color: #94a3b8;">
        Recebemos uma solicitação para redefinir a senha da sua conta. Use o código abaixo para continuar:
      </p>
      <div style="background: rgba(0, 229, 255, 0.1); border: 1px solid rgba(0, 229, 255, 0.4); border-radius: 12px; padding: 18px; text-align: center; margin: 24px 0;">
        <span style="font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #ffffff; font-family: monospace;">{codigo_seguro}</span>
      </div>
      <p style="margin: 0; font-size: 13px; color: #64748b;">
        Este código expira em <strong>10 minutos</strong>. Se você não solicitou a troca de senha, apenas ignore esta mensagem.
      </p>
    </div>
    """

    msg.attach(MIMEText(texto_simples, "plain", "utf-8"))
    msg.attach(MIMEText(html_corpo, "html", "utf-8"))

    with smtplib.SMTP(SMTP_SERVER, SMTP_PORT, timeout=10) as server:
        server.starttls()
        server.login(SMTP_EMAIL, SMTP_PASSWORD)
        server.sendmail(SMTP_EMAIL, destinatario, msg.as_string())