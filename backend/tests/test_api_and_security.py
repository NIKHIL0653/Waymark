"""Security, privacy, and end-to-end API regression tests."""

from __future__ import annotations

import base64
import io
from datetime import UTC
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image

from app.core.config import Settings
from app.domain.media import MediaService
from app.domain.privacy import FORBIDDEN_PUBLIC_KEYS
from app.main import create_app


def _make_client() -> TestClient:
    settings = Settings(
        env="test",
        app_secret_key="test-secret-key-for-waymark-unit-tests-1234",
        log_hash_secret="test-log-hash-secret-for-waymark-1234",
    )
    return TestClient(create_app(settings))


def _make_jpeg_with_gps_exif() -> str:
    img = Image.new("RGB", (64, 64), color=(34, 139, 84))
    exif = Image.Exif()
    # Tag 274 Orientation + software tag simulating embedded metadata
    exif[274] = 1
    exif[305] = "SecretCameraGPS"
    buf = io.BytesIO()
    img.save(buf, format="JPEG", exif=exif)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def _signup_and_onboard(client: TestClient, email: str = "gaurav@example.com", handle: str = "gaurav_x") -> str:
    signup = client.post(
        "/v1/auth/signup",
        json={"email": email, "password": "StrongPassword123!", "display_name": "Gaurav"},
    )
    assert signup.status_code == 200
    token = signup.json()["data"]["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    check = client.get("/v1/profiles/check-handle", params={"handle": handle}, headers=headers)
    assert check.status_code == 200
    assert check.json()["data"]["available"] is True

    onboard = client.post(
        "/v1/profiles/onboarding",
        headers=headers,
        json={
            "handle": handle,
            "display_name": "Gaurav",
            "avatar_preset_id": "amber_summit",
            "macro_region": "Himachal Pradesh, IN",
            "terrain_pref": "both",
            "bio": "Weekend ridges & city coffee hops.",
            "pulse_visibility": "public_buffered",
        },
    )
    assert onboard.status_code == 200
    assert onboard.json()["data"]["onboarding_completed"] is True
    return str(token)


def test_health_and_readiness_probes() -> None:
    client = _make_client()
    assert client.get("/healthz").status_code == 200
    ready = client.get("/readyz")
    assert ready.status_code == 200
    assert ready.json()["quests_loaded"] >= 1
    assert ready.json()["badges_loaded"] >= 6


def test_privacy_sanitizer_strips_exact_gps_and_timestamps() -> None:
    client = _make_client()
    token = _signup_and_onboard(client)
    headers = {"Authorization": f"Bearer {token}"}

    pulse = client.get("/v1/pulse", headers=headers)
    assert pulse.status_code == 200
    posts = pulse.json()["data"]
    assert posts == []
    for post in posts:
        leaked = FORBIDDEN_PUBLIC_KEYS.intersection(post.keys())
        assert not leaked, f"Leaked forbidden keys in pulse post: {leaked}"

    board = client.get("/v1/me/board", headers=headers)
    assert board.status_code == 200
    profile = board.json()["data"]["profile"]
    leaked_profile = FORBIDDEN_PUBLIC_KEYS.intersection(profile.keys())
    assert not leaked_profile, f"Leaked forbidden keys in profile: {leaked_profile}"
    assert profile["show_exact_gps"] is False


def test_exif_strip_removes_metadata_on_finalize() -> None:
    media = MediaService(max_bytes=2 * 1024 * 1024)
    dirty_jpeg = _make_jpeg_with_gps_exif()
    clean_webp_url = media.finalize_data_url(dirty_jpeg)
    assert clean_webp_url.startswith("data:image/webp;base64,")

    raw_clean = base64.b64decode(clean_webp_url.split(",", 1)[1])
    with Image.open(io.BytesIO(raw_clean)) as out:
        assert out.format == "WEBP"
        assert len(out.getexif()) == 0


def test_handle_validation_and_duplicate_conflict() -> None:
    client = _make_client()
    _signup_and_onboard(client, email="first@example.com", handle="ridge_one")

    second = client.post(
        "/v1/auth/signup",
        json={"email": "second@example.com", "password": "StrongPassword123!", "display_name": "Two"},
    )
    token2 = second.json()["data"]["access_token"]
    headers2 = {"Authorization": f"Bearer {token2}"}

    dup = client.post(
        "/v1/profiles/onboarding",
        headers=headers2,
        json={"handle": "ridge_one", "display_name": "Two"},
    )
    assert dup.status_code == 409
    assert dup.json()["error"]["code"] == "handle_taken"


def test_check_in_nonce_replay_mock_and_snap_bonus() -> None:
    client = _make_client()
    token = _signup_and_onboard(client, email="hiker@example.com", handle="hiker_99")
    headers = {"Authorization": f"Bearer {token}"}

    intent = client.post(
        "/v1/check-ins/intent",
        headers=headers,
        json={"quest_id": "lisbon-golden-hour-loop", "spot_id": "wp-lisbon-miradouro"},
    )
    assert intent.status_code == 200
    nonce = intent.json()["data"]["nonce"]

    mock_attempt = client.post(
        "/v1/check-ins/complete",
        headers=headers,
        json={
            "nonce": nonce,
            "quest_id": "lisbon-golden-hour-loop",
            "spot_id": "wp-lisbon-miradouro",
            "is_mock_location": True,
            "simulate_at_spot": True,
        },
    )
    assert mock_attempt.status_code == 403
    assert mock_attempt.json()["error"]["code"] == "mock_location_rejected"

    ok = client.post(
        "/v1/check-ins/complete",
        headers=headers,
        json={
            "nonce": nonce,
            "quest_id": "lisbon-golden-hour-loop",
            "spot_id": "wp-lisbon-miradouro",
            "simulate_at_spot": True,
            "snap_base64": _make_jpeg_with_gps_exif(),
            "caption": "Summit unlocked!",
            "publish_to_pulse": True,
        },
    )
    assert ok.status_code == 200
    data = ok.json()["data"]
    assert data["points_awarded"] == 75
    assert data["snap_bonus_points"] == 11
    assert data["snap_saved"]["exif_stripped"] is True

    replay = client.post(
        "/v1/check-ins/complete",
        headers=headers,
        json={
            "nonce": nonce,
            "quest_id": "lisbon-golden-hour-loop",
            "spot_id": "wp-lisbon-miradouro",
            "simulate_at_spot": True,
        },
    )
    assert replay.status_code == 403
    assert replay.json()["error"]["code"] == "check_in_nonce_invalid"


def test_delete_me_soft_deletes_and_revokes_access() -> None:
    client = _make_client()
    token = _signup_and_onboard(client, email="bye@example.com", handle="bye_user")
    headers = {"Authorization": f"Bearer {token}"}

    exported = client.get("/v1/me/export", headers=headers)
    assert exported.status_code == 200

    deleted = client.delete("/v1/me", headers=headers)
    assert deleted.status_code == 200

    after = client.get("/v1/me/board", headers=headers)
    assert after.status_code == 401


def test_production_settings_reject_dev_secrets() -> None:
    import pytest

    with pytest.raises(ValueError, match="APP_SECRET_KEY"):
        Settings(env="production", log_hash_secret="real-prod-log-hash-secret-123456")

    with pytest.raises(ValueError, match="LOG_HASH_SECRET"):
        Settings(env="production", app_secret_key="real-prod-app-secret-key-123456")


def test_simulate_at_spot_blocked_in_production() -> None:
    settings = Settings.model_construct(
        env="production",
        app_secret_key="prod-secret-key-for-waymark-unit-tests-1234",
        log_hash_secret="prod-log-hash-secret-for-waymark-1234",
        gcs_bucket_name="",
        database_url="",
        sqlite_path="",
        cors_origins="https://nikhil0653.github.io",
    )
    client = TestClient(create_app(settings))
    token = _signup_and_onboard(client, email="prod@example.com", handle="prod_user")
    headers = {"Authorization": f"Bearer {token}"}

    intent = client.post(
        "/v1/check-ins/intent",
        headers=headers,
        json={"quest_id": "lisbon-golden-hour-loop", "spot_id": "wp-lisbon-miradouro"},
    )
    nonce = intent.json()["data"]["nonce"]
    res = client.post(
        "/v1/check-ins/complete",
        headers=headers,
        json={
            "nonce": nonce,
            "quest_id": "lisbon-golden-hour-loop",
            "spot_id": "wp-lisbon-miradouro",
            "simulate_at_spot": True,
        },
    )
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "simulation_disabled"


def test_duplicate_spot_check_in_and_geofence_miss_rejected() -> None:
    client = _make_client()
    token = _signup_and_onboard(client, email="farm@example.com", handle="farm_user")
    headers = {"Authorization": f"Bearer {token}"}

    intent1 = client.post(
        "/v1/check-ins/intent",
        headers=headers,
        json={"quest_id": "lisbon-golden-hour-loop", "spot_id": "wp-lisbon-roaster"},
    )
    nonce1 = intent1.json()["data"]["nonce"]
    far = client.post(
        "/v1/check-ins/complete",
        headers=headers,
        json={
            "nonce": nonce1,
            "quest_id": "lisbon-golden-hour-loop",
            "spot_id": "wp-lisbon-roaster",
            "lat": 10.0,
            "lng": 10.0,
            "simulate_at_spot": False,
        },
    )
    assert far.status_code == 422
    assert far.json()["error"]["code"] == "geofence_missed"

    first_ok = client.post(
        "/v1/check-ins/complete",
        headers=headers,
        json={
            "nonce": nonce1,
            "quest_id": "lisbon-golden-hour-loop",
            "spot_id": "wp-lisbon-roaster",
            "simulate_at_spot": True,
        },
    )
    assert first_ok.status_code == 200

    intent2 = client.post(
        "/v1/check-ins/intent",
        headers=headers,
        json={"quest_id": "lisbon-golden-hour-loop", "spot_id": "wp-lisbon-roaster"},
    )
    nonce2 = intent2.json()["data"]["nonce"]
    dup = client.post(
        "/v1/check-ins/complete",
        headers=headers,
        json={
            "nonce": nonce2,
            "quest_id": "lisbon-golden-hour-loop",
            "spot_id": "wp-lisbon-roaster",
            "simulate_at_spot": True,
        },
    )
    assert dup.status_code == 409
    assert dup.json()["error"]["code"] == "spot_already_cleared"


def test_rate_limiter_returns_429_and_evicts_stale_keys() -> None:
    import time

    from app.infra.rate_limit import InMemorySlidingWindowRateLimiter

    limiter = InMemorySlidingWindowRateLimiter(max_requests=2, window_seconds=1)
    assert limiter.allow("ip-a") is True
    assert limiter.allow("ip-a") is True
    assert limiter.allow("ip-a") is False
    time.sleep(1.05)
    assert limiter.allow("ip-a") is True

    settings = Settings(
        env="test",
        app_secret_key="test-secret-key-for-waymark-unit-tests-1234",
        log_hash_secret="test-log-hash-secret-for-waymark-unit-tests-1234",
        rate_limit_requests=2,
        rate_limit_window_seconds=60,
    )
    client = TestClient(create_app(settings))
    assert client.get("/v1/quests").status_code == 200
    assert client.get("/v1/quests").status_code == 200
    assert client.get("/v1/quests").status_code == 429


def test_pulse_empty_filter_kudos_bookmark_and_party_create() -> None:
    app = create_app(
        Settings(
            env="test",
            app_secret_key="test-secret-key-for-atlasquest-unit-tests-1234",
            log_hash_secret="test-log-hash-secret-for-atlasquest-unit-tests-1234",
        )
    )
    client = TestClient(app)
    token = _signup_and_onboard(client, email="soc@example.com", handle="soc_user")
    headers = {"Authorization": f"Bearer {token}"}

    app.state.store.pulse_posts = [p for p in app.state.store.pulse_posts if p.feed_scope != "following"]
    empty_following = client.get("/v1/pulse", params={"scope": "following"}, headers=headers)
    assert empty_following.status_code == 200
    assert empty_following.json()["data"] == []

    # Create a real check-in post so kudos toggle is tested against genuine user data.
    intent = client.post(
        "/v1/check-ins/intent",
        headers=headers,
        json={"quest_id": "lisbon-golden-hour-loop", "spot_id": "wp-lisbon-roaster"},
    )
    assert intent.status_code == 200
    done = client.post(
        "/v1/check-ins/complete",
        headers=headers,
        json={
            "nonce": intent.json()["data"]["nonce"],
            "quest_id": "lisbon-golden-hour-loop",
            "spot_id": "wp-lisbon-roaster",
            "simulate_at_spot": True,
            "caption": "Real post for kudos test",
            "publish_to_pulse": True,
        },
    )
    assert done.status_code == 200
    post_id = app.state.store.pulse_posts[0].id
    kudos = client.post(f"/v1/pulse/{post_id}/kudos", headers=headers)
    assert kudos.status_code == 200
    assert kudos.json()["data"]["liked_by_me"] is True

    bm = client.post("/v1/quests/lisbon-golden-hour-loop/bookmark", headers=headers)
    assert bm.status_code == 200
    assert bm.json()["data"]["bookmarked"] is True

    party = client.post(
        "/v1/parties",
        headers=headers,
        json={"title": "Sunday Peaks", "quest_id": "lisbon-golden-hour-loop", "mode": "async_relay"},
    )
    assert party.status_code == 200
    assert party.json()["data"]["invite_code"].startswith("WAYMARK-")


def test_expired_nonces_evicted_on_create_intent() -> None:
    app = create_app(
        Settings(
            env="test",
            app_secret_key="test-secret-key-for-atlasquest-unit-tests-1234",
            log_hash_secret="test-log-hash-secret-for-atlasquest-unit-tests-1234",
        )
    )
    client = TestClient(app)
    token = _signup_and_onboard(client, email="nonce@example.com", handle="nonce_user")
    headers = {"Authorization": f"Bearer {token}"}

    r1 = client.post("/v1/check-ins/intent", headers=headers, json={"quest_id": "lisbon-golden-hour-loop", "spot_id": "wp-lisbon-roaster"})
    first_nonce = r1.json()["data"]["nonce"]
    row = app.state.store.nonces[first_nonce]
    app.state.store.nonces[first_nonce] = row.model_copy(update={"used": True})

    client.post("/v1/check-ins/intent", headers=headers, json={"quest_id": "lisbon-golden-hour-loop", "spot_id": "wp-lisbon-roaster"})
    assert first_nonce not in app.state.store.nonces


def test_multi_snap_check_in_saves_all_three_with_single_bonus() -> None:
    client = _make_client()
    token = _signup_and_onboard(client, email="multi@example.com", handle="multi_snap")
    headers = {"Authorization": f"Bearer {token}"}

    intent = client.post(
        "/v1/check-ins/intent",
        headers=headers,
        json={"quest_id": "lisbon-golden-hour-loop", "spot_id": "wp-lisbon-miradouro"},
    )
    nonce = intent.json()["data"]["nonce"]
    dirty = _make_jpeg_with_gps_exif()

    res = client.post(
        "/v1/check-ins/complete",
        headers=headers,
        json={
            "nonce": nonce,
            "quest_id": "lisbon-golden-hour-loop",
            "spot_id": "wp-lisbon-miradouro",
            "simulate_at_spot": True,
            "snap_base64_list": [dirty, dirty, dirty],
            "caption": "Three views from the ridge",
            "publish_to_pulse": True,
        },
    )
    assert res.status_code == 200
    data = res.json()["data"]
    assert len(data["snaps_saved"]) == 3
    assert all(s["exif_stripped"] is True for s in data["snaps_saved"])
    # Single +15% bonus cap even with 3 snaps
    assert data["snap_bonus_points"] == 11
    board = client.get("/v1/me/board", headers=headers).json()["data"]
    assert len(board["gallery"]) == 3


def test_onboarding_persists_coarse_home_location_and_filters_quests_by_proximity() -> None:
    client = _make_client()
    # User 1 in Kolkata (near Neighbourhood Quest at 22.527, 88.388)
    s1 = client.post(
        "/v1/auth/signup",
        json={"email": "kol@example.com", "password": "StrongPassword1!", "display_name": "Kolkata User"},
    )
    t1 = s1.json()["data"]["access_token"]
    h1 = {"Authorization": f"Bearer {t1}"}
    o1 = client.post(
        "/v1/profiles/onboarding",
        headers=h1,
        json={
            "handle": "kol_explorer",
            "display_name": "Kolkata User",
            "macro_region": "Kolkata, West Bengal",
            "home_lat": 22.527571,
            "home_lng": 88.388681,
            "birth_year": 1998,
            "activity_interests": ["walk", "cafe_hop"],
        },
    )
    assert o1.status_code == 200
    assert o1.json()["data"]["onboarding_completed"] is True
    # Subsequent login must report onboarding_completed=True so onboarding never restarts
    l1 = client.post("/v1/auth/login", json={"email": "kol@example.com", "password": "StrongPassword1!"})
    assert l1.status_code == 200
    assert l1.json()["data"]["onboarding_completed"] is True

    # Default GET /v1/quests (no radius_km) returns all active quests with distance_km populated.
    q_all = client.get("/v1/quests", headers=h1)
    assert q_all.status_code == 200
    assert len(q_all.json()["data"]) >= 3
    assert all(q["distance_km"] is not None for q in q_all.json()["data"])

    # Explicit radius_km=50 filters to nearby Neighbourhood Quest with rounded distance_km.
    q_near = client.get("/v1/quests?radius_km=50", headers=h1)
    assert q_near.status_code == 200
    assert len(q_near.json()["data"]) >= 1
    assert q_near.json()["data"][0]["distance_km"] is not None
    assert min(q["distance_km"] for q in q_near.json()["data"]) < 5

    # Verify stored home coords are rounded to 2 decimal places (~1.1 km privacy buffer)
    stored_profile = client.app.state.store.profiles_by_id[o1.json()["data"]["profile"]["id"]]  # type: ignore[attr-defined]
    assert stored_profile.home_lat == 22.53
    assert stored_profile.home_lng == 88.39
    assert stored_profile.birth_year == 1998
    assert stored_profile.activity_interests == ["walk", "cafe_hop"]

    # User 2 in Bengaluru (far from Kolkata) still sees catalog by default (no silent empty []),
    # and explicit ?radius_km=50 returns [] as expected.
    s2 = client.post(
        "/v1/auth/signup",
        json={"email": "blr@example.com", "password": "StrongPassword1!", "display_name": "Bengaluru User"},
    )
    t2 = s2.json()["data"]["access_token"]
    h2 = {"Authorization": f"Bearer {t2}"}
    client.post(
        "/v1/profiles/onboarding",
        headers=h2,
        json={
            "handle": "blr_explorer",
            "display_name": "Bengaluru User",
            "macro_region": "Bengaluru, Karnataka",
            "home_lat": 12.9716,
            "home_lng": 77.5946,
        },
    )
    q_far_default = client.get("/v1/quests", headers=h2)
    assert q_far_default.status_code == 200
    assert len(q_far_default.json()["data"]) >= 3
    q_far = client.get("/v1/quests?radius_km=50", headers=h2)
    assert q_far.status_code == 200
    assert q_far.json()["data"] == []


def test_public_pulse_preserves_full_route() -> None:
    from datetime import datetime

    from app.domain.models import PulsePost
    from app.domain.privacy import PrivacySanitizer

    # Short route (total < 400m) retains exact recorded coordinates (no trimming).
    short_pts = [[22.5270, 88.3880], [22.5275, 88.3885]]
    short_post = PulsePost(
        id="p-short",
        user_id="u1",
        author_handle="a",
        author_name="A",
        author_avatar_preset="pine_compass",
        quest_id="q1",
        quest_title="Q",
        spot_name="S",
        region="R",
        badge_icon="compass",
        badge_name="B",
        points_awarded=50,
        elevation_label="10m",
        quest_progress="1/2",
        caption="Short walk",
        route_points=short_pts,
        created_at=datetime.now(UTC),
    )
    # Short walk (< 400m) retains exact recorded coordinates.
    assert PrivacySanitizer.sanitize_pulse_post(short_post)["route_points"] == short_pts

    # Long route (~1 km) retains exact start, middle, and end coordinates.
    long_points = [[22.5200 + i * 0.001, 88.3880] for i in range(10)]
    long_post = short_post.model_copy(update={"route_points": long_points})
    sanitized = PrivacySanitizer.sanitize_pulse_post(long_post)["route_points"]
    assert sanitized == long_points


def test_profile_endpoint_returns_map_snapshot_url_parity() -> None:
    from datetime import datetime
    from unittest.mock import patch

    from app.domain.models import Trip
    from app.domain.trip_service import encode_polyline

    settings = Settings(
        env="test",
        app_secret_key="test-secret-key-for-waymark-unit-tests-1234",
        log_hash_secret="test-log-hash-secret-for-waymark-1234",
        database_url="",
    )
    app = create_app(settings)
    client = TestClient(app)
    token = _signup_and_onboard(client, "map_parity@example.com", "map_profile_parity")
    headers = {"Authorization": f"Bearer {token}"}
    user_id = app.state.store.handle_to_user_id["map_profile_parity"]

    now = datetime.now(UTC)
    enc = encode_polyline([(37.77, -122.42), (37.78, -122.41)])
    trip = Trip(
        id="trip-profile-snap-1",
        user_id=user_id,
        title="Profile Snapshot Loop",
        visibility="public",
        status="published",
        feed_polyline=enc,
        detail_polyline=enc,
        map_snapshot_key="processed/maps/trip-profile-snap-1.webp",
        map_snapshot_status="ready",
        distance_m=1500.0,
        elevation_gain_m=20.0,
        started_at=now,
        ended_at=now,
    )
    app.state.store.trips[trip.id] = trip

    expected_url = "https://storage.example/processed/maps/trip-profile-snap-1.webp?sig=1"
    with patch.object(
        app.state.trip_service, "resolve_map_snapshot_url", return_value=expected_url
    ):
        feed_res = client.get("/v1/trips/feed?scope=discover", headers=headers)
        profile_res = client.get(f"/v1/users/{user_id}/profile", headers=headers)

    assert feed_res.status_code == 200
    assert profile_res.status_code == 200
    feed_items = feed_res.json()["data"]["items"]
    profile_trips = profile_res.json()["data"]["trips"]
    assert any(t["id"] == trip.id and t["map_snapshot_url"] == expected_url for t in feed_items)
    assert any(t["id"] == trip.id and t["map_snapshot_url"] == expected_url for t in profile_trips)


def test_exact_route_preserved_on_out_and_back_loop() -> None:
    from datetime import UTC, datetime

    from app.domain.models import Trip
    from app.domain.privacy import (
        PrivacySanitizer,
        _decode_encoded_polyline,
        _encode_encoded_polyline,
    )

    # Closed out-and-back loop retains exact start, middle, and end coordinates for all viewers.
    origin = [22.5200, 88.3880]
    loop_pts = [
        origin,
        [22.5205, 88.3880],
        [22.5200, 88.3880],
        [22.5206, 88.3880],
        [22.5201, 88.3880],
        [22.5225, 88.3880],
        [22.5240, 88.3880],
        [22.5250, 88.3880],
        [22.5235, 88.3880],
        [22.5220, 88.3880],
        [22.5205, 88.3880],
        origin,
    ]
    enc = _encode_encoded_polyline(loop_pts)
    now = datetime.now(UTC)
    trip = Trip(
        id="trip-loop-1",
        user_id="owner-1",
        title="Loop Walk",
        visibility="public",
        status="published",
        detail_polyline=enc,
        feed_polyline=enc,
        distance_m=1200.0,
        elevation_gain_m=10.0,
        started_at=now,
        ended_at=now,
        created_at=now,
        updated_at=now,
    )
    owner_detail = PrivacySanitizer.sanitize_trip_detail(
        trip, author_handle="owner", author_name="Owner", is_owner=True
    )
    viewer_detail = PrivacySanitizer.sanitize_trip_detail(
        trip, author_handle="owner", author_name="Owner", is_owner=False
    )
    assert owner_detail["detail_polyline"] == enc
    assert viewer_detail["detail_polyline"] == enc
    assert _decode_encoded_polyline(viewer_detail["feed_polyline"]) == loop_pts


def test_store_rollback_on_save_failure_returns_503(tmp_path: Path) -> None:
    from app.infra import persistence as persistence_mod

    db_file = tmp_path / "rollback_empty.db"
    orig_save = persistence_mod.SQLitePersistence.save_from

    def _fake_save(self: object, _store: object) -> None:
        raise RuntimeError("simulated db save failure")

    persistence_mod.SQLitePersistence.save_from = _fake_save  # type: ignore[method-assign]
    try:
        fail_app = create_app(
            Settings(
                env="development",
                database_url="",
                sqlite_path=str(db_file),
                app_secret_key="test-secret-key-for-waymark-unit-tests-1234",
                log_hash_secret="test-log-hash-secret-for-waymark-1234",
            )
        )
        fail_client = TestClient(fail_app)
        res = fail_client.post(
            "/v1/auth/signup",
            json={
                "email": "rollback@example.com",
                "password": "StrongPassword123!",
                "display_name": "Rollback User",
            },
        )
        assert res.status_code == 503
        assert res.json()["error"]["code"] == "db_save_failed"
        assert "rollback@example.com" not in fail_app.state.store.accounts_by_email
        assert len(fail_app.state.store.profiles_by_id) == 0
        # nonces and audit_logs are intentionally preserved across reload so unrelated
        # users' in-flight nonces and security audit logs are never wiped.
        assert len(fail_app.state.store.audit_logs) == 1
    finally:
        persistence_mod.SQLitePersistence.save_from = orig_save  # type: ignore[method-assign]


def test_failed_request_does_not_clobber_committed_request_state(tmp_path: Path) -> None:
    from app.infra import persistence as persistence_mod

    db_file = tmp_path / "rollback_preserve_committed.db"
    app = create_app(
        Settings(
            env="development",
            database_url="",
            sqlite_path=str(db_file),
            app_secret_key="test-secret-key-for-waymark-unit-tests-1234",
            log_hash_secret="test-log-hash-secret-for-waymark-1234",
        )
    )
    client = TestClient(app)

    # Request B commits durably to SQLite.
    res_b = client.post(
        "/v1/auth/signup",
        json={
            "email": "committed_b@example.com",
            "password": "StrongPassword123!",
            "display_name": "Committed B",
        },
    )
    assert res_b.status_code == 200
    assert "committed_b@example.com" in app.state.store.accounts_by_email

    # Request A fails during persistence; reload must keep Request B and revert Request A.
    orig_save = persistence_mod.SQLitePersistence.save_from

    def _fail_save(self: object, _store: object) -> None:
        raise RuntimeError("simulated request A save failure")

    persistence_mod.SQLitePersistence.save_from = _fail_save  # type: ignore[method-assign]
    try:
        res_a = client.post(
            "/v1/auth/signup",
            json={
                "email": "failed_a@example.com",
                "password": "StrongPassword123!",
                "display_name": "Failed A",
            },
        )
        assert res_a.status_code == 503
        assert res_a.json()["error"]["code"] == "db_save_failed"
        assert "committed_b@example.com" in app.state.store.accounts_by_email
        assert "failed_a@example.com" not in app.state.store.accounts_by_email
        assert len(app.state.store.profiles_by_id) == 1
        assert len(app.state.store.audit_logs) >= 1
    finally:
        persistence_mod.SQLitePersistence.save_from = orig_save  # type: ignore[method-assign]


def test_unrelated_inflight_nonce_survives_503_rollback(tmp_path: Path) -> None:
    from app.infra import persistence as persistence_mod

    db_file = tmp_path / "nonce_survives_503.db"
    app = create_app(
        Settings(
            env="development",
            database_url="",
            sqlite_path=str(db_file),
            app_secret_key="test-secret-key-for-waymark-unit-tests-1234",
            log_hash_secret="test-log-hash-secret-for-waymark-1234",
        )
    )
    client = TestClient(app)
    token_b = _signup_and_onboard(client, email="user_b@example.com", handle="user_b")
    headers_b = {"Authorization": f"Bearer {token_b}"}

    intent = client.post(
        "/v1/check-ins/intent",
        headers=headers_b,
        json={"quest_id": "lisbon-golden-hour-loop", "spot_id": "wp-lisbon-miradouro"},
    )
    assert intent.status_code == 200
    nonce_b = intent.json()["data"]["nonce"]
    audit_count_before = len(app.state.store.audit_logs)

    orig_save = persistence_mod.SQLitePersistence.save_from

    def _fail_save(self: object, _store: object) -> None:
        raise RuntimeError("simulated unrelated save failure")

    persistence_mod.SQLitePersistence.save_from = _fail_save  # type: ignore[method-assign]
    try:
        res_a = client.post(
            "/v1/auth/signup",
            json={
                "email": "user_a_fail@example.com",
                "password": "StrongPassword123!",
                "display_name": "User A",
            },
        )
        assert res_a.status_code == 503
        assert res_a.json()["error"]["code"] == "db_save_failed"
    finally:
        persistence_mod.SQLitePersistence.save_from = orig_save  # type: ignore[method-assign]

    assert nonce_b in app.state.store.nonces
    assert len(app.state.store.audit_logs) >= audit_count_before

    # User B can still complete their check-in using the in-flight nonce.
    complete = client.post(
        "/v1/check-ins/complete",
        headers=headers_b,
        json={
            "nonce": nonce_b,
            "quest_id": "lisbon-golden-hour-loop",
            "spot_id": "wp-lisbon-miradouro",
            "simulate_at_spot": True,
        },
    )
    assert complete.status_code == 200
    assert complete.json()["data"]["points_awarded"] == 75


def test_concurrent_mutating_requests_serialized_under_persist_lock(tmp_path: Path) -> None:
    import asyncio
    import threading

    import httpx

    from app.infra import persistence as persistence_mod
    from app.infra.store import InMemoryStore

    db_file = tmp_path / "concurrent_persist_lock.db"
    app = create_app(
        Settings(
            env="development",
            database_url="",
            sqlite_path=str(db_file),
            app_secret_key="test-secret-key-for-waymark-unit-tests-1234",
            log_hash_secret="test-log-hash-secret-for-waymark-1234",
        )
    )

    orig_save = persistence_mod.SQLitePersistence.save_from
    first_in_save = threading.Event()
    second_entered_save = threading.Event()
    call_count = 0

    def _controlled_save(self: persistence_mod.SQLitePersistence, store: InMemoryStore) -> None:
        nonlocal call_count
        call_count += 1
        current = call_count
        if current == 1:
            first_in_save.set()
            # Give the concurrent request time to attempt entering save_from / call_next.
            second_entered_save.wait(timeout=0.15)
            raise RuntimeError("simulated first request save failure")
        second_entered_save.set()
        orig_save(self, store)

    persistence_mod.SQLitePersistence.save_from = _controlled_save  # type: ignore[method-assign]
    try:

        async def _run() -> tuple[httpx.Response, httpx.Response]:
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
                t1 = asyncio.create_task(
                    ac.post(
                        "/v1/auth/signup",
                        json={
                            "email": "race_fail@example.com",
                            "password": "StrongPassword123!",
                            "display_name": "Race Fail",
                        },
                    )
                )
                await asyncio.to_thread(first_in_save.wait, 2.0)
                t2 = asyncio.create_task(
                    ac.post(
                        "/v1/auth/signup",
                        json={
                            "email": "race_commit@example.com",
                            "password": "StrongPassword123!",
                            "display_name": "Race Commit",
                        },
                    )
                )
                return await asyncio.gather(t1, t2)

        r1, r2 = asyncio.run(_run())
    finally:
        persistence_mod.SQLitePersistence.save_from = orig_save  # type: ignore[method-assign]

    assert r1.status_code == 503
    assert r2.status_code == 200
    assert "race_fail@example.com" not in app.state.store.accounts_by_email
    assert "race_commit@example.com" in app.state.store.accounts_by_email

    reloaded = InMemoryStore()
    persistence_mod.SQLitePersistence(db_file).load_into(reloaded)
    assert "race_fail@example.com" not in reloaded.accounts_by_email
    assert "race_commit@example.com" in reloaded.accounts_by_email


def test_cleanup_uploaded_keys_runs_outside_store_lock_on_checkin_failure() -> None:
    import threading

    import pytest

    from app.core.errors import NonceInvalidError
    from app.domain.services import CheckInService
    from app.infra.store import InMemoryStore

    store = InMemoryStore()
    cfg = Settings(
        env="test",
        app_secret_key="test-secret-key-for-waymark-unit-tests-1234",
        log_hash_secret="test-log-hash-secret-for-waymark-1234",
    )
    media = MediaService(max_bytes=cfg.max_media_bytes)

    deleted_keys: list[str] = []
    lock_was_free_during_delete: list[bool] = []
    created_nonce: list[str] = []

    class _RaceObjectStore:
        def upload_webp(self, key: str, _raw_webp: bytes) -> None:
            # Simulate a concurrent request consuming the nonce while upload is in flight.
            nonce_val = created_nonce[0]
            with store.lock:
                row = store.nonces[nonce_val]
                store.nonces[nonce_val] = row.model_copy(update={"used": True})

        def delete_object(self, key: str) -> None:
            deleted_keys.append(key)
            # Check from another thread because store.lock is an RLock (reentrant in same thread).
            acquired = []

            def _probe() -> None:
                got = store.lock.acquire(blocking=False)
                acquired.append(got)
                if got:
                    store.lock.release()

            t = threading.Thread(target=_probe)
            t.start()
            t.join(timeout=2.0)
            lock_was_free_during_delete.append(bool(acquired and acquired[0]))
            raise RuntimeError("simulated cleanup failure must not mask domain error")

    svc = CheckInService(store, cfg, media, object_store=_RaceObjectStore())
    nonce_record = svc.create_intent("user-1", "lisbon-golden-hour-loop", "wp-lisbon-roaster")
    created_nonce.append(nonce_record.nonce)

    with pytest.raises(NonceInvalidError):
        svc.complete_check_in(
            user_id="user-1",
            nonce=nonce_record.nonce,
            quest_id="lisbon-golden-hour-loop",
            spot_id="wp-lisbon-roaster",
            lat=22.527571,
            lng=88.388681,
            accuracy_meters=5.0,
            is_mock_location=False,
            simulate_at_spot=True,
            snap_base64=_make_jpeg_with_gps_exif(),
            caption="",
            publish_to_pulse=False,
            request_id="req-lock-test",
        )

    assert len(deleted_keys) == 1
    assert lock_was_free_during_delete == [True]


def test_completing_quest_awards_quest_badge_and_lists_all_visited_spots() -> None:
    client = _make_client()
    token = _signup_and_onboard(client, email="badge@example.com", handle="badge_hero")
    headers = {"Authorization": f"Bearer {token}"}

    # Stop 1 (quiet mid-quest checkpoint)
    n1 = client.post(
        "/v1/check-ins/intent",
        headers=headers,
        json={"quest_id": "lisbon-golden-hour-loop", "spot_id": "wp-lisbon-roaster"},
    ).json()["data"]["nonce"]
    r1 = client.post(
        "/v1/check-ins/complete",
        headers=headers,
        json={
            "nonce": n1,
            "quest_id": "lisbon-golden-hour-loop",
            "spot_id": "wp-lisbon-roaster",
            "simulate_at_spot": True,
            "publish_to_pulse": False,
        },
    )
    assert r1.status_code == 200
    assert r1.json()["data"]["quest_completed"] is False

    # Stop 2 (final stop -> unlocks quest completion badge + publishes combined post)
    n2 = client.post(
        "/v1/check-ins/intent",
        headers=headers,
        json={"quest_id": "lisbon-golden-hour-loop", "spot_id": "wp-lisbon-miradouro"},
    ).json()["data"]["nonce"]
    r2 = client.post(
        "/v1/check-ins/complete",
        headers=headers,
        json={
            "nonce": n2,
            "quest_id": "lisbon-golden-hour-loop",
            "spot_id": "wp-lisbon-miradouro",
            "simulate_at_spot": True,
            "publish_to_pulse": True,
        },
    )
    assert r2.status_code == 200
    post = r2.json()["data"]["pulse_post"]
    assert post["quest_completed"] is True
    assert post["badge_name"] == "Lisbon Golden Hour"
    assert post["visited_spots"] == ["Alfama Corner Roaster", "Miradouro Sunset Terrace"]
    # Short route (< 400m) retains exact recorded coordinates.
    assert len(post["route_points"]) >= 2

    board = client.get("/v1/me/board", headers=headers).json()["data"]
    badge_ids = {b["badge"]["id"] for b in board["badges"]}
    assert "bdg-lisbon-loop" in badge_ids
