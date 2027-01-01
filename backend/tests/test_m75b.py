"""M7.5B regression tests: canonical feed/stories, blocks, media, counters, privacy trim."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from app.api.v1.schemas import CompleteCheckInRequest
from app.core.config import Settings
from app.domain.models import MediaAsset
from app.domain.privacy import (
    _decode_encoded_polyline,
    haversine_meters,
    trim_polyline_privacy_buffer,
    trim_route_privacy_buffer,
)
from app.domain.trip_service import encode_polyline
from app.main import create_app


def _make_client() -> TestClient:
    settings = Settings(
        env="test",
        app_secret_key="test-secret-m75b-xxxxxxxxxxxxxxxxx",
        log_hash_secret="test-hash-m75b-xxxxxxxxxxxxxxxxxxx",
        database_url="",
        sqlite_path="",
        gcs_bucket_name="",
        expo_push_enabled=False,
    )
    return TestClient(create_app(settings))


def _signup_and_onboard(client: TestClient, email: str, handle: str, name: str) -> tuple[str, str]:
    resp = client.post(
        "/v1/auth/signup",
        json={"email": email, "password": "Password123!", "display_name": name},
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    token = data["access_token"]
    user_id = data["profile"]["id"]
    onb = client.post(
        "/v1/profiles/onboarding",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "handle": handle,
            "display_name": name,
            "avatar_preset_id": "pine_compass",
            "macro_region": "Pacific Northwest",
            "terrain_pref": "both",
            "bio": "Trail tester",
            "pulse_visibility": "public_buffered",
        },
    )
    assert onb.status_code == 200, onb.text
    return token, user_id


def _create_and_complete_trip(
    client: TestClient,
    token: str,
    title: str,
    coords: list[tuple[float, float]] | None = None,
    visibility: str | None = None,
    share_to_stories: bool | None = None,
) -> dict:
    payload: dict = {"title": title}
    if visibility is not None:
        payload["visibility"] = visibility
    if share_to_stories is not None:
        payload["share_to_stories"] = share_to_stories
    create = client.post(
        "/v1/trips",
        headers={"Authorization": f"Bearer {token}"},
        json=payload,
    )
    assert create.status_code == 200, create.text
    trip_id = create.json()["data"]["id"]

    pts = coords or [
        (37.7700, -122.4200),
        (37.7730, -122.4200),
        (37.7760, -122.4200),
        (37.7790, -122.4200),
        (37.7820, -122.4200),
    ]
    now = datetime.now(UTC)
    batch = client.post(
        f"/v1/trips/{trip_id}/points/batch",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "client_batch_id": f"batch-{trip_id}",
            "points": [
                {
                    "seq": i,
                    "recorded_at": (now - timedelta(minutes=len(pts) - i)).isoformat(),
                    "lat": lat,
                    "lng": lng,
                    "elevation_m": 100.0 + i * 2.0,
                }
                for i, (lat, lng) in enumerate(pts)
            ],
        },
    )
    assert batch.status_code == 200, batch.text

    complete = client.post(
        f"/v1/trips/{trip_id}/complete",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert complete.status_code == 200, complete.text
    return complete.json()["data"]["trip"]


def test_complete_checkin_defaults_publish_to_pulse_false() -> None:
    req = CompleteCheckInRequest(nonce="12345678", quest_id="q1", spot_id="s1")
    assert req.publish_to_pulse is False


def test_canonical_trip_defaults_and_stories_opt_in() -> None:
    client = _make_client()
    alice_tok, _ = _signup_and_onboard(client, "alice@m75b.test", "alice_m75b", "Alice")
    bob_tok, _ = _signup_and_onboard(client, "bob@m75b.test", "bob_m75b", "Bob")

    # Default visibility is private and share_to_stories is False
    trip = _create_and_complete_trip(client, alice_tok, "Private Morning Walk")
    assert trip["visibility"] == "private"
    assert trip["share_to_stories"] is False

    # Not visible in discover or stories
    disc = client.get("/v1/trips/feed?scope=discover", headers={"Authorization": f"Bearer {bob_tok}"})
    assert disc.status_code == 200
    assert disc.json()["data"]["items"] == []
    stories = client.get("/v1/pulse/stories", headers={"Authorization": f"Bearer {bob_tok}"})
    assert stories.status_code == 200
    assert stories.json()["data"] == []

    # Attempting to enable share_to_stories while private keeps it False
    patch_priv = client.patch(
        f"/v1/trips/{trip['id']}",
        headers={"Authorization": f"Bearer {alice_tok}"},
        json={"visibility": "private", "share_to_stories": True},
    )
    assert patch_priv.status_code == 200
    assert patch_priv.json()["data"]["share_to_stories"] is False

    # Publishing to public WITHOUT stories opt-in shows in feed, NOT stories
    patch_pub = client.patch(
        f"/v1/trips/{trip['id']}",
        headers={"Authorization": f"Bearer {alice_tok}"},
        json={"visibility": "public"},
    )
    assert patch_pub.status_code == 200
    disc2 = client.get("/v1/trips/feed?scope=discover", headers={"Authorization": f"Bearer {bob_tok}"})
    assert len(disc2.json()["data"]["items"]) == 1
    stories2 = client.get("/v1/pulse/stories", headers={"Authorization": f"Bearer {bob_tok}"})
    assert stories2.json()["data"] == []

    # Opting into share_to_stories makes it appear in /v1/pulse/stories
    patch_story = client.patch(
        f"/v1/trips/{trip['id']}",
        headers={"Authorization": f"Bearer {alice_tok}"},
        json={"visibility": "public", "share_to_stories": True},
    )
    assert patch_story.status_code == 200
    assert patch_story.json()["data"]["share_to_stories"] is True
    stories3 = client.get("/v1/pulse/stories", headers={"Authorization": f"Bearer {bob_tok}"})
    assert len(stories3.json()["data"]) == 1
    assert stories3.json()["data"][0]["id"] == trip["id"]


def test_bidirectional_blocks_and_follow_rejection() -> None:
    client = _make_client()
    alice_tok, alice_id = _signup_and_onboard(client, "alice2@m75b.test", "alice2", "Alice Two")
    bob_tok, _ = _signup_and_onboard(client, "bob2@m75b.test", "bob2", "Bob Two")

    trip = _create_and_complete_trip(client, alice_tok, "Public Ridge Run", visibility="public")

    # Alice blocks Bob
    blk = client.post(
        "/v1/users/bob2/block",
        headers={"Authorization": f"Bearer {alice_tok}"},
    )
    assert blk.status_code == 200

    # Bob cannot follow Alice (403 user_blocked)
    follow = client.post(
        f"/v1/users/{alice_id}/follow",
        headers={"Authorization": f"Bearer {bob_tok}"},
    )
    assert follow.status_code == 403
    assert follow.json()["error"]["code"] == "user_blocked"

    # Bob does not see Alice's trip in discover feed
    feed = client.get("/v1/trips/feed?scope=discover", headers={"Authorization": f"Bearer {bob_tok}"})
    assert feed.status_code == 200
    assert feed.json()["data"]["items"] == []

    # Bob cannot find Alice in user search
    search = client.get("/v1/users/search?q=alice2", headers={"Authorization": f"Bearer {bob_tok}"})
    assert search.status_code == 200
    assert search.json()["data"] == []

    # Bob cannot view Alice's trip comments or detail
    assert (
        client.get(
            f"/v1/trips/{trip['id']}/comments",
            headers={"Authorization": f"Bearer {bob_tok}"},
        ).status_code
        == 403
    )


def test_chronological_media_assets_and_activity_counters() -> None:
    client = _make_client()
    alice_tok, alice_id = _signup_and_onboard(client, "alice3@m75b.test", "alice3", "Alice Three")
    trip = _create_and_complete_trip(client, alice_tok, "Gallery Hike", visibility="public")

    store = client.app.state.store
    t0 = datetime.now(UTC) - timedelta(minutes=10)
    t1 = datetime.now(UTC) - timedelta(minutes=2)
    with store.lock:
        store.media_assets["m-late"] = MediaAsset(
            id="m-late",
            owner_user_id=alice_id,
            content_type="image/jpeg",
            size_bytes=1234,
            raw_object_key="raw/m-late.jpg",
            trip_id=trip["id"],
            captured_at=t1,
            status="ready",
            variants={"thumb": "https://cdn.example/late-t.webp", "feed": "https://cdn.example/late-f.webp"},
            created_at=t1,
            updated_at=t1,
        )
        store.media_assets["m-early"] = MediaAsset(
            id="m-early",
            owner_user_id=alice_id,
            content_type="image/jpeg",
            size_bytes=1234,
            raw_object_key="raw/m-early.jpg",
            trip_id=trip["id"],
            spot_id="wp-1",
            captured_at=t0,
            status="ready",
            variants={"thumb": "https://cdn.example/early-t.webp", "feed": "https://cdn.example/early-f.webp"},
            created_at=t0,
            updated_at=t0,
        )

    detail = client.get(
        f"/v1/trips/{trip['id']}",
        headers={"Authorization": f"Bearer {alice_tok}"},
    )
    assert detail.status_code == 200
    assets = detail.json()["data"]["media_assets"]
    assert [a["media_id"] for a in assets] == ["m-early", "m-late"]
    assert assets[0]["spot_id"] == "wp-1"

    board = client.get("/v1/me/board", headers={"Authorization": f"Bearer {alice_tok}"})
    assert board.status_code == 200
    assert board.json()["data"]["activity_count"] == 1
    assert board.json()["data"]["total_distance_m"] > 0

    profile = client.get(
        f"/v1/users/{alice_id}/profile",
        headers={"Authorization": f"Bearer {alice_tok}"},
    )
    assert profile.status_code == 200
    assert profile.json()["data"]["activity_count"] == 1
    assert profile.json()["data"]["total_distance_m"] == board.json()["data"]["total_distance_m"]


def test_public_route_privacy_trim_vs_owner_exact() -> None:
    # Long route (~1.3 km north)
    long_coords = [
        [37.7700, -122.4200],
        [37.7710, -122.4200],
        [37.7730, -122.4200],
        [37.7760, -122.4200],
        [37.7790, -122.4200],
        [37.7810, -122.4200],
        [37.7820, -122.4200],
    ]
    owner_pts = trim_route_privacy_buffer(long_coords, buffer_meters=0.0)
    public_pts = trim_route_privacy_buffer(long_coords, buffer_meters=200.0)
    assert owner_pts[0] == long_coords[0]
    assert owner_pts[-1] == long_coords[-1]
    assert len(public_pts) >= 2
    assert haversine_meters(long_coords[0][0], long_coords[0][1], public_pts[0][0], public_pts[0][1]) >= 200.0
    assert haversine_meters(long_coords[-1][0], long_coords[-1][1], public_pts[-1][0], public_pts[-1][1]) >= 200.0

    # Short walk (<400m total) should not crash or leak exact home endpoints
    short_coords = [
        [37.77001, -122.42001],
        [37.77051, -122.42001],
        [37.77101, -122.42001],
    ]
    short_trimmed = trim_route_privacy_buffer(short_coords, buffer_meters=200.0)
    assert short_trimmed != short_coords
    assert short_coords[0] not in short_trimmed
    assert short_coords[-1] not in short_trimmed

    # API-level check: owner sees exact endpoints, non-owner sees trimmed polyline
    client = _make_client()
    owner_tok, _ = _signup_and_onboard(client, "owner@m75b.test", "owner_p", "Owner")
    viewer_tok, _ = _signup_and_onboard(client, "viewer@m75b.test", "viewer_p", "Viewer")
    tuple_coords = [(lat, lng) for lat, lng in long_coords]
    trip = _create_and_complete_trip(client, owner_tok, "Privacy Check", coords=tuple_coords, visibility="public")

    owner_detail = client.get(
        f"/v1/trips/{trip['id']}", headers={"Authorization": f"Bearer {owner_tok}"}
    ).json()["data"]
    viewer_detail = client.get(
        f"/v1/trips/{trip['id']}", headers={"Authorization": f"Bearer {viewer_tok}"}
    ).json()["data"]

    owner_decoded = _decode_encoded_polyline(owner_detail["detail_polyline"])
    viewer_decoded = _decode_encoded_polyline(viewer_detail["detail_polyline"])
    assert owner_decoded[0] == long_coords[0]
    assert viewer_decoded[0] != long_coords[0]

    # Direct helper check on encoded polyline
    enc = encode_polyline(tuple_coords)
    trimmed_enc = trim_polyline_privacy_buffer(enc, buffer_meters=200.0)
    assert trimmed_enc is not None
    assert trimmed_enc != enc


def test_stories_pulse_contract_shape_and_privacy_trim() -> None:
    """P0 #1: /v1/pulse/stories returns PulsePostModel-compatible fields with trimmed route_points."""
    client = _make_client()
    alice_tok, _ = _signup_and_onboard(client, "story_a@m75b.test", "story_a", "Story Alice")
    bob_tok, _ = _signup_and_onboard(client, "story_b@m75b.test", "story_b", "Story Bob")
    long_coords = [
        (37.7700, -122.4200),
        (37.7730, -122.4200),
        (37.7760, -122.4200),
        (37.7790, -122.4200),
        (37.7820, -122.4200),
    ]
    trip = _create_and_complete_trip(
        client,
        alice_tok,
        "Pulse Story Walk",
        coords=long_coords,
        visibility="public",
        share_to_stories=True,
    )
    resp = client.get("/v1/pulse/stories", headers={"Authorization": f"Bearer {bob_tok}"})
    assert resp.status_code == 200
    items = resp.json()["data"]
    assert len(items) == 1
    item = items[0]
    assert item["id"] == trip["id"]
    assert item["author_handle"] == "story_a"
    assert isinstance(item["quest_progress"], str)
    assert item["quest_progress"] == ""
    assert item["badge_name"] == ""
    assert item["quest_completed"] is False
    assert item["spot_name"] == "Pulse Story Walk"
    assert "elevation_label" in item
    assert "points_awarded" in item
    assert "image_url" in item
    assert "posted_bucket" in item
    assert isinstance(item["route_points"], list)
    assert item["route_points"][0] != [long_coords[0][0], long_coords[0][1]]


