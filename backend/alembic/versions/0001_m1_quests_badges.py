"""M1: Data-driven quests, waypoints, 2-layer badges, and user hook columns.

Revision ID: 0001_m1_quests_badges
Revises: None
Create Date: 2026-12-29
"""

from __future__ import annotations

from collections.abc import Sequence

import geoalchemy2
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0001_m1_quests_badges"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS postgis")
    op.execute("CREATE SCHEMA IF NOT EXISTS app")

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

    # 2. Core M1 tables inside schema `app` (UUID PKs matching app.users_profile.id)
    op.create_table(
        "quests",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("slug", sa.String(100), nullable=False, unique=True),
        sa.Column("title", sa.String(120), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("region", sa.String(80), nullable=False),
        sa.Column("difficulty", sa.String(20), nullable=False),
        sa.Column("min_waypoints_required", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("is_ordered", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default="true"),
        sa.Column("valid_from", sa.DateTime(timezone=True), nullable=True),
        sa.Column("valid_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("xp_reward", sa.Integer(), nullable=False, server_default="50"),
        sa.Column("allow_coop", sa.Boolean(), nullable=False, server_default="true"),
        sa.Column("rules_json", postgresql.JSONB(), nullable=False, server_default="{}"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(
            "difficulty IN ('easy', 'moderate', 'hard', 'extreme')",
            name="ck_quests_difficulty",
        ),
        sa.CheckConstraint("min_waypoints_required >= 1", name="ck_quests_min_waypoints"),
        sa.CheckConstraint("xp_reward >= 0", name="ck_quests_xp_reward_nonneg"),
        schema="app",
    )

    op.create_table(
        "quest_waypoints",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "quest_id",
            postgresql.UUID(as_uuid=True),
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
        "badges",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("slug", sa.String(100), nullable=False, unique=True),
        sa.Column(
            "quest_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("app.quests.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("tier", sa.String(20), nullable=False),
        sa.Column("emblem_key", sa.String(64), nullable=False),
        sa.Column("asset_key", sa.String(255), nullable=True),
        sa.Column("design_metadata_json", postgresql.JSONB(), nullable=False, server_default="{}"),
        sa.CheckConstraint("tier IN ('bronze', 'silver', 'gold', 'obsidian')", name="ck_badges_tier"),
        schema="app",
    )
    op.create_index("idx_badges_quest_id", "badges", ["quest_id"], schema="app")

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
            postgresql.UUID(as_uuid=True),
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

    op.create_table(
        "user_badges",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("app.users_profile.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "badge_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("app.badges.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("awarded_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("earned_via_trip_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.UniqueConstraint("user_id", "badge_id", name="uq_user_badges_user_badge"),
        schema="app",
    )
    op.create_index("idx_user_badges_user", "user_badges", ["user_id"], schema="app")

    # 3. Consistent least-privilege grants & RLS matching 004_rls_and_app_user.sql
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
    op.execute("DROP POLICY IF EXISTS user_badges_insert_own ON app.user_badges")
    op.execute("DROP POLICY IF EXISTS user_badges_select ON app.user_badges")
    op.execute("DROP POLICY IF EXISTS user_waypoint_completions_owner_only ON app.user_waypoint_completions")
    op.execute("DROP POLICY IF EXISTS user_quest_progress_owner_only ON app.user_quest_progress")

    op.drop_index("idx_user_badges_user", table_name="user_badges", schema="app")
    op.drop_table("user_badges", schema="app")

    op.drop_index(
        "idx_user_waypoint_completions_user", table_name="user_waypoint_completions", schema="app"
    )
    op.drop_table("user_waypoint_completions", schema="app")

    op.drop_index("idx_user_quest_progress_user", table_name="user_quest_progress", schema="app")
    op.drop_table("user_quest_progress", schema="app")

    op.drop_index("idx_badges_quest_id", table_name="badges", schema="app")
    op.drop_table("badges", schema="app")

    op.drop_index("idx_quest_waypoints_quest_id", table_name="quest_waypoints", schema="app")
    op.drop_index("idx_quest_waypoints_location", table_name="quest_waypoints", schema="app")
    op.drop_table("quest_waypoints", schema="app")

    op.drop_table("quests", schema="app")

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
