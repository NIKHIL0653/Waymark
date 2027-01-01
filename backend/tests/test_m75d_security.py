"""M7.5D Stage 1 Security/GDPR Audit Patch & Atomic Hard-Delete tests."""

from __future__ import annotations

import json
import os
from datetime import UTC, datetime, timedelta
from typing import Self
from unittest.mock import MagicMock, patch

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.errors import DomainError
from app.domain import services as services_mod
from app.domain.models import Trip
from app.infra.supabase_admin import HttpSupabaseAdminClient
from app.main import create_app


def _make_app(**overrides: object) -> tuple[TestClient, object]:
    cfg = Settings(
        env=str(overrides.pop("env", "test")),  # type: ignore[arg-type]
        database_url="",
        sqlite_path="",
        app_secret_key="test-secret-key-at-least-32-chars-long!",
        log_hash_secret="test-log-hash-secret-at-least-32-chars!",
        **overrides,  # type: ignore[arg-type]
    )
    app = create_app(cfg)
    return TestClient(app), app


def _signup_user(client: TestClient, email: str, name: str = "Test Explorer") -> tuple[str, str]:
    res = client.post(
        "/v1/auth/signup",
        json={"email": email, "password": "StrongPassword123!", "display_name": name},
    )
    assert res.status_code == 200, res.text
    data = res.json()["data"]
    return data["access_token"], data["profile"]["id"]


def test_delete_account_db_first_order_and_abort_on_db_failure() -> None:
    client, app = _make_app()
    token, user_id = _signup_user(client, "order@example.com")
    headers = {"Authorization": f"Bearer {token}"}

    # 1. If DB purge fails, Supabase Admin MUST NOT be called and account stays intact.
    failing_repo = MagicMock()
    failing_repo.delete_user_account_data.side_effect = RuntimeError("db connection lost")
    mock_admin = MagicMock()
    mock_admin.configured = True
    app.state.profile_service._trip_repo = failing_repo  # type: ignore[attr-defined]
    app.state.profile_service._supabase_admin = mock_admin  # type: ignore[attr-defined]

    with pytest.raises(RuntimeError, match="db connection lost"):
        app.state.profile_service.delete_account(user_id, request_id="req-fail")  # type: ignore[attr-defined]
    mock_admin.delete_auth_user.assert_not_called()
    assert app.state.store.profiles_by_id[user_id].deleted_at is None  # type: ignore[attr-defined]
    assert "order@example.com" in app.state.store.accounts_by_email  # type: ignore[attr-defined]

    # 2. On happy path, DB delete runs BEFORE Supabase Admin delete.
    call_order: list[str] = []
    ok_repo = MagicMock()
    ok_repo.delete_user_account_data.side_effect = lambda **_: call_order.append("db_delete")
    mock_admin.delete_auth_user.side_effect = lambda *_, **__: (
        call_order.append("supabase_delete") or True
    )
    app.state.profile_service._trip_repo = ok_repo  # type: ignore[attr-defined]

    res = client.delete("/v1/users/me", headers=headers)
    assert res.status_code == 200, res.text
    assert call_order == ["db_delete", "supabase_delete"]


def test_delete_account_db_first_then_502_records_pending_and_allows_idempotent_retry() -> None:
    from app.core.errors import NotFoundError

    client, app = _make_app()
    token, user_id = _signup_user(client, "retry502@example.com")
    headers = {"Authorization": f"Bearer {token}"}

    ok_repo = MagicMock()
    mock_admin = MagicMock()
    mock_admin.configured = True
    mock_admin.delete_auth_user.side_effect = [
        DomainError(
            "Could not delete authentication record at this time. Please retry.",
            code="auth_deletion_failed",
            status_code=502,
        ),
        True,
    ]
    app.state.profile_service._trip_repo = ok_repo  # type: ignore[attr-defined]
    app.state.profile_service._supabase_admin = mock_admin  # type: ignore[attr-defined]

    # First call: Postgres purge commits, Supabase Admin fails with 502.
    # Response is 200 with explicit auth_deletion_pending=True so main.py persists store state.
    first_res = client.delete("/v1/users/me", headers=headers)
    assert first_res.status_code == 200, first_res.text
    assert first_res.json()["data"] == {"deleted": True, "auth_deletion_pending": True}
    ok_repo.delete_user_account_data.assert_called_once()
    assert mock_admin.delete_auth_user.call_count == 1
    assert app.state.store.profiles_by_id[user_id].deleted_at is not None  # type: ignore[attr-defined]
    assert any(
        entry.action == "account_auth_delete_pending"
        for entry in app.state.store.audit_logs  # type: ignore[attr-defined]
    )

    # Normal authenticated endpoints MUST still reject the deleted user with 401.
    assert client.get("/v1/me/export", headers=headers).status_code == 401

    # HTTP retry succeeds without raising 401/404 and does NOT re-run Postgres purge.
    retry_res = client.delete("/v1/users/me", headers=headers)
    assert retry_res.status_code == 200, retry_res.text
    assert retry_res.json()["data"] == {"deleted": True, "auth_deletion_pending": False}
    assert ok_repo.delete_user_account_data.call_count == 1
    assert mock_admin.delete_auth_user.call_count == 2
    assert any(
        entry.action == "account_auth_delete_completed"
        for entry in app.state.store.audit_logs  # type: ignore[attr-defined]
    )

    # Once remote auth deletion is completed, subsequent HTTP DELETE calls fail closed with 401
    # and direct calls raise NotFoundError.
    assert client.delete("/v1/users/me", headers=headers).status_code == 401
    with pytest.raises(NotFoundError):
        app.state.profile_service.delete_account(user_id, request_id="req-repeat")  # type: ignore[attr-defined]
    assert mock_admin.delete_auth_user.call_count == 2


