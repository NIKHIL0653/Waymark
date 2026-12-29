"""Add quest evaluation tracking and claim lease columns to app.trips.

Revision ID: 0003_trip_quest_evaluated_at
Revises: 0002_m2_trips_polylines
Create Date: 2026-12-29
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0003_trip_quest_evaluated_at"
down_revision: str | None = "0002_m2_trips_polylines"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "trips",
        sa.Column("quest_evaluated_at", sa.DateTime(timezone=True), nullable=True),
        schema="app",
    )
    op.add_column(
        "trips",
        sa.Column("quest_eval_claimed_at", sa.DateTime(timezone=True), nullable=True),
        schema="app",
    )


def downgrade() -> None:
    op.drop_column("trips", "quest_eval_claimed_at", schema="app")
    op.drop_column("trips", "quest_evaluated_at", schema="app")
