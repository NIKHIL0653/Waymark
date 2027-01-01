"""M7.6: Complete relational schema for users, auth, media, check-ins, bookmarks, parties, activities, audit logs.

Revision ID: 0011_m76_relational_unification
Revises: 0010_trip_map_snapshot
Create Date: 2027-01-01
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0011_m76_relational_unification"
down_revision: str | None = "0010_trip_map_snapshot"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS citext;")
    op.execute("CREATE EXTENSION IF NOT EXISTS postgis;")
    op.execute("CREATE SCHEMA IF NOT EXISTS app;")

    # Reconcile app.users_profile with all v1.0 columns (idempotent for fresh and legacy DBs).
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS app.users_profile (
            id UUID PRIMARY KEY,
            handle CITEXT UNIQUE,
            display_name VARCHAR(40) NOT NULL DEFAULT 'Explorer',
            avatar_preset_id VARCHAR(40) NOT NULL DEFAULT 'pine_compass',
            avatar_object_key TEXT,
            bio VARCHAR(160) NOT NULL DEFAULT '',
            macro_region VARCHAR(80) NOT NULL DEFAULT 'Global / Traveling',
            home_lat DOUBLE PRECISION,
            home_lng DOUBLE PRECISION,
            terrain_pref VARCHAR(20) NOT NULL DEFAULT 'both',
            birth_year SMALLINT,
            activity_interests TEXT[] NOT NULL DEFAULT '{}',
            pulse_visibility VARCHAR(24) NOT NULL DEFAULT 'public_buffered',
            total_points INTEGER NOT NULL DEFAULT 0,
            explorer_level INTEGER NOT NULL DEFAULT 1,
            xp INTEGER NOT NULL DEFAULT 0,
            level INTEGER NOT NULL DEFAULT 1,
            country_code CHAR(2),
            current_streak_weeks INTEGER NOT NULL DEFAULT 0,
            onboarding_completed_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            deleted_at TIMESTAMPTZ
        );
        """
    )
    op.execute(
        """
        ALTER TABLE app.users_profile
            ADD COLUMN IF NOT EXISTS handle CITEXT,
            ADD COLUMN IF NOT EXISTS avatar_preset_id VARCHAR(40) NOT NULL DEFAULT 'pine_compass',
            ADD COLUMN IF NOT EXISTS avatar_object_key TEXT,
            ADD COLUMN IF NOT EXISTS bio VARCHAR(160) NOT NULL DEFAULT '',
            ADD COLUMN IF NOT EXISTS macro_region VARCHAR(80) NOT NULL DEFAULT 'Global / Traveling',
            ADD COLUMN IF NOT EXISTS home_lat DOUBLE PRECISION,
            ADD COLUMN IF NOT EXISTS home_lng DOUBLE PRECISION,
            ADD COLUMN IF NOT EXISTS terrain_pref VARCHAR(20) NOT NULL DEFAULT 'both',
            ADD COLUMN IF NOT EXISTS birth_year SMALLINT,
            ADD COLUMN IF NOT EXISTS activity_interests TEXT[] NOT NULL DEFAULT '{}',
            ADD COLUMN IF NOT EXISTS pulse_visibility VARCHAR(24) NOT NULL DEFAULT 'public_buffered',
            ADD COLUMN IF NOT EXISTS total_points INTEGER NOT NULL DEFAULT 0,
            ADD COLUMN IF NOT EXISTS explorer_level INTEGER NOT NULL DEFAULT 1,
            ADD COLUMN IF NOT EXISTS current_streak_weeks INTEGER NOT NULL DEFAULT 0,
            ADD COLUMN IF NOT EXISTS onboarding_completed_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
        """
    )

    op.execute(
        """
        CREATE TABLE IF NOT EXISTS app.auth_accounts (
            user_id UUID PRIMARY KEY REFERENCES app.users_profile(id) ON DELETE CASCADE,
            email CITEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            email_verified BOOLEAN NOT NULL DEFAULT FALSE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        ALTER TABLE app.auth_accounts
            ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE;
        """
    )

    op.execute(
        """
        CREATE TABLE IF NOT EXISTS app.refresh_tokens (
            token_hash TEXT PRIMARY KEY,
            user_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
            device_label VARCHAR(80) NOT NULL DEFAULT 'app',
            expires_at TIMESTAMPTZ NOT NULL,
            revoked_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_id
            ON app.refresh_tokens (user_id);
        """
    )

    op.execute(
        """
        CREATE TABLE IF NOT EXISTS app.email_otps (
            email CITEXT NOT NULL,
            purpose VARCHAR(20) NOT NULL
                CHECK (purpose IN ('verify_email', 'login', 'reset_password')),
            code_hash TEXT NOT NULL,
            attempts SMALLINT NOT NULL DEFAULT 0,
            consumed BOOLEAN NOT NULL DEFAULT FALSE,
            expires_at TIMESTAMPTZ NOT NULL,
            last_sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (email, purpose)
        );
        """
    )

    op.execute(
        """
        CREATE TABLE IF NOT EXISTS app.media_assets (
            id VARCHAR(128) PRIMARY KEY,
            owner_user_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
            content_type VARCHAR(64) NOT NULL,
            size_bytes INTEGER NOT NULL CHECK (size_bytes >= 1),
            raw_object_key TEXT NOT NULL,
            trip_id UUID NULL REFERENCES app.trips(id) ON DELETE SET NULL,
            spot_id VARCHAR(64) NULL,
            captured_at TIMESTAMPTZ NULL,
            status VARCHAR(32) NOT NULL DEFAULT 'pending_upload'
                CHECK (status IN ('pending_upload', 'processing', 'ready', 'failed')),
            variants_json JSONB NOT NULL DEFAULT '{}'::jsonb,
            exif_stripped_at TIMESTAMPTZ NULL,
            error_code VARCHAR(64) NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_media_assets_owner_created
            ON app.media_assets (owner_user_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_media_assets_trip_id
            ON app.media_assets (trip_id);
        """
    )

    op.execute(
        """
        CREATE TABLE IF NOT EXISTS app.gallery_snaps (
            id UUID PRIMARY KEY,
            user_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
            quest_id VARCHAR(64) NOT NULL REFERENCES app.quests(id),
            quest_title VARCHAR(100) NOT NULL DEFAULT '',
            spot_id VARCHAR(64) NOT NULL,
            spot_name VARCHAR(120) NOT NULL DEFAULT '',
            badge_icon VARCHAR(40) NOT NULL DEFAULT 'compass',
            badge_name VARCHAR(80) NOT NULL DEFAULT '',
            object_key TEXT NOT NULL,
            trip_id UUID NULL REFERENCES app.trips(id) ON DELETE SET NULL,
            exif_stripped BOOLEAN NOT NULL DEFAULT TRUE,
            captured_at_bucket VARCHAR(32) NOT NULL DEFAULT 'Recently',
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        ALTER TABLE app.gallery_snaps
            ADD COLUMN IF NOT EXISTS trip_id UUID NULL REFERENCES app.trips(id) ON DELETE SET NULL;
        CREATE INDEX IF NOT EXISTS idx_gallery_snaps_user_id
            ON app.gallery_snaps (user_id, created_at DESC);
        """
    )

    op.execute(
        """
        CREATE TABLE IF NOT EXISTS app.check_in_nonces (
            nonce VARCHAR(128) PRIMARY KEY,
            user_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
            quest_id VARCHAR(64) NOT NULL REFERENCES app.quests(id),
            spot_id VARCHAR(64) NOT NULL,
            expires_at TIMESTAMPTZ NOT NULL,
            used BOOLEAN NOT NULL DEFAULT FALSE
        );
        CREATE INDEX IF NOT EXISTS idx_nonces_expires_at
            ON app.check_in_nonces (expires_at);
        """
    )

    op.execute(
        """
        CREATE TABLE IF NOT EXISTS app.check_ins (
            id UUID PRIMARY KEY,
            user_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
            quest_id VARCHAR(64) NOT NULL REFERENCES app.quests(id),
            spot_id VARCHAR(64) NOT NULL,
            location GEOGRAPHY(POINT, 4326) NOT NULL,
            accuracy_meters DOUBLE PRECISION NOT NULL,
            altitude_raw DOUBLE PRECISION,
            points_awarded INTEGER NOT NULL,
            snap_bonus_points INTEGER NOT NULL DEFAULT 0,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            UNIQUE (user_id, spot_id)
        );
        CREATE INDEX IF NOT EXISTS idx_check_ins_user_id
            ON app.check_ins (user_id, created_at DESC);
        """
    )

    op.execute(
        """
        CREATE TABLE IF NOT EXISTS app.quest_bookmarks (
            user_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
            quest_id VARCHAR(64) NOT NULL REFERENCES app.quests(id) ON DELETE CASCADE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (user_id, quest_id)
        );
        """
    )

    op.execute(
        """
        CREATE TABLE IF NOT EXISTS app.party_quests (
            id UUID PRIMARY KEY,
            title VARCHAR(50) NOT NULL,
            quest_id VARCHAR(64) NOT NULL REFERENCES app.quests(id),
            region VARCHAR(80) NOT NULL,
            mode VARCHAR(20) NOT NULL CHECK (mode IN ('async_relay', 'together')),
            members JSONB NOT NULL DEFAULT '[]'::jsonb,
            cleared_spots INTEGER NOT NULL DEFAULT 0,
            total_spots INTEGER NOT NULL DEFAULT 0,
            invite_code VARCHAR(32) UNIQUE NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        """
    )

    op.execute(
        """
        CREATE TABLE IF NOT EXISTS app.activities (
            id UUID PRIMARY KEY,
            user_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
            kind VARCHAR(24) NOT NULL
                CHECK (kind IN ('check_in', 'badge', 'quest_complete', 'profile', 'streak')),
            title VARCHAR(120) NOT NULL,
            subtitle VARCHAR(200) NOT NULL DEFAULT '',
            points_delta INTEGER NOT NULL DEFAULT 0,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_activities_user_created
            ON app.activities (user_id, created_at DESC);
        """
    )

    op.execute(
        """
        CREATE TABLE IF NOT EXISTS app.audit_logs (
            id UUID PRIMARY KEY,
            actor_user_id_hash VARCHAR(32) NOT NULL,
            action VARCHAR(64) NOT NULL,
            request_id VARCHAR(64) NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_created
            ON app.audit_logs (actor_user_id_hash, created_at DESC);
        """
    )

    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
                GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
                    app.media_assets,
                    app.gallery_snaps,
                    app.check_in_nonces,
                    app.check_ins,
                    app.quest_bookmarks,
                    app.party_quests,
                    app.activities
                TO app_user;
                GRANT SELECT, INSERT ON TABLE app.audit_logs TO app_user;
            END IF;
        END $$;
        """
    )

    # Enable Row-Level Security on user-owned tables introduced or reconciled in 0011.
    # app.refresh_tokens and app.email_otps are intentionally NOT granted to app_user.
    for tbl in (
        "app.media_assets",
        "app.gallery_snaps",
        "app.check_in_nonces",
        "app.check_ins",
        "app.quest_bookmarks",
        "app.activities",
        "app.refresh_tokens",
        "app.email_otps",
    ):
        op.execute(f"ALTER TABLE {tbl} ENABLE ROW LEVEL SECURITY;")

    op.execute(
        """
        DROP POLICY IF EXISTS media_assets_owner_rw ON app.media_assets;
        CREATE POLICY media_assets_owner_rw ON app.media_assets
            FOR ALL USING (owner_user_id::text = app.current_actor_id())
            WITH CHECK (owner_user_id::text = app.current_actor_id());

        DROP POLICY IF EXISTS gallery_snaps_owner_rw ON app.gallery_snaps;
        CREATE POLICY gallery_snaps_owner_rw ON app.gallery_snaps
            FOR ALL USING (user_id::text = app.current_actor_id())
            WITH CHECK (user_id::text = app.current_actor_id());

        DROP POLICY IF EXISTS check_in_nonces_owner_rw ON app.check_in_nonces;
        CREATE POLICY check_in_nonces_owner_rw ON app.check_in_nonces
            FOR ALL USING (user_id::text = app.current_actor_id())
            WITH CHECK (user_id::text = app.current_actor_id());

        DROP POLICY IF EXISTS check_ins_owner_rw ON app.check_ins;
        CREATE POLICY check_ins_owner_rw ON app.check_ins
            FOR ALL USING (user_id::text = app.current_actor_id())
            WITH CHECK (user_id::text = app.current_actor_id());

        DROP POLICY IF EXISTS quest_bookmarks_owner_rw ON app.quest_bookmarks;
        CREATE POLICY quest_bookmarks_owner_rw ON app.quest_bookmarks
            FOR ALL USING (user_id::text = app.current_actor_id())
            WITH CHECK (user_id::text = app.current_actor_id());

        DROP POLICY IF EXISTS activities_owner_rw ON app.activities;
        CREATE POLICY activities_owner_rw ON app.activities
            FOR ALL USING (user_id::text = app.current_actor_id())
            WITH CHECK (user_id::text = app.current_actor_id());
        """
    )


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS activities_owner_rw ON app.activities;")
    op.execute("DROP POLICY IF EXISTS quest_bookmarks_owner_rw ON app.quest_bookmarks;")
    op.execute("DROP POLICY IF EXISTS check_ins_owner_rw ON app.check_ins;")
    op.execute("DROP POLICY IF EXISTS check_in_nonces_owner_rw ON app.check_in_nonces;")
    op.execute("DROP POLICY IF EXISTS gallery_snaps_owner_rw ON app.gallery_snaps;")
    op.execute("DROP POLICY IF EXISTS media_assets_owner_rw ON app.media_assets;")
    for tbl in (
        "app.gallery_snaps",
        "app.check_in_nonces",
        "app.check_ins",
        "app.quest_bookmarks",
        "app.activities",
        "app.refresh_tokens",
        "app.email_otps",
    ):
        op.execute(f"ALTER TABLE {tbl} DISABLE ROW LEVEL SECURITY;")
    op.execute("DROP INDEX IF EXISTS app.idx_audit_logs_actor_created;")
    op.execute("DROP INDEX IF EXISTS app.idx_media_assets_trip_id;")
    op.execute("DROP INDEX IF EXISTS app.idx_media_assets_owner_created;")
    op.execute("DROP TABLE IF EXISTS app.media_assets;")
    op.execute("DROP INDEX IF EXISTS app.idx_refresh_tokens_user_id;")
    op.execute("ALTER TABLE app.gallery_snaps DROP COLUMN IF EXISTS trip_id;")
    op.execute("ALTER TABLE app.users_profile DROP COLUMN IF EXISTS home_lng;")
    op.execute("ALTER TABLE app.users_profile DROP COLUMN IF EXISTS home_lat;")
    # Note: auth_accounts, refresh_tokens, email_otps, gallery_snaps, check_in_nonces,
    # check_ins, quest_bookmarks, party_quests, activities, and audit_logs are shared
    # with legacy archived SQL migrations 001_init_schema.sql / 003_social_prod.sql, so
    # downgrade intentionally drops only objects owned exclusively by 0011.