def test_delete_account_fails_fast_503_in_prod_without_supabase_admin() -> None:
    _, app = _make_app()
    profile_service = app.state.profile_service  # type: ignore[attr-defined]
    user_id = "prod-user-1"
    from app.domain.models import UserProfile

    now = datetime.now(UTC)
    app.state.store.profiles_by_id[user_id] = UserProfile(  # type: ignore[attr-defined]
        id=user_id,
        display_name="Prod Explorer",
        created_at=now,
        updated_at=now,
    )
    profile_service._settings = Settings.model_construct(
        env="production",
        database_url="",
        sqlite_path="",
        gcs_bucket_name="",
        supabase_url="https://example.supabase.co",
        supabase_service_role_key="",
        app_secret_key="prod-secret-key-at-least-32-chars-long!",
        log_hash_secret="prod-log-hash-secret-at-least-32-chars!",
        cors_origins="https://nikhil0653.github.io",
    )
    profile_service._supabase_admin = None

    with pytest.raises(DomainError) as exc_info:
        profile_service.delete_account(user_id, request_id="req-prod-503")
    assert exc_info.value.status_code == 503
    assert exc_info.value.code == "supabase_admin_unconfigured"


def test_supabase_admin_sends_should_soft_delete_false_json_body() -> None:
    client = HttpSupabaseAdminClient(
        supabase_url="https://example.supabase.co",
        service_role_key="service-role-test-key",
        max_retries=0,
    )
    captured: dict[str, object] = {}

    class _FakeResp:
        status = 200

        def __enter__(self) -> Self:
            return self

        def __exit__(self, *_: object) -> bool:
            return False

    def _fake_urlopen(req: object, timeout: float = 0) -> _FakeResp:
        captured["method"] = req.get_method()  # type: ignore[attr-defined]
        captured["url"] = req.full_url  # type: ignore[attr-defined]
        captured["headers"] = dict(req.header_items())  # type: ignore[attr-defined]
        captured["data"] = req.data  # type: ignore[attr-defined]
        captured["timeout"] = timeout
        return _FakeResp()

    with patch("app.infra.supabase_admin.urllib.request.urlopen", side_effect=_fake_urlopen):
        assert client.delete_auth_user("user-123", request_id="req-1") is True

    assert captured["method"] == "DELETE"
    assert captured["url"] == "https://example.supabase.co/auth/v1/admin/users/user-123"
    headers_lower = {str(k).lower(): str(v) for k, v in dict(captured["headers"]).items()}  # type: ignore[arg-type]
    assert headers_lower["content-type"] == "application/json"
    body = json.loads(bytes(captured["data"]).decode("utf-8"))  # type: ignore[arg-type]
    assert body == {"should_soft_delete": False}


def test_export_my_data_returns_full_gdpr_payload() -> None:
    client, app = _make_app()
    token, user_id = _signup_user(client, "gdpr@example.com", "GDPR Explorer")
    headers = {"Authorization": f"Bearer {token}"}
    now = datetime.now(UTC)

    trip = Trip(
        id="44444444-4444-4444-4444-444444444444",
        user_id=user_id,
        title="Evening River Walk",
        description="Nice loop",
        visibility="private",
        status="published",
        feed_polyline="_p~iF~ps|U_ulLnnqC",
        detail_polyline="_p~iF~ps|U_ulLnnqC",
        distance_m=1800.0,
        elevation_gain_m=32.0,
        started_at=now - timedelta(hours=1),
        ended_at=now,
    )
    app.state.store.trips[trip.id] = trip  # type: ignore[attr-defined]
    comment_res = client.post(
        f"/v1/trips/{trip.id}/comments",
        headers=headers,
        json={"body": "Great sunset!"},
    )
    assert comment_res.status_code == 200, comment_res.text

    res = client.get("/v1/me/export", headers=headers)
    assert res.status_code == 200, res.text
    data = res.json()["data"]
    assert data["profile"]["id"] == user_id
    assert isinstance(data["trips"], list) and len(data["trips"]) == 1
    assert data["trips"][0]["id"] == trip.id
    assert isinstance(data["check_ins"], list)
    assert isinstance(data["badges"], list)
    assert isinstance(data["comments"], list) and len(data["comments"]) == 1
    assert data["comments"][0]["body"] == "Great sunset!"
    assert isinstance(data["gallery"], list)
    assert "exported_at_bucket" in data