def test_short_walk_privacy_trim_never_emits_single_point() -> None:
    """P1 #4: Short walks that leave <2 distinct coarsened points return [] / None."""
    short_coords = [
        [37.77001, -122.42001],
        [37.77005, -122.42001],
        [37.77010, -122.42001],
    ]
    assert trim_route_privacy_buffer(short_coords, buffer_meters=200.0) == []
    short_enc = encode_polyline([(lat, lng) for lat, lng in short_coords])
    assert trim_polyline_privacy_buffer(short_enc, buffer_meters=200.0) is None


def test_postgres_badge_and_waypoint_loaders_pass_actor_id() -> None:
    """P1 #3: Postgres badge/waypoint reads pass actor_id into session_scope for RLS."""
    import uuid
    from contextlib import contextmanager
    from unittest.mock import MagicMock, patch

    from app.domain.services import ProfileService, QuestService
    from app.infra.store import InMemoryStore

    captured_actor_ids: list[str | None] = []

    @contextmanager
    def fake_session_scope(_factory, *, actor_id=None):
        captured_actor_ids.append(actor_id)
        session = MagicMock()
        session.execute.return_value.scalars.return_value.all.return_value = []
        session.execute.return_value.all.return_value = []
        yield session

    uid = str(uuid.uuid4())
    viewer_id = str(uuid.uuid4())
    store = InMemoryStore()
    settings = Settings(env="test", database_url="", sqlite_path="")
    profile_svc = ProfileService(store, settings, MagicMock(), session_factory=MagicMock())
    quest_svc = QuestService(store, session_factory=MagicMock())

    with patch("app.infra.database.session_scope", fake_session_scope):
        profile_svc._load_db_badges(uid, actor_id=viewer_id)
        quest_svc._load_db_cleared_spot_ids(uid)
        quest_svc.list_user_badges(uid)

    assert captured_actor_ids == [viewer_id, uid, uid]


