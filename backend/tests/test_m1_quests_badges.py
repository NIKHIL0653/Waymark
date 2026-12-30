"""M1 tests: nearby pagination, slug lookup, ordered vs unordered eval, idempotency, hooks, seeder."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.cli.seed_quests import load_quest_packs, upsert_packs_in_memory
from app.core.config import Settings
from app.domain.quest_evaluation import (
    EvaluationResult,
    InMemoryQuestEvaluationRepository,
    QuestEvaluationService,
)
from app.infra.store import InMemoryStore
from app.main import create_app


def _make_app():
    return create_app(
        Settings(
            env="test",
            app_secret_key="test-secret-key-for-waymark-m1-tests-1234",
            log_hash_secret="test-log-hash-secret-for-waymark-m1-tests-1234",
        )
    )


def _sample_pack_dir() -> Path:
    return Path(__file__).resolve().parents[2] / "data" / "quests"


def _signup_and_onboard(client: TestClient, email: str, handle: str) -> tuple[str, str]:
    signup = client.post(
        "/v1/auth/signup",
        json={"email": email, "password": "Password123!", "display_name": "M1 Tester"},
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
            "display_name": "M1 Tester",
            "avatar_preset_id": "pine_compass",
            "macro_region": "Lisbon, PT",
            "terrain_pref": "both",
            "bio": "",
            "pulse_visibility": "public_buffered",
        },
    )
    assert onboard.status_code == 200
    return token, user_id


def test_seeder_idempotency_and_sample_pack() -> None:
    packs = load_quest_packs(_sample_pack_dir())
    assert len(packs) >= 1
    total_quests = sum(len(p.quests) for p in packs)
    assert total_quests >= 3
    assert any(q.is_ordered for p in packs for q in p.quests)

    quests_map: dict = {}
    badges_map: dict = {}
    upsert_packs_in_memory(packs, quests_map, badges_map)
    first_quest_count = len(quests_map)
    first_badge_count = len(badges_map)

    # Second run must be completely idempotent (upsert by slug)
    upsert_packs_in_memory(packs, quests_map, badges_map)
    assert len(quests_map) == first_quest_count
    assert len(badges_map) == first_badge_count


def test_quests_nearby_pagination_and_slug_endpoint() -> None:
    app = _make_app()
    client = TestClient(app)

    # Nearby near Lisbon should find lisbon-golden-hour-loop only
    res = client.get("/v1/quests/nearby?lat=38.7117&lng=-9.1393&radius_km=10&page=1&page_size=2")
    assert res.status_code == 200
    payload = res.json()["data"]
    assert payload["total"] == 1
    assert payload["page"] == 1
    assert payload["has_next"] is False
    assert payload["items"][0]["slug"] == "lisbon-golden-hour-loop"

    # Unfiltered pagination splits catalog quests cleanly across pages
    page1 = client.get("/v1/quests/nearby?page=1&page_size=2").json()["data"]
    page2 = client.get("/v1/quests/nearby?page=2&page_size=2").json()["data"]
    assert page1["total"] >= 3
    assert len(page1["items"]) == 2
    assert page1["has_next"] is True
    assert len(page2["items"]) >= 1
    assert page2["has_next"] is (page1["total"] > 4)

    # Slug detail lookup
    detail = client.get("/v1/quests/triund-ridge-ascent")
    assert detail.status_code == 200
    quest = detail.json()["data"]
    assert quest["slug"] == "triund-ridge-ascent"
    assert quest["is_ordered"] is True
    assert quest["difficulty"] == "moderate"
    assert quest["xp_reward"] == 150
    assert quest["badge"]["tier"] == "silver"
    assert quest["badge"]["emblem_key"] == "summit"


def test_ordered_quest_enforces_sequence() -> None:
    store = InMemoryStore()
    hook_results: list[EvaluationResult] = []

    class RecordingHook:
        def on_quest_evaluated(self, result: EvaluationResult) -> None:
            hook_results.append(result)

    service = QuestEvaluationService(InMemoryQuestEvaluationRepository(store), hooks=[RecordingHook()])
    triund = store.quests["triund-ridge-ascent"]
    wp0, wp1, wp2 = sorted(triund.spots, key=lambda s: s.order_index)

    # Visiting wp2 (summit) out of order must NOT complete it
    res_skip = service.evaluate_point(user_id="u1", lat=wp2.lat, lng=wp2.lng)
    assert res_skip.newly_completed_waypoint_ids == []
    assert res_skip.newly_awarded_badge_ids == []
    assert len(hook_results) == 0

    # Walking the ordered quest backwards (wp2 -> wp1 -> wp0) must NOT complete the quest
    res_reverse = service.evaluate_linestring(
        user_id="u1",
        coordinates=[(wp2.lat, wp2.lng), (wp1.lat, wp1.lng), (wp0.lat, wp0.lng)],
    )
    assert res_reverse.newly_completed_waypoint_ids == [wp0.id]
    assert res_reverse.newly_completed_quest_ids == []
    assert res_reverse.newly_awarded_badge_ids == []
    assert len(hook_results) == 0

    # Forward LineString without photo completes wp1 but MUST NOT complete photo-required wp2
    res_no_photo = service.evaluate_linestring(
        user_id="u1",
        coordinates=[(wp0.lat, wp0.lng), (wp1.lat, wp1.lng), (wp2.lat, wp2.lng)],
    )
    assert res_no_photo.newly_completed_waypoint_ids == [wp1.id]
    assert res_no_photo.newly_completed_quest_ids == []
    assert res_no_photo.newly_awarded_badge_ids == []
    assert len(hook_results) == 0

    # Visiting wp0 -> wp1 -> wp2 WITH photo verification completes wp2 and awards badge + XP
    res_full = service.evaluate_linestring(
        user_id="u1",
        coordinates=[(wp0.lat, wp0.lng), (wp1.lat, wp1.lng), (wp2.lat, wp2.lng)],
        has_photo=True,
    )
    assert res_full.newly_completed_waypoint_ids == [wp2.id]
    assert "triund-ridge-ascent" in res_full.newly_completed_quest_ids
    assert triund.badge_id in res_full.newly_awarded_badge_ids
    assert res_full.xp_earned == 150
    assert len(hook_results) == 1

    # Duplicate/re-submitted completion must NOT fire the hook a second time or double-award XP
    res_dup = service.evaluate_linestring(
        user_id="u1",
        coordinates=[(wp0.lat, wp0.lng), (wp1.lat, wp1.lng), (wp2.lat, wp2.lng)],
        has_photo=True,
    )
    assert res_dup.newly_completed_quest_ids == []
    assert res_dup.xp_earned == 0
    assert len(hook_results) == 1


def test_unordered_quest_and_idempotent_resubmit() -> None:
    store = InMemoryStore()
    service = QuestEvaluationService(InMemoryQuestEvaluationRepository(store))
    lisbon = store.quests["lisbon-golden-hour-loop"]
    wp0, wp1, wp2 = sorted(lisbon.spots, key=lambda s: s.order_index)

    # Unordered quest allows completing wp2 first, then wp0 (min_waypoints_required=2)
    r1 = service.evaluate_point(user_id="u2", lat=wp2.lat, lng=wp2.lng)
    assert r1.newly_completed_waypoint_ids == [wp2.id]
    assert r1.newly_completed_quest_ids == []

    r2 = service.evaluate_point(user_id="u2", lat=wp0.lat, lng=wp0.lng)
    assert r2.newly_completed_waypoint_ids == [wp0.id]
    assert r2.newly_completed_quest_ids == ["lisbon-golden-hour-loop"]
    assert r2.newly_awarded_badge_ids == [lisbon.badge_id]

    # Re-submitting exact same points is idempotent (no duplicate completions or badges)
    r3 = service.evaluate_linestring(
        user_id="u2",
        coordinates=[(wp0.lat, wp0.lng), (wp1.lat, wp1.lng), (wp2.lat, wp2.lng)],
    )
    assert r3.newly_completed_quest_ids == []
    assert r3.newly_awarded_badge_ids == []
    assert r3.xp_earned == 0
    assert sum(1 for b in store.user_badges if b.user_id == "u2") == 1


def test_users_me_badges_endpoint_and_server_managed_xp() -> None:
    app = _make_app()
    client = TestClient(app)
    token, user_id = _signup_and_onboard(client, "m1badges@example.com", "m1_badges_user")

    # Initially empty badges
    empty = client.get("/v1/users/me/badges", headers={"Authorization": f"Bearer {token}"})
    assert empty.status_code == 200
    assert empty.json()["data"] == []

    # Complete Lisbon loop via QuestEvaluationService
    lisbon = app.state.store.quests["lisbon-golden-hour-loop"]
    wp0, wp1, _ = sorted(lisbon.spots, key=lambda s: s.order_index)
    app.state.quest_evaluation_service.evaluate_linestring(
        user_id=user_id,
        coordinates=[(wp0.lat, wp0.lng), (wp1.lat, wp1.lng)],
    )

    badges_res = client.get("/v1/users/me/badges", headers={"Authorization": f"Bearer {token}"})
    assert badges_res.status_code == 200
    items = badges_res.json()["data"]
    assert len(items) == 1
    assert items[0]["badge"]["slug"] == lisbon.badge_id
    assert items[0]["badge"]["tier"] == "bronze"

    # OnboardingRequest must ignore client-supplied xp/level
    re_onboard = client.post(
        "/v1/profiles/onboarding",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "handle": "m1_badges_user",
            "display_name": "M1 Tester",
            "xp": 999999,
            "level": 99,
        },
    )
    assert re_onboard.status_code == 200
    stored = app.state.store.profiles_by_id[user_id]
    assert stored.xp == 0
    assert stored.level == 1


def test_inactive_expired_filtering_and_checkin_rules() -> None:
    from datetime import UTC, datetime, timedelta

    app = _make_app()
    client = TestClient(app)
    token, _ = _signup_and_onboard(client, "m1rules@example.com", "m1_rules_user")
    headers = {"Authorization": f"Bearer {token}"}

    # 1. Inactive quest is hidden from /v1/quests, /v1/quests/nearby, and /v1/quests/{slug}
    app.state.store.quests["kolkata-heritage-circuit"].is_active = False
    assert all(q["slug"] != "kolkata-heritage-circuit" for q in client.get("/v1/quests").json()["data"])
    assert all(
        q["slug"] != "kolkata-heritage-circuit"
        for q in client.get("/v1/quests/nearby").json()["data"]["items"]
    )
    assert client.get("/v1/quests/kolkata-heritage-circuit").status_code == 404

    # Check-in intent on inactive quest is rejected with 403
    first_wp = app.state.store.quests["kolkata-heritage-circuit"].spots[0]
    inactive_intent = client.post(
        "/v1/check-ins/intent",
        headers=headers,
        json={"quest_id": "kolkata-heritage-circuit", "spot_id": first_wp.id},
    )
    assert inactive_intent.status_code == 403

    # 2. Expired quest is hidden and rejected
    app.state.store.quests["lisbon-golden-hour-loop"].valid_until = datetime.now(UTC) - timedelta(hours=1)
    assert client.get("/v1/quests/lisbon-golden-hour-loop").status_code == 404

    # 3. Out-of-order check-in on ordered quest is rejected with 409
    triund = app.state.store.quests["triund-ridge-ascent"]
    wp0, wp1, wp2 = sorted(triund.spots, key=lambda s: s.order_index)
    ooo_intent = client.post(
        "/v1/check-ins/intent",
        headers=headers,
        json={"quest_id": triund.id, "spot_id": wp2.id},
    )
    assert ooo_intent.status_code == 409
    assert ooo_intent.json()["error"]["code"] == "waypoint_out_of_order"

    # 4. Completing wp0 -> wp1, then attempting wp2 (requires_photo=True) without photo -> 400
    for wp in (wp0, wp1):
        intent = client.post(
            "/v1/check-ins/intent",
            headers=headers,
            json={"quest_id": triund.id, "spot_id": wp.id},
        )
        assert intent.status_code == 200
        done = client.post(
            "/v1/check-ins/complete",
            headers=headers,
            json={
                "nonce": intent.json()["data"]["nonce"],
                "quest_id": triund.id,
                "spot_id": wp.id,
                "lat": wp.lat,
                "lng": wp.lng,
                "accuracy_meters": 5.0,
                "is_mock_location": False,
                "simulate_at_spot": True,
                "publish_to_pulse": False,
            },
        )
        assert done.status_code == 200

    wp2_intent = client.post(
        "/v1/check-ins/intent",
        headers=headers,
        json={"quest_id": triund.id, "spot_id": wp2.id},
    )
    assert wp2_intent.status_code == 200
    no_photo = client.post(
        "/v1/check-ins/complete",
        headers=headers,
        json={
            "nonce": wp2_intent.json()["data"]["nonce"],
            "quest_id": triund.id,
            "spot_id": wp2.id,
            "lat": wp2.lat,
            "lng": wp2.lng,
            "accuracy_meters": 5.0,
            "is_mock_location": False,
            "simulate_at_spot": True,
            "publish_to_pulse": False,
        },
    )
    assert no_photo.status_code == 400
    assert no_photo.json()["error"]["code"] == "photo_required"


def test_seed_row_builders_match_001_varchar_and_not_null_schema() -> None:
    """Regression test: seed_quests produces VARCHAR(64) string IDs and all 001 NOT NULL columns."""
    from app.cli.seed_quests import _badge_row_values, _quest_row_values
    from app.infra.db_models import UserBadgeRow

    packs = load_quest_packs(_sample_pack_dir())
    for pack in packs:
        for b in pack.badges:
            b_vals = _badge_row_values(b, quest_id=None)
            assert isinstance(b_vals["id"], str) and len(b_vals["id"]) <= 64
            for col in ("icon", "rarity", "accent_color", "track", "tier", "emblem_key"):
                assert b_vals[col], f"Missing required badge column {col}"
        for q in pack.quests:
            qb_vals = _badge_row_values(q.badge, quest_id=q.slug[:64], default_track=q.track)
            q_vals = _quest_row_values(q, badge_id=qb_vals["id"])
            assert isinstance(q_vals["id"], str) and len(q_vals["id"]) <= 64
            assert isinstance(q_vals["badge_id"], str) and q_vals["badge_id"] == qb_vals["id"]
            for col in ("track", "estimated_time", "accent_color", "badge_id", "difficulty"):
                assert q_vals[col], f"Missing required quest column {col}"

    # Verify UserBadgeRow mirrors nullable spot_id constraint from M1 migration
    assert UserBadgeRow.__table__.c.spot_id.nullable is True


def test_checkin_snap_base64_list_whitespace_uses_fallback_or_rejects() -> None:
    """Regression test: blank strings in snap_base64_list never reach finalize_data_url."""
    import base64
    from io import BytesIO

    from PIL import Image

    buf = BytesIO()
    Image.new("RGB", (8, 8), (88, 72, 204)).save(buf, format="PNG")
    valid_data_url = f"data:image/png;base64,{base64.b64encode(buf.getvalue()).decode('ascii')}"

    app = _make_app()
    client = TestClient(app)
    token, _ = _signup_and_onboard(client, "snapws@example.com", "snap_ws_user")
    headers = {"Authorization": f"Bearer {token}"}

    kolkata = app.state.store.quests["kolkata-heritage-circuit"]
    wp_photo = next(s for s in kolkata.spots if s.requires_photo)

    # 1. Whitespace-only snap_base64_list with no fallback photo -> 400 photo_required
    intent1 = client.post(
        "/v1/check-ins/intent",
        headers=headers,
        json={"quest_id": kolkata.id, "spot_id": wp_photo.id},
    )
    assert intent1.status_code == 200
    bad = client.post(
        "/v1/check-ins/complete",
        headers=headers,
        json={
            "nonce": intent1.json()["data"]["nonce"],
            "quest_id": kolkata.id,
            "spot_id": wp_photo.id,
            "lat": wp_photo.lat,
            "lng": wp_photo.lng,
            "accuracy_meters": 5.0,
            "is_mock_location": False,
            "simulate_at_spot": True,
            "snap_base64_list": ["   "],
            "publish_to_pulse": False,
        },
    )
    assert bad.status_code == 400
    assert bad.json()["error"]["code"] == "photo_required"

    # 2. Whitespace-only snap_base64_list WITH valid snap_base64 -> succeeds using fallback photo
    intent2 = client.post(
        "/v1/check-ins/intent",
        headers=headers,
        json={"quest_id": kolkata.id, "spot_id": wp_photo.id},
    )
    assert intent2.status_code == 200
    ok = client.post(
        "/v1/check-ins/complete",
        headers=headers,
        json={
            "nonce": intent2.json()["data"]["nonce"],
            "quest_id": kolkata.id,
            "spot_id": wp_photo.id,
            "lat": wp_photo.lat,
            "lng": wp_photo.lng,
            "accuracy_meters": 5.0,
            "is_mock_location": False,
            "simulate_at_spot": True,
            "snap_base64": valid_data_url,
            "snap_base64_list": ["   "],
            "publish_to_pulse": False,
        },
    )
    assert ok.status_code == 200
    assert len(ok.json()["data"]["snaps_saved"]) == 1
