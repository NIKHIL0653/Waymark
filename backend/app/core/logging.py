"""Structured JSON logging and HMAC user-ID pseudonymization."""

from __future__ import annotations

import hashlib
import hmac
import logging
import sys
from typing import Any

import structlog


def hash_user_id(user_id: str, secret: str) -> str:
    """Pseudonymize a user ID with HMAC-SHA256 so logs cannot correlate across envs."""
    digest = hmac.new(secret.encode("utf-8"), user_id.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"u_{digest[:16]}"


def configure_logging(log_level: str = "INFO", service_name: str = "waymark-api") -> None:
    """Configure single-line structured JSON logging across stdlib and structlog."""
    level = getattr(logging, log_level.upper(), logging.INFO)

    logging.basicConfig(
        format="%(message)s",
        stream=sys.stdout,
        level=level,
        force=True,
    )

    structlog.configure(
        processors=[
            structlog.contextvars.merge_contextvars,
            structlog.processors.add_log_level,
            structlog.processors.TimeStamper(fmt="iso", utc=True, key="ts"),
            structlog.processors.StackInfoRenderer(),
            structlog.processors.format_exc_info,
            structlog.processors.JSONRenderer(),
        ],
        wrapper_class=structlog.make_filtering_bound_logger(level),
        context_class=dict,
        logger_factory=structlog.PrintLoggerFactory(),
        cache_logger_on_first_use=True,
    )
    structlog.contextvars.bind_contextvars(service=service_name)


def get_logger(name: str = "waymark") -> Any:
    """Return a structured logger bound with logger name."""
    return structlog.get_logger(name)