def test_trip_feed_batches_media_and_badges_and_pg_schema_exists() -> None:
    """P0 #2 / P1 #5: Feed batches media/badge lookups once per page; TripMediaAssetRow exists."""
    from unittest.mock import MagicMock

    from app.infra.db_models import TripMediaAssetRow

    assert TripMediaAssetRow.__tablename__ == "trip_media_assets"

    client = _make_client()
    tok, _ = _signup_and_onboard(client, "batch@m75b.test", "batch_u", "Batch User")
    _create_and_complete_trip(client, tok, "Trip One", visibility="public")
    _create_and_complete_trip(client, tok, "Trip Two", visibility="public")

    trip_svc = client.app.state.trip_service
    repo = trip_svc._repo
    orig_media = repo.get_media_assets_by_trips
    orig_badges = repo.get_earned_badge_ids_by_trips
    repo.get_media_assets_by_trips = MagicMock(side_effect=orig_media)
    repo.get_earned_badge_ids_by_trips = MagicMock(side_effect=orig_badges)
    try:
        res = client.get("/v1/trips/feed?scope=discover", headers={"Authorization": f"Bearer {tok}"})
        assert res.status_code == 200
        assert len(res.json()["data"]["items"]) == 2
        assert repo.get_media_assets_by_trips.call_count == 1
        assert repo.get_earned_badge_ids_by_trips.call_count == 1
    finally:
        repo.get_media_assets_by_trips = orig_media
        repo.get_earned_badge_ids_by_trips = orig_badges


