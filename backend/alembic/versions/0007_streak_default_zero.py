"""Set default current_streak_weeks to 0 for new user profiles.

Revision ID: 0007_streak_default_zero
Revises: 0006_m7_push_notifications
Create Date: 2026-12-30
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0007_streak_default_zero"
down_revision: str | None = "0006_m7_push_notifications"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE app.users_profile ALTER COLUMN current_streak_weeks SET DEFAULT 0;"
    )


def downgrade() -> None:
    op.execute(
        "ALTER TABLE app.users_profile ALTER COLUMN current_streak_weeks SET DEFAULT 1;"
    )
