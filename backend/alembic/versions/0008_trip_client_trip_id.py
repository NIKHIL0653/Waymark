"""Add nullable client_trip_id with partial unique index for idempotent trip creation.

Revision ID: 0008_trip_client_trip_id
Revises: 0007_streak_default_zero
Create Date: 2027-01-01
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0008_trip_client_trip_id"
down_revision: str | None = "0007_streak_default_zero"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE app.trips ADD COLUMN IF NOT EXISTS client_trip_id VARCHAR(128) NULL;"
    )
    op.execute(
        """
        CREATE UNIQUE INDEX IF NOT EXISTS uq_trips_user_client_trip_id
        ON app.trips (user_id, client_trip_id)
        WHERE client_trip_id IS NOT NULL;
        """
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS app.uq_trips_user_client_trip_id;")
    op.execute("ALTER TABLE app.trips DROP COLUMN IF EXISTS client_trip_id;")