def test_migration_0009_grants_and_rls_policies() -> None:
    """P0 #1: migration 0009 grants privileges to app_user and enables RLS policies."""
    from pathlib import Path

    sql_src = Path("alembic/versions/0009_m75b_stories_and_media_links.py").read_text(encoding="utf-8")
    assert "GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE app.trip_media_assets TO app_user" in sql_src
    assert "ALTER TABLE app.trip_media_assets ENABLE ROW LEVEL SECURITY" in sql_src
    assert "CREATE POLICY trip_media_assets_select_visible" in sql_src
    assert "CREATE POLICY trip_media_assets_owner_write" in sql_src
    assert "DROP POLICY IF EXISTS trip_media_assets_owner_write" in sql_src
    assert "DROP POLICY IF EXISTS trip_media_assets_select_visible" in sql_src
    assert "app.follows f" in sql_src


def test_media_presign_and_processor_write_trip_media_link() -> None:
    """P0 #2: presign accepts trip_id/spot_id/captured_at and AsyncMediaProcessor upserts link."""
    import asyncio
    from unittest.mock import MagicMock

    from app.domain.media import AsyncMediaProcessor, MediaService

    client = _make_client()
    tok, uid = _signup_and_onboard(client, "media_link@m75b.test", "media_link", "Media Link")
    trip = _create_and_complete_trip(client, tok, "Photo Walk", visibility="public")

    store = client.app.state.store
    obj_store = MagicMock()
    obj_store.generate_presigned_put_url.return_value = "https://storage.example/upload"
    obj_store.get_object_size.return_value = 512
    obj_store.download_object.return_value = b"fake-bytes"
    obj_store.upload_webp.return_value = None
    obj_store.delete_object.return_value = None

    media_svc = MediaService()
    captured = datetime.now(UTC) - timedelta(minutes=3)
    presign = media_svc.create_presigned_upload(
        store=store,
        object_store=obj_store,
        owner_user_id=uid,
        content_type="image/jpeg",
        size_bytes=512,
        trip_id=trip["id"],
        spot_id="wp-photo",
        captured_at=captured,
    )
    media_id = presign["media_id"]

    repo = client.app.state.trip_service._repo
    orig_upsert = repo.upsert_trip_media_asset
    repo.upsert_trip_media_asset = MagicMock(side_effect=orig_upsert)
    processor = AsyncMediaProcessor(
        store=store,
        media_service=media_svc,
        object_store=obj_store,
        trip_repo=repo,
    )
    media_svc.strip_exif_and_build_variants = MagicMock(
        return_value={"thumb": b"t", "feed": b"f", "full": b"u"}
    )
    asyncio.run(processor.process_media(media_id, request_id="req-m75b"))

    assert repo.upsert_trip_media_asset.call_count == 1
    detail = client.get(f"/v1/trips/{trip['id']}", headers={"Authorization": f"Bearer {tok}"})
    assert detail.status_code == 200
    assets = detail.json()["data"]["media_assets"]
    assert len(assets) == 1
    assert assets[0]["media_id"] == media_id
    assert assets[0]["spot_id"] == "wp-photo"


