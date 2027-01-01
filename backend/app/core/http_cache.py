"""HTTP Cache-Control and weak ETag helpers for FastAPI responses."""

from __future__ import annotations

import hashlib
import json
import re

from fastapi import Response

_QUEST_SLUG_RE = re.compile(r"^/v1/quests/[^/]+$")


def is_catalog_cacheable_path(path: str, method: str) -> bool:
    """Return True for read-only quest/meta catalog endpoints eligible for short caching + ETag."""
    if method != "GET":
        return False
    if path in {"/v1/quests/nearby", "/v1/meta/options"}:
        return True
    return bool(_QUEST_SLUG_RE.match(path))


def is_private_no_store_path(path: str, method: str) -> bool:
    """Return True for auth, current-user, and mutation endpoints that must never be cached."""
    if method in {"POST", "PUT", "PATCH", "DELETE"}:
        return True
    return path.startswith(("/v1/auth/", "/v1/me/", "/v1/users/me")) or path == "/v1/me"


def compute_weak_etag(body: bytes) -> str:
    """Compute a stable weak ETag, ignoring volatile per-request `request_id` in JSON envelopes."""
    payload = body
    try:
        parsed = json.loads(body)
        if isinstance(parsed, dict) and "request_id" in parsed:
            stable = {k: v for k, v in parsed.items() if k != "request_id"}
            payload = json.dumps(stable, sort_keys=True, separators=(",", ":")).encode("utf-8")
    except (ValueError, UnicodeDecodeError):
        pass
    digest = hashlib.sha256(payload).hexdigest()[:16]
    return f'W/"{digest}"'


def _strip_weak_prefix(tag: str) -> str:
    cleaned = tag.strip()
    if cleaned.startswith(("W/", "w/")):
        cleaned = cleaned[2:].strip()
    return cleaned


def etag_matches(if_none_match: str | None, etag: str) -> bool:
    """Return True if an If-None-Match header matches the given ETag (weak comparison)."""
    if not if_none_match:
        return False
    target = _strip_weak_prefix(etag)
    for candidate in if_none_match.split(","):
        token = candidate.strip()
        if not token:
            continue
        if token == "*" or _strip_weak_prefix(token) == target:
            return True
    return False


def build_not_modified_response(
    *,
    etag: str,
    cache_control: str,
    vary: str,
    extra_headers: dict[str, str],
) -> Response:
    """Build a 304 Not Modified response preserving cache and security headers."""
    headers = dict(extra_headers)
    headers["ETag"] = etag
    headers["Cache-Control"] = cache_control
    headers["Vary"] = vary
    return Response(status_code=304, headers=headers)
