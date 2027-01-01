"""Add map_snapshot_key and map_snapshot_status columns to app.trips.

Revision ID: 0010_trip_map_snapshot
Revises: 0009_m75b_stories_media
Create Date: 2027-01-01
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0010_trip_map_snapshot"
down_revision: str | None = "0009_m75b_stories_media"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE app.trips ADD COLUMN IF NOT EXISTS map_snapshot_key TEXT NULL;"
    )
    op.execute(
        "ALTER TABLE app.trips ADD COLUMN IF NOT EXISTS map_snapshot_status VARCHAR(16) NOT NULL DEFAULT 'pending';"
    )
    op.execute(
        """
        DO $$
        BEGIN
            IF NOT EXISTS (
                SELECT 1
                FROM pg_constraint
                WHERE conname = 'ck_trips_map_snapshot_status'
            ) THEN
                ALTER TABLE app.trips
                ADD CONSTRAINT ck_trips_map_snapshot_status
                CHECK (map_snapshot_status IN ('pending', 'generating', 'ready', 'failed'));
            END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.execute(
        "ALTER TABLE app.trips DROP CONSTRAINT IF EXISTS ck_trips_map_snapshot_status;"
    )
    op.execute("ALTER TABLE app.trips DROP COLUMN IF EXISTS map_snapshot_status;")
    op.execute("ALTER TABLE app.trips DROP COLUMN IF EXISTS map_snapshot_key;")