def test_postgis_trip_repo_passes_actor_id_for_rls() -> None:
    """P0 #3: list_stories, get_user_trip_stats, and get_media_assets_by_trips pass actor_id."""
    import uuid
    from contextlib import contextmanager
    from unittest.mock import MagicMock, patch

    from app.domain.trip_service import PostGISTripRepository

    captured_actors: list[str | None] = []

    @contextmanager
    def fake_session_scope(_factory, *, actor_id=None):
        captured_actors.append(actor_id)
        session = MagicMock()
        session.execute.return_value.scalars.return_value.all.return_value = []
        session.execute.return_value.one.return_value = (0, 0.0)
        yield session

    uid = str(uuid.uuid4())
    tid = str(uuid.uuid4())
    repo = PostGISTripRepository(MagicMock())
    with patch("app.infra.database.session_scope", fake_session_scope):
        repo.list_stories(
            viewer_id=uid,
            following_ids=set(),
            blocked_ids=set(),
            cutoff=datetime.now(UTC) - timedelta(hours=24),
        )
        repo.get_user_trip_stats(
            owner_id=uid, include_private=True, include_followers=True
        )
        repo.get_user_trip_stats(
            owner_id=uid, include_private=False, include_followers=True, viewer_id=tid
        )
        repo.get_media_assets_by_trips(trip_ids=[tid], viewer_id=uid)
        repo.get_earned_badge_ids_by_trips(trip_ids=[tid], viewer_id=uid)

    assert captured_actors == [uid, uid, tid, uid, uid]


