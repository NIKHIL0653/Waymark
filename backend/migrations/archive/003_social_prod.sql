-- Waymark production social-network schema extension (PostgreSQL 16 + PostGIS)
-- Safe to run on top of 001_init_schema.sql (Supabase Free Tier or Cloud SQL).

ALTER TABLE app.users_profile
    ADD COLUMN IF NOT EXISTS birth_year SMALLINT CHECK (birth_year BETWEEN 1920 AND 2020),
    ADD COLUMN IF NOT EXISTS activity_interests TEXT[] NOT NULL DEFAULT '{}';

ALTER TABLE app.auth_accounts
    ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS app.auth_identities (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
    provider VARCHAR(16) NOT NULL CHECK (provider IN ('google', 'apple', 'email')),
    provider_sub TEXT NOT NULL,
    email CITEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (provider, provider_sub)
);

CREATE TABLE IF NOT EXISTS app.refresh_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
    device_label VARCHAR(80),
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS app.email_otps (
    email CITEXT NOT NULL,
    purpose VARCHAR(20) NOT NULL CHECK (purpose IN ('verify_email', 'login', 'reset_password')),
    code_hash TEXT NOT NULL,
    attempts SMALLINT NOT NULL DEFAULT 0,
    consumed BOOLEAN NOT NULL DEFAULT FALSE,
    expires_at TIMESTAMPTZ NOT NULL,
    last_sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (email, purpose)
);

CREATE TABLE IF NOT EXISTS app.follows (
    follower_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
    followee_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (follower_id, followee_id),
    CHECK (follower_id <> followee_id)
);
CREATE INDEX IF NOT EXISTS idx_follows_followee ON app.follows (followee_id);

CREATE TABLE IF NOT EXISTS app.comments (
    id UUID PRIMARY KEY,
    post_id UUID NOT NULL REFERENCES app.pulse_posts(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
    body VARCHAR(400) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_comments_post ON app.comments (post_id, created_at ASC);

CREATE TABLE IF NOT EXISTS app.notifications (
    id UUID PRIMARY KEY,
    recipient_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
    actor_id UUID REFERENCES app.users_profile(id) ON DELETE SET NULL,
    kind VARCHAR(24) NOT NULL CHECK (kind IN ('kudos', 'comment', 'follow', 'badge', 'squad_invite')),
    entity_id TEXT,
    title VARCHAR(120) NOT NULL,
    read_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_notifications_inbox ON app.notifications (recipient_id, created_at DESC);

CREATE TABLE IF NOT EXISTS app.push_tokens (
    token TEXT PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
    platform VARCHAR(16) NOT NULL CHECK (platform IN ('ios', 'android', 'web')),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS app.blocks (
    blocker_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
    blocked_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (blocker_id, blocked_id)
);

CREATE TABLE IF NOT EXISTS app.reports (
    id UUID PRIMARY KEY,
    reporter_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
    target_kind VARCHAR(16) NOT NULL CHECK (target_kind IN ('post', 'comment', 'user')),
    target_id TEXT NOT NULL,
    reason VARCHAR(40) NOT NULL,
    details VARCHAR(300) NOT NULL DEFAULT '',
    status VARCHAR(16) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'actioned', 'dismissed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS app.route_recordings (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
    check_in_id UUID REFERENCES app.check_ins(id) ON DELETE SET NULL,
    distance_meters INTEGER NOT NULL CHECK (distance_meters >= 0),
    duration_seconds INTEGER NOT NULL CHECK (duration_seconds >= 0),
    waypoint_count INTEGER NOT NULL DEFAULT 0,
    track_geojson JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pulse_created_id ON app.pulse_posts (created_at DESC, id DESC);

-- Schema drift alignment for existing 001 databases
ALTER TABLE app.pulse_posts
    ADD COLUMN IF NOT EXISTS image_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS route_points JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS comments_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS visibility VARCHAR(24) NOT NULL DEFAULT 'public_buffered';

ALTER TABLE app.spots
    DROP CONSTRAINT IF EXISTS spots_radius_meters_check;
ALTER TABLE app.spots
    ADD CONSTRAINT spots_radius_meters_check CHECK (radius_meters BETWEEN 10 AND 250);

-- Transactional state snapshot table for zero-data-loss Cloud Run restarts
CREATE TABLE IF NOT EXISTS app.kv_snapshot (
    collection VARCHAR(64) PRIMARY KEY,
    payload JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
