"""M2 tests: trips lifecycle, idempotent batches, polyline simplification, quest trigger, privacy."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.domain.privacy import FORBIDDEN_PUBLIC_KEYS
from app.main import create_app


def _decode_polyline(encoded: str, precision: int = 5) -> list[tuple[float, float]]:
    coords: list[tuple[float, float]] = []
    idx = 0
    lat = 0
    lng = 0
    factor = 10**precision
    while idx < len(encoded):
        for is_lng in (False, True):
            shift = 0
            result = 0
            while True:
                b = ord(encoded[idx]) - 63
                idx += 1
                result |= (b & 0x1F) << shift
                shift += 5
                if b < 0x20:
                    break
            delta = ~(result >> 1) if (result & 1) else (result >> 1)
            if is_lng:
                lng += delta
            else:
                lat += delta
        coords.append((lat / factor, lng / factor))
    return coords


def _make_app():
    return create_app(
        Settings(
            env="test",
            app_secret_key="test-secret-key-for-waymark-m2-tests-1234",
            log_hash_secret="test-log-hash-secret-for-waymark-m2-tests-1234",
        )
    )


def _signup_and_onboard(client: TestClient, email: str, handle: str) -> tuple[str, str]:
    signup = client.post(
        "/v1/auth/signup",
        json={"email": email, "password": "Password123!", "display_name": f"User {handle}"},
    )
    assert signup.status_code == 200
    data = signup.json()["data"]
    token: str = data["access_token"]
    user_id: str = data["profile"]["id"]
    onboard = client.post(
        "/v1/profiles/onboarding",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "handle": handle,
            "display_name": f"User {handle}",
            "avatar_preset_id": "pine_compass",
            "macro_region": "Lisbon, PT",
            "terrain_pref": "both",
            "bio": "",
            "pulse_visibility": "public_buffered",
        },
    )
    assert onboard.status_code == 200
    return token, user_id


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_free_walk_trip_completes_with_zero_quest_checkpoints() -> None:
    """Day-1 Free Walk mode completes a trip anywhere with 0 quest checkpoints."""
    client = TestClient(_make_app())
    token, _user_id = _signup_and_onboard(client, "freewalk@example.com", "freewalk_user")

    create_res = client.post(
        "/v1/trips",
        headers=_auth(token),
        json={"title": "Free Walk / Hike"},
    )
    assert create_res.status_code == 200
    trip_id: str = create_res.json()["data"]["id"]

    t0 = datetime.now(UTC) - timedelta(minutes=10)
    points = [
        {
            "seq": i,
            "lat": 37.7749 + i * 0.001,
            "lng": -122.4194 + i * 0.001,
            "recorded_at": (t0 + timedelta(seconds=i * 30)).isoformat(),
            "accuracy_m": 6.0,
        }
        for i in range(6)
    ]
    batch_res = client.post(
        f"/v1/trips/{trip_id}/points/batch",
        headers=_auth(token),
        json={"client_batch_id": "freewalk-batch-1", "points": points},
    )
    assert batch_res.status_code == 200

    complete_res = client.post(f"/v1/trips/{trip_id}/complete", headers=_auth(token))
    assert complete_res.status_code == 200
    payload = complete_res.json()["data"]
    assert payload["trip"]["id"] == trip_id
    assert payload["trip"]["title"] == "Free Walk / Hike"
    assert payload["trip"]["status"] == "published"
    assert payload["trip"]["distance_m"] > 0
    assert payload["newly_completed_quest_ids"] == []
    assert payload["newly_awarded_badges"] == []


def _ts(offset_seconds: int) -> str:
    return (datetime(2026, 12, 29, 8, 0, 0, tzinfo=UTC) + timedelta(seconds=offset_seconds)).isoformat()


def test_batch_insert_and_duplicate_client_batch_id() -> None:
    app = _make_app()
    client = TestClient(app)
    owner_tok, _ = _signup_and_onboard(client, "owner_m2@example.com", "ownerm2")
    other_tok, _ = _signup_and_onboard(client, "other_m2@example.com", "otherm2")

    create_res = client.post(
        "/v1/trips",
        headers=_auth(owner_tok),
        json={"title": "Morning Loop", "visibility": "public"},
    )
    assert create_res.status_code == 200
    trip = create_res.json()["data"]
    assert trip["status"] == "recording"
    trip_id = trip["id"]

    # Non-owner cannot upload points
    forbid_res = client.post(
        f"/v1/trips/{trip_id}/points/batch",
        headers=_auth(other_tok),
        json={
            "client_batch_id": "batch-unauth",
            "points": [{"seq": 0, "recorded_at": _ts(0), "lat": 38.7117, "lng": -9.1393}],
        },
    )
    assert forbid_res.status_code == 403

    # First batch insert succeeds
    batch_payload = {
        "client_batch_id": "batch-001",
        "points": [
            {"seq": 0, "recorded_at": _ts(0), "lat": 38.7117, "lng": -9.1393, "elevation_m": 10.0},
            {"seq": 1, "recorded_at": _ts(30), "lat": 38.7125, "lng": -9.1380, "elevation_m": 11.5},
            {"seq": 2, "recorded_at": _ts(60), "lat": 38.7135, "lng": -9.1365, "elevation_m": 15.0},
        ],
    }
    first = client.post(f"/v1/trips/{trip_id}/points/batch", headers=_auth(owner_tok), json=batch_payload)
    assert first.status_code == 200
    assert first.json()["data"]["inserted_count"] == 3
    assert first.json()["data"]["duplicate"] is False
    assert first.json()["data"]["total_points"] == 3

    # Duplicate client_batch_id is idempotent
    dup = client.post(f"/v1/trips/{trip_id}/points/batch", headers=_auth(owner_tok), json=batch_payload)
    assert dup.status_code == 200
    assert dup.json()["data"]["inserted_count"] == 0
    assert dup.json()["data"]["duplicate"] is True
    assert dup.json()["data"]["total_points"] == 3

    # Reusing the same client_batch_id on another trip conflicts
    second_trip = client.post(
        "/v1/trips",
        headers=_auth(owner_tok),
        json={"title": "Second Trip", "visibility": "private"},
    ).json()["data"]["id"]
    conflict = client.post(
        f"/v1/trips/{second_trip}/points/batch",
        headers=_auth(owner_tok),
        json=batch_payload,
    )
    assert conflict.status_code == 409


def test_complete_guard_fewer_than_two_points() -> None:
    app = _make_app()
    client = TestClient(app)
    token, _ = _signup_and_onboard(client, "guard_m2@example.com", "guardm2")

    trip_id = client.post(
        "/v1/trips",
        headers=_auth(token),
        json={"title": "Too Short", "visibility": "private"},
    ).json()["data"]["id"]

    # 0 points -> 400
    res0 = client.post(f"/v1/trips/{trip_id}/complete", headers=_auth(token))
    assert res0.status_code == 400
    assert res0.json()["error"]["code"] == "insufficient_trip_points"

    # 1 point -> 400
    client.post(
        f"/v1/trips/{trip_id}/points/batch",
        headers=_auth(token),
        json={
            "client_batch_id": "single-pt-batch",
            "points": [{"seq": 0, "recorded_at": _ts(0), "lat": 38.7117, "lng": -9.1393}],
        },
    )
    res1 = client.post(f"/v1/trips/{trip_id}/complete", headers=_auth(token))
    assert res1.status_code == 400
    assert res1.json()["error"]["code"] == "insufficient_trip_points"


def test_polyline_simplification_length_and_elevation_threshold() -> None:
    app = _make_app()
    client = TestClient(app)
    token, _ = _signup_and_onboard(client, "poly_m2@example.com", "polym2")

    trip_id = client.post(
        "/v1/trips",
        headers=_auth(token),
        json={"title": "Zigzag Ridge", "visibility": "public"},
    ).json()["data"]["id"]

    # Create a zigzag with small oscillations (~0.0002 deg):
    # kept by detail (0.00005), simplified away by feed (0.0005).
    points = []
    elevations = [100.0, 101.2, 102.0, 106.0, 107.5, 110.5, 109.0, 111.0, 111.5, 116.5]
    # Positive deltas >= 2.0: (106-102=4.0), (110.5-107.5=3.0), (111-109=2.0), (116.5-111.5=5.0) => 14.0m
    for idx, alt in enumerate(elevations):
        lat = 38.70 + idx * 0.001
        lng = -9.14 + (0.0002 if idx % 2 == 1 else -0.0002)
        points.append(
            {"seq": idx, "recorded_at": _ts(idx * 20), "lat": lat, "lng": lng, "elevation_m": alt}
        )

    client.post(
        f"/v1/trips/{trip_id}/points/batch",
        headers=_auth(token),
        json={"client_batch_id": "poly-batch", "points": points},
    )

    comp = client.post(f"/v1/trips/{trip_id}/complete", headers=_auth(token))
    assert comp.status_code == 200
    trip = comp.json()["data"]["trip"]
    assert trip["status"] == "published"
    assert trip["distance_m"] > 500
    assert trip["elevation_gain_m"] == 14.0
    assert trip["feed_polyline"]
    assert trip["detail_polyline"]
    assert trip["feed_polyline"] == trip["detail_polyline"]
    assert "duration_seconds" in trip
    assert trip["duration_seconds"] is None or trip["duration_seconds"] % 60 == 0

    # List feed (non-owner) returns the exact full recorded polyline (no route trimming).
    feed = client.get("/v1/trips/feed?scope=discover")
    assert feed.status_code == 200
    feed_item = next(item for item in feed.json()["data"]["items"] if item["id"] == trip_id)
    assert feed_item["feed_polyline"] == trip["detail_polyline"]


def test_complete_triggers_quest_badge_idempotently() -> None:
    app = _make_app()
    client = TestClient(app)
    token, _ = _signup_and_onboard(client, "quest_m2@example.com", "questm2")

    # Look up Lisbon quest waypoints from data-driven API (zero hardcoded coords)
    quest_res = client.get("/v1/quests/lisbon-golden-hour-loop")
    assert quest_res.status_code == 200
    quest = quest_res.json()["data"]
    spots = sorted(quest["spots"], key=lambda s: s["order_index"])
    assert len(spots) >= 2

    trip_id = client.post(
        "/v1/trips",
        headers=_auth(token),
        json={"title": "Lisbon Golden Run", "visibility": "public"},
    ).json()["data"]["id"]

    points = [
        {"seq": idx, "recorded_at": _ts(idx * 60), "lat": s["lat"], "lng": s["lng"], "elevation_m": 20.0}
        for idx, s in enumerate(spots)
    ]
    client.post(
        f"/v1/trips/{trip_id}/points/batch",
        headers=_auth(token),
        json={"client_batch_id": "quest-batch", "points": points},
    )

    first_complete = client.post(f"/v1/trips/{trip_id}/complete", headers=_auth(token))
    assert first_complete.status_code == 200
    body = first_complete.json()["data"]
    assert body["already_published"] is False
    assert quest["slug"] in body["newly_completed_quest_ids"]
    assert len(body["newly_awarded_badges"]) >= 1
    assert body["newly_awarded_badges"][0]["slug"] == quest["badge"]["slug"]

    # Completing again is idempotent and does not re-award badges
    second_complete = client.post(f"/v1/trips/{trip_id}/complete", headers=_auth(token))
    assert second_complete.status_code == 200
    body2 = second_complete.json()["data"]
    assert body2["already_published"] is True
    assert body2["newly_completed_quest_ids"] == []
    assert body2["newly_awarded_badges"] == []


def test_sanitize_trip_detail_duration_seconds_bucketed() -> None:
    from app.domain.models import Trip
    from app.domain.privacy import PrivacySanitizer

    base = datetime(2026, 12, 29, 10, 0, 0, tzinfo=UTC)
    trip = Trip(
        id="t-dur-1",
        user_id="u-1",
        title="Duration Test",
        visibility="public",
        status="published",
        started_at=base,
        ended_at=base + timedelta(seconds=125),
    )
    sanitized = PrivacySanitizer.sanitize_trip_detail(
        trip, author_handle="runner", author_name="Runner", is_owner=True
    )
    assert sanitized["duration_seconds"] == 120

    unended = trip.model_copy(update={"ended_at": None})
    assert (
        PrivacySanitizer.sanitize_trip_detail(
            unended, author_handle="runner", author_name="Runner"
        )["duration_seconds"]
        is None
    )

    inverted = trip.model_copy(update={"ended_at": base - timedelta(seconds=60)})
    assert (
        PrivacySanitizer.sanitize_trip_detail(
            inverted, author_handle="runner", author_name="Runner"
        )["duration_seconds"]
        is None
    )


def test_feed_privacy_and_visibility_rules() -> None:
    app = _make_app()
    client = TestClient(app)
    owner_tok, _ = _signup_and_onboard(client, "priv_owner@example.com", "privowner")
    follower_tok, _ = _signup_and_onboard(client, "priv_follow@example.com", "privfollow")
    stranger_tok, _ = _signup_and_onboard(client, "priv_stranger@example.com", "privstranger")

    # Follow owner
    fres = client.post("/v1/users/privowner/follow", headers=_auth(follower_tok))
    assert fres.status_code == 200

    def _create_and_publish(title: str, visibility: str, batch_id: str) -> str:
        tid = client.post(
            "/v1/trips",
            headers=_auth(owner_tok),
            json={"title": title, "visibility": visibility},
        ).json()["data"]["id"]
        client.post(
            f"/v1/trips/{tid}/points/batch",
            headers=_auth(owner_tok),
            json={
                "client_batch_id": batch_id,
                "points": [
                    {"seq": idx, "recorded_at": _ts(idx * 30), "lat": 38.7100 + idx * 0.001, "lng": -9.1393}
                    for idx in range(8)
                ],
            },
        )
        res = client.post(f"/v1/trips/{tid}/complete", headers=_auth(owner_tok))
        assert res.status_code == 200
        return tid

    public_id = _create_and_publish("Public Trail", "public", "b-pub")
    followers_id = _create_and_publish("Followers Trail", "followers", "b-fol")
    private_id = _create_and_publish("Private Trail", "private", "b-pri")

    # Unauthenticated feed only shows public published trip with feed_polyline ONLY
    feed_res = client.get("/v1/trips/feed?page=1&page_size=10")
    assert feed_res.status_code == 200
    feed_data = feed_res.json()["data"]
    assert feed_data["total"] == 1
    item = feed_data["items"][0]
    assert item["id"] == public_id
    assert item["feed_polyline"]
    assert "detail_polyline" not in item
    assert "route_geom" not in item
    assert "points" not in item
    assert "user_id" not in item
    assert "started_at" not in item
    assert "ended_at" not in item
    assert FORBIDDEN_PUBLIC_KEYS.isdisjoint(item.keys())

    # Detail visibility checks
    assert client.get(f"/v1/trips/{public_id}").status_code == 200
    pub_detail = client.get(f"/v1/trips/{public_id}").json()["data"]
    assert pub_detail["detail_polyline"]
    assert "route_geom" not in pub_detail
    assert "points" not in pub_detail

    assert client.get(f"/v1/trips/{followers_id}", headers=_auth(follower_tok)).status_code == 200
    assert client.get(f"/v1/trips/{followers_id}", headers=_auth(stranger_tok)).status_code == 403
    assert client.get(f"/v1/trips/{followers_id}").status_code == 403

    assert client.get(f"/v1/trips/{private_id}", headers=_auth(owner_tok)).status_code == 200
    assert client.get(f"/v1/trips/{private_id}", headers=_auth(follower_tok)).status_code == 403
    assert client.get(f"/v1/trips/{private_id}", headers=_auth(stranger_tok)).status_code == 403


def test_polylines_preserve_exact_start_mid_end_for_short_and_loop_trips() -> None:
    app = _make_app()
    client = TestClient(app)
    token, _ = _signup_and_onboard(client, "buf_m2@example.com", "bufm2")

    origin = (38.7000, -9.1400)
    points = [
        {"seq": idx, "recorded_at": _ts(idx * 20), "lat": origin[0] + idx * 0.001, "lng": origin[1]}
        for idx in range(10)
    ]
    dest = (points[-1]["lat"], points[-1]["lng"])
    mid = (points[5]["lat"], points[5]["lng"])

    trip_id = client.post(
        "/v1/trips",
        headers=_auth(token),
        json={"title": "Exact Trail", "visibility": "public"},
    ).json()["data"]["id"]
    client.post(
        f"/v1/trips/{trip_id}/points/batch",
        headers=_auth(token),
        json={"client_batch_id": "buf-batch", "points": points},
    )
    comp = client.post(f"/v1/trips/{trip_id}/complete", headers=_auth(token))
    assert comp.status_code == 200
    trip = comp.json()["data"]["trip"]

    detail_decoded = _decode_polyline(trip["detail_polyline"])
    assert len(detail_decoded) == len(points)
    assert detail_decoded[0] == pytest.approx(origin, abs=1e-5)
    assert detail_decoded[5] == pytest.approx(mid, abs=1e-5)
    assert detail_decoded[-1] == pytest.approx(dest, abs=1e-5)

    feed_decoded = _decode_polyline(trip["feed_polyline"])
    assert len(feed_decoded) >= 2
    assert feed_decoded[0] == pytest.approx(origin, abs=1e-5)
    assert feed_decoded[-1] == pytest.approx(dest, abs=1e-5)

    # Short walk (< 400 m) retains exact start, middle, and end coordinates
    short_id = client.post(
        "/v1/trips",
        headers=_auth(token),
        json={"title": "Home Driveway", "visibility": "public"},
    ).json()["data"]["id"]
    short_pts = [
        {"seq": 0, "recorded_at": _ts(0), "lat": 38.7000, "lng": -9.1400},
        {"seq": 1, "recorded_at": _ts(10), "lat": 38.7005, "lng": -9.1400},
        {"seq": 2, "recorded_at": _ts(20), "lat": 38.7010, "lng": -9.1400},
    ]
    client.post(
        f"/v1/trips/{short_id}/points/batch",
        headers=_auth(token),
        json={"client_batch_id": "short-buf-batch", "points": short_pts},
    )
    short_comp = client.post(f"/v1/trips/{short_id}/complete", headers=_auth(token))
    assert short_comp.status_code == 200
    short_trip = short_comp.json()["data"]["trip"]
    assert short_trip["feed_polyline"]
    short_detail = _decode_polyline(short_trip["detail_polyline"])
    assert short_detail[0] == pytest.approx((38.7000, -9.1400), abs=1e-5)
    assert short_detail[1] == pytest.approx((38.7005, -9.1400), abs=1e-5)
    assert short_detail[2] == pytest.approx((38.7010, -9.1400), abs=1e-5)

    # Closed loop retains exact start, apex, and return-to-origin coordinates
    loop_id = client.post(
        "/v1/trips",
        headers=_auth(token),
        json={"title": "Closed Loop", "visibility": "private"},
    ).json()["data"]["id"]
    loop_pts = [
        {"seq": 0, "recorded_at": _ts(0), "lat": 38.7000, "lng": -9.1400},
        {"seq": 1, "recorded_at": _ts(10), "lat": 38.7020, "lng": -9.1400},
        {"seq": 2, "recorded_at": _ts(20), "lat": 38.7020, "lng": -9.1380},
        {"seq": 3, "recorded_at": _ts(30), "lat": 38.7000, "lng": -9.1400},
    ]
    client.post(
        f"/v1/trips/{loop_id}/points/batch",
        headers=_auth(token),
        json={"client_batch_id": "loop-batch", "points": loop_pts},
    )
    loop_comp = client.post(f"/v1/trips/{loop_id}/complete", headers=_auth(token))
    assert loop_comp.status_code == 200
    loop_trip = loop_comp.json()["data"]["trip"]
    assert loop_trip["feed_polyline"]
    loop_detail = _decode_polyline(loop_trip["detail_polyline"])
    assert loop_detail[0] == pytest.approx((38.7000, -9.1400), abs=1e-5)
    assert loop_detail[2] == pytest.approx((38.7020, -9.1380), abs=1e-5)
    assert loop_detail[-1] == pytest.approx((38.7000, -9.1400), abs=1e-5)

    # Private trip remains blocked to unauthorized viewers
    assert client.get(f"/v1/trips/{loop_id}").status_code == 403
    assert FORBIDDEN_PUBLIC_KEYS.isdisjoint(loop_trip.keys())


def test_batch_upload_rejected_after_trip_published() -> None:
    app = _make_app()
    client = TestClient(app)
    token, _ = _signup_and_onboard(client, "late_m2@example.com", "latem2")

    trip_id = client.post(
        "/v1/trips",
        headers=_auth(token),
        json={"title": "Closed Trip", "visibility": "private"},
    ).json()["data"]["id"]
    client.post(
        f"/v1/trips/{trip_id}/points/batch",
        headers=_auth(token),
        json={
            "client_batch_id": "initial-batch",
            "points": [
                {"seq": 0, "recorded_at": _ts(0), "lat": 38.7117, "lng": -9.1393},
                {"seq": 1, "recorded_at": _ts(60), "lat": 38.7160, "lng": -9.1300},
            ],
        },
    )
    assert client.post(f"/v1/trips/{trip_id}/complete", headers=_auth(token)).status_code == 200

    late = client.post(
        f"/v1/trips/{trip_id}/points/batch",
        headers=_auth(token),
        json={
            "client_batch_id": "late-batch",
            "points": [{"seq": 2, "recorded_at": _ts(120), "lat": 38.7190, "lng": -9.1250}],
        },
    )
    assert late.status_code == 409
    assert late.json()["error"]["code"] == "trip_not_recording"


def test_complete_retries_quest_evaluation_if_previous_attempt_failed() -> None:
    app = _make_app()
    client = TestClient(app, raise_server_exceptions=False)
    token, _ = _signup_and_onboard(client, "retry_m2@example.com", "retrym2")

    quest_res = client.get("/v1/quests/lisbon-golden-hour-loop")
    assert quest_res.status_code == 200
    quest = quest_res.json()["data"]
    spots = sorted(quest["spots"], key=lambda s: s["order_index"])

    trip_id = client.post(
        "/v1/trips",
        headers=_auth(token),
        json={"title": "Retry Quest Run", "visibility": "public"},
    ).json()["data"]["id"]
    client.post(
        f"/v1/trips/{trip_id}/points/batch",
        headers=_auth(token),
        json={
            "client_batch_id": "retry-quest-batch",
            "points": [
                {"seq": idx, "recorded_at": _ts(idx * 60), "lat": s["lat"], "lng": s["lng"]}
                for idx, s in enumerate(spots)
            ],
        },
    )

    real_eval = app.state.quest_evaluation_service.evaluate_linestring

    def _boom(**kwargs):
        raise RuntimeError("transient db error")

    # Simulate transient failure during quest evaluation after trip is published
    app.state.quest_evaluation_service.evaluate_linestring = _boom
    fail_res = client.post(f"/v1/trips/{trip_id}/complete", headers=_auth(token))
    assert fail_res.status_code == 500

    # Retry succeeds and awards the quest badge once
    app.state.quest_evaluation_service.evaluate_linestring = real_eval
    retry_res = client.post(f"/v1/trips/{trip_id}/complete", headers=_auth(token))
    assert retry_res.status_code == 200
    retry_body = retry_res.json()["data"]
    assert retry_body["already_published"] is True
    assert quest["slug"] in retry_body["newly_completed_quest_ids"]
    assert len(retry_body["newly_awarded_badges"]) >= 1

    # Subsequent retry is a clean no-op
    third_res = client.post(f"/v1/trips/{trip_id}/complete", headers=_auth(token))
    assert third_res.status_code == 200
    assert third_res.json()["data"]["newly_completed_quest_ids"] == []
    assert third_res.json()["data"]["newly_awarded_badges"] == []


def test_complete_prevents_concurrent_quest_evaluation_via_lease() -> None:
    import threading

    app = _make_app()
    client = TestClient(app)
    token, _ = _signup_and_onboard(client, "lease_m2@example.com", "leasem2")

    trip_id = client.post(
        "/v1/trips",
        headers=_auth(token),
        json={"title": "Concurrent Complete", "visibility": "private"},
    ).json()["data"]["id"]
    client.post(
        f"/v1/trips/{trip_id}/points/batch",
        headers=_auth(token),
        json={
            "client_batch_id": "lease-batch",
            "points": [
                {"seq": 0, "recorded_at": _ts(0), "lat": 38.7117, "lng": -9.1393},
                {"seq": 1, "recorded_at": _ts(60), "lat": 38.7160, "lng": -9.1300},
            ],
        },
    )

    entered = threading.Event()
    proceed = threading.Event()
    eval_calls = 0
    calls_lock = threading.Lock()
    real_eval = app.state.quest_evaluation_service.evaluate_linestring

    def _slow_eval(**kwargs):
        nonlocal eval_calls
        with calls_lock:
            eval_calls += 1
        entered.set()
        proceed.wait(timeout=5.0)
        return real_eval(**kwargs)

    app.state.quest_evaluation_service.evaluate_linestring = _slow_eval

    first_res: list = []

    def _run_first() -> None:
        first_res.append(client.post(f"/v1/trips/{trip_id}/complete", headers=_auth(token)))

    t = threading.Thread(target=_run_first)
    t.start()
    assert entered.wait(timeout=5.0)

    # While first caller holds the active lease, second caller must not evaluate again
    second_res = client.post(f"/v1/trips/{trip_id}/complete", headers=_auth(token))
    assert second_res.status_code == 200
    assert second_res.json()["data"]["already_published"] is True
    assert eval_calls == 1

    proceed.set()
    t.join(timeout=5.0)
    assert first_res and first_res[0].status_code == 200
    assert eval_calls == 1

    trip = app.state.store.trips[trip_id]
    assert trip.quest_evaluated_at is not None
    assert trip.quest_eval_claimed_at is None


def test_complete_allows_retry_after_eval_lease_expires() -> None:
    app = _make_app()
    client = TestClient(app)
    token, _ = _signup_and_onboard(client, "expired_lease_m2@example.com", "expleasem2")

    trip_id = client.post(
        "/v1/trips",
        headers=_auth(token),
        json={"title": "Stale Lease Trip", "visibility": "private"},
    ).json()["data"]["id"]
    client.post(
        f"/v1/trips/{trip_id}/points/batch",
        headers=_auth(token),
        json={
            "client_batch_id": "expired-lease-batch",
            "points": [
                {"seq": 0, "recorded_at": _ts(0), "lat": 38.7117, "lng": -9.1393},
                {"seq": 1, "recorded_at": _ts(60), "lat": 38.7160, "lng": -9.1300},
            ],
        },
    )
    client.post(f"/v1/trips/{trip_id}/complete", headers=_auth(token))

    # Simulate a crashed evaluator leaving an expired claim lease and NULL quest_evaluated_at
    with app.state.store.lock:
        trip = app.state.store.trips[trip_id]
        app.state.store.trips[trip_id] = trip.model_copy(
            update={
                "quest_evaluated_at": None,
                "quest_eval_claimed_at": datetime.now(UTC) - timedelta(seconds=120),
            }
        )

    retry_res = client.post(f"/v1/trips/{trip_id}/complete", headers=_auth(token))
    assert retry_res.status_code == 200
    assert retry_res.json()["data"]["already_published"] is True

    updated = app.state.store.trips[trip_id]
    assert updated.quest_evaluated_at is not None
    assert updated.quest_eval_claimed_at is None


def test_alembic_0003_migration_is_separate_from_0002() -> None:
    from pathlib import Path

    from alembic.config import Config
    from alembic.script import ScriptDirectory

    backend_dir = Path(__file__).resolve().parents[1]
    alembic_cfg = Config(str(backend_dir / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    script = ScriptDirectory.from_config(alembic_cfg)

    rev_0003 = script.get_revision("0003_trip_quest_evaluated_at")
    assert rev_0003 is not None
    assert rev_0003.down_revision == "0002_m2_trips_polylines"

    mig_0002 = (backend_dir / "alembic" / "versions" / "0002_m2_trips_polylines.py").read_text(
        encoding="utf-8"
    )
    assert "quest_evaluated_at" not in mig_0002
    assert "quest_eval_claimed_at" not in mig_0002


def test_stale_evaluator_cannot_release_or_mark_newer_lease() -> None:
    from app.domain.trip_service import InMemoryTripRepository

    app = _make_app()
    client = TestClient(app)
    token, user_id = _signup_and_onboard(client, "fenced_lease_m2@example.com", "fencedlease")

    trip_id = client.post(
        "/v1/trips",
        headers=_auth(token),
        json={"title": "Fenced Lease Trip", "visibility": "private"},
    ).json()["data"]["id"]
    client.post(
        f"/v1/trips/{trip_id}/points/batch",
        headers=_auth(token),
        json={
            "client_batch_id": "fenced-lease-batch",
            "points": [
                {"seq": 0, "recorded_at": _ts(0), "lat": 38.7117, "lng": -9.1393},
                {"seq": 1, "recorded_at": _ts(60), "lat": 38.7160, "lng": -9.1300},
            ],
        },
    )

    repo = InMemoryTripRepository(app.state.store)
    t0 = datetime.now(UTC) - timedelta(seconds=65)
    t65 = t0 + timedelta(seconds=65)
    t67 = t0 + timedelta(seconds=67)

    # Request A claims at t=0
    claim_a = repo.finalize_trip(trip_id=trip_id, user_id=user_id, completed_at=t0)
    assert claim_a.claimed_at == t0
    assert len(claim_a.coordinates) == 2

    # Request A stalls past 60s; Request B steals the lease at t=65
    claim_b = repo.finalize_trip(trip_id=trip_id, user_id=user_id, completed_at=t65)
    assert claim_b.already_published is True
    assert claim_b.claimed_at == t65
    assert len(claim_b.coordinates) == 2

    # Request A fails at t=66 and attempts to release/mark with its stale claim token
    repo.release_quest_evaluation_claim(trip_id=trip_id, claimed_at=t0)
    repo.mark_quest_evaluated(trip_id=trip_id, evaluated_at=t65, claimed_at=t0)

    # Request B's active lease must remain intact, blocking Request C at t=67
    trip_after_stale = app.state.store.trips[trip_id]
    assert trip_after_stale.quest_eval_claimed_at == t65
    assert trip_after_stale.quest_evaluated_at is None

    claim_c = repo.finalize_trip(trip_id=trip_id, user_id=user_id, completed_at=t67)
    assert claim_c.already_published is True
    assert claim_c.coordinates == []
    assert claim_c.claimed_at is None

    # Request B succeeds and marks evaluated using its matching claim token
    repo.mark_quest_evaluated(trip_id=trip_id, evaluated_at=t67, claimed_at=t65)
    trip_done = app.state.store.trips[trip_id]
    assert trip_done.quest_evaluated_at == t67
    assert trip_done.quest_eval_claimed_at is None


def test_patch_trip_visibility_owner_only() -> None:
    app = _make_app()
    client = TestClient(app)
    owner_token, _ = _signup_and_onboard(client, "vis_owner@example.com", "visowner")
    other_token, _ = _signup_and_onboard(client, "vis_other@example.com", "visother")

    created = client.post(
        "/v1/trips",
        headers=_auth(owner_token),
        json={"title": "Morning Walk"},
    )
    assert created.status_code == 200
    trip_id = created.json()["data"]["id"]
    assert created.json()["data"]["visibility"] == "private"

    # Non-owner cannot change visibility
    forbidden = client.patch(
        f"/v1/trips/{trip_id}",
        headers=_auth(other_token),
        json={"visibility": "public"},
    )
    assert forbidden.status_code == 403

    # Owner can publish to everyone, followers, or back to private
    for next_vis in ("public", "followers", "private"):
        updated = client.patch(
            f"/v1/trips/{trip_id}",
            headers=_auth(owner_token),
            json={"visibility": next_vis},
        )
        assert updated.status_code == 200
        assert updated.json()["data"]["visibility"] == next_vis


def test_owner_profile_detail_auto_provisions_when_missing() -> None:
    app = _make_app()
    profile_service = app.state.profile_service
    missing_owner_id = "21c3e123-33f1-4a5d-b21f-c9ff04b6ffcc"
    detail = profile_service.get_profile_detail(missing_owner_id, viewer_id=missing_owner_id)
    assert detail["profile"]["id"] == missing_owner_id
    assert detail["is_self"] is True
    assert detail["followers_count"] == 0
    assert detail["following_count"] == 0


def test_legacy_simplified_feed_polyline_prefers_full_detail_polyline() -> None:
    from app.domain.models import Trip
    from app.domain.privacy import PrivacySanitizer

    trip = Trip(
        id="t-legacy-poly",
        user_id="u-1",
        title="Legacy Trip",
        visibility="public",
        status="published",
        feed_polyline="simple2pt",
        detail_polyline="full_accurate_recorded_path",
        distance_m=300.0,
        elevation_gain_m=2.0,
        started_at=datetime(2026, 12, 29, 10, 0, 0, tzinfo=UTC),
        ended_at=datetime(2026, 12, 29, 10, 10, 0, tzinfo=UTC),
    )

    feed_item = PrivacySanitizer.sanitize_trip_feed_item(
        trip, author_handle="runner", author_name="Runner", is_owner=True
    )
    assert feed_item["feed_polyline"] == "full_accurate_recorded_path"
    assert "detail_polyline" not in feed_item

    detail_item = PrivacySanitizer.sanitize_trip_detail(
        trip, author_handle="runner", author_name="Runner", is_owner=True
    )
    assert detail_item["detail_polyline"] == "full_accurate_recorded_path"
    assert detail_item["feed_polyline"] == "full_accurate_recorded_path"


def test_check_in_preserves_full_route_points_without_60_point_downsample() -> None:
    app = _make_app()
    client = TestClient(app)
    token, _ = _signup_and_onboard(client, "full_route_ci@example.com", "fullrouteci")

    quests = client.get("/v1/quests").json()["data"]
    quest = quests[0]
    spot = quest["spots"][0]

    intent = client.post(
        "/v1/check-ins/intent",
        headers=_auth(token),
        json={"quest_id": quest["id"], "spot_id": spot["id"]},
    )
    assert intent.status_code == 200
    nonce = intent.json()["data"]["nonce"]

    pts = [[round(spot["lat"] + i * 0.0001, 5), round(spot["lng"] + i * 0.00005, 5)] for i in range(95)]
    comp = client.post(
        "/v1/check-ins/complete",
        headers=_auth(token),
        json={
            "nonce": nonce,
            "quest_id": quest["id"],
            "spot_id": spot["id"],
            "lat": spot["lat"],
            "lng": spot["lng"],
            "simulate_at_spot": True,
            "route_points": pts,
            "caption": "Full route check-in",
            "publish_to_pulse": True,
        },
    )
    assert comp.status_code == 200, comp.text
    post = comp.json()["data"]["pulse_post"]
    assert post is not None
    assert post["route_points"] == pts


def test_feed_scope_mine_returns_only_own_published_trips_beyond_following_limit() -> None:
    app = _make_app()
    client = TestClient(app)
    me_tok, _ = _signup_and_onboard(client, "mine_me@example.com", "mineme")
    other_tok, _ = _signup_and_onboard(client, "mine_other@example.com", "mineother")

    # Follow active user
    assert client.post("/v1/users/mineother/follow", headers=_auth(me_tok)).status_code == 200

    def _publish(tok: str, title: str, visibility: str, batch_id: str, offset_s: int) -> str:
        tid = client.post(
            "/v1/trips",
            headers=_auth(tok),
            json={"title": title, "visibility": visibility},
        ).json()["data"]["id"]
        client.post(
            f"/v1/trips/{tid}/points/batch",
            headers=_auth(tok),
            json={
                "client_batch_id": batch_id,
                "points": [
                    {
                        "seq": 0,
                        "recorded_at": _ts(offset_s),
                        "lat": 38.7100,
                        "lng": -9.1393,
                    },
                    {
                        "seq": 1,
                        "recorded_at": _ts(offset_s + 60),
                        "lat": 38.7120,
                        "lng": -9.1380,
                    },
                ],
            },
        )
        res = client.post(f"/v1/trips/{tid}/complete", headers=_auth(tok))
        assert res.status_code == 200
        return tid

    # Create own private published trip and an unpublished recording trip
    own_trip_id = _publish(me_tok, "My Older Private Trip", "private", "mine-own-1", 0)
    draft_res = client.post(
        "/v1/trips",
        headers=_auth(me_tok),
        json={"title": "My Draft Trip", "visibility": "public"},
    )
    assert draft_res.status_code == 200

    # Followed user publishes 21 newer trips so scope=following&limit=20 evicts own trip
    for idx in range(21):
        _publish(other_tok, f"Other Trip {idx}", "public", f"mine-other-{idx}", 100 + idx * 10)

    # Unauthenticated scope=mine returns empty list
    anon_res = client.get("/v1/trips/feed?scope=mine&limit=20")
    assert anon_res.status_code == 200
    assert anon_res.json()["data"]["items"] == []
    assert anon_res.json()["data"]["total"] == 0

    # Authenticated scope=mine returns only own published trip (not drafts, not followed users')
    mine_res = client.get("/v1/trips/feed?scope=mine&limit=20", headers=_auth(me_tok))
    assert mine_res.status_code == 200
    mine_data = mine_res.json()["data"]
    assert mine_data["total"] == 1
    assert [item["id"] for item in mine_data["items"]] == [own_trip_id]