def test_serialize_feed_item_fallback_forwards_viewer_id() -> None:
    """P1 #3: _serialize_feed_item forwards viewer_id on fallback media and badge lookups."""
    from unittest.mock import MagicMock

    client = _make_client()
    tok, uid = _signup_and_onboard(client, "fallback_v@m75b.test", "fallback_v", "Fallback Viewer")
    trip = _create_and_complete_trip(client, tok, "Fallback Walk", visibility="followers")
    trip_svc = client.app.state.trip_service
    repo = trip_svc._repo
    trip_obj = repo.get_trip(trip["id"])
    assert trip_obj is not None

    orig_media = repo.get_media_assets_by_trips
    orig_badges = repo.get_earned_badge_ids_by_trips
    repo.get_media_assets_by_trips = MagicMock(side_effect=orig_media)
    repo.get_earned_badge_ids_by_trips = MagicMock(side_effect=orig_badges)
    try:
        trip_svc._serialize_feed_item(trip_obj, viewer_id=uid)
        assert repo.get_media_assets_by_trips.call_args.kwargs["viewer_id"] == uid
        assert repo.get_earned_badge_ids_by_trips.call_args.kwargs["viewer_id"] == uid
    finally:
        repo.get_media_assets_by_trips = orig_media
        repo.get_earned_badge_ids_by_trips = orig_badges


def test_profile_detail_forwards_viewer_id_to_stats_and_badges() -> None:
    """P1 #1 / #2: ProfileService.get_user_profile_detail forwards viewer_id to stats & badges."""
    from unittest.mock import MagicMock

    client = _make_client()
    owner_tok, owner_id = _signup_and_onboard(client, "p1_owner@m75b.test", "p1_owner", "P1 Owner")
    _, viewer_id = _signup_and_onboard(client, "p1_viewer@m75b.test", "p1_viewer", "P1 Viewer")
    _create_and_complete_trip(client, owner_tok, "Follower Only Walk", visibility="followers")

    profile_svc = client.app.state.profile_service
    repo = client.app.state.trip_service._repo
    orig_stats = repo.get_user_trip_stats
    orig_badges = repo.get_earned_badge_ids_by_trips
    repo.get_user_trip_stats = MagicMock(side_effect=orig_stats)
    repo.get_earned_badge_ids_by_trips = MagicMock(side_effect=orig_badges)
    try:
        with client.app.state.store.lock:
            client.app.state.store.follows_by_user.setdefault(viewer_id, set()).add(owner_id)
        profile_svc.get_profile_detail(owner_id, viewer_id=viewer_id)
        assert repo.get_user_trip_stats.call_args.kwargs["viewer_id"] == viewer_id
        assert repo.get_earned_badge_ids_by_trips.call_args.kwargs["viewer_id"] == viewer_id
    finally:
        repo.get_user_trip_stats = orig_stats
        repo.get_earned_badge_ids_by_trips = orig_badges


