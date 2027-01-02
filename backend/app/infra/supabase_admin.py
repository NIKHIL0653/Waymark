"""Thin Supabase Auth Admin API client for store-mandated account deletion."""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.request
from typing import Protocol

from app.core.errors import DomainError
from app.core.logging import get_logger

DEFAULT_TIMEOUT_SECONDS = 8.0
MAX_RETRIES = 2


class SupabaseAdminClient(Protocol):
    """Interface for deleting a user from Supabase Auth."""

    def delete_auth_user(self, user_id: str, *, request_id: str = "") -> bool: ...


class HttpSupabaseAdminClient:
    """Calls DELETE /auth/v1/admin/users/{id} using the service role key."""

    def __init__(
        self,
        supabase_url: str,
        service_role_key: str,
        *,
        timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
        max_retries: int = MAX_RETRIES,
    ) -> None:
        self._base_url = supabase_url.strip().rstrip("/")
        self._service_role_key = service_role_key.strip()
        self._timeout = timeout_seconds
        self._max_retries = max_retries
        self._logger = get_logger("supabase_admin")

    @property
    def configured(self) -> bool:
        return bool(self._base_url and self._service_role_key)

    def delete_auth_user(self, user_id: str, *, request_id: str = "") -> bool:
        if not self.configured:
            self._logger.info(
                "supabase_admin_unconfigured",
                request_id=request_id,
                detail="Skipping remote Supabase Auth deletion because URL or service role key is unset.",
            )
            return False

        url = f"{self._base_url}/auth/v1/admin/users/{user_id}"
        headers = {
            "Authorization": f"Bearer {self._service_role_key}",
            "apikey": self._service_role_key,
            "Content-Type": "application/json",
        }
        payload = json.dumps({"should_soft_delete": False}).encode("utf-8")
        req = urllib.request.Request(url=url, data=payload, headers=headers, method="DELETE")
        last_err: Exception | None = None

        for attempt in range(self._max_retries + 1):
            start = time.perf_counter()
            try:
                with urllib.request.urlopen(req, timeout=self._timeout) as resp:
                    status = int(getattr(resp, "status", 200))
                    latency_ms = round((time.perf_counter() - start) * 1000, 1)
                    if 200 <= status < 300:
                        self._logger.info(
                            "supabase_auth_user_deleted",
                            request_id=request_id,
                            status=status,
                            latency_ms=latency_ms,
                        )
                        return True
            except urllib.error.HTTPError as exc:
                latency_ms = round((time.perf_counter() - start) * 1000, 1)
                if exc.code == 404:
                    self._logger.info(
                        "supabase_auth_user_already_absent",
                        request_id=request_id,
                        status=404,
                        latency_ms=latency_ms,
                    )
                    return True
                last_err = exc
                self._logger.warning(
                    "supabase_auth_delete_http_error",
                    request_id=request_id,
                    status=exc.code,
                    attempt=attempt + 1,
                    latency_ms=latency_ms,
                    error_code=f"http_{exc.code}",
                )
                if 400 <= exc.code < 500:
                    break
            except (urllib.error.URLError, TimeoutError, OSError) as exc:
                latency_ms = round((time.perf_counter() - start) * 1000, 1)
                last_err = exc
                self._logger.warning(
                    "supabase_auth_delete_network_error",
                    request_id=request_id,
                    attempt=attempt + 1,
                    latency_ms=latency_ms,
                    error_code=exc.__class__.__name__,
                )
            if attempt < self._max_retries:
                time.sleep(0.25 * (2**attempt))

        raise DomainError(
            "Could not delete authentication record at this time. Please retry.",
            code="auth_deletion_failed",
            status_code=502,
        ) from last_err

    def create_auth_user(
        self,
        email: str,
        password: str,
        display_name: str = "",
        *,
        email_confirm: bool = True,
        request_id: str = "",
    ) -> str:
        """Create a confirmed Supabase Auth user via Admin API only after OTP verification."""
        if not self.configured:
            raise DomainError(
                "Supabase Admin API is not configured on this server.",
                code="supabase_admin_unconfigured",
                status_code=503,
            )

        url = f"{self._base_url}/auth/v1/admin/users"
        headers = {
            "Authorization": f"Bearer {self._service_role_key}",
            "apikey": self._service_role_key,
            "Content-Type": "application/json",
        }
        payload_dict: dict[str, object] = {
            "email": email.strip().lower(),
            "password": password,
            "email_confirm": email_confirm,
        }
        if display_name.strip():
            payload_dict["user_metadata"] = {"full_name": display_name.strip()}
        payload = json.dumps(payload_dict).encode("utf-8")
        req = urllib.request.Request(url=url, data=payload, headers=headers, method="POST")

        start = time.perf_counter()
        try:
            with urllib.request.urlopen(req, timeout=self._timeout) as resp:
                raw = resp.read().decode("utf-8", errors="ignore")
                parsed = json.loads(raw) if raw else {}
                user_id = str(parsed.get("id") or "")
                latency_ms = round((time.perf_counter() - start) * 1000, 1)
                self._logger.info(
                    "supabase_auth_user_created",
                    request_id=request_id,
                    latency_ms=latency_ms,
                )
                return user_id
        except urllib.error.HTTPError as exc:
            raw = exc.read().decode("utf-8", errors="ignore")
            lower = raw.lower()
            if exc.code in {409, 422} and ("already" in lower or "exists" in lower or "registered" in lower):
                from app.core.errors import ConflictError

                raise ConflictError(
                    "An account with this email already exists. Please log in instead.",
                    code="email_taken",
                ) from exc
            self._logger.warning(
                "supabase_auth_create_http_error",
                request_id=request_id,
                status=exc.code,
                error_code=f"http_{exc.code}",
            )
            raise DomainError(
                "Could not create account at this time. Please retry.",
                code="auth_creation_failed",
                status_code=502,
            ) from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            self._logger.warning(
                "supabase_auth_create_network_error",
                request_id=request_id,
                error_code=exc.__class__.__name__,
            )
            raise DomainError(
                "Could not reach authentication service. Please retry.",
                code="auth_creation_failed",
                status_code=502,
            ) from exc
