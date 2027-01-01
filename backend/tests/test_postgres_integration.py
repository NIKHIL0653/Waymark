"""Real PostgreSQL integration tests (skipped unless DATABASE_URL is configured)."""

from __future__ import annotations

import os

import pytest

DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()

pytestmark = pytest.mark.skipif(not DATABASE_URL, reason="DATABASE_URL not set")


def test_postgres_relational_pool_follows_blocks_media_and_concurrency() -> None:
    """Verify single SQLAlchemy pool, concurrent writes, follows/blocks, media_assets, and zero persist_lock."""
    import uuid
    from concurrent.futures import ThreadPoolExecutor
    from datetime import UTC, datetime
    from pathlib import Path

    from alembic.config import Config
    from sqlalchemy import select

    from alembic import command
    from app.domain.media import MediaService
    from app.domain.models import UserProfile
    from app.domain.social_services import SocialService
    from app.infra.database import (
        create_db_engine,
        create_session_factory,
        ensure_users_profile_row,
        ping_db,
        session_scope,
    )
    from app.infra.db_models import FollowRow, MediaAssetRow, UserBlockRow
    from app.infra.store import InMemoryStore

    backend_dir = Path(__file__).resolve().parents[1]
    alembic_cfg = Config(str(backend_dir / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    alembic_cfg.set_main_option("sqlalchemy.url", DATABASE_URL)
    command.upgrade(alembic_cfg, "head")

    engine = create_db_engine(DATABASE_URL)
    try:
        assert ping_db(engine) is True
        factory = create_session_factory(engine)
        store = InMemoryStore()
        social = SocialService(store, session_factory=factory)
        media = MediaService(session_factory=factory)
        now = datetime.now(UTC)

        user_a = str(uuid.uuid4())
        user_b = str(uuid.uuid4())
        store.profiles_by_id[user_a] = UserProfile(id=user_a, handle=f"a{user_a[:6]}", display_name="User A", created_at=now, updated_at=now)
        store.profiles_by_id[user_b] = UserProfile(id=user_b, handle=f"b{user_b[:6]}", display_name="User B", created_at=now, updated_at=now)

        # Concurrent multi-request writes without persist_lock
        def _write_profile(idx: int) -> str:
            uid = str(uuid.uuid4())
            with session_scope(factory, actor_id=uid) as session:
                ensure_users_profile_row(session, uid, f"Concurrent {idx}")
            return uid

        with ThreadPoolExecutor(max_workers=4) as pool:
            created = list(pool.map(_write_profile, range(6)))
        assert len(created) == 6

        # Follows & symmetric block cleanup in Postgres
        follow_res = social.follow(user_a, user_b)
        assert follow_res["following"] is True
        with session_scope(factory) as session:
            assert session.get(FollowRow, (uuid.UUID(user_a), uuid.UUID(user_b))) is not None

        social.block(user_b, user_a)
        with session_scope(factory) as session:
            assert session.get(UserBlockRow, (uuid.UUID(user_b), uuid.UUID(user_a))) is not None
            assert session.get(FollowRow, (uuid.UUID(user_a), uuid.UUID(user_b))) is None

        # Verify fresh InMemoryStore (simulating second Cloud Run instance / restart) sees DB state
        fresh_store = InMemoryStore()
        fresh_social = SocialService(fresh_store, session_factory=factory)
        assert fresh_social.list_following_handles(user_a) == []  # blocked edge removed follow

        # Re-check DB-backed search hides blocked user
        assert fresh_social.search_users("a" + user_a[:6], actor_id=user_b) == []

        # MediaAssetRow persistence via MediaService
        class _FakeObjStore:
            def generate_presigned_put_url(self, **_: object) -> str:
                return "https://example.invalid/put"

            def object_exists(self, _: str) -> bool:
                return True

            def get_signed_read_url(self, key: str) -> str:
                return f"https://example.invalid/{key}"

        presign = media.create_presigned_upload(
            store=store,
            object_store=_FakeObjStore(),  # type: ignore[arg-type]
            owner_user_id=user_a,
            content_type="image/jpeg",
            size_bytes=1024,
        )
        media_id = presign["media_id"]
        with session_scope(factory) as session:
            row = session.execute(select(MediaAssetRow).where(MediaAssetRow.id == media_id)).scalar_one_or_none()
            assert row is not None
            assert row.status == "pending_upload"

        # Finalize from fresh_store (second instance) must succeed using Postgres row
        asset, should_process = media.initiate_finalize(
            store=fresh_store,
            object_store=_FakeObjStore(),  # type: ignore[arg-type]
            owner_user_id=user_a,
            media_id=media_id,
        )
        assert should_process is True
        assert asset.status == "processing"
    finally:
        engine.dispose()


def test_alembic_m1_migration_roundtrip() -> None:
    """Apply 001..004 SQL migrations, verify backfills, seeder idempotency, PostGIS eval, and roundtrip."""
    import uuid
    from datetime import UTC, datetime
    from pathlib import Path

    import psycopg
    from alembic.config import Config

    from alembic import command
    from app.cli.seed_quests import load_quest_packs, upsert_packs_in_postgres
    from app.domain.quest_evaluation import PostGISQuestEvaluationRepository
    from app.infra.database import create_db_engine, create_session_factory

    backend_dir = Path(__file__).resolve().parents[1]
    migrations_dir = backend_dir / "migrations" / "archive"
    packs_dir = backend_dir.parent / "data" / "quests"
    sql_files = [
        "001_init_schema.sql",
        "002_seed_catalog.sql",
        "003_social_prod.sql",
        "004_rls_and_app_user.sql",
    ]

    with psycopg.connect(DATABASE_URL, autocommit=True) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT EXISTS (
                SELECT 1
                FROM information_schema.columns
                WHERE table_schema = 'app'
                  AND table_name = 'badges'
                  AND column_name = 'slug'
            )
            """
        )
        row = cur.fetchone()
        has_alembic_m1_schema = bool(row and row[0])
        if not has_alembic_m1_schema:
            for name in sql_files:
                if name == "002_seed_catalog.sql":
                    cur.execute(
                        """
                        SELECT EXISTS (
                            SELECT 1
                            FROM information_schema.columns
                            WHERE table_schema = 'app'
                              AND table_name = 'badges'
                              AND column_name = 'slug'
                              AND is_nullable = 'NO'
                        )
                        """
                    )
                    slug_nn = cur.fetchone()
                    if slug_nn and slug_nn[0]:
                        continue
                cur.execute((migrations_dir / name).read_text(encoding="utf-8"))
        else:
            cur.execute("UPDATE app.badges SET slug = id WHERE slug IS NULL")

    alembic_cfg = Config(str(backend_dir / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    alembic_cfg.set_main_option("sqlalchemy.url", DATABASE_URL)

    command.upgrade(alembic_cfg, "head")
    with psycopg.connect(DATABASE_URL) as conn, conn.cursor() as cur:
        cur.execute("SELECT has_table_privilege('app_user', 'app.quests', 'INSERT')")
        assert cur.fetchone() == (False,)
        cur.execute("SELECT has_table_privilege('app_user', 'app.quests', 'SELECT')")
        assert cur.fetchone() == (True,)
        cur.execute("SELECT has_table_privilege('app_user', 'app.quest_waypoints', 'SELECT')")
        assert cur.fetchone() == (True,)

        if not has_alembic_m1_schema:
            # P1 backfill checks for legacy 002_seed_catalog.sql rows
            cur.execute(
                "SELECT min_waypoints_required, xp_reward FROM app.quests WHERE id = 'q_himachal_ridge'"
            )
            assert cur.fetchone() == (3, 150)
            cur.execute(
                "SELECT id, tier FROM app.badges "
                "WHERE id IN ('bdg_golden_cafe', 'bdg_pine_pass', 'bdg_triund', 'bdg_solstice')"
            )
            tier_map = dict(cur.fetchall())
            assert tier_map == {
                "bdg_golden_cafe": "bronze",
                "bdg_pine_pass": "silver",
                "bdg_triund": "gold",
                "bdg_solstice": "obsidian",
            }

    # P0 seeder idempotency check (must run cleanly twice with VARCHAR(64) IDs and 001 NOT NULL cols)
    packs = load_quest_packs(packs_dir)
    upsert_packs_in_postgres(packs, DATABASE_URL)
    with psycopg.connect(DATABASE_URL) as conn, conn.cursor() as cur:
        cur.execute("SELECT COUNT(*) FROM app.quests")
        first_q_count = cur.fetchone()[0]
        cur.execute("SELECT COUNT(*) FROM app.quest_waypoints")
        first_wp_count = cur.fetchone()[0]
        cur.execute("SELECT COUNT(*) FROM app.badges")
        first_b_count = cur.fetchone()[0]

    upsert_packs_in_postgres(packs, DATABASE_URL)
    with psycopg.connect(DATABASE_URL) as conn, conn.cursor() as cur:
        cur.execute("SELECT COUNT(*) FROM app.quests")
        assert cur.fetchone()[0] == first_q_count
        cur.execute("SELECT COUNT(*) FROM app.quest_waypoints")
        assert cur.fetchone()[0] == first_wp_count
        cur.execute("SELECT COUNT(*) FROM app.badges")
        assert cur.fetchone()[0] == first_b_count

    # P0 PostGIS evaluator check: ordered reverse track vs valid forward completion
    test_user_id = str(uuid.uuid4())
    with psycopg.connect(DATABASE_URL, autocommit=True) as conn, conn.cursor() as cur:
        cur.execute(
            "INSERT INTO app.users_profile (id, display_name) VALUES (%s, %s)",
            (test_user_id, "PostGIS Evaluator Test"),
        )

    triund = next(q for p in packs for q in p.quests if q.slug == "triund-ridge-ascent")
    wp0, wp1, wp2 = sorted(triund.waypoints, key=lambda w: w.order_index)
    engine = create_db_engine(DATABASE_URL)
    try:
        repo = PostGISQuestEvaluationRepository(create_session_factory(engine))
        now = datetime.now(UTC)

        # Reverse track must NOT complete the ordered quest or award its badge
        rev_res = repo.evaluate_in_transaction(
            user_id=test_user_id,
            points=[(wp2.lat, wp2.lng), (wp1.lat, wp1.lng), (wp0.lat, wp0.lng)],
            trip_id=None,
            verification_method="gps_track",
            now=now,
        )
        assert rev_res.newly_completed_quest_ids == []
        assert rev_res.newly_awarded_badge_ids == []

        # Photo-less forward track must NOT complete the photo-required summit waypoint/quest
        fwd_no_photo = repo.evaluate_in_transaction(
            user_id=test_user_id,
            points=[(wp0.lat, wp0.lng), (wp1.lat, wp1.lng), (wp2.lat, wp2.lng)],
            trip_id=None,
            verification_method="gps_track",
            now=now,
        )
        assert fwd_no_photo.newly_completed_quest_ids == []
        assert fwd_no_photo.newly_awarded_badge_ids == []
        assert fwd_no_photo.xp_earned == 0

        # Forward track WITH photo verification must complete the quest and insert app.user_badges with spot_id=NULL
        fwd_res = repo.evaluate_in_transaction(
            user_id=test_user_id,
            points=[(wp0.lat, wp0.lng), (wp1.lat, wp1.lng), (wp2.lat, wp2.lng)],
            trip_id=None,
            verification_method="gps_track",
            now=now,
            has_photo=True,
        )
        assert triund.slug in fwd_res.newly_completed_quest_ids
        assert triund.badge.slug in fwd_res.newly_awarded_badge_ids
        assert fwd_res.xp_earned == 150
    finally:
        engine.dispose()

    # P1 downgrade must normalize lowercase M1 difficulties and handle NULL spot_id rows cleanly
    command.downgrade(alembic_cfg, "base")
    command.upgrade(alembic_cfg, "head")


def test_postgis_trip_repository_roundtrip() -> None:
    """Exercise PostGISTripRepository SQL paths: atomic batch idempotency, lock, privacy trim, feed."""
    import uuid
    from datetime import UTC, datetime, timedelta
    from pathlib import Path

    import psycopg
    from alembic.config import Config

    from alembic import command
    from app.core.errors import ConflictError
    from app.domain.trip_service import PostGISTripRepository, TripPointInputData
    from app.infra.database import create_db_engine, create_session_factory

    backend_dir = Path(__file__).resolve().parents[1]
    alembic_cfg = Config(str(backend_dir / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    alembic_cfg.set_main_option("sqlalchemy.url", DATABASE_URL)
    command.upgrade(alembic_cfg, "head")

    owner_id = str(uuid.uuid4())
    with psycopg.connect(DATABASE_URL, autocommit=True) as conn, conn.cursor() as cur:
        cur.execute(
            "INSERT INTO app.users_profile (id, display_name) VALUES (%s, %s)",
            (owner_id, "PostGIS Trip Test"),
        )

    engine = create_db_engine(DATABASE_URL)
    try:
        repo = PostGISTripRepository(create_session_factory(engine))
        now = datetime.now(UTC)

        trip = repo.create_trip(
            user_id=owner_id,
            title="PostGIS Ridge",
            description="Integration test trail",
            visibility="public",
            started_at=now,
        )
        other_trip = repo.create_trip(
            user_id=owner_id,
            title="Other Trip",
            description=None,
            visibility="private",
            started_at=now,
        )

        pts = [
            TripPointInputData(
                seq=i,
                recorded_at=now + timedelta(seconds=i * 20),
                lat=38.7000 + i * 0.001,
                lng=-9.1400,
                elevation_m=10.0 + i * 2.5,
            )
            for i in range(10)
        ]
        batch_id = f"pg-batch-{uuid.uuid4().hex}"
        first = repo.insert_points_batch(
            trip_id=trip.id,
            user_id=owner_id,
            client_batch_id=batch_id,
            points=pts,
            received_at=now,
        )
        assert first.inserted_count == 10
        assert first.duplicate is False

        dup = repo.insert_points_batch(
            trip_id=trip.id,
            user_id=owner_id,
            client_batch_id=batch_id,
            points=pts,
            received_at=now,
        )
        assert dup.inserted_count == 0
        assert dup.duplicate is True

        with pytest.raises(ConflictError) as exc_info:
            repo.insert_points_batch(
                trip_id=other_trip.id,
                user_id=owner_id,
                client_batch_id=batch_id,
                points=pts[:2],
                received_at=now,
            )
        assert exc_info.value.code == "batch_id_conflict"

        finalized = repo.finalize_trip(trip_id=trip.id, user_id=owner_id, completed_at=now)
        assert finalized.already_published is False
        assert finalized.trip.status == "published"
        assert finalized.trip.distance_m > 500
        assert finalized.trip.feed_polyline
        assert finalized.trip.detail_polyline
        # Verify exact start and end coordinates are preserved (no 200 m trim)
        from app.domain.trip_service import encode_polyline

        assert finalized.trip.detail_polyline == encode_polyline([(p.lat, p.lng) for p in pts])

        # Non-recording trip rejects further batch uploads
        with pytest.raises(ConflictError) as exc_info2:
            repo.insert_points_batch(
                trip_id=trip.id,
                user_id=owner_id,
                client_batch_id=f"pg-late-{uuid.uuid4().hex}",
                points=pts[:1],
                received_at=now,
            )
        assert exc_info2.value.code == "trip_not_recording"

        assert finalized.claimed_at is not None

        # Active lease blocks concurrent re-evaluation until released or expired
        retry_locked = repo.finalize_trip(trip_id=trip.id, user_id=owner_id, completed_at=now)
        assert retry_locked.already_published is True
        assert retry_locked.coordinates == []
        assert retry_locked.claimed_at is None

        # Stale claim token must NOT release or mark the active lease
        stale_claim = now - timedelta(seconds=120)
        repo.release_quest_evaluation_claim(trip_id=trip.id, claimed_at=stale_claim)
        still_locked = repo.finalize_trip(trip_id=trip.id, user_id=owner_id, completed_at=now)
        assert still_locked.already_published is True
        assert still_locked.coordinates == []

        # Releasing with the matching claim lets the next retry re-claim and return coordinates
        repo.release_quest_evaluation_claim(trip_id=trip.id, claimed_at=finalized.claimed_at)
        retry_pending = repo.finalize_trip(trip_id=trip.id, user_id=owner_id, completed_at=now)
        assert retry_pending.already_published is True
        assert len(retry_pending.coordinates) == 10
        assert retry_pending.claimed_at is not None

        # Stale mark must NOT mark the trip as evaluated
        repo.mark_quest_evaluated(trip_id=trip.id, evaluated_at=now, claimed_at=stale_claim)
        after_stale_mark = repo.get_trip(trip.id)
        assert after_stale_mark is not None
        assert after_stale_mark.quest_evaluated_at is None

        repo.mark_quest_evaluated(
            trip_id=trip.id, evaluated_at=now, claimed_at=retry_pending.claimed_at
        )
        retry_done = repo.finalize_trip(trip_id=trip.id, user_id=owner_id, completed_at=now)
        assert retry_done.already_published is True
        assert retry_done.coordinates == []

        feed, total = repo.list_public_feed(page=1, page_size=20)
        assert total >= 1
        assert any(t.id == trip.id for t in feed)
    finally:
        engine.dispose()


def test_m6_profiles_safety_postgres_and_downgrade() -> None:
    """Verify list_user_trips visibility, delete_user_account_data recomputation, and Alembic 0005 downgrade."""
    import uuid
    from datetime import UTC, datetime, timedelta
    from pathlib import Path

    import psycopg
    from alembic.config import Config

    from alembic import command
    from app.domain.trip_service import PostGISTripRepository
    from app.infra.database import create_db_engine, create_session_factory

    backend_dir = Path(__file__).resolve().parents[1]
    alembic_cfg = Config(str(backend_dir / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    alembic_cfg.set_main_option("sqlalchemy.url", DATABASE_URL)
    command.upgrade(alembic_cfg, "head")

    owner_id = str(uuid.uuid4())
    actor_id = str(uuid.uuid4())
    other_id = str(uuid.uuid4())
    now = datetime.now(UTC)

    with psycopg.connect(DATABASE_URL, autocommit=True) as conn, conn.cursor() as cur:
        for uid, name in (
            (owner_id, "M6 Owner"),
            (actor_id, "M6 Actor"),
            (other_id, "M6 Other"),
        ):
            cur.execute(
                "INSERT INTO app.users_profile (id, display_name) VALUES (%s, %s)",
                (uid, name),
            )

    engine = create_db_engine(DATABASE_URL)
    try:
        repo = PostGISTripRepository(create_session_factory(engine))

        pub_trip = repo.create_trip(
            user_id=owner_id,
            title="Public Ridge",
            description=None,
            visibility="public",
            started_at=now - timedelta(hours=3),
        )
        fol_trip = repo.create_trip(
            user_id=owner_id,
            title="Followers Ridge",
            description=None,
            visibility="followers",
            started_at=now - timedelta(hours=2),
        )
        priv_trip = repo.create_trip(
            user_id=owner_id,
            title="Private Ridge",
            description=None,
            visibility="private",
            started_at=now - timedelta(hours=1),
        )
        rec_trip = repo.create_trip(
            user_id=owner_id,
            title="Recording Ridge",
            description=None,
            visibility="public",
            started_at=now,
        )
        with psycopg.connect(DATABASE_URL, autocommit=True) as conn, conn.cursor() as cur:
            cur.execute(
                "UPDATE app.trips SET status = 'published' WHERE id IN (%s, %s, %s)",
                (pub_trip.id, fol_trip.id, priv_trip.id),
            )

        assert [
            t.id
            for t in repo.list_user_trips(
                owner_id=owner_id, include_private=False, include_followers=False
            )
        ] == [pub_trip.id]
        assert {
            t.id
            for t in repo.list_user_trips(
                owner_id=owner_id, include_private=False, include_followers=True
            )
        } == {pub_trip.id, fol_trip.id}
        assert {
            t.id
            for t in repo.list_user_trips(
                owner_id=owner_id, include_private=True, include_followers=False
            )
        } == {pub_trip.id, fol_trip.id, priv_trip.id, rec_trip.id}

        # Actor and other both like and comment on owner's public trip; actor also owns a trip, block, and report.
        repo.set_trip_like(trip_id=pub_trip.id, user_id=actor_id, liked=True)
        repo.set_trip_like(trip_id=pub_trip.id, user_id=other_id, liked=True)
        repo.add_trip_comment(
            trip_id=pub_trip.id,
            user_id=actor_id,
            author_handle="m6_actor",
            author_name="M6 Actor",
            body="Actor comment",
            created_at=now,
        )
        repo.add_trip_comment(
            trip_id=pub_trip.id,
            user_id=other_id,
            author_handle="m6_other",
            author_name="M6 Other",
            body="Other comment",
            created_at=now,
        )
        actor_trip = repo.create_trip(
            user_id=actor_id,
            title="Actor Trip",
            description=None,
            visibility="public",
            started_at=now,
        )
        report_id = str(uuid.uuid4())
        with psycopg.connect(DATABASE_URL, autocommit=True) as conn, conn.cursor() as cur:
            cur.execute(
                "INSERT INTO app.blocks (blocker_id, blocked_id) VALUES (%s, %s)",
                (actor_id, owner_id),
            )
            cur.execute(
                """
                INSERT INTO app.reports (id, reporter_id, target_kind, target_id, reason)
                VALUES (%s, %s, 'trip', %s, 'spam')
                """,
                (report_id, actor_id, pub_trip.id),
            )

        repo.delete_user_account_data(user_id=actor_id, deleted_at=now)

        refreshed = repo.get_trip(pub_trip.id)
        assert refreshed is not None
        assert refreshed.like_count == 1
        assert refreshed.comment_count == 1
        assert repo.get_trip(actor_trip.id) is None

        with psycopg.connect(DATABASE_URL) as conn, conn.cursor() as cur:
            cur.execute("SELECT COUNT(*) FROM app.users_profile WHERE id = %s", (actor_id,))
            assert cur.fetchone() == (0,)
            cur.execute("SELECT COUNT(*) FROM app.blocks WHERE blocker_id = %s", (actor_id,))
            assert cur.fetchone() == (0,)
            cur.execute("SELECT COUNT(*) FROM app.reports WHERE id = %s", (report_id,))
            assert cur.fetchone() == (0,)

        # Verify Alembic 0005 downgrade handles existing target_kind='trip' rows without CheckViolation.
        trip_report_id = str(uuid.uuid4())
        with psycopg.connect(DATABASE_URL, autocommit=True) as conn, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO app.reports (id, reporter_id, target_kind, target_id, reason)
                VALUES (%s, %s, 'trip', %s, 'safety')
                """,
                (trip_report_id, other_id, pub_trip.id),
            )
        command.downgrade(alembic_cfg, "0004_m5_social_graph")
        with psycopg.connect(DATABASE_URL) as conn, conn.cursor() as cur:
            cur.execute("SELECT COUNT(*) FROM app.reports WHERE target_kind = 'trip'")
            assert cur.fetchone() == (0,)
        command.upgrade(alembic_cfg, "head")
    finally:
        engine.dispose()


def test_m7_push_token_rls_handoff_and_notification_insert_policy() -> None:
    """Verify RLS blocks cross-user spoofing and allows safe push-token handoff under app_user."""
    import uuid
    from datetime import UTC, datetime

    import psycopg

    user_a = str(uuid.uuid4())
    user_b = str(uuid.uuid4())
    token = f"ExponentPushToken[rls-{uuid.uuid4().hex}]"
    now = datetime.now(UTC)

    with psycopg.connect(DATABASE_URL, autocommit=True) as conn, conn.cursor() as cur:
        cur.execute(
            "INSERT INTO app.users_profile (id, display_name) VALUES (%s, %s), (%s, %s)",
            (user_a, "User A", user_b, "User B"),
        )
        cur.execute("SET ROLE app_user")
        cur.execute("SELECT set_config('app.actor_id', %s, false)", (user_a,))
        cur.execute(
            "SELECT app.upsert_device_push_token(%s::uuid, %s::uuid, %s::varchar(255), %s::varchar(16), %s::timestamptz)",
            (str(uuid.uuid4()), user_a, token, "android", now),
        )

        # User B takes over the same device token cleanly via SECURITY DEFINER function.
        cur.execute("SELECT set_config('app.actor_id', %s, false)", (user_b,))
        cur.execute(
            "SELECT app.upsert_device_push_token(%s::uuid, %s::uuid, %s::varchar(255), %s::varchar(16), %s::timestamptz)",
            (str(uuid.uuid4()), user_b, token, "ios", now),
        )

        # User B cannot register a token on behalf of User A.
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            cur.execute(
                "SELECT app.upsert_device_push_token(%s::uuid, %s::uuid, %s::varchar(255), %s::varchar(16), %s::timestamptz)",
                (str(uuid.uuid4()), user_a, f"{token}-spoof", "ios", now),
            )

        # Unset app.actor_id must fail closed on upsert_device_push_token.
        cur.execute("SELECT set_config('app.actor_id', '', false)")
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            cur.execute(
                "SELECT app.upsert_device_push_token(%s::uuid, %s::uuid, %s::varchar(255), %s::varchar(16), %s::timestamptz)",
                (str(uuid.uuid4()), user_a, f"{token}-unset", "ios", now),
            )

        # User A can record their own badge_earned system notification via SECURITY DEFINER helper.
        cur.execute("SELECT set_config('app.actor_id', %s, false)", (user_a,))
        cur.execute(
            "SELECT app.insert_system_notification(%s::uuid, %s::uuid, 'badge_earned'::varchar(32), %s::jsonb, %s::timestamptz)",
            (str(uuid.uuid4()), user_a, '{"badge_id":"b1"}', now),
        )

        # Non-badge_earned types and cross-user system notifications must be rejected.
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            cur.execute(
                "SELECT app.insert_system_notification(%s::uuid, %s::uuid, 'follow'::varchar(32), '{}'::jsonb, %s::timestamptz)",
                (str(uuid.uuid4()), user_a, now),
            )
        cur.execute("SELECT set_config('app.actor_id', %s, false)", (user_b,))
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            cur.execute(
                "SELECT app.insert_system_notification(%s::uuid, %s::uuid, 'badge_earned'::varchar(32), '{}'::jsonb, %s::timestamptz)",
                (str(uuid.uuid4()), user_a, now),
            )

        # User B cannot spoof a system notification with actor_id IS NULL directly.
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            cur.execute(
                """
                INSERT INTO app.notifications (id, user_id, type, actor_id, payload_json)
                VALUES (%s, %s, 'badge_earned', NULL, '{}'::jsonb)
                """,
                (str(uuid.uuid4()), user_a),
            )
        cur.execute("RESET ROLE")
        cur.execute("SELECT user_id FROM app.device_push_tokens WHERE expo_push_token = %s", (token,))
        row = cur.fetchone()
        assert row is not None and str(row[0]) == user_b
        cur.execute("DELETE FROM app.users_profile WHERE id IN (%s, %s)", (user_a, user_b))


def test_fresh_db_alembic_upgrade_head_is_idempotent() -> None:
    """Running alembic upgrade head twice against a fresh PostGIS DB must succeed cleanly."""
    import uuid
    from pathlib import Path
    from urllib.parse import urlparse, urlunparse

    import psycopg
    from alembic.config import Config

    from alembic import command

    backend_dir = Path(__file__).resolve().parents[1]
    temp_db = f"waymark_fresh_{uuid.uuid4().hex[:10]}"
    parsed = urlparse(DATABASE_URL)
    admin_url = urlunparse(parsed._replace(path="/postgres"))
    fresh_url = urlunparse(parsed._replace(path=f"/{temp_db}"))

    with psycopg.connect(admin_url, autocommit=True) as conn, conn.cursor() as cur:
        cur.execute(f'CREATE DATABASE "{temp_db}"')

    try:
        alembic_cfg = Config(str(backend_dir / "alembic.ini"))
        alembic_cfg.set_main_option("script_location", str(backend_dir / "alembic"))
        alembic_cfg.set_main_option("sqlalchemy.url", fresh_url)

        # First upgrade must bootstrap archived baseline SQL and run all revisions to head.
        command.upgrade(alembic_cfg, "head")
        # Second upgrade must be a clean no-op.
        command.upgrade(alembic_cfg, "head")

        with psycopg.connect(fresh_url) as conn, conn.cursor() as cur:
            cur.execute("SELECT to_regclass('app.users_profile')")
            assert cur.fetchone() == ("app.users_profile",)
            cur.execute("SELECT to_regclass('app.trips')")
            assert cur.fetchone() == ("app.trips",)
            cur.execute("SELECT to_regclass('app.trip_media_assets')")
            assert cur.fetchone() == ("app.trip_media_assets",)
            cur.execute("SELECT to_regclass('app.device_push_tokens')")
            assert cur.fetchone() == ("app.device_push_tokens",)
    finally:
        with psycopg.connect(admin_url, autocommit=True) as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT pg_terminate_backend(pid)
                FROM pg_stat_activity
                WHERE datname = %s AND pid <> pg_backend_pid()
                """,
                (temp_db,),
            )
            cur.execute(f'DROP DATABASE IF EXISTS "{temp_db}"')
