"""Email delivery adapters for OTP verification (stdlib HTTP, explicit timeouts)."""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from typing import Protocol

from app.core.errors import DomainError
from app.core.logging import get_logger


def _mask_email(email: str) -> str:
    if "@" not in email:
        return "***"
    local, domain = email.split("@", 1)
    prefix = local[:2] if len(local) >= 2 else local[:1]
    return f"{prefix}***@{domain}"


class EmailSender(Protocol):
    def send_otp(self, to_email: str, code: str, purpose: str, request_id: str) -> None: ...


class EmailDeliveryError(DomainError):
    code = "email_send_failed"
    status_code = 503


class UnconfiguredEmailSender:
    """Fails loudly when deployed without RESEND_API_KEY instead of pretending mail was sent."""

    def send_otp(self, to_email: str, code: str, purpose: str, request_id: str) -> None:
        raise EmailDeliveryError(
            "Email delivery is not configured on this server. Add RESEND_API_KEY to GitHub Secrets and redeploy.",
            code="email_not_configured",
        )


class DevLogEmailSender:
    """Development/test sender that emits structured logs instead of hitting an external API."""

    def __init__(self, log_code: bool = True) -> None:
        self._logger = get_logger("email")
        self._log_code = log_code

    def send_otp(self, to_email: str, code: str, purpose: str, request_id: str) -> None:
        extra: dict[str, str] = {
            "request_id": request_id,
            "recipient": _mask_email(to_email),
            "purpose": purpose,
        }
        if self._log_code:
            extra["dev_otp_code"] = code
        self._logger.info("email_otp_dispatched_dev", extra=extra)


class ResendEmailSender:
    """Production email sender powered by Resend REST API with a bounded 5s timeout."""

    def __init__(self, api_key: str, from_address: str, timeout_seconds: float = 5.0) -> None:
        self._api_key = api_key.strip()
        self._from_address = from_address.strip()
        self._timeout = timeout_seconds
        self._logger = get_logger("email")

    def send_otp(self, to_email: str, code: str, purpose: str, request_id: str) -> None:
        heading = "Verify your email" if purpose == "verify_email" else "Your Waymark sign-in code"
        html = (
            '<div style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;'
            'background:#000;color:#ededed;padding:32px;border-radius:12px;max-width:420px;">'
            '<p style="color:#888;font-size:13px;margin:0 0 8px;">Waymark</p>'
            f'<h2 style="font-weight:500;font-size:20px;margin:0 0 12px;">{heading}</h2>'
            '<p style="color:#a1a1a1;font-size:14px;line-height:22px;margin:0 0 20px;">'
            'Enter this 6-digit code in the app. It expires in 10 minutes.</p>'
            '<div style="background:#111;border:1px solid #262626;border-radius:8px;'
            f'padding:16px;text-align:center;font-size:28px;letter-spacing:8px;color:#fff;">{code}</div>'
            '<p style="color:#666;font-size:12px;margin:20px 0 0;">'
            'If you did not request this code, you can ignore this email.</p>'
            '</div>'
        )
        payload = json.dumps(
            {
                "from": self._from_address,
                "to": [to_email],
                "subject": f"{code} is your Waymark code",
                "html": html,
            }
        ).encode("utf-8")

        req = urllib.request.Request(
            "https://api.resend.com/emails",
            data=payload,
            headers={
                "Authorization": f"Bearer {self._api_key}",
                "Content-Type": "application/json",
                "User-Agent": "waymark-api/0.1.0",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=self._timeout) as resp:
                resp.read()
        except urllib.error.HTTPError as exc:
            detail = ""
            try:
                raw = exc.read().decode("utf-8", errors="ignore")
                parsed = json.loads(raw)
                detail = str(parsed.get("message") or "").strip()
            except (json.JSONDecodeError, UnicodeDecodeError, ValueError):
                detail = ""
            self._logger.error(
                "email_otp_send_failed",
                extra={
                    "request_id": request_id,
                    "recipient": _mask_email(to_email),
                    "error_code": "email_send_failed",
                    "http_status": exc.code,
                    "provider_message": detail,
                },
            )
            if exc.code == 403 and "verify a domain" in detail.lower():
                raise EmailDeliveryError(
                    "Resend sandbox sender cannot email this address. Verify a domain in Resend and set EMAIL_FROM_ADDRESS."
                ) from exc
            raise EmailDeliveryError(detail or "Could not deliver verification email. Please try again.") from exc
        except (urllib.error.URLError, TimeoutError) as exc:
            self._logger.error(
                "email_otp_send_failed",
                extra={"request_id": request_id, "recipient": _mask_email(to_email), "error_code": "email_send_failed"},
            )
            raise EmailDeliveryError("Could not deliver verification email. Please try again.") from exc
