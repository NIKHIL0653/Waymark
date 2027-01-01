"""Reusable domain validation helpers shared across API schemas and services."""

from __future__ import annotations

import re

_PASSWORD_UPPER_RE = re.compile(r"[A-Z]")
_PASSWORD_SYMBOL_RE = re.compile(r"[^A-Za-z0-9]")


def validate_strong_password(value: str) -> str:
    """Enforce v1.0 password policy: >= 8 chars, >= 1 uppercase, >= 1 symbol."""
    if len(value) < 8:
        raise ValueError("Password must be at least 8 characters long.")
    if not _PASSWORD_UPPER_RE.search(value):
        raise ValueError("Password must include at least one uppercase letter.")
    if not _PASSWORD_SYMBOL_RE.search(value):
        raise ValueError("Password must include at least one symbol.")
    return value
