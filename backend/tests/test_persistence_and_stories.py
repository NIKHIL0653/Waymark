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

    stories_b = client.get("/v1/pulse/stories", headers={"Authorization": f"Bearer {token_b}"})
    assert stories_b.status_code == 200
    assert len(stories_b.json()["data"]) == 1

    old_time = datetime.now(UTC) - timedelta(hours=25)
    store.pulse_posts[0] = store.pulse_posts[0].model_copy(update={"created_at": old_time})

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
