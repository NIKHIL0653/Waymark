"""Layer 2 contract tests: stats/streaks, 24h story TTL, profile contract, catalog, delete."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.domain.catalog import load_catalog
from app.domain.models import Trip
from app.domain.social.stories import is_story_active, is_story_visible_to_viewer
from app.domain.trips.stats import (
    compute_lifetime_totals,
    compute_longest_week_streak,
    compute_month_streak,
    compute_twelve_week_series,
    compute_weekly_streak,
    encode_polyline,
)
from app.main import create_app


def _make_test_app() -> tuple[TestClient, object]:
    settings = Settings(
        env="test",
        app_secret_key="test-secret-key-for-waymark-layer2-tests-1234",
        log_hash_secret="test-log-hash-secret-for-waymark-layer2-1234",
        database_url="",
    )
    app = create_app(settings)
    return TestClient(app), app


def _signup(client: TestClient, email: str, handle: str) -> str:
    res = client.post(
        "/v1/auth/signup",
        json={"email": email, "password": "StrongPassword123!", "display_name": handle},
    )
    assert res.status_code == 200
    token = str(res.json()["data"]["access_token"])
    onboard = client.post(
        "/v1/profiles/onboarding",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "handle": handle,
            "display_name": handle,
            "avatar_preset_id": "amber_summit",
            "macro_region": "Himachal Pradesh, IN",
            "terrain_pref": "both",
            "bio": "Layer 2 contract test explorer.",
            "pulse_visibility": "public_buffered",
        },
    )
    assert onboard.status_code == 200
    return token


def test_zero_activities_returns_zero_streaks_and_12_zero_filled_weeks() -> None:
    now = datetime(2027, 1, 2, 12, 0, tzinfo=UTC)
    assert compute_weekly_streak([], now_utc=now) == 0
    assert compute_longest_week_streak([]) == 0
    assert compute_month_streak([], now_utc=now) == 0

    series = compute_twelve_week_series([], now_utc=now)
    assert len(series) == 12
    assert all(w["activity_count"] == 0 for w in series)
    assert all(w["distance_m"] == 0.0 for w in series)
    assert all(w["elevation_gain_m"] == 0.0 for w in series)
    assert all(w["duration_s"] == 0 for w in series)

    totals = compute_lifetime_totals([])
    assert totals == {
        "total_activities": 0,
        "total_distance_m": 0.0,
        "total_elevation_gain_m": 0.0,
        "total_duration_s": 0,
    }


def test_stories_enforce_24h_ttl_and_visibility_inheritance() -> None:
    now = datetime.now(UTC)
    enc = encode_polyline([(37.77, -122.42), (37.78, -122.41)])

    expired = Trip(
        id="story-expired",
        user_id="owner-1",
        title="Old Story",
        visibility="public",
        share_to_stories=True,
        status="published",
        feed_polyline=enc,
        detail_polyline=enc,
        started_at=now - timedelta(hours=26),
        ended_at=now - timedelta(hours=25),
    )
    private_story = Trip(
        id="story-private",
        user_id="owner-1",
        title="Private Story",
        visibility="private",
        share_to_stories=True,
        status="published",
        feed_polyline=enc,
        detail_polyline=enc,
        started_at=now - timedelta(hours=1),
        ended_at=now - timedelta(minutes=30),
    )
    followers_story = Trip(
        id="story-followers",
        user_id="owner-1",
        title="Followers Story",
        visibility="followers",
        share_to_stories=True,
        status="published",
        feed_polyline=enc,
        detail_polyline=enc,
        started_at=now - timedelta(hours=1),
        ended_at=now - timedelta(minutes=30),
    )

    assert is_story_active(expired, now_utc=now) is False
    assert (
        is_story_visible_to_viewer(
            private_story, viewer_id="other-1", following_ids={"owner-1"}, blocked_ids=set(), now_utc=now
        )
        is False
    )
    assert (
        is_story_visible_to_viewer(
            private_story, viewer_id="owner-1", following_ids=set(), blocked_ids=set(), now_utc=now
        )
        is True
    )
    assert (
        is_story_visible_to_viewer(
            followers_story, viewer_id="stranger", following_ids=set(), blocked_ids=set(), now_utc=now
        )
        is False
    )
    assert (
        is_story_visible_to_viewer(
            followers_story, viewer_id="follower", following_ids={"owner-1"}, blocked_ids=set(), now_utc=now
        )
        is True
    )
    assert (
        is_story_visible_to_viewer(
            followers_story, viewer_id="follower", following_ids={"owner-1"}, blocked_ids={"owner-1"}, now_utc=now
        )
        is False
    )


def test_other_user_profile_hides_private_trips_and_matches_feed_map_snapshot_parity() -> None:
    client, app = _make_test_app()
    owner_tok = _signup(client, "l2_owner@example.com", "l2_owner")
    viewer_tok = _signup(client, "l2_viewer@example.com", "l2_viewer")
    owner_id = app.state.store.handle_to_user_id["l2_owner"]  # type: ignore[attr-defined]
    now = datetime.now(UTC)
    enc = encode_polyline([(37.77, -122.42), (37.78, -122.41)])

    pub_trip = Trip(
        id="trip-l2-pub",
        user_id=owner_id,
        title="Public Loop",
        visibility="public",
        status="published",
        feed_polyline=enc,
        detail_polyline=enc,
        map_snapshot_key="processed/maps/trip-l2-pub.webp",
        map_snapshot_status="ready",
        distance_m=1200.0,
        elevation_gain_m=15.0,
        started_at=now,
        ended_at=now,
    )
    priv_trip = Trip(
        id="trip-l2-priv",
        user_id=owner_id,
        title="Private Walk",
        visibility="private",
        status="published",
        feed_polyline=enc,
        detail_polyline=enc,
        distance_m=500.0,
        elevation_gain_m=5.0,
        started_at=now,
        ended_at=now,
    )
    app.state.store.trips[pub_trip.id] = pub_trip  # type: ignore[attr-defined]
    app.state.store.trips[priv_trip.id] = priv_trip  # type: ignore[attr-defined]

    expected_url = "https://storage.example/processed/maps/trip-l2-pub.webp?sig=l2"
    with patch.object(app.state.trip_service, "resolve_map_snapshot_url", return_value=expected_url):  # type: ignore[attr-defined]
        feed_res = client.get(
            "/v1/trips/feed?scope=discover",
            headers={"Authorization": f"Bearer {viewer_tok}"},
        )
        other_res = client.get(
            f"/v1/users/{owner_id}/profile",
            headers={"Authorization": f"Bearer {viewer_tok}"},
        )
        own_res = client.get(
            f"/v1/users/{owner_id}/profile",
            headers={"Authorization": f"Bearer {owner_tok}"},
        )

    assert feed_res.status_code == 200
    assert other_res.status_code == 200
    assert own_res.status_code == 200

    other_data = other_res.json()["data"]
    assert other_data["is_own_profile"] is False
    assert [t["id"] for t in other_data["trips"]] == ["trip-l2-pub"]
    assert other_data["trips"][0]["map_snapshot_url"] == expected_url
    assert len(other_data["progress"]["twelve_week_series"]) == 12
    assert "trophy_case" in other_data and "ongoing_quests" in other_data

    own_data = own_res.json()["data"]
    assert own_data["is_own_profile"] is True
    assert {"trip-l2-pub", "trip-l2-priv"} == {t["id"] for t in own_data["trips"]}


def test_declarative_catalog_load_is_idempotent_with_non_null_slugs() -> None:
    q1, b1 = load_catalog()
    q2, b2 = load_catalog()
    assert len(q1) == len(q2) > 0
    assert len(b1) == len(b2) > 0
    assert len({q.id for q in q1}) == len(q1)
    assert len({b.id for b in b1}) == len(b1)
    assert all(b.slug and b.slug.strip() for b in b1)
    assert any(b.id == "bdg_triund" and b.slug == "bdg_triund" for b in b1)


def test_delete_account_tolerates_missing_gcs_objects() -> None:
    client, app = _make_test_app()
    tok = _signup(client, "l2_del@example.com", "l2_delete_user")
    obj_store = MagicMock()
    obj_store.delete_object.side_effect = FileNotFoundError("GCS 404")
    app.state.profile_service._object_store = obj_store  # type: ignore[attr-defined]

    res = client.delete(
        "/v1/me",
        headers={"Authorization": f"Bearer {tok}"},
    )
    assert res.status_code == 200
    assert res.json()["data"]["deleted"] is True
