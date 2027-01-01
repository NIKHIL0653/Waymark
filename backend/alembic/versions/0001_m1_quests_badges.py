"""M1: Data-driven quests, waypoints, 2-layer badges, and user hook columns.

Bootstrap guard:
    If `app.users_profile` does not yet exist (fresh PostGIS database), applies
    the archived baseline SQL (`backend/migrations/archive/001..004*.sql`)
    before running M1 additive migrations. On existing databases where
    `app.users_profile` already exists, the bootstrap is skipped safely.

    Preserves existing VARCHAR(64) PK/FK types on `app.quests`, `app.badges`,
    and `app.user_badges` so all existing foreign keys (`app.spots`,
    `app.check_ins`, `app.check_in_nonces`, `app.gallery_snaps`,
    `app.pulse_posts`, `app.quest_bookmarks`, `app.party_quests`) remain intact.

Revision ID: 0001_m1_quests_badges
Revises: None
Create Date: 2026-12-29
"""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path

import geoalchemy2
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0001_m1_quests_badges"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_BASELINE_ARCHIVE_FILES: tuple[str, ...] = (
    "001_init_schema.sql",
    "002_seed_catalog.sql",
    "003_social_prod.sql",
    "004_rls_and_app_user.sql",
)


def _bootstrap_legacy_baseline_if_fresh() -> None:
    """Apply archived 001..004 baseline SQL only when app.users_profile is absent."""
    bind = op.get_bind()
    has_baseline = bind.execute(sa.text("SELECT to_regclass('app.users_profile')")).scalar()
    if has_baseline is not None:
        return
    has_badge_slug = bool(
        bind.execute(
            sa.text(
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
        ).scalar()
    )
    archive_dir = Path(__file__).resolve().parents[2] / "migrations" / "archive"
    for filename in _BASELINE_ARCHIVE_FILES:
        if filename == "002_seed_catalog.sql" and has_badge_slug:
            continue
        sql_path = archive_dir / filename
        if not sql_path.exists():
            raise FileNotFoundError(
                f"Missing archived baseline SQL required for fresh DB bootstrap: {sql_path}"
            )
        sql_text = sql_path.read_text(encoding="utf-8")
        # Execute via driver cursor so multi-statement SQL scripts run cleanly.
        raw_conn = bind.connection.driver_connection
        if raw_conn is not None:
            with raw_conn.cursor() as cur:
                cur.execute(sql_text)
        else:
            op.execute(sa.text(sql_text))


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS postgis")
    op.execute("CREATE SCHEMA IF NOT EXISTS app")
    _bootstrap_legacy_baseline_if_fresh()

    # 1. Additive server-managed hook columns on existing app.users_profile
    op.execute(
        """
        ALTER TABLE app.users_profile
            ADD COLUMN IF NOT EXISTS xp INTEGER NOT NULL DEFAULT 0,
            ADD COLUMN IF NOT EXISTS level INTEGER NOT NULL DEFAULT 1,
            ADD COLUMN IF NOT EXISTS country_code CHAR(2)
        """
    )
    op.execute(
        """
        DO $$
        BEGIN
            IF NOT EXISTS (
                SELECT 1 FROM pg_constraint WHERE conname = 'ck_users_profile_xp_nonneg'
            ) THEN
                ALTER TABLE app.users_profile
                    ADD CONSTRAINT ck_users_profile_xp_nonneg CHECK (xp >= 0);
            END IF;
            IF NOT EXISTS (
                SELECT 1 FROM pg_constraint WHERE conname = 'ck_users_profile_level_min1'
            ) THEN
                ALTER TABLE app.users_profile
                    ADD CONSTRAINT ck_users_profile_level_min1 CHECK (level >= 1);
            END IF;
        END $$;
        """
    )

    # 2. Alter existing app.quests (keep VARCHAR(64) PK referenced by 001 tables)
    op.execute(
        """
        ALTER TABLE app.quests
            ADD COLUMN IF NOT EXISTS slug VARCHAR(100),
            ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '',
            ADD COLUMN IF NOT EXISTS min_waypoints_required INTEGER NOT NULL DEFAULT 1,
            ADD COLUMN IF NOT EXISTS is_ordered BOOLEAN NOT NULL DEFAULT false,
            ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true,
            ADD COLUMN IF NOT EXISTS valid_from TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS valid_until TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS xp_reward INTEGER NOT NULL DEFAULT 50,
            ADD COLUMN IF NOT EXISTS allow_coop BOOLEAN NOT NULL DEFAULT true,
            ADD COLUMN IF NOT EXISTS rules_json JSONB NOT NULL DEFAULT '{}'::jsonb,
            ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        """
    )
    op.execute("UPDATE app.quests SET slug = id WHERE slug IS NULL")
    op.execute("UPDATE app.quests SET description = subtitle WHERE description = '' AND subtitle <> ''")
    op.execute(
        """
        UPDATE app.quests q
        SET min_waypoints_required = GREATEST(1, s.spot_count)
        FROM (
            SELECT quest_id, COUNT(*)::int AS spot_count
            FROM app.spots
            GROUP BY quest_id
        ) s
        WHERE q.id = s.quest_id
          AND q.min_waypoints_required = 1
        """
    )
    op.execute(
        """
        UPDATE app.quests
        SET xp_reward = CASE LOWER(difficulty)
            WHEN 'easy' THEN 50
            WHEN 'moderate' THEN 150
            WHEN 'challenging' THEN 300
            WHEN 'hard' THEN 300
            WHEN 'extreme' THEN 600
            ELSE 50
        END
        WHERE xp_reward = 50
        """
    )
    op.execute("ALTER TABLE app.quests ALTER COLUMN slug SET NOT NULL")
    op.execute(
        """
        DO $$
        BEGIN
            IF NOT EXISTS (
                SELECT 1 FROM pg_constraint WHERE conname = 'uq_quests_slug'
            ) THEN
                ALTER TABLE app.quests ADD CONSTRAINT uq_quests_slug UNIQUE (slug);
            END IF;
            -- Replace legacy difficulty check to accept both legacy Title Case and M1 lowercase values
            ALTER TABLE app.quests DROP CONSTRAINT IF EXISTS quests_difficulty_check;
            IF NOT EXISTS (
                SELECT 1 FROM pg_constraint WHERE conname = 'ck_quests_difficulty'
            ) THEN
                ALTER TABLE app.quests
                    ADD CONSTRAINT ck_quests_difficulty
                    CHECK (difficulty IN ('Easy', 'Moderate', 'Challenging', 'easy', 'moderate', 'hard', 'extreme'));
            END IF;
            IF NOT EXISTS (
                SELECT 1 FROM pg_constraint WHERE conname = 'ck_quests_min_waypoints'
            ) THEN
                ALTER TABLE app.quests
                    ADD CONSTRAINT ck_quests_min_waypoints CHECK (min_waypoints_required >= 1);
            END IF;
            IF NOT EXISTS (
                SELECT 1 FROM pg_constraint WHERE conname = 'ck_quests_xp_reward_nonneg'
            ) THEN
                ALTER TABLE app.quests
                    ADD CONSTRAINT ck_quests_xp_reward_nonneg CHECK (xp_reward >= 0);
            END IF;
        END $$;
        """
    )

    # 3. Alter existing app.badges (keep VARCHAR(64) PK referenced by 001 tables)
    op.execute(
        """
        ALTER TABLE app.badges
            ADD COLUMN IF NOT EXISTS slug VARCHAR(100),
            ADD COLUMN IF NOT EXISTS quest_id VARCHAR(64) REFERENCES app.quests(id) ON DELETE SET NULL,
            ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '',
            ADD COLUMN IF NOT EXISTS tier VARCHAR(20) NOT NULL DEFAULT 'bronze',
            ADD COLUMN IF NOT EXISTS emblem_key VARCHAR(64) NOT NULL DEFAULT 'footprint',
            ADD COLUMN IF NOT EXISTS asset_key VARCHAR(255),
            ADD COLUMN IF NOT EXISTS design_metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb
        """
    )
    op.execute("UPDATE app.badges SET slug = id WHERE slug IS NULL")
    op.execute("UPDATE app.badges SET description = subtitle WHERE description = '' AND subtitle <> ''")
    op.execute("UPDATE app.badges SET emblem_key = icon WHERE emblem_key = 'footprint' AND icon <> ''")
    op.execute(
        """
        UPDATE app.badges
        SET tier = CASE rarity
            WHEN 'common' THEN 'bronze'
            WHEN 'rare' THEN 'silver'
            WHEN 'summit' THEN 'gold'
            WHEN 'seasonal' THEN 'obsidian'
            ELSE 'bronze'
        END
        WHERE tier = 'bronze'
        """
    )
    op.execute("ALTER TABLE app.badges ALTER COLUMN slug SET NOT NULL")
    op.execute(
        """
        DO $$
        BEGIN
            IF NOT EXISTS (
                SELECT 1 FROM pg_constraint WHERE conname = 'uq_badges_slug'
            ) THEN
                ALTER TABLE app.badges ADD CONSTRAINT uq_badges_slug UNIQUE (slug);
            END IF;
            IF NOT EXISTS (
                SELECT 1 FROM pg_constraint WHERE conname = 'ck_badges_tier'
            ) THEN
                ALTER TABLE app.badges
                    ADD CONSTRAINT ck_badges_tier CHECK (tier IN ('bronze', 'silver', 'gold', 'obsidian'));
            END IF;
        END $$;
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS idx_badges_quest_id ON app.badges (quest_id)")

    # 4. Alter existing app.user_badges (keep UUID PK and VARCHAR(64) badge_id/quest_id/spot_id)
    # M1 badges are awarded via quest_waypoints rather than legacy app.spots, so allow NULL spot_id.
    op.execute(
        """
        ALTER TABLE app.user_badges
            ADD COLUMN IF NOT EXISTS earned_via_trip_id UUID,
            ALTER COLUMN spot_id DROP NOT NULL
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS idx_user_badges_user ON app.user_badges (user_id)")

    # 5. Create genuinely new M1 tables inside schema `app`
    op.create_table(
        "quest_waypoints",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "quest_id",
            sa.String(64),
            sa.ForeignKey("app.quests.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column(
            "location",
            geoalchemy2.Geography(geometry_type="POINT", srid=4326, spatial_index=False),
            nullable=False,
        ),
        sa.Column("radius_meters", sa.Integer(), nullable=False, server_default="100"),
        sa.Column("order_index", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("requires_photo", sa.Boolean(), nullable=False, server_default="false"),
        sa.CheckConstraint("radius_meters BETWEEN 10 AND 5000", name="ck_quest_waypoints_radius"),
        sa.CheckConstraint("order_index >= 0", name="ck_quest_waypoints_order_index"),
        schema="app",
    )
    op.create_index(
        "idx_quest_waypoints_location",
        "quest_waypoints",
        ["location"],
        schema="app",
        postgresql_using="gist",
    )
    op.create_index(
        "idx_quest_waypoints_quest_id",
        "quest_waypoints",
        ["quest_id"],
        schema="app",
    )

    op.create_table(
        "user_quest_progress",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("app.users_profile.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "quest_id",
            sa.String(64),
            sa.ForeignKey("app.quests.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("status", sa.String(20), nullable=False, server_default="in_progress"),
        sa.Column("completed_waypoints_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("user_id", "quest_id", name="uq_user_quest_progress_user_quest"),
        sa.CheckConstraint("status IN ('in_progress', 'completed')", name="ck_user_quest_progress_status"),
        schema="app",
    )
    op.create_index("idx_user_quest_progress_user", "user_quest_progress", ["user_id"], schema="app")

    op.create_table(
        "user_waypoint_completions",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("app.users_profile.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "waypoint_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("app.quest_waypoints.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("trip_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("verification_method", sa.String(32), nullable=False, server_default="gps"),
        sa.UniqueConstraint("user_id", "waypoint_id", name="uq_user_waypoint_completions_user_wp"),
        schema="app",
    )
    op.create_index(
        "idx_user_waypoint_completions_user", "user_waypoint_completions", ["user_id"], schema="app"
    )

    # 6. Consistent least-privilege grants & RLS matching 004_rls_and_app_user.sql
    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
                GRANT USAGE ON SCHEMA app TO app_user;
                -- Catalog tables: SELECT-only for app_user
                REVOKE INSERT, UPDATE, DELETE ON TABLE app.quests FROM app_user;
                REVOKE INSERT, UPDATE, DELETE ON TABLE app.quest_waypoints FROM app_user;
                REVOKE INSERT, UPDATE, DELETE ON TABLE app.badges FROM app_user;
                GRANT SELECT ON TABLE app.quests, app.quest_waypoints, app.badges TO app_user;
                -- User-owned tables: SELECT/INSERT/UPDATE/DELETE guarded by RLS
                GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
                    app.user_quest_progress,
                    app.user_waypoint_completions,
                    app.user_badges
                TO app_user;
            END IF;
        END $$;
        """
    )

    op.execute("ALTER TABLE app.user_quest_progress ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE app.user_waypoint_completions ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE app.user_badges ENABLE ROW LEVEL SECURITY")

    op.execute(
        """
        DROP POLICY IF EXISTS user_quest_progress_owner_only ON app.user_quest_progress;
        CREATE POLICY user_quest_progress_owner_only ON app.user_quest_progress
            FOR ALL USING (user_id::text = app.current_actor_id())
            WITH CHECK (user_id::text = app.current_actor_id());

        DROP POLICY IF EXISTS user_waypoint_completions_owner_only ON app.user_waypoint_completions;
        CREATE POLICY user_waypoint_completions_owner_only ON app.user_waypoint_completions
            FOR ALL USING (user_id::text = app.current_actor_id())
            WITH CHECK (user_id::text = app.current_actor_id());

        DROP POLICY IF EXISTS user_badges_select ON app.user_badges;
        CREATE POLICY user_badges_select ON app.user_badges
            FOR SELECT USING (true);

        DROP POLICY IF EXISTS user_badges_insert_own ON app.user_badges;
        CREATE POLICY user_badges_insert_own ON app.user_badges
            FOR INSERT WITH CHECK (user_id::text = app.current_actor_id());
        """
    )


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS user_waypoint_completions_owner_only ON app.user_waypoint_completions")
    op.execute("DROP POLICY IF EXISTS user_quest_progress_owner_only ON app.user_quest_progress")

    op.drop_index(
        "idx_user_waypoint_completions_user", table_name="user_waypoint_completions", schema="app"
    )
    op.drop_table("user_waypoint_completions", schema="app")

    op.drop_index("idx_user_quest_progress_user", table_name="user_quest_progress", schema="app")
    op.drop_table("user_quest_progress", schema="app")

    op.drop_index("idx_quest_waypoints_quest_id", table_name="quest_waypoints", schema="app")
    op.drop_index("idx_quest_waypoints_location", table_name="quest_waypoints", schema="app")
    op.drop_table("quest_waypoints", schema="app")

    # Revert additive changes on existing 001 tables (do NOT drop existing tables)
    op.execute("DROP INDEX IF EXISTS app.idx_user_badges_user")
    op.execute("ALTER TABLE app.user_badges DROP COLUMN IF EXISTS earned_via_trip_id")
    op.execute(
        """
        DO $$
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM app.user_badges WHERE spot_id IS NULL) THEN
                ALTER TABLE app.user_badges ALTER COLUMN spot_id SET NOT NULL;
            END IF;
        END $$;
        """
    )

    op.execute("DROP INDEX IF EXISTS app.idx_badges_quest_id")
    op.execute("ALTER TABLE app.badges DROP CONSTRAINT IF EXISTS ck_badges_tier")
    op.execute("ALTER TABLE app.badges DROP CONSTRAINT IF EXISTS uq_badges_slug")
    op.execute(
        """
        ALTER TABLE app.badges
            DROP COLUMN IF EXISTS design_metadata_json,
            DROP COLUMN IF EXISTS asset_key,
            DROP COLUMN IF EXISTS emblem_key,
            DROP COLUMN IF EXISTS tier,
            DROP COLUMN IF EXISTS description,
            DROP COLUMN IF EXISTS quest_id,
            DROP COLUMN IF EXISTS slug
        """
    )

    op.execute("ALTER TABLE app.quests DROP CONSTRAINT IF EXISTS ck_quests_xp_reward_nonneg")
    op.execute("ALTER TABLE app.quests DROP CONSTRAINT IF EXISTS ck_quests_min_waypoints")
    op.execute("ALTER TABLE app.quests DROP CONSTRAINT IF EXISTS ck_quests_difficulty")
    op.execute("ALTER TABLE app.quests DROP CONSTRAINT IF EXISTS uq_quests_slug")
    op.execute(
        """
        UPDATE app.quests
        SET difficulty = CASE difficulty
            WHEN 'easy' THEN 'Easy'
            WHEN 'moderate' THEN 'Moderate'
            WHEN 'hard' THEN 'Challenging'
            WHEN 'extreme' THEN 'Challenging'
            ELSE difficulty
        END
        WHERE difficulty IN ('easy', 'moderate', 'hard', 'extreme')
        """
    )
    op.execute(
        """
        DO $$
        BEGIN
            IF NOT EXISTS (
                SELECT 1 FROM pg_constraint WHERE conname = 'quests_difficulty_check'
            ) THEN
                ALTER TABLE app.quests
                    ADD CONSTRAINT quests_difficulty_check
                    CHECK (difficulty IN ('Easy', 'Moderate', 'Challenging'));
            END IF;
        END $$;
        """
    )
    op.execute(
        """
        ALTER TABLE app.quests
            DROP COLUMN IF EXISTS updated_at,
            DROP COLUMN IF EXISTS rules_json,
            DROP COLUMN IF EXISTS allow_coop,
            DROP COLUMN IF EXISTS xp_reward,
            DROP COLUMN IF EXISTS valid_until,
            DROP COLUMN IF EXISTS valid_from,
            DROP COLUMN IF EXISTS is_active,
            DROP COLUMN IF EXISTS is_ordered,
            DROP COLUMN IF EXISTS min_waypoints_required,
            DROP COLUMN IF EXISTS description,
            DROP COLUMN IF EXISTS slug
        """
    )

    op.execute("ALTER TABLE app.users_profile DROP CONSTRAINT IF EXISTS ck_users_profile_level_min1")
    op.execute("ALTER TABLE app.users_profile DROP CONSTRAINT IF EXISTS ck_users_profile_xp_nonneg")
    op.execute(
        """
        ALTER TABLE app.users_profile
            DROP COLUMN IF EXISTS country_code,
            DROP COLUMN IF EXISTS level,
            DROP COLUMN IF EXISTS xp
        """
    )
