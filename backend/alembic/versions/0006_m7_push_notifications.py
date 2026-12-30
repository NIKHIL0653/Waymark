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
    # Reconcile legacy app.notifications created by migrations/003_social_prod.sql
    # (recipient_id, kind, entity_id, title NOT NULL) and 004_rls_and_app_user.sql policy.
    op.execute(
        """
        DROP POLICY IF EXISTS notifications_owner_only ON app.notifications;

        DO $$
        BEGIN
            IF EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'app' AND table_name = 'notifications' AND column_name = 'recipient_id'
            ) AND NOT EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'app' AND table_name = 'notifications' AND column_name = 'user_id'
            ) THEN
                ALTER TABLE app.notifications RENAME COLUMN recipient_id TO user_id;
            END IF;

            IF EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'app' AND table_name = 'notifications' AND column_name = 'kind'
            ) AND NOT EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'app' AND table_name = 'notifications' AND column_name = 'type'
            ) THEN
                ALTER TABLE app.notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
                ALTER TABLE app.notifications RENAME COLUMN kind TO type;
                ALTER TABLE app.notifications ALTER COLUMN type TYPE VARCHAR(32);
            END IF;

            IF NOT EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'app' AND table_name = 'notifications' AND column_name = 'payload_json'
            ) THEN
                ALTER TABLE app.notifications
                    ADD COLUMN payload_json JSONB NOT NULL DEFAULT '{}'::jsonb;
            END IF;

            IF EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'app' AND table_name = 'notifications' AND column_name = 'title'
            ) THEN
                UPDATE app.notifications
                SET payload_json = jsonb_strip_nulls(
                    jsonb_build_object(
                        'title', title,
                        'entity_id', entity_id
                    )
                )
                WHERE payload_json = '{}'::jsonb;
                ALTER TABLE app.notifications ALTER COLUMN title DROP NOT NULL;
            END IF;
        END $$;

        ALTER TABLE app.notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
        ALTER TABLE app.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
        ALTER TABLE app.notifications DROP CONSTRAINT IF EXISTS ck_notifications_type;
        ALTER TABLE app.notifications
            ADD CONSTRAINT ck_notifications_type CHECK (
                type IN ('follow', 'like', 'comment', 'badge_earned', 'kudos', 'badge', 'squad_invite')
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

        CREATE OR REPLACE FUNCTION app.upsert_device_push_token(
            p_id UUID,
            p_user_id UUID,
            p_expo_push_token VARCHAR(255),
            p_platform VARCHAR(16),
            p_now TIMESTAMPTZ
        ) RETURNS VOID
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = app, pg_catalog
        AS $$
        DECLARE
            v_actor TEXT := NULLIF(current_setting('app.actor_id', true), '');
        BEGIN
            IF v_actor IS NULL OR p_user_id::text <> v_actor THEN
                RAISE EXCEPTION 'push_token_actor_mismatch' USING ERRCODE = '42501';
            END IF;
            INSERT INTO app.device_push_tokens (
                id, user_id, expo_push_token, platform, created_at, updated_at
            )
            VALUES (p_id, p_user_id, p_expo_push_token, p_platform, p_now, p_now)
            ON CONFLICT (expo_push_token) DO UPDATE
                SET user_id = EXCLUDED.user_id,
                    platform = EXCLUDED.platform,
                    updated_at = EXCLUDED.updated_at;
        END;
        $$;

        REVOKE ALL ON FUNCTION app.upsert_device_push_token(
            UUID, UUID, VARCHAR(255), VARCHAR(16), TIMESTAMPTZ
        ) FROM PUBLIC;

        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
                GRANT EXECUTE ON FUNCTION app.upsert_device_push_token(
                    UUID, UUID, VARCHAR(255), VARCHAR(16), TIMESTAMPTZ
                ) TO app_user;
            END IF;
        END $$;

        CREATE OR REPLACE FUNCTION app.insert_system_notification(
            p_id UUID,
            p_user_id UUID,
            p_type VARCHAR(32),
            p_payload_json JSONB,
            p_created_at TIMESTAMPTZ
        ) RETURNS VOID
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = app, pg_catalog
        AS $$
        DECLARE
            v_actor TEXT := NULLIF(current_setting('app.actor_id', true), '');
        BEGIN
            IF p_type <> 'badge_earned' THEN
                RAISE EXCEPTION 'invalid_system_notification_type' USING ERRCODE = '42501';
            END IF;
            IF v_actor IS NULL OR p_user_id::text <> v_actor THEN
                RAISE EXCEPTION 'notification_actor_mismatch' USING ERRCODE = '42501';
            END IF;
            INSERT INTO app.notifications (
                id, user_id, type, actor_id, payload_json, read_at, created_at
            )
            VALUES (
                p_id,
                p_user_id,
                'badge_earned',
                NULL,
                COALESCE(p_payload_json, '{}'::jsonb),
                NULL,
                p_created_at
            );
        END;
        $$;

        REVOKE ALL ON FUNCTION app.insert_system_notification(
            UUID, UUID, VARCHAR(32), JSONB, TIMESTAMPTZ
        ) FROM PUBLIC;

        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
                GRANT EXECUTE ON FUNCTION app.insert_system_notification(
                    UUID, UUID, VARCHAR(32), JSONB, TIMESTAMPTZ
                ) TO app_user;
            END IF;
        END $$;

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
                actor_id IS NOT NULL AND actor_id::text = app.current_actor_id()
            );
        """
    )


def downgrade() -> None:
    op.execute(
        "DROP FUNCTION IF EXISTS app.insert_system_notification("
        "UUID, UUID, VARCHAR(32), JSONB, TIMESTAMPTZ)"
    )
    op.execute(
        "DROP FUNCTION IF EXISTS app.upsert_device_push_token("
        "UUID, UUID, VARCHAR(255), VARCHAR(16), TIMESTAMPTZ)"
    )
    op.execute("DROP POLICY IF EXISTS notifications_actor_insert ON app.notifications")
    op.execute("DROP POLICY IF EXISTS notifications_actor_update ON app.notifications")
    op.execute("DROP POLICY IF EXISTS notifications_actor_select ON app.notifications")
    op.execute("DROP POLICY IF EXISTS device_push_tokens_actor_rw ON app.device_push_tokens")
    op.execute("DROP INDEX IF EXISTS app.idx_notifications_user_created")
    op.execute("DROP INDEX IF EXISTS app.idx_device_push_tokens_user_id")
    op.execute("DROP TABLE IF EXISTS app.notifications")
    op.execute("DROP TABLE IF EXISTS app.device_push_tokens")