def test_export_my_data_paginates_all_trips_beyond_50() -> None:
    client, app = _make_app()
    token, user_id = _signup_user(client, "manytrips@example.com", "Pro Explorer")
    headers = {"Authorization": f"Bearer {token}"}
    now = datetime.now(UTC)

    for idx in range(65):
        trip_id = f"55555555-5555-5555-5555-{idx:012d}"
        app.state.store.trips[trip_id] = Trip(  # type: ignore[attr-defined]
            id=trip_id,
            user_id=user_id,
            title=f"Walk #{idx}",
            description="",
            visibility="private",
            status="published",
            feed_polyline="_p~iF~ps|U_ulLnnqC",
            detail_polyline="_p~iF~ps|U_ulLnnqC",
            distance_m=1000.0 + idx,
            elevation_gain_m=10.0,
            started_at=now - timedelta(hours=idx + 1),
            ended_at=now - timedelta(hours=idx),
        )

    res = client.get("/v1/me/export", headers=headers)
    assert res.status_code == 200, res.text
    trips = res.json()["data"]["trips"]
    assert len(trips) == 65
    exported_ids = {t["id"] for t in trips}
    assert "55555555-5555-5555-5555-000000000000" in exported_ids
    assert "55555555-5555-5555-5555-000000000064" in exported_ids


def test_security_headers_csp_and_hsts_including_429() -> None:
    prod_cfg = Settings.model_construct(
        env="production",
        database_url="",
        sqlite_path="",
        gcs_bucket_name="",
        app_secret_key="test-secret-key-at-least-32-chars-long!",
        log_hash_secret="test-log-hash-secret-at-least-32-chars!",
        cors_origins="https://nikhil0653.github.io",
        rate_limit_requests=1,
    )
    prod_client = TestClient(create_app(prod_cfg))
    ok_res = prod_client.get("/v1/meta/options")
    assert ok_res.status_code == 200
    assert ok_res.headers["content-security-policy"] == "default-src 'none'; frame-ancestors 'none'"
    assert ok_res.headers["strict-transport-security"] == "max-age=31536000; includeSubDomains"

    limited_res = prod_client.get("/v1/meta/options")
    assert limited_res.status_code == 429
    assert (
        limited_res.headers["content-security-policy"]
        == "default-src 'none'; frame-ancestors 'none'"
    )
    assert limited_res.headers["strict-transport-security"] == "max-age=31536000; includeSubDomains"

    dev_client, _ = _make_app(env="test")
    dev_res = dev_client.get("/healthz")
    assert dev_res.status_code == 200
    assert dev_res.headers["content-security-policy"] == "default-src 'none'; frame-ancestors 'none'"
    assert "strict-transport-security" not in dev_res.headers


def test_jwks_client_is_cached_with_lifespan_and_timeout() -> None:
    services_mod._JWKS_CLIENT_CACHE.clear()
    url = "https://example.supabase.co/auth/v1/.well-known/jwks.json"
    with patch("app.domain.services.jwt.PyJWKClient") as mock_cls:
        mock_instance = MagicMock()
        mock_cls.return_value = mock_instance
        first = services_mod._get_jwks_client(url)
        second = services_mod._get_jwks_client(url)

    assert first is second
    mock_cls.assert_called_once_with(url, lifespan=300, timeout=5)
    services_mod._JWKS_CLIENT_CACHE.clear()


def test_settings_ignores_env_file_when_env_is_test() -> None:
    with patch.dict(os.environ, {"ENV": "test"}, clear=False):
        import importlib

        from app.core import config as config_mod

        importlib.reload(config_mod)
        assert config_mod.Settings.model_config.get("env_file") is None


def test_unhandled_500_includes_cors_headers_for_allowed_origin() -> None:
    allowed_origin = "https://nikhil0653.github.io"
    cfg = Settings(
        env="test",
        database_url="",
        sqlite_path="",
        app_secret_key="test-secret-key-at-least-32-chars-long!",
        log_hash_secret="test-log-hash-secret-at-least-32-chars!",
        cors_origins=allowed_origin,
    )
    app = create_app(cfg)

    @app.get("/_test_boom")
    def _boom() -> dict[str, str]:
        raise RuntimeError("boom")

    client = TestClient(app, raise_server_exceptions=False)
    res = client.get("/_test_boom", headers={"Origin": allowed_origin})
    assert res.status_code == 500
    assert res.headers.get("access-control-allow-origin") == allowed_origin
    body = res.json()
    assert body["ok"] is False
    assert body["error"]["code"] == "internal_error"

    disallowed = client.get("/_test_boom", headers={"Origin": "https://evil.example"})
    assert disallowed.status_code == 500
    assert "access-control-allow-origin" not in disallowed.headers
