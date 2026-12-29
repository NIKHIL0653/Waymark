"""M6: User blocks, content reports (with trip target), and safety indexes.

Revision ID: 0005_m6_profiles_safety
Revises: 0004_m5_social_graph
Create Date: 2026-12-29
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0005_m6_profiles_safety"
down_revision: str | None = "0004_m5_social_graph"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS app.blocks (
            blocker_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
            blocked_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (blocker_id, blocked_id),
            CONSTRAINT ck_blocks_no_self_block CHECK (blocker_id <> blocked_id)
        );
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS idx_blocks_blocked_id ON app.blocks (blocked_id);")

    op.execute(
        """
        CREATE TABLE IF NOT EXISTS app.reports (
            id UUID PRIMARY KEY,
            reporter_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
            target_kind VARCHAR(16) NOT NULL CHECK (target_kind IN ('trip', 'post', 'comment', 'user')),
            target_id TEXT NOT NULL,
            reason VARCHAR(40) NOT NULL,
            details VARCHAR(300) NOT NULL DEFAULT '',
            status VARCHAR(16) NOT NULL DEFAULT 'open'
                CHECK (status IN ('open', 'reviewed', 'actioned', 'dismissed')),
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        """
    )
    op.execute(
        """
        ALTER TABLE app.reports DROP CONSTRAINT IF EXISTS reports_target_kind_check;
        ALTER TABLE app.reports DROP CONSTRAINT IF EXISTS ck_reports_target_kind;
        ALTER TABLE app.reports
            ADD CONSTRAINT ck_reports_target_kind
            CHECK (target_kind IN ('trip', 'post', 'comment', 'user'));
        """
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS idx_reports_status_created ON app.reports (status, created_at);"
    )

    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
                GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE app.blocks, app.reports TO app_user;
            END IF;
        END $$;
        """
    )

    op.execute("ALTER TABLE app.blocks ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE app.reports ENABLE ROW LEVEL SECURITY")

    op.execute(
        """
        DROP POLICY IF EXISTS blocks_actor_rw ON app.blocks;
        CREATE POLICY blocks_actor_rw ON app.blocks
            FOR ALL USING (blocker_id::text = app.current_actor_id())
            WITH CHECK (blocker_id::text = app.current_actor_id());

        DROP POLICY IF EXISTS reports_actor_insert ON app.reports;
        CREATE POLICY reports_actor_insert ON app.reports
            FOR INSERT WITH CHECK (reporter_id::text = app.current_actor_id());

        DROP POLICY IF EXISTS reports_actor_select ON app.reports;
        CREATE POLICY reports_actor_select ON app.reports
            FOR SELECT USING (reporter_id::text = app.current_actor_id());
        """
    )


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS reports_actor_select ON app.reports")
    op.execute("DROP POLICY IF EXISTS reports_actor_insert ON app.reports")
    op.execute("DROP POLICY IF EXISTS blocks_actor_rw ON app.blocks")
    op.execute("DROP INDEX IF EXISTS app.idx_reports_status_created")
    op.execute("DROP INDEX IF EXISTS app.idx_blocks_blocked_id")
    # Remove 'trip' reports before restoring the narrower pre-M6 check constraint so downgrade
    # never fails with a CheckViolation.
    op.execute("DELETE FROM app.reports WHERE target_kind = 'trip'")
    op.execute(
        """
        ALTER TABLE app.reports DROP CONSTRAINT IF EXISTS ck_reports_target_kind;
        ALTER TABLE app.reports DROP CONSTRAINT IF EXISTS reports_target_kind_check;
        ALTER TABLE app.reports
            ADD CONSTRAINT reports_target_kind_check
            CHECK (target_kind IN ('post', 'comment', 'user'));
        """
    )
    # Note: app.blocks and app.reports are shared with legacy SQL migration 003_social_prod.sql,
    # so downgrade intentionally drops only the objects/constraint changes owned by 0005.
