"""Tests for M8A HTTP caching/ETag, GZip compression, and fail-fast production Settings."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.http_cache import compute_weak_etag, etag_matches, is_catalog_cacheable_path
from app.main import create_app


def _valid_prod_kwargs() -> dict[str, object]:
    return {
        "env": "production",
        "app_secret_key": "prod-secret-key-with-plenty-of-length-1234",
        "log_hash_secret": "prod-hash-secret-with-plenty-of-length-1234",
        "database_url": "postgresql+psycopg://user:pass@host:5432/postgres",
        "gcs_bucket_name": "waymark-media-prod",
        "supabase_url": "https://example.supabase.co",
        "supabase_service_role_key": "service-role-key-placeholder",
        "cors_origins": "https://nikhil0653.github.io",
        "sqlite_path": "",
    }


def _make_test_client() -> TestClient:
    cfg = Settings(
        env="test",
        database_url="",
        sqlite_path="",
        app_secret_key="test-secret-key-at-least-32-chars-long!",
        log_hash_secret="test-log-hash-secret-at-least-32-chars!",
    )
    return TestClient(create_app(cfg))


def test_production_settings_require_live_infra_vars() -> None:
    # Valid config passes.
    Settings(**_valid_prod_kwargs())  # type: ignore[arg-type]

    for field, match in [
        ("database_url", "DATABASE_URL"),
        ("gcs_bucket_name", "GCS_BUCKET_NAME"),
        ("supabase_url", "SUPABASE_URL"),
        ("supabase_service_role_key", "SUPABASE_SERVICE_ROLE_KEY"),
    ]:
        kwargs = _valid_prod_kwargs()
        kwargs[field] = ""
        with pytest.raises(ValueError, match=match):
            Settings(**kwargs)  # type: ignore[arg-type]


def test_firebase_project_id_removed_from_settings() -> None:
    assert "firebase_project_id" not in Settings.model_fields


def test_weak_etag_helpers() -> None:
    tag = compute_weak_etag(b'{"hello":"world"}')
    assert tag.startswith('W/"')
    assert etag_matches(tag, tag)
    assert etag_matches(tag.removeprefix("W/"), tag)
    assert etag_matches(f'W/"other", {tag}', tag)
    assert etag_matches("*", tag)
    assert not etag_matches('W/"different"', tag)
    assert not etag_matches(None, tag)

    assert is_catalog_cacheable_path("/v1/quests/nearby", "GET")
    assert is_catalog_cacheable_path("/v1/quests/some-quest", "GET")
    assert is_catalog_cacheable_path("/v1/meta/options", "GET")
    assert not is_catalog_cacheable_path("/v1/quests/some-quest/bookmark", "POST")
    assert not is_catalog_cacheable_path("/v1/quests/nearby", "POST")


def test_catalog_etag_304_and_cache_control() -> None:
    client = _make_test_client()

    # Anonymous catalog request gets public cache-control + weak ETag.
    first = client.get("/v1/meta/options")
    assert first.status_code == 200
    assert "public" in first.headers["cache-control"]
    etag = first.headers["etag"]
    assert etag.startswith('W/"')
    assert "Authorization" in first.headers["vary"]

    # Matching If-None-Match returns 304 Not Modified with empty body.
    not_mod = client.get("/v1/meta/options", headers={"If-None-Match": etag})
    assert not_mod.status_code == 304
    assert not_mod.content == b""
    assert not_mod.headers["etag"] == etag

    # Authenticated catalog request gets private cache-control.
    authed = client.get("/v1/meta/options", headers={"Authorization": "Bearer fake-token"})
    assert authed.status_code == 200
    assert "private" in authed.headers["cache-control"]
    assert "public" not in authed.headers["cache-control"]


def test_auth_me_and_mutations_set_private_no_store() -> None:
    client = _make_test_client()
    signup = client.post(
        "/v1/auth/signup",
        json={
            "email": "cache@example.com",
            "password": "StrongPassword123!",
            "display_name": "Cache Tester",
        },
    )
    assert signup.status_code == 200
    assert signup.headers["cache-control"] == "private, no-store"
    token = signup.json()["data"]["access_token"]

    me_res = client.get("/v1/users/me", headers={"Authorization": f"Bearer {token}"})
    assert me_res.headers["cache-control"] == "private, no-store"


def test_gzip_compression_enabled_for_large_catalog_response() -> None:
    client = _make_test_client()
    res = client.get(
        "/v1/quests/nearby?lat=22.57&lng=88.36&radius_km=5000",
        headers={"Accept-Encoding": "gzip"},
    )
    assert res.status_code == 200
    assert len(res.content) >= 500
    assert res.headers.get("content-encoding") == "gzip"
    assert res.headers["etag"].startswith('W/"')
