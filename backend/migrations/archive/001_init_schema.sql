-- Waymark baseline schema for Google Cloud SQL (PostgreSQL 16 + PostGIS)
-- Keeps all tables inside private schema `app` (never exposed directly to clients).

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS citext;

CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE IF NOT EXISTS app.users_profile (
    id UUID PRIMARY KEY,
    handle CITEXT UNIQUE,
    display_name VARCHAR(40) NOT NULL,
    avatar_preset_id VARCHAR(40) NOT NULL DEFAULT 'pine_compass',
    avatar_object_key TEXT,
    bio VARCHAR(160) NOT NULL DEFAULT '',
    macro_region VARCHAR(80) NOT NULL DEFAULT 'Global / Traveling',
    terrain_pref VARCHAR(20) NOT NULL DEFAULT 'both' CHECK (terrain_pref IN ('expedition', 'city', 'both')),
    pulse_visibility VARCHAR(24) NOT NULL DEFAULT 'public_buffered' CHECK (pulse_visibility IN ('public_buffered', 'friends_only', 'private')),
    total_points INTEGER NOT NULL DEFAULT 0 CHECK (total_points >= 0),
    explorer_level INTEGER NOT NULL DEFAULT 1 CHECK (explorer_level >= 1),
    current_streak_weeks INTEGER NOT NULL DEFAULT 0 CHECK (current_streak_weeks >= 0),
    onboarding_completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS app.auth_accounts (
    user_id UUID PRIMARY KEY REFERENCES app.users_profile(id) ON DELETE CASCADE,
    email CITEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS app.badges (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(80) NOT NULL,
    subtitle TEXT NOT NULL DEFAULT '',
    icon VARCHAR(40) NOT NULL,
    rarity VARCHAR(20) NOT NULL CHECK (rarity IN ('common', 'rare', 'summit', 'seasonal')),
    accent_color VARCHAR(16) NOT NULL,
    track VARCHAR(24) NOT NULL CHECK (track IN ('expedition', 'city_micro', 'seasonal', 'anywhere'))
);

CREATE TABLE IF NOT EXISTS app.quests (
    id VARCHAR(64) PRIMARY KEY,
    title VARCHAR(100) NOT NULL,
    subtitle TEXT NOT NULL DEFAULT '',
    region VARCHAR(80) NOT NULL,
    track VARCHAR(24) NOT NULL CHECK (track IN ('expedition', 'city_micro', 'seasonal', 'anywhere')),
    difficulty VARCHAR(20) NOT NULL CHECK (difficulty IN ('Easy', 'Moderate', 'Challenging')),
    estimated_time VARCHAR(40) NOT NULL,
    accent_color VARCHAR(16) NOT NULL,
    badge_id VARCHAR(64) NOT NULL REFERENCES app.badges(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS app.spots (
    id VARCHAR(64) PRIMARY KEY,
    quest_id VARCHAR(64) NOT NULL REFERENCES app.quests(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    region VARCHAR(80) NOT NULL,
    location GEOGRAPHY(POINT, 4326) NOT NULL,
    radius_meters INTEGER NOT NULL CHECK (radius_meters BETWEEN 10 AND 250),
    elevation_meters INTEGER NOT NULL DEFAULT 0,
    points INTEGER NOT NULL DEFAULT 50 CHECK (points > 0),
    access_type VARCHAR(32) NOT NULL DEFAULT 'Public Outdoor',
    recommended_hours VARCHAR(60) NOT NULL DEFAULT 'Daylight Only',
    safety_note TEXT NOT NULL DEFAULT '',
    badge_id VARCHAR(64) NOT NULL REFERENCES app.badges(id),
    safety_status VARCHAR(24) NOT NULL DEFAULT 'verified' CHECK (safety_status IN ('verified', 'quarantined'))
);

CREATE INDEX IF NOT EXISTS idx_spots_location ON app.spots USING GIST (location);

CREATE TABLE IF NOT EXISTS app.exclusion_zones (
    id UUID PRIMARY KEY,
    label VARCHAR(120) NOT NULL,
    zone_type VARCHAR(40) NOT NULL,
    geom GEOGRAPHY(POLYGON, 4326) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_exclusion_zones_geom ON app.exclusion_zones USING GIST (geom);

CREATE TABLE IF NOT EXISTS app.check_in_nonces (
    nonce VARCHAR(128) PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
    quest_id VARCHAR(64) NOT NULL REFERENCES app.quests(id),
    spot_id VARCHAR(64) NOT NULL REFERENCES app.spots(id),
    expires_at TIMESTAMPTZ NOT NULL,
    used BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_nonces_expires_at ON app.check_in_nonces (expires_at);

CREATE TABLE IF NOT EXISTS app.check_ins (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
    quest_id VARCHAR(64) NOT NULL REFERENCES app.quests(id),
    spot_id VARCHAR(64) NOT NULL REFERENCES app.spots(id),
    location GEOGRAPHY(POINT, 4326) NOT NULL,
    accuracy_meters DOUBLE PRECISION NOT NULL,
    altitude_raw DOUBLE PRECISION,
    points_awarded INTEGER NOT NULL,
    snap_bonus_points INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, spot_id)
);

CREATE INDEX IF NOT EXISTS idx_check_ins_user_id ON app.check_ins (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS app.user_badges (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
    badge_id VARCHAR(64) NOT NULL REFERENCES app.badges(id),
    quest_id VARCHAR(64) NOT NULL REFERENCES app.quests(id),
    spot_id VARCHAR(64) NOT NULL REFERENCES app.spots(id),
    earned_at_bucket VARCHAR(32) NOT NULL,
    points_awarded INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, badge_id)
);

CREATE TABLE IF NOT EXISTS app.gallery_snaps (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
    quest_id VARCHAR(64) NOT NULL REFERENCES app.quests(id),
    quest_title VARCHAR(100) NOT NULL DEFAULT '',
    spot_id VARCHAR(64) NOT NULL REFERENCES app.spots(id),
    spot_name VARCHAR(120) NOT NULL DEFAULT '',
    badge_icon VARCHAR(40) NOT NULL DEFAULT 'compass',
    badge_name VARCHAR(80) NOT NULL DEFAULT '',
    object_key TEXT NOT NULL,
    exif_stripped BOOLEAN NOT NULL DEFAULT TRUE,
    captured_at_bucket VARCHAR(32) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_gallery_snaps_user_id ON app.gallery_snaps (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS app.pulse_posts (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
    author_handle VARCHAR(24) NOT NULL,
    author_name VARCHAR(40) NOT NULL,
    author_avatar_preset VARCHAR(40) NOT NULL DEFAULT 'pine_compass',
    quest_id VARCHAR(64) NOT NULL REFERENCES app.quests(id),
    quest_title VARCHAR(100) NOT NULL DEFAULT '',
    spot_name VARCHAR(120) NOT NULL,
    region VARCHAR(80) NOT NULL,
    badge_icon VARCHAR(40) NOT NULL DEFAULT 'compass',
    badge_name VARCHAR(80) NOT NULL,
    points_awarded INTEGER NOT NULL,
    elevation_label VARCHAR(24) NOT NULL,
    quest_progress VARCHAR(40) NOT NULL,
    caption VARCHAR(200) NOT NULL DEFAULT '',
    image_object_key TEXT,
    image_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
    route_points JSONB NOT NULL DEFAULT '[]'::jsonb,
    comments_count INTEGER NOT NULL DEFAULT 0 CHECK (comments_count >= 0),
    visibility VARCHAR(24) NOT NULL DEFAULT 'public_buffered' CHECK (visibility IN ('public_buffered', 'friends_only', 'private')),
    feed_scope VARCHAR(20) NOT NULL DEFAULT 'global' CHECK (feed_scope IN ('global', 'following', 'near_you')),
    kudos_count INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pulse_posts_created_at ON app.pulse_posts (created_at DESC);

CREATE TABLE IF NOT EXISTS app.pulse_kudos (
    user_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
    post_id UUID NOT NULL REFERENCES app.pulse_posts(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, post_id)
);

CREATE TABLE IF NOT EXISTS app.quest_bookmarks (
    user_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
    quest_id VARCHAR(64) NOT NULL REFERENCES app.quests(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, quest_id)
);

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

CREATE TABLE IF NOT EXISTS app.activities (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
    kind VARCHAR(24) NOT NULL CHECK (kind IN ('check_in', 'badge', 'quest_complete', 'profile', 'streak')),
    title VARCHAR(120) NOT NULL,
    subtitle VARCHAR(200) NOT NULL DEFAULT '',
    points_delta INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_activities_user_created ON app.activities (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS app.mystery_state (
    user_id UUID PRIMARY KEY REFERENCES app.users_profile(id) ON DELETE CASCADE,
    pair_id VARCHAR(32) NOT NULL,
    stage INTEGER NOT NULL DEFAULT 1 CHECK (stage BETWEEN 0 AND 5),
    reveal_percent INTEGER NOT NULL DEFAULT 20 CHECK (reveal_percent BETWEEN 0 AND 100),
    buddy_alias VARCHAR(60) NOT NULL,
    macro_region VARCHAR(80) NOT NULL,
    timezone_band VARCHAR(24) NOT NULL,
    terrain_vibe VARCHAR(120) NOT NULL,
    whisper TEXT NOT NULL DEFAULT '',
    note_tokens INTEGER NOT NULL DEFAULT 1 CHECK (note_tokens >= 0),
    voice_tokens INTEGER NOT NULL DEFAULT 0 CHECK (voice_tokens >= 0),
    notes JSONB NOT NULL DEFAULT '[]'::jsonb,
    mutual_revealed BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS app.nominations (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES app.users_profile(id) ON DELETE CASCADE,
    name VARCHAR(60) NOT NULL,
    region VARCHAR(80) NOT NULL,
    access_type VARCHAR(32) NOT NULL,
    recommended_hours VARCHAR(40) NOT NULL,
    rationale VARCHAR(240) NOT NULL DEFAULT '',
    status VARCHAR(24) NOT NULL CHECK (status IN ('pending_review', 'rejected_safety', 'approved')),
    safety_reason TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS app.traveling_relics (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(80) NOT NULL,
    origin_region VARCHAR(80) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    icon VARCHAR(40) NOT NULL DEFAULT 'compass',
    current_region VARCHAR(80) NOT NULL,
    stamps JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE TABLE IF NOT EXISTS app.league_members (
    handle CITEXT PRIMARY KEY,
    display_name VARCHAR(40) NOT NULL,
    region VARCHAR(80) NOT NULL,
    points INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0)
);

CREATE TABLE IF NOT EXISTS app.audit_logs (
    id UUID PRIMARY KEY,
    actor_user_id_hash VARCHAR(32) NOT NULL,
    action VARCHAR(64) NOT NULL,
    request_id VARCHAR(64) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
