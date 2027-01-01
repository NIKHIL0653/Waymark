"""M7.8 tests: elevation smoothing, owner-only GPX export, and timezone-aware 12-week stats."""

from __future__ import annotations

import xml.etree.ElementTree as ET
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.domain.models import Trip, TripPoint
from app.domain.trip_service import InMemoryTripRepository, compute_elevation_gain_m
from app.infra.store import InMemoryStore
from app.main import create_app


def _make_client() -> TestClient:
    cfg = Settings(
        env="test",
        app_secret_key="test-secret-key-for-m7-8-minimum-32bytes!",
        database_url="",
        sqlite_path="",
        rate_limit_requests=500,
    )
    return TestClient(create_app(cfg))


def _signup_and_onboard(client: TestClient, email: str, handle: str) -> tuple[str, str]:
    signup = client.post(
        "/v1/auth/signup",
        json={"email": email, "password": "StrongPassword123!", "display_name": handle},
    )
    assert signup.status_code == 200, signup.text
    token = signup.json()["data"]["access_token"]
    user_id = signup.json()["data"]["profile"]["id"]
    onboard = client.post(
        "/v1/profiles/onboarding",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "handle": handle,
            "display_name": handle,
            "avatar_preset_id": "pine_compass",
            "macro_region": "Global / Traveling",
        },
    )
    assert onboard.status_code == 200, onboard.text
    return token, user_id


def _make_points(elevations: list[float]) -> list[TripPoint]:
    base = datetime(2027, 1, 1, 10, 0, tzinfo=UTC)
    return [
        TripPoint(
            id=f"pt-{i}",
            trip_id="trip-1",
            seq=i,
            recorded_at=base + timedelta(seconds=i * 10),
            lat=12.9716 + i * 0.0001,
            lng=77.5946 + i * 0.0001,
            elevation_m=elev,
        )
        for i, elev in enumerate(elevations)
    ]


def test_elevation_smoothing_rejects_flat_walk_jitter() -> None:
    # Flat walk at 920m with noisy isolated +/-25m GPS altitude spikes.
    noisy_flat = [920.0, 945.0, 920.0, 895.0, 920.5, 945.0, 920.0, 896.0, 921.0, 920.0]
    gain = compute_elevation_gain_m(_make_points(noisy_flat))
    assert gain == 0.0


def test_elevation_smoothing_preserves_real_climb_with_hysteresis() -> None:
    # Steady climb from 100m -> 120m with one spike, then small +/-1.5m jitter at top.
    climb = [100.0, 100.0, 105.0, 110.0, 140.0, 115.0, 120.0, 121.5, 119.0, 120.5, 120.0]
    gain = compute_elevation_gain_m(_make_points(climb))
    assert 19.5 <= gain <= 21.0


