import smtplib
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from config import SMTP_SERVER, SMTP_PORT, SMTP_EMAIL, SMTP_PASSWORD


def enviar_email_codigo(destinatario, nome, codigo):
    if not SMTP_EMAIL or not SMTP_PASSWORD:
        raise RuntimeError("SMTP_EMAIL ou SMTP_PASSWORD não configurados no .env.")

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

    html = f"""
    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 460px; margin: 0 auto; background: #0b1320; color: #e2e8f0; border-radius: 16px; padding: 32px; border: 1px solid rgba(0, 229, 255, 0.25);">
      <h2 style="margin: 0 0 8px; color: #00e5ff; letter-spacing: 1px;">HIDROMONITOR</h2>
      <p style="margin: 0 0 20px; font-size: 15px; color: #cbd5e1;">Olá, <strong>{nome}</strong>!</p>
      <p style="margin: 0 0 20px; font-size: 14px; line-height: 1.5; color: #94a3b8;">
        Recebemos uma solicitação para redefinir a senha da sua conta. Use o código abaixo para continuar:
      </p>
      <div style="background: rgba(0, 229, 255, 0.1); border: 1px solid rgba(0, 229, 255, 0.4); border-radius: 12px; padding: 18px; text-align: center; margin: 24px 0;">
        <span style="font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #ffffff; font-family: monospace;">{codigo}</span>
      </div>
      <p style="margin: 0; font-size: 13px; color: #64748b;">
        Este código expira em <strong>10 minutos</strong>. Se você não solicitou a troca de senha, apenas ignore esta mensagem.
      </p>
    </div>
    """

    msg.attach(MIMEText(texto_simples, "plain", "utf-8"))
    msg.attach(MIMEText(html, "html", "utf-8"))

    with smtplib.SMTP(SMTP_SERVER, SMTP_PORT, timeout=10) as server:
        server.starttls()
        server.login(SMTP_EMAIL, SMTP_PASSWORD)
        server.sendmail(SMTP_EMAIL, destinatario, msg.as_string())