def test_profile_detail_attaches_media_and_trip_service_caches_signed_urls() -> None:
    """P1 #4 / P1 #5: profile detail includes trip media; feed skips full_url and caches signing."""
    from unittest.mock import MagicMock

    client = _make_client()
    tok, uid = _signup_and_onboard(client, "prof_media@m75b.test", "prof_media", "Prof Media")
    trip = _create_and_complete_trip(client, tok, "Signed Cache Hike", visibility="public")
    now = datetime.now(UTC)
    store = client.app.state.store
    with store.lock:
        store.media_assets["m-cache-1"] = MediaAsset(
            id="m-cache-1",
            owner_user_id=uid,
            content_type="image/jpeg",
            size_bytes=512,
            raw_object_key="raw/m-cache-1.jpg",
            trip_id=trip["id"],
            status="ready",
            variants={
                "thumb": "processed/u/m-cache-1/thumb.webp",
                "feed": "processed/u/m-cache-1/feed.webp",
                "full": "processed/u/m-cache-1/full.webp",
            },
            created_at=now,
            updated_at=now,
        )

    fake_obj_store = MagicMock()
    fake_obj_store.get_signed_read_url.side_effect = lambda key: f"https://signed.example/{key}"
    trip_svc = client.app.state.trip_service
    profile_svc = client.app.state.profile_service
    trip_svc._object_store = fake_obj_store
    profile_svc._object_store = fake_obj_store

    # Feed omits full_url and caches repeated signings
    f1 = trip_svc._load_media_assets_by_trips([trip["id"]], viewer_id=uid, include_full=False)
    assert f1[trip["id"]][0]["full_url"] is None
    assert fake_obj_store.get_signed_read_url.call_count == 2  # thumb + feed only

    f2 = trip_svc._load_media_assets_by_trips([trip["id"]], viewer_id=uid, include_full=False)
    assert f2[trip["id"]][0]["thumb_url"] == f1[trip["id"]][0]["thumb_url"]
    assert fake_obj_store.get_signed_read_url.call_count == 2  # cached!

    # Detail signs full_url
    d1 = trip_svc._load_media_assets_by_trips([trip["id"]], viewer_id=uid, include_full=True)
    assert d1[trip["id"]][0]["full_url"] == "https://signed.example/processed/u/m-cache-1/full.webp"
    assert fake_obj_store.get_signed_read_url.call_count == 3

    # Profile detail attaches media_assets (without full_url)
    prof = client.get(f"/v1/users/{uid}/profile", headers={"Authorization": f"Bearer {tok}"})
    assert prof.status_code == 200
    prof_trips = prof.json()["data"]["trips"]
    assert len(prof_trips) == 1
    assert len(prof_trips[0]["media_assets"]) == 1
    assert prof_trips[0]["media_assets"][0]["media_id"] == "m-cache-1"
    assert prof_trips[0]["media_assets"][0]["full_url"] is None


def test_short_public_walk_privacy_trim_retains_at_least_four_interior_points() -> None:
    # ~300m walk with 8 points: fixed 200m trim would collapse it completely.
    short_walk = [
        [37.7700, -122.4200],
        [37.7704, -122.4200],
        [37.7708, -122.4200],
        [37.7712, -122.4200],
        [37.7716, -122.4200],
        [37.7720, -122.4200],
        [37.7724, -122.4200],
        [37.7728, -122.4200],
    ]
    owner_pts = trim_route_privacy_buffer(short_walk, buffer_meters=0.0)
    assert owner_pts == short_walk

    public_pts = trim_route_privacy_buffer(short_walk, buffer_meters=200.0)
    assert len(public_pts) >= 4
    assert short_walk[0] not in public_pts
    assert short_walk[-1] not in public_pts

    # 4-point walk still retains 4 points rather than collapsing to a 2-point line.
    four_pt_walk = [
        [37.7700, -122.4200],
        [37.7705, -122.4200],
        [37.7710, -122.4200],
        [37.7715, -122.4200],
    ]
    trimmed_four = trim_route_privacy_buffer(four_pt_walk, buffer_meters=200.0)
    assert len(trimmed_four) == 4
