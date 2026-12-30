"""Non-blocking Expo Push notification dispatcher (stdlib HTTP + bounded retries)."""

from __future__ import annotations

import json
import threading
import time
import urllib.error
import urllib.request
from typing import Any, Protocol

from app.core.logging import get_logger

EXPO_PUSH_ENDPOINT = "https://exp.host/--/api/v2/push/send"
PUSH_TIMEOUT_SECONDS = 4.0
PUSH_MAX_RETRIES = 2


class PushNotifier(Protocol):
    """Protocol for outbound push notification delivery."""

    def send(
        self,
        *,
        tokens: list[str],
        title: str,
        body: str,
        data: dict[str, Any] | None = None,
    ) -> None: ...


class NoOpPushNotifier:
    """Test/dev notifier that avoids outbound network calls."""

    def __init__(self) -> None:
        self.sent: list[dict[str, Any]] = []

    def send(
        self,
        *,
        tokens: list[str],
        title: str,
        body: str,
        data: dict[str, Any] | None = None,
    ) -> None:
        if not tokens:
            return
        self.sent.append({"tokens": list(tokens), "title": title, "body": body, "data": data or {}})


class ExpoPushNotifier:
    """Fire-and-forget Expo Push API client executed on a daemon thread."""

    def __init__(
        self,
        *,
        endpoint: str = EXPO_PUSH_ENDPOINT,
        timeout_seconds: float = PUSH_TIMEOUT_SECONDS,
        max_retries: int = PUSH_MAX_RETRIES,
    ) -> None:
        self._endpoint = endpoint
        self._timeout = timeout_seconds
        self._max_retries = max_retries
        self._logger = get_logger("push")

    def send(
        self,
        *,
        tokens: list[str],
        title: str,
        body: str,
        data: dict[str, Any] | None = None,
    ) -> None:
        valid_tokens = [t.strip() for t in tokens if t and t.strip()]
        if not valid_tokens:
            return
        messages = [
            {
                "to": token,
                "title": title[:120],
                "body": body[:240],
                "sound": "default",
                "data": data or {},
            }
            for token in valid_tokens
        ]
        thread = threading.Thread(
            target=self._dispatch_with_retry,
            args=(messages,),
            daemon=True,
        )
        thread.start()

    def _dispatch_with_retry(self, messages: list[dict[str, Any]]) -> None:
        payload = json.dumps(messages).encode("utf-8")
        req = urllib.request.Request(
            self._endpoint,
            data=payload,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
        )
        for attempt in range(self._max_retries + 1):
            start = time.perf_counter()
            try:
                with urllib.request.urlopen(req, timeout=self._timeout) as resp:
                    status_code = getattr(resp, "status", 200)
                    latency_ms = round((time.perf_counter() - start) * 1000, 2)
                    if 200 <= status_code < 300:
                        self._logger.info(
                            "expo_push_sent",
                            count=len(messages),
                            status_code=status_code,
                            latency_ms=latency_ms,
                            error_code="",
                        )
                        return
                    self._logger.warning(
                        "expo_push_unexpected_status",
                        count=len(messages),
                        status_code=status_code,
                        latency_ms=latency_ms,
                        error_code="push_http_error",
                    )
            except (urllib.error.URLError, TimeoutError, OSError) as exc:
                latency_ms = round((time.perf_counter() - start) * 1000, 2)
                self._logger.warning(
                    "expo_push_failed",
                    attempt=attempt + 1,
                    count=len(messages),
                    latency_ms=latency_ms,
                    error_code="push_network_error",
                    detail=str(exc),
                )
            if attempt < self._max_retries:
                time.sleep(0.25 * (2**attempt))
