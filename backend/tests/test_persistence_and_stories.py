"""Tests for SQLite persistence, cross-user feed, 24h stories expiry, and level progress."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.domain.services import compute_level_progress
from app.infra.persistence import SQLitePersistence
from app.infra.store import InMemoryStore
from app.main import create_app


def _make_app_client() -> tuple[TestClient, InMemoryStore]:
    app = create_app(
        Settings(
            env="test",
            app_secret_key="test-secret-key-for-stories-tests-32bytes",
            log_hash_secret="test-log-hash-secret-for-stories-tests",
        )
    )
    return TestClient(app), app.state.store


def _signup_onboard(client: TestClient, email: str, handle: str, name: str) -> str:
    res = client.post(
        "/v1/auth/signup",
        json={"email": email, "password": "StrongPassword123!", "display_name": name},
    )
    assert res.status_code == 200, res.text
    token = str(res.json()["data"]["access_token"])
    ob = client.post(
        "/v1/profiles/onboarding",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "handle": handle,
            "display_name": name,
            "avatar_preset_id": "pine_compass",
            "macro_region": "Bengaluru, IN",
            "terrain_pref": "both",
            "bio": "",
            "pulse_visibility": "public_buffered",
        },
    )
    assert ob.status_code == 200, ob.text
    return token


def test_compute_level_progress_math() -> None:
    p0 = compute_level_progress(0)
    assert p0["explorer_level"] == 1
    assert p0["xp_in_level"] == 0
    assert p0["points_to_next_level"] == 250

    p300 = compute_level_progress(300)
    assert p300["explorer_level"] == 2
    assert p300["xp_in_level"] == 50
    assert p300["points_to_next_level"] == 200


def test_cross_user_feed_and_24h_story_expiry() -> None:
    client, store = _make_app_client()
    token_a = _signup_onboard(client, "alice@example.com", "alice_a", "Alice A")
    token_b = _signup_onboard(client, "bob@example.com", "bob_b", "Bob B")

    intent = client.post(
        "/v1/check-ins/intent",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"quest_id": "lisbon-golden-hour-loop", "spot_id": "wp-lisbon-roaster"},
    )
    assert intent.status_code == 200
    done = client.post(
        "/v1/check-ins/complete",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "nonce": intent.json()["data"]["nonce"],
            "quest_id": "lisbon-golden-hour-loop",
            "spot_id": "wp-lisbon-roaster",
            "simulate_at_spot": True,
            "caption": "Fresh morning check-in",
            "publish_to_pulse": True,
        },
    )
    assert done.status_code == 200

    feed_b = client.get("/v1/pulse", headers={"Authorization": f"Bearer {token_b}"})
    assert feed_b.status_code == 200
    assert len(feed_b.json()["data"]) == 1
    assert feed_b.json()["data"][0]["author_handle"] == "alice_a"

    # Canonical trip story opted-in for 24h expiry check
    t_res = client.post(
        "/v1/trips",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"title": "Morning Story Walk", "visibility": "public", "share_to_stories": True},
    )
    assert t_res.status_code == 200
    t_id = t_res.json()["data"]["id"]
    now_ts = datetime.now(UTC)
    client.post(
        f"/v1/trips/{t_id}/points/batch",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "client_batch_id": f"story-b-{t_id}",
            "points": [
                {"seq": 0, "recorded_at": (now_ts - timedelta(minutes=2)).isoformat(), "lat": 38.71, "lng": -9.14},
                {"seq": 1, "recorded_at": now_ts.isoformat(), "lat": 38.72, "lng": -9.14},
            ],
        },
    )
    client.post(f"/v1/trips/{t_id}/complete", headers={"Authorization": f"Bearer {token_a}"})

    stories_b = client.get("/v1/pulse/stories", headers={"Authorization": f"Bearer {token_b}"})
    assert stories_b.status_code == 200
    assert len(stories_b.json()["data"]) == 1

    old_time = datetime.now(UTC) - timedelta(hours=25)
    store.pulse_posts[0] = store.pulse_posts[0].model_copy(update={"created_at": old_time})
    store.trips[t_id] = store.trips[t_id].model_copy(update={"started_at": old_time})

    expired_stories = client.get("/v1/pulse/stories", headers={"Authorization": f"Bearer {token_b}"})
    assert expired_stories.status_code == 200
    assert expired_stories.json()["data"] == []

    pub = client.get("/v1/users/alice_a")
    assert pub.status_code == 200
    assert pub.json()["data"]["profile"]["handle"] == "alice_a"


def test_sqlite_persistence_roundtrip(tmp_path: Path) -> None:
    db_file = tmp_path / "test_waymark.db"
    client, store = _make_app_client()
    _signup_onboard(client, "persist@example.com", "persist_u", "Persist User")

    persistence = SQLitePersistence(db_file)
    persistence.save_from(store)

    restored = InMemoryStore()
    persistence.load_into(restored)
    assert "persist@example.com" in restored.accounts_by_email
    assert "persist_u" in restored.handle_to_user_id


def test_stories_honor_blocks_and_owner_profile_returns_200() -> None:
    client, store = _make_app_client()
    token_a = _signup_onboard(client, "story_a@example.com", "story_a", "Story A")
    token_b = _signup_onboard(client, "story_b@example.com", "story_b", "Story B")
    user_a = store.handle_to_user_id["story_a"]

    # Create a public check-in story for user A
    intent = client.post(
        "/v1/check-ins/intent",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"quest_id": "lisbon-golden-hour-loop", "spot_id": "wp-lisbon-roaster"},
    )
    assert intent.status_code == 200
    done = client.post(
        "/v1/check-ins/complete",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "nonce": intent.json()["data"]["nonce"],
            "quest_id": "lisbon-golden-hour-loop",
            "spot_id": "wp-lisbon-roaster",
            "simulate_at_spot": True,
            "caption": "Morning story",
            "publish_to_pulse": True,
        },
    )
    assert done.status_code == 200

    # User B blocks user A -> story disappears from B's stories feed
    block_res = client.post(
        "/v1/users/story_a/block",
        headers={"Authorization": f"Bearer {token_b}"},
    )
    assert block_res.status_code == 200
    stories_b = client.get("/v1/pulse/stories", headers={"Authorization": f"Bearer {token_b}"})
    assert stories_b.status_code == 200
    assert stories_b.json()["data"] == []

    # Remove profile row directly (simulating missing profile edge case);
    # owner lookup still auto-provisions and returns 200 with zeroed counts while stranger gets 404.
    del store.profiles_by_id[user_a]
    assert client.get(f"/v1/users/{user_a}/profile").status_code == 404
    profile_service = client.app.state.profile_service  # type: ignore[attr-defined]
    detail = profile_service.get_profile_detail(user_a, viewer_id=user_a)
    assert detail["profile"]["id"] == user_a
    assert detail["followers_count"] == 0
    assert detail["following_count"] == 0
    assert detail["is_self"] is True


def test_stories_hide_friends_only_from_anon_and_strangers() -> None:
    client, store = _make_app_client()
    token_owner = _signup_onboard(client, "fo_owner@example.com", "fo_owner", "FO Owner")
    token_follower = _signup_onboard(client, "fo_follower@example.com", "fo_follower", "FO Follower")
    token_stranger = _signup_onboard(client, "fo_stranger@example.com", "fo_stranger", "FO Stranger")
    owner_id = store.handle_to_user_id["fo_owner"]

    # Owner sets profile visibility to friends_only
    store.profiles_by_id[owner_id] = store.profiles_by_id[owner_id].model_copy(
        update={"pulse_visibility": "friends_only"}
    )

    # Create a global check-in story as owner
    intent = client.post(
        "/v1/check-ins/intent",
        headers={"Authorization": f"Bearer {token_owner}"},
        json={"quest_id": "lisbon-golden-hour-loop", "spot_id": "wp-lisbon-roaster"},
    )
    assert intent.status_code == 200
    done = client.post(
        "/v1/check-ins/complete",
        headers={"Authorization": f"Bearer {token_owner}"},
        json={
            "nonce": intent.json()["data"]["nonce"],
            "quest_id": "lisbon-golden-hour-loop",
            "spot_id": "wp-lisbon-roaster",
            "simulate_at_spot": True,
            "caption": "Friends only story",
            "publish_to_pulse": True,
        },
    )
    assert done.status_code == 200

    # Also create a canonical followers-only story trip
    t_res = client.post(
        "/v1/trips",
        headers={"Authorization": f"Bearer {token_owner}"},
        json={"title": "Friends Only Story", "visibility": "followers", "share_to_stories": True},
    )
    assert t_res.status_code == 200
    t_id = t_res.json()["data"]["id"]
    now_ts = datetime.now(UTC)
    client.post(
        f"/v1/trips/{t_id}/points/batch",
        headers={"Authorization": f"Bearer {token_owner}"},
        json={
            "client_batch_id": f"fo-story-{t_id}",
            "points": [
                {"seq": 0, "recorded_at": (now_ts - timedelta(minutes=2)).isoformat(), "lat": 38.71, "lng": -9.14},
                {"seq": 1, "recorded_at": now_ts.isoformat(), "lat": 38.72, "lng": -9.14},
            ],
        },
    )
    client.post(f"/v1/trips/{t_id}/complete", headers={"Authorization": f"Bearer {token_owner}"})

    # Follower follows owner
    follow_res = client.post(
        "/v1/users/fo_owner/follow",
        headers={"Authorization": f"Bearer {token_follower}"},
    )
    assert follow_res.status_code == 200

    # Anon and non-following stranger must NOT see the story
    anon_stories = client.get("/v1/pulse/stories")
    assert anon_stories.status_code == 200
    assert anon_stories.json()["data"] == []

    stranger_stories = client.get(
        "/v1/pulse/stories",
        headers={"Authorization": f"Bearer {token_stranger}"},
    )
    assert stranger_stories.status_code == 200
    assert stranger_stories.json()["data"] == []

    # Follower and owner MUST see the story
    follower_stories = client.get(
        "/v1/pulse/stories",
        headers={"Authorization": f"Bearer {token_follower}"},
    )
    assert follower_stories.status_code == 200
    assert len(follower_stories.json()["data"]) == 1

    owner_stories = client.get(
        "/v1/pulse/stories",
        headers={"Authorization": f"Bearer {token_owner}"},
    )
    assert owner_stories.status_code == 200
    assert len(owner_stories.json()["data"]) == 1

    # /v1/pulse must enforce the exact same visibility rules as stories
    anon_feed = client.get("/v1/pulse")
    assert anon_feed.status_code == 200
    assert anon_feed.json()["data"] == []

    stranger_feed = client.get(
        "/v1/pulse",
        headers={"Authorization": f"Bearer {token_stranger}"},
    )
    assert stranger_feed.status_code == 200
    assert stranger_feed.json()["data"] == []

    follower_feed = client.get(
        "/v1/pulse",
        headers={"Authorization": f"Bearer {token_follower}"},
    )
    assert follower_feed.status_code == 200
    assert len(follower_feed.json()["data"]) == 1

    owner_feed = client.get(
        "/v1/pulse",
        headers={"Authorization": f"Bearer {token_owner}"},
    )
    assert owner_feed.status_code == 200
    assert len(owner_feed.json()["data"]) == 1

    # Owner blocks follower -> follower loses access in both feed and stories
    block_res = client.post(
        "/v1/users/fo_follower/block",
        headers={"Authorization": f"Bearer {token_owner}"},
    )
    assert block_res.status_code == 200
    assert client.get(
        "/v1/pulse",
        headers={"Authorization": f"Bearer {token_follower}"},
    ).json()["data"] == []
    assert client.get(
        "/v1/pulse/stories",
        headers={"Authorization": f"Bearer {token_follower}"},
    ).json()["data"] == []

    # Switching owner profile to private hides existing posts from non-owners in feed and stories
    store.profiles_by_id[owner_id] = store.profiles_by_id[owner_id].model_copy(
        update={"pulse_visibility": "private"}
    )
    assert client.get("/v1/pulse").json()["data"] == []
    assert len(
        client.get(
            "/v1/pulse",
            headers={"Authorization": f"Bearer {token_owner}"},
        ).json()["data"]
    ) == 1
