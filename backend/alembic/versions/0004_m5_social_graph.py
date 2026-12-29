"""M5: Social graph (follows), trip likes, and trip comments.

Revision ID: 0004_m5_social_graph
Revises: 0003_trip_quest_evaluated_at
Create Date: 2026-12-29
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0004_m5_social_graph"
down_revision: str | None = "0003_trip_quest_evaluated_at"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # app.follows may already exist on databases that applied 003_social_prod.sql.
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS app.follows (
            follower_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
            followee_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (follower_id, followee_id),
            CONSTRAINT ck_follows_no_self_follow CHECK (follower_id <> followee_id)
        );
        """
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS idx_follows_followee ON app.follows (followee_id);"
    )

    op.create_table(
        "likes",
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("app.users_profile.id", ondelete="CASCADE"),
            primary_key=True,
            nullable=False,
        ),
        sa.Column(
            "trip_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("app.trips.id", ondelete="CASCADE"),
            primary_key=True,
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        schema="app",
    )
    op.create_index("idx_likes_trip_id", "likes", ["trip_id"], schema="app")

    op.create_table(
        "trip_comments",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "trip_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("app.trips.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("app.users_profile.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("body", sa.String(400), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("char_length(btrim(body)) >= 1", name="ck_trip_comments_body_nonempty"),
        schema="app",
    )
    op.create_index(
        "idx_trip_comments_trip_created",
        "trip_comments",
        ["trip_id", "created_at", "id"],
        schema="app",
    )

    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
                GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
                    app.follows,
                    app.likes,
                    app.trip_comments
                TO app_user;
            END IF;
        END $$;
        """
    )

    op.execute("ALTER TABLE app.follows ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE app.likes ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE app.trip_comments ENABLE ROW LEVEL SECURITY")

    op.execute(
        """
        DROP POLICY IF EXISTS follows_select_authenticated ON app.follows;
        CREATE POLICY follows_select_authenticated ON app.follows
            FOR SELECT USING (true);

        DROP POLICY IF EXISTS follows_actor_write ON app.follows;
        CREATE POLICY follows_actor_write ON app.follows
            FOR ALL USING (follower_id::text = app.current_actor_id())
            WITH CHECK (follower_id::text = app.current_actor_id());

        DROP POLICY IF EXISTS likes_select_visible ON app.likes;
        CREATE POLICY likes_select_visible ON app.likes
            FOR SELECT USING (
                EXISTS (
                    SELECT 1 FROM app.trips t
                    WHERE t.id = trip_id
                    AND (
                        t.user_id::text = app.current_actor_id()
                        OR (t.visibility = 'public' AND t.status = 'published')
                        OR (
                            t.visibility = 'followers'
                            AND t.status = 'published'
                            AND EXISTS (
                                SELECT 1 FROM app.follows f
                                WHERE f.follower_id::text = app.current_actor_id()
                                AND f.followee_id = t.user_id
                            )
                        )
                    )
                )
            );

        DROP POLICY IF EXISTS likes_actor_write ON app.likes;
        DROP POLICY IF EXISTS likes_actor_insert ON app.likes;
        CREATE POLICY likes_actor_insert ON app.likes
            FOR INSERT WITH CHECK (
                user_id::text = app.current_actor_id()
                AND EXISTS (
                    SELECT 1 FROM app.trips t
                    WHERE t.id = trip_id
                    AND (
                        t.user_id::text = app.current_actor_id()
                        OR (t.visibility = 'public' AND t.status = 'published')
                        OR (
                            t.visibility = 'followers'
                            AND t.status = 'published'
                            AND EXISTS (
                                SELECT 1 FROM app.follows f
                                WHERE f.follower_id::text = app.current_actor_id()
                                AND f.followee_id = t.user_id
                            )
                        )
                    )
                )
            );

        DROP POLICY IF EXISTS likes_actor_delete ON app.likes;
        CREATE POLICY likes_actor_delete ON app.likes
            FOR DELETE USING (user_id::text = app.current_actor_id());

        DROP POLICY IF EXISTS trip_comments_select_visible ON app.trip_comments;
        CREATE POLICY trip_comments_select_visible ON app.trip_comments
            FOR SELECT USING (
                deleted_at IS NULL
                AND EXISTS (
                    SELECT 1 FROM app.trips t
                    WHERE t.id = trip_id
                    AND (
                        t.user_id::text = app.current_actor_id()
                        OR (t.visibility = 'public' AND t.status = 'published')
                        OR (
                            t.visibility = 'followers'
                            AND t.status = 'published'
                            AND EXISTS (
                                SELECT 1 FROM app.follows f
                                WHERE f.follower_id::text = app.current_actor_id()
                                AND f.followee_id = t.user_id
                            )
                        )
                    )
                )
            );

        DROP POLICY IF EXISTS trip_comments_insert_actor ON app.trip_comments;
        CREATE POLICY trip_comments_insert_actor ON app.trip_comments
            FOR INSERT WITH CHECK (
                user_id::text = app.current_actor_id()
                AND EXISTS (
                    SELECT 1 FROM app.trips t
                    WHERE t.id = trip_id
                    AND (
                        t.user_id::text = app.current_actor_id()
                        OR (t.visibility = 'public' AND t.status = 'published')
                        OR (
                            t.visibility = 'followers'
                            AND t.status = 'published'
                            AND EXISTS (
                                SELECT 1 FROM app.follows f
                                WHERE f.follower_id::text = app.current_actor_id()
                                AND f.followee_id = t.user_id
                            )
                        )
                    )
                )
            );

        DROP POLICY IF EXISTS trip_comments_update_author_or_owner ON app.trip_comments;
        CREATE POLICY trip_comments_update_author_or_owner ON app.trip_comments
            FOR UPDATE USING (
                user_id::text = app.current_actor_id()
                OR EXISTS (
                    SELECT 1 FROM app.trips t
                    WHERE t.id = trip_id AND t.user_id::text = app.current_actor_id()
                )
            );
        """
    )


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS trip_comments_update_author_or_owner ON app.trip_comments")
    op.execute("DROP POLICY IF EXISTS trip_comments_insert_actor ON app.trip_comments")
    op.execute("DROP POLICY IF EXISTS trip_comments_select_visible ON app.trip_comments")
    op.execute("DROP POLICY IF EXISTS likes_actor_delete ON app.likes")
    op.execute("DROP POLICY IF EXISTS likes_actor_insert ON app.likes")
    op.execute("DROP POLICY IF EXISTS likes_actor_write ON app.likes")
    op.execute("DROP POLICY IF EXISTS likes_select_visible ON app.likes")
    op.execute("DROP POLICY IF EXISTS follows_actor_write ON app.follows")
    op.execute("DROP POLICY IF EXISTS follows_select_authenticated ON app.follows")

    op.drop_index("idx_trip_comments_trip_created", table_name="trip_comments", schema="app")
    op.drop_table("trip_comments", schema="app")

    op.drop_index("idx_likes_trip_id", table_name="likes", schema="app")
    op.drop_table("likes", schema="app")

    # Preserve app.follows because it may pre-exist from 003_social_prod.sql.
