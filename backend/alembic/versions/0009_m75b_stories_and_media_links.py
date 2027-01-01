"""Add share_to_stories column and index to app.trips.

Revision ID: 0009_m75b_stories_and_media_links
Revises: 0008_trip_client_trip_id
Create Date: 2027-01-01
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0009_m75b_stories_and_media_links"
down_revision: str | None = "0008_trip_client_trip_id"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE app.trips ADD COLUMN IF NOT EXISTS share_to_stories BOOLEAN NOT NULL DEFAULT FALSE;"
    )
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_trips_stories
        ON app.trips (share_to_stories, visibility, status, started_at);
        """
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS app.trip_media_assets (
            media_id VARCHAR(128) PRIMARY KEY,
            trip_id UUID NOT NULL REFERENCES app.trips(id) ON DELETE CASCADE,
            owner_user_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
            spot_id VARCHAR(64),
            thumb_url TEXT,
            feed_url TEXT,
            full_url TEXT,
            status VARCHAR(32) NOT NULL DEFAULT 'ready',
            captured_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        """
    )
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_trip_media_assets_trip_captured
        ON app.trip_media_assets (trip_id, captured_at, created_at);
        """
    )
    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
                GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE app.trip_media_assets TO app_user;
            END IF;
        END $$;
        """
    )
    op.execute("ALTER TABLE app.trip_media_assets ENABLE ROW LEVEL SECURITY;")
    op.execute(
        """
        DROP POLICY IF EXISTS trips_select_visible ON app.trips;
        CREATE POLICY trips_select_visible ON app.trips
            FOR SELECT USING (
                user_id::text = app.current_actor_id()
                OR (visibility = 'public' AND status = 'published')
                OR (
                    visibility = 'followers'
                    AND status = 'published'
                    AND EXISTS (
                        SELECT 1 FROM app.follows f
                        WHERE f.follower_id::text = app.current_actor_id()
                          AND f.followee_id = user_id
                    )
                )
            );
        """
    )
    op.execute(
        """
        DROP POLICY IF EXISTS trip_media_assets_select_visible ON app.trip_media_assets;
        CREATE POLICY trip_media_assets_select_visible ON app.trip_media_assets
            FOR SELECT USING (
                owner_user_id::text = app.current_actor_id()
                OR EXISTS (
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

        DROP POLICY IF EXISTS trip_media_assets_owner_write ON app.trip_media_assets;
        CREATE POLICY trip_media_assets_owner_write ON app.trip_media_assets
            FOR ALL USING (owner_user_id::text = app.current_actor_id())
            WITH CHECK (owner_user_id::text = app.current_actor_id());
        """
    )


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS trip_media_assets_owner_write ON app.trip_media_assets;")
    op.execute("DROP POLICY IF EXISTS trip_media_assets_select_visible ON app.trip_media_assets;")
    op.execute(
        """
        DROP POLICY IF EXISTS trips_select_visible ON app.trips;
        CREATE POLICY trips_select_visible ON app.trips
            FOR SELECT USING (
                user_id::text = app.current_actor_id()
                OR (visibility = 'public' AND status = 'published')
            );
        """
    )
    op.execute("DROP INDEX IF EXISTS app.idx_trip_media_assets_trip_captured;")
    op.execute("DROP TABLE IF EXISTS app.trip_media_assets;")
    op.execute("DROP INDEX IF EXISTS app.idx_trips_stories;")
    op.execute("ALTER TABLE app.trips DROP COLUMN IF EXISTS share_to_stories;")
