"""M7: Device push tokens and persisted notifications table.

Revision ID: 0006_m7_push_notifications
Revises: 0005_m6_profiles_safety
Create Date: 2026-12-30
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0006_m7_push_notifications"
down_revision: str | None = "0005_m6_profiles_safety"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS app.device_push_tokens (
            id UUID PRIMARY KEY,
            user_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
            expo_push_token VARCHAR(255) NOT NULL UNIQUE,
            platform VARCHAR(16) NOT NULL CHECK (platform IN ('ios', 'android', 'web')),
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        """
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS idx_device_push_tokens_user_id "
        "ON app.device_push_tokens (user_id);"
    )

    op.execute(
        """
        CREATE TABLE IF NOT EXISTS app.notifications (
            id UUID PRIMARY KEY,
            user_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
            type VARCHAR(32) NOT NULL CHECK (
                type IN ('follow', 'like', 'comment', 'badge_earned', 'kudos', 'badge', 'squad_invite')
            ),
            actor_id UUID NULL REFERENCES app.users_profile(id) ON DELETE SET NULL,
            payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
            read_at TIMESTAMPTZ NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        """
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS idx_notifications_user_created "
        "ON app.notifications (user_id, created_at DESC);"
    )

    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
                GRANT SELECT, INSERT, UPDATE, DELETE
                    ON TABLE app.device_push_tokens, app.notifications TO app_user;
            END IF;
        END $$;
        """
    )

    op.execute("ALTER TABLE app.device_push_tokens ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE app.notifications ENABLE ROW LEVEL SECURITY")

    op.execute(
        """
        DROP POLICY IF EXISTS device_push_tokens_actor_rw ON app.device_push_tokens;
        CREATE POLICY device_push_tokens_actor_rw ON app.device_push_tokens
            FOR ALL USING (user_id::text = app.current_actor_id())
            WITH CHECK (user_id::text = app.current_actor_id());

        DROP POLICY IF EXISTS notifications_actor_select ON app.notifications;
        CREATE POLICY notifications_actor_select ON app.notifications
            FOR SELECT USING (user_id::text = app.current_actor_id());

        DROP POLICY IF EXISTS notifications_actor_update ON app.notifications;
        CREATE POLICY notifications_actor_update ON app.notifications
            FOR UPDATE USING (user_id::text = app.current_actor_id())
            WITH CHECK (user_id::text = app.current_actor_id());

        DROP POLICY IF EXISTS notifications_actor_insert ON app.notifications;
        CREATE POLICY notifications_actor_insert ON app.notifications
            FOR INSERT WITH CHECK (
                actor_id IS NULL OR actor_id::text = app.current_actor_id()
            );
        """
    )


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS notifications_actor_insert ON app.notifications")
    op.execute("DROP POLICY IF EXISTS notifications_actor_update ON app.notifications")
    op.execute("DROP POLICY IF EXISTS notifications_actor_select ON app.notifications")
    op.execute("DROP POLICY IF EXISTS device_push_tokens_actor_rw ON app.device_push_tokens")
    op.execute("DROP INDEX IF EXISTS app.idx_notifications_user_created")
    op.execute("DROP INDEX IF EXISTS app.idx_device_push_tokens_user_id")
    op.execute("DROP TABLE IF EXISTS app.notifications")
    op.execute("DROP TABLE IF EXISTS app.device_push_tokens")