def test_gpx_export_owner_only_and_valid_xml() -> None:
    client = _make_client()
    owner_token, _ = _signup_and_onboard(client, "owner@example.com", "gpx_owner")
    other_token, _ = _signup_and_onboard(client, "other@example.com", "gpx_other")

    created = client.post(
        "/v1/trips",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={"title": "Morning Ridge Loop", "visibility": "public"},
    )
    assert created.status_code == 200, created.text
    trip_id = created.json()["data"]["id"]

    base_ts = datetime(2027, 1, 1, 6, 0, tzinfo=UTC)
    batch = client.post(
        f"/v1/trips/{trip_id}/points/batch",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={
            "client_batch_id": "batch-gpx-1",
            "points": [
                {
                    "seq": 0,
                    "recorded_at": base_ts.isoformat(),
                    "lat": 12.9716,
                    "lng": 77.5946,
                    "elevation_m": 920.0,
                },
                {
                    "seq": 1,
                    "recorded_at": (base_ts + timedelta(seconds=30)).isoformat(),
                    "lat": 12.9726,
                    "lng": 77.5956,
                    "elevation_m": 926.0,
                },
            ],
        },
    )
    assert batch.status_code == 200, batch.text

    # Non-owner must get 403 Forbidden even on a public trip.
    denied = client.get(
        f"/v1/trips/{trip_id}/gpx",
        headers={"Authorization": f"Bearer {other_token}"},
    )
    assert denied.status_code == 403

    # Owner gets valid GPX 1.1 XML.
    ok = client.get(
        f"/v1/trips/{trip_id}/gpx",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert ok.status_code == 200
    assert "application/gpx+xml" in ok.headers["content-type"]
    assert "morning-ridge-loop.gpx" in ok.headers["content-disposition"]

    root = ET.fromstring(ok.content)
    assert root.attrib["version"] == "1.1"
    ns = {"gpx": "http://www.topografix.com/GPX/1/1"}
    trkpts = root.findall(".//gpx:trkpt", ns)
    assert len(trkpts) == 2
    assert trkpts[0].attrib["lat"] == "12.9716000"
    assert trkpts[1].findtext("gpx:ele", namespaces=ns) == "926.00"


def test_me_stats_endpoint_and_invalid_tz() -> None:
    client = _make_client()
    token, _ = _signup_and_onboard(client, "stats@example.com", "stats_user")

    res = client.get(
        "/v1/me/stats?tz=Asia/Kolkata",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert res.status_code == 200, res.text
    data = res.json()["data"]
    assert data["tz"] == "Asia/Kolkata"
    assert len(data["weekly_buckets"]) == 12
    assert data["streak"]["current_streak_weeks"] == 0
    assert data["streak"]["active_weekdays_current_week"] == []
    assert data["streak"]["active_days_current_month"] == []

    bad = client.get(
        "/v1/me/stats?tz=Not/A_Timezone",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert bad.status_code == 400
    assert bad.json()["error"]["code"] == "invalid_timezone"


def test_analytics_timezone_boundary_and_streaks() -> None:
    store = InMemoryStore()
    repo = InMemoryTripRepository(store)
    user_id = "11111111-1111-1111-1111-111111111111"

    # Sunday 2026-12-27 20:00 UTC:
    # - In UTC: Sunday Dec 27 (week starting Mon Dec 21)
    # - In Asia/Kolkata (UTC+05:30): Monday Dec 28 01:30 (NEXT week starting Mon Dec 28!)
    boundary_ts = datetime(2026, 12, 27, 20, 0, tzinfo=UTC)
    prev_week_ts = datetime(2026, 12, 22, 10, 0, tzinfo=UTC)
    now_utc = datetime(2026, 12, 29, 12, 0, tzinfo=UTC)  # Tuesday Dec 29 in both UTC & IST

    store.trips["t-prev"] = Trip(
        id="t-prev",
        user_id=user_id,
        title="Prev Week Walk",
        status="published",
        visibility="private",
        distance_m=3000.0,
        elevation_gain_m=40.0,
        started_at=prev_week_ts,
    )
    store.trips["t-boundary"] = Trip(
        id="t-boundary",
        user_id=user_id,
        title="Late Sunday Walk",
        status="published",
        visibility="private",
        distance_m=5000.0,
        elevation_gain_m=100.0,
        started_at=boundary_ts,
    )

    utc_stats = repo.get_user_analytics(user_id=user_id, tz_name="UTC", now_utc=now_utc)
    ist_stats = repo.get_user_analytics(user_id=user_id, tz_name="Asia/Kolkata", now_utc=now_utc)

    # In UTC both trips are in week 2026-12-21 -> 1-week streak (still active since cur week is Dec 28).
    assert utc_stats["weekly_buckets"][-1]["week_start"] == "2026-12-28"
    assert utc_stats["weekly_buckets"][-1]["trip_count"] == 0
    assert utc_stats["weekly_buckets"][-2]["distance_m"] == 8000.0
    assert utc_stats["streak"]["current_streak_weeks"] == 1
    assert utc_stats["streak"]["active_weekdays_current_week"] == []

    # In Asia/Kolkata the second trip lands on Mon 2026-12-28 -> 2-week consecutive streak!
    assert ist_stats["weekly_buckets"][-1]["week_start"] == "2026-12-28"
    assert ist_stats["weekly_buckets"][-1]["trip_count"] == 1
    assert ist_stats["weekly_buckets"][-1]["distance_m"] == 5000.0
    assert ist_stats["weekly_buckets"][-2]["distance_m"] == 3000.0
    assert ist_stats["streak"]["current_streak_weeks"] == 2
    assert ist_stats["streak"]["longest_streak_weeks"] == 2
    # Monday in Postgres EXTRACT(DOW) is 1.
    assert ist_stats["streak"]["active_weekdays_current_week"] == [1]
    assert ist_stats["streak"]["active_days_current_month"] == [22, 28]
