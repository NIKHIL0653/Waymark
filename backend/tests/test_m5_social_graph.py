"""M5 tests: follows, trip likes, trip comments, cursor pagination, and feed privacy."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.domain.privacy import FORBIDDEN_PUBLIC_KEYS
from app.main import create_app


def _make_app():
    return create_app(
        Settings(
            env="test",
            app_secret_key="test-secret-key-for-waymark-m5-tests-1234",
            log_hash_secret="test-log-hash-secret-for-waymark-m5-tests-1234",
        )
    )


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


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
        headers=_auth(token),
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


def _create_published_trip(
    client: TestClient,
    token: str,
    *,
    title: str,
    visibility: str = "public",
    batch_id: str,
) -> str:
    create_res = client.post(
        "/v1/trips",
        headers=_auth(token),
        json={"title": title, "visibility": visibility},
    )
    assert create_res.status_code == 200
    trip_id: str = create_res.json()["data"]["id"]

    base = datetime(2026, 12, 29, 8, 0, 0, tzinfo=UTC)
    points = [
        {
            "seq": i,
            "recorded_at": (base + timedelta(seconds=i * 15)).isoformat(),
            "lat": 38.72 + i * 0.002,
            "lng": -9.14 + i * 0.002,
            "elevation_m": 10.0 + i * 2.0,
        }
        for i in range(6)
    ]
    batch_res = client.post(
        f"/v1/trips/{trip_id}/points/batch",
        headers=_auth(token),
        json={"client_batch_id": batch_id, "points": points},
    )
    assert batch_res.status_code == 200

    complete_res = client.post(f"/v1/trips/{trip_id}/complete", headers=_auth(token))
    assert complete_res.status_code == 200
    return trip_id


def test_self_follow_rejected_and_follow_idempotent_by_id() -> None:
    app = _make_app()
    client = TestClient(app)
    alice_tok, alice_id = _signup_and_onboard(client, "alice_m5@example.com", "alicem5")
    bob_tok, bob_id = _signup_and_onboard(client, "bob_m5@example.com", "bobm5")

    assert client.post(f"/v1/users/{alice_id}/follow", headers=_auth(alice_tok)).status_code == 422
    assert client.post("/v1/users/alicem5/follow", headers=_auth(alice_tok)).status_code == 422

    f1 = client.post(f"/v1/users/{bob_id}/follow", headers=_auth(alice_tok))
    f2 = client.post(f"/v1/users/{bob_id}/follow", headers=_auth(alice_tok))
    assert f1.status_code == 200 and f1.json()["data"] == {"following": True, "follower_count": 1}
    assert f2.status_code == 200 and f2.json()["data"] == {"following": True, "follower_count": 1}

    u1 = client.delete(f"/v1/users/{bob_id}/follow", headers=_auth(alice_tok))
    u2 = client.delete(f"/v1/users/{bob_id}/follow", headers=_auth(alice_tok))
    assert u1.status_code == 200 and u1.json()["data"] == {"following": False, "follower_count": 0}
    assert u2.status_code == 200 and u2.json()["data"] == {"following": False, "follower_count": 0}
    del bob_tok


def test_duplicate_like_and_unlike_idempotent() -> None:
    app = _make_app()
    client = TestClient(app)
    alice_tok, _ = _signup_and_onboard(client, "alice_like@example.com", "alicelike")
    bob_tok, _ = _signup_and_onboard(client, "bob_like@example.com", "boblike")

    trip_id = _create_published_trip(
        client, alice_tok, title="Morning Ridge", visibility="public", batch_id="like-b1"
    )

    u0 = client.delete(f"/v1/trips/{trip_id}/like", headers=_auth(bob_tok))
    assert u0.status_code == 200
    assert u0.json()["data"] == {"trip_id": trip_id, "liked": False, "like_count": 0}

    l1 = client.post(f"/v1/trips/{trip_id}/like", headers=_auth(bob_tok))
    l2 = client.post(f"/v1/trips/{trip_id}/like", headers=_auth(bob_tok))
    assert l1.status_code == 200 and l1.json()["data"]["like_count"] == 1
    assert l2.status_code == 200 and l2.json()["data"]["like_count"] == 1

    feed = client.get("/v1/trips/feed?scope=discover", headers=_auth(bob_tok))
    assert feed.status_code == 200
    item = feed.json()["data"]["items"][0]
    assert item["viewer_has_liked"] is True
    assert item["like_count"] == 1
    assert "detail_polyline" not in item
    assert not (set(item.keys()) & FORBIDDEN_PUBLIC_KEYS)

    u1 = client.delete(f"/v1/trips/{trip_id}/like", headers=_auth(bob_tok))
    u2 = client.delete(f"/v1/trips/{trip_id}/like", headers=_auth(bob_tok))
    assert u1.status_code == 200 and u1.json()["data"]["like_count"] == 0
    assert u2.status_code == 200 and u2.json()["data"]["like_count"] == 0


def test_private_trip_comment_auth_and_owner_delete() -> None:
    app = _make_app()
    client = TestClient(app)
    owner_tok, _ = _signup_and_onboard(client, "owner_c@example.com", "ownerc")
    author_tok, _ = _signup_and_onboard(client, "author_c@example.com", "authorc")
    stranger_tok, _ = _signup_and_onboard(client, "stranger_c@example.com", "strangerc")

    private_id = _create_published_trip(
        client, owner_tok, title="Secret Loop", visibility="private", batch_id="priv-b1"
    )
    public_id = _create_published_trip(
        client, owner_tok, title="Public Loop", visibility="public", batch_id="pub-b1"
    )

    assert client.get(f"/v1/trips/{private_id}/comments", headers=_auth(stranger_tok)).status_code == 403
    assert (
        client.post(
            f"/v1/trips/{private_id}/comments",
            headers=_auth(stranger_tok),
            json={"body": "Sneaky"},
        ).status_code
        == 403
    )

    assert (
        client.post(
            f"/v1/trips/{private_id}/comments",
            headers=_auth(owner_tok),
            json={"body": "Personal note"},
        ).status_code
        == 200
    )

    c1 = client.post(
        f"/v1/trips/{public_id}/comments",
        headers=_auth(author_tok),
        json={"body": "Nice trail!"},
    )
    c2 = client.post(
        f"/v1/trips/{public_id}/comments",
        headers=_auth(author_tok),
        json={"body": "Great pace!"},
    )
    assert c1.status_code == 200 and c2.status_code == 200
    c1_id = c1.json()["data"]["id"]
    c2_id = c2.json()["data"]["id"]

    assert client.delete(f"/v1/comments/{c1_id}", headers=_auth(stranger_tok)).status_code == 403

    assert client.delete(f"/v1/comments/{c1_id}", headers=_auth(author_tok)).status_code == 200
    assert client.delete(f"/v1/comments/{c1_id}", headers=_auth(author_tok)).status_code == 404

    assert client.delete(f"/v1/comments/{c2_id}", headers=_auth(owner_tok)).status_code == 200

    detail = client.get(f"/v1/trips/{public_id}", headers=_auth(owner_tok))
    assert detail.status_code == 200
    assert detail.json()["data"]["comment_count"] == 0


def test_cursor_pagination_and_following_scope() -> None:
    app = _make_app()
    client = TestClient(app)
    alice_tok, alice_id = _signup_and_onboard(client, "alice_pg@example.com", "alicepg")
    bob_tok, _ = _signup_and_onboard(client, "bob_pg@example.com", "bobpg")
    carol_tok, _ = _signup_and_onboard(client, "carol_pg@example.com", "carolpg")

    t1 = _create_published_trip(client, alice_tok, title="T1", visibility="public", batch_id="pg-1")
    t2 = _create_published_trip(client, alice_tok, title="T2", visibility="public", batch_id="pg-2")
    t3 = _create_published_trip(client, alice_tok, title="T3", visibility="public", batch_id="pg-3")
    t_fol = _create_published_trip(
        client, alice_tok, title="Followers Only", visibility="followers", batch_id="pg-fol"
    )
    t_carol = _create_published_trip(
        client, carol_tok, title="Carol Public", visibility="public", batch_id="pg-carol"
    )

    assert client.post(f"/v1/users/{alice_id}/follow", headers=_auth(bob_tok)).status_code == 200

    seen_ids: list[str] = []
    cursor: str | None = None
    while True:
        url = "/v1/trips/feed?scope=discover&limit=2"
        if cursor:
            url += f"&cursor={cursor}"
        res = client.get(url, headers=_auth(bob_tok))
        assert res.status_code == 200
        data = res.json()["data"]
        seen_ids.extend(item["id"] for item in data["items"])
        if not data["has_next"]:
            break
        cursor = data["next_cursor"]
        assert cursor is not None

    assert len(seen_ids) == len(set(seen_ids)) == 4
    assert set(seen_ids) == {t1, t2, t3, t_carol}

    fol_res = client.get("/v1/trips/feed?scope=following&limit=10", headers=_auth(bob_tok))
    assert fol_res.status_code == 200
    fol_ids = {item["id"] for item in fol_res.json()["data"]["items"]}
    assert fol_ids == {t1, t2, t3, t_fol}

    assert client.get("/v1/trips/feed?cursor=not-a-valid-cursor").status_code == 400

    for i in range(3):
        c = client.post(
            f"/v1/trips/{t1}/comments",
            headers=_auth(bob_tok),
            json={"body": f"Comment {i}"},
        )
        assert c.status_code == 200

    p1 = client.get(f"/v1/trips/{t1}/comments?limit=2", headers=_auth(bob_tok))
    assert p1.status_code == 200
    p1_data = p1.json()["data"]
    assert len(p1_data["items"]) == 2
    assert p1_data["has_next"] is True

    p2 = client.get(
        f"/v1/trips/{t1}/comments?limit=2&cursor={p1_data['next_cursor']}",
        headers=_auth(bob_tok),
    )
    assert p2.status_code == 200
    p2_data = p2.json()["data"]
    assert len(p2_data["items"]) == 1
    assert p2_data["has_next"] is False
    all_c_ids = [c["id"] for c in p1_data["items"]] + [c["id"] for c in p2_data["items"]]
    assert len(set(all_c_ids)) == 3


def test_unlike_private_trip_returns_403_without_leaking_count() -> None:
    app = _make_app()
    client = TestClient(app)
    owner_tok, _ = _signup_and_onboard(client, "owner_ul@example.com", "ownerul")
    stranger_tok, _ = _signup_and_onboard(client, "stranger_ul@example.com", "strangerul")

    private_id = _create_published_trip(
        client, owner_tok, title="Private Ridge", visibility="private", batch_id="ul-priv-1"
    )
    assert client.post(f"/v1/trips/{private_id}/like", headers=_auth(owner_tok)).status_code == 200

    res = client.delete(f"/v1/trips/{private_id}/like", headers=_auth(stranger_tok))
    assert res.status_code == 403
    assert "like_count" not in str(res.json())

    owner_unlike = client.delete(f"/v1/trips/{private_id}/like", headers=_auth(owner_tok))
    assert owner_unlike.status_code == 200
    assert owner_unlike.json()["data"]["like_count"] == 0


def test_cursor_rejects_non_uuid_id_with_400() -> None:
    import base64
    import json

    app = _make_app()
    client = TestClient(app)
    owner_tok, _ = _signup_and_onboard(client, "owner_cur@example.com", "ownercur")
    trip_id = _create_published_trip(
        client, owner_tok, title="Cursor Check", visibility="public", batch_id="cur-1"
    )

    bad_payload = json.dumps({"t": "2026-12-29T00:00:00+00:00", "id": "not-a-uuid"}).encode("utf-8")
    bad_cursor = base64.urlsafe_b64encode(bad_payload).decode("ascii").rstrip("=")

    feed_res = client.get(f"/v1/trips/feed?cursor={bad_cursor}", headers=_auth(owner_tok))
    assert feed_res.status_code == 400
    assert feed_res.json()["error"]["code"] == "invalid_cursor"

    comments_res = client.get(
        f"/v1/trips/{trip_id}/comments?cursor={bad_cursor}", headers=_auth(owner_tok)
    )
    assert comments_res.status_code == 400
    assert comments_res.json()["error"]["code"] == "invalid_cursor"


def test_migration_0004_rls_and_safe_downgrade() -> None:
    from pathlib import Path

    migration_path = (
        Path(__file__).resolve().parents[1] / "alembic" / "versions" / "0004_m5_social_graph.py"
    )
    sql = migration_path.read_text(encoding="utf-8")

    # likes_select_visible must scope SELECT to visible trips.
    likes_policy = sql.split("CREATE POLICY likes_select_visible ON app.likes")[1].split(";")[0]
    assert "EXISTS (" in likes_policy
    assert "FROM app.trips t" in likes_policy

    # likes_actor_write (FOR ALL) must not exist; use scoped INSERT and DELETE policies instead.
    assert "CREATE POLICY likes_actor_write ON app.likes" not in sql
    likes_insert_policy = sql.split("CREATE POLICY likes_actor_insert ON app.likes")[1].split(";")[
        0
    ]
    assert "FOR INSERT WITH CHECK" in likes_insert_policy
    assert "user_id::text = app.current_actor_id()" in likes_insert_policy
    assert "EXISTS (" in likes_insert_policy
    assert "FROM app.trips t" in likes_insert_policy

    likes_delete_policy = sql.split("CREATE POLICY likes_actor_delete ON app.likes")[1].split(";")[
        0
    ]
    assert "FOR DELETE USING" in likes_delete_policy
    assert "user_id::text = app.current_actor_id()" in likes_delete_policy

    # trip_comments_insert_actor must scope INSERT to visible trips.
    insert_policy = sql.split("CREATE POLICY trip_comments_insert_actor ON app.trip_comments")[1].split(
        ";"
    )[0]
    assert "EXISTS (" in insert_policy
    assert "FROM app.trips t" in insert_policy

    # downgrade() must drop the new likes policies and not drop pre-existing app.follows table.
    downgrade_block = sql.split("def downgrade() -> None:")[1]
    assert "DROP POLICY IF EXISTS likes_actor_insert ON app.likes" in downgrade_block
    assert "DROP POLICY IF EXISTS likes_actor_delete ON app.likes" in downgrade_block
    assert "DROP TABLE IF EXISTS app.follows" not in downgrade_block

