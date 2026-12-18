"""Outgoing e-mail over SMTP. Any provider works; the settings say which."""

import smtplib
import ssl
from email.message import EmailMessage

from oritank.config import Settings

TIMEOUT_SECONDS = 15

RESET_TEXT = {
    "fr": (
        "oritank : nouveau mot de passe",
        "Pour choisir un nouveau mot de passe, ouvre ce lien :\n\n{link}\n\n"
        "Il marche une seule fois, pendant {minutes} minutes.\n"
        "Si tu n'as rien demandé, ignore cet e-mail : ton mot de passe ne change pas.\n",
    ),
    "en": (
        "oritank: new password",
        "To choose a new password, open this link:\n\n{link}\n\n"
        "It works once, for {minutes} minutes.\n"
        "If you didn't ask for it, ignore this email: your password stays the same.\n",
    ),
}


def is_configured(settings: Settings) -> bool:
    return bool(settings.smtp_host and settings.mail_from and settings.public_url)


def send(settings: Settings, to: str, subject: str, text: str) -> None:
    message = EmailMessage()
    message["From"] = settings.mail_from
    message["To"] = to
    message["Subject"] = subject
    message.set_content(text)
    tls = ssl.create_default_context()
    if settings.smtp_port == 465:
        smtp = smtplib.SMTP_SSL(
            settings.smtp_host, settings.smtp_port, timeout=TIMEOUT_SECONDS, context=tls
        )
    else:
        smtp = smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=TIMEOUT_SECONDS)
    with smtp:
        if settings.smtp_port != 465:
            smtp.starttls(context=tls)
        if settings.smtp_user:
            smtp.login(settings.smtp_user, settings.smtp_password)
        smtp.send_message(message)


def send_password_reset(settings: Settings, to: str, language: str, token: str) -> None:
    subject, text = RESET_TEXT.get(language, RESET_TEXT["fr"])
    # After the #, the token never reaches a server log or a Referer header.
    link = f"{settings.public_url.rstrip('/')}/reset-password#{token}"
    send(settings, to, subject, text.format(link=link, minutes=settings.reset_minutes))
