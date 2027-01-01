-- Waymark Phase 2 Hardening: PostgreSQL Row-Level Security (RLS) & Least-Privilege App Role
-- Run after 001_init_schema.sql, 002_seed_catalog.sql, and 003_social_prod.sql.
-- Safe to run multiple times (idempotent).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user NOLOGIN NOBYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA app TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA app TO app_user;

-- Revoke least-privilege app_user access from auth/secret/snapshot tables
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'kv_snapshot',
    'auth_accounts',
    'auth_identities',
    'email_otps',
    'refresh_tokens',
    'audit_logs'
  ] LOOP
    IF to_regclass('app.' || tbl) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON TABLE app.%I FROM app_user', tbl);
    END IF;
  END LOOP;
END
$$;

-- Restrict catalog/security tables to SELECT-only for app_user (no INSERT/UPDATE/DELETE).
-- app.check_in_nonces is also revoked from writes because the current runtime tracks
-- nonces in-memory (persisted via kv_snapshot) and never writes to app.check_in_nonces directly.
-- Re-grant INSERT/UPDATE/DELETE on app.check_in_nonces only when M1/M2 moves nonces to Postgres.
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'quests',
    'spots',
    'badges',
    'exclusion_zones',
    'check_in_nonces'
  ] LOOP
    IF to_regclass('app.' || tbl) IS NOT NULL THEN
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON TABLE app.%I FROM app_user', tbl);
      EXECUTE format('GRANT SELECT ON TABLE app.%I TO app_user', tbl);
    END IF;
  END LOOP;
END
$$;

-- Enable RLS on user-owned tables (defense-in-depth behind API auth checks)
ALTER TABLE IF EXISTS app.users_profile ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.check_ins ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.user_badges ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.gallery_snaps ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.pulse_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.push_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.route_recordings ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.mystery_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.nominations ENABLE ROW LEVEL SECURITY;

-- Compatibility helper: works on both vanilla Postgres (app.user_id) and Supabase (request.jwt.claim.sub)
CREATE OR REPLACE FUNCTION app.current_actor_id()
RETURNS TEXT
LANGUAGE SQL
STABLE
AS $$
  SELECT COALESCE(
    NULLIF(current_setting('app.user_id', true), ''),
    NULLIF(current_setting('request.jwt.claim.sub', true), '')
  );
$$;

-- Users can read active profiles and only modify their own row
DROP POLICY IF EXISTS users_profile_select ON app.users_profile;
CREATE POLICY users_profile_select ON app.users_profile
  FOR SELECT USING (deleted_at IS NULL);

DROP POLICY IF EXISTS users_profile_modify_own ON app.users_profile;
CREATE POLICY users_profile_modify_own ON app.users_profile
  FOR ALL USING (id::text = app.current_actor_id())
  WITH CHECK (id::text = app.current_actor_id());

-- Check-ins (contain exact GPS) are STRICTLY owner-only
DROP POLICY IF EXISTS check_ins_owner_only ON app.check_ins;
CREATE POLICY check_ins_owner_only ON app.check_ins
  FOR ALL USING (user_id::text = app.current_actor_id())
  WITH CHECK (user_id::text = app.current_actor_id());

-- Badges: owner inserts, authenticated reads
DROP POLICY IF EXISTS user_badges_select ON app.user_badges;
CREATE POLICY user_badges_select ON app.user_badges
  FOR SELECT USING (true);

DROP POLICY IF EXISTS user_badges_insert_own ON app.user_badges;
CREATE POLICY user_badges_insert_own ON app.user_badges
  FOR INSERT WITH CHECK (user_id::text = app.current_actor_id());

-- Gallery snaps: owner manages
DROP POLICY IF EXISTS gallery_snaps_owner ON app.gallery_snaps;
CREATE POLICY gallery_snaps_owner ON app.gallery_snaps
  FOR ALL USING (user_id::text = app.current_actor_id())
  WITH CHECK (user_id::text = app.current_actor_id());

-- Pulse posts: public/buffered visible to all; private visible only to owner
DROP POLICY IF EXISTS pulse_posts_select ON app.pulse_posts;
CREATE POLICY pulse_posts_select ON app.pulse_posts
  FOR SELECT USING (
    visibility <> 'private' OR user_id::text = app.current_actor_id()
  );

DROP POLICY IF EXISTS pulse_posts_modify_own ON app.pulse_posts;
CREATE POLICY pulse_posts_modify_own ON app.pulse_posts
  FOR ALL USING (user_id::text = app.current_actor_id())
  WITH CHECK (user_id::text = app.current_actor_id());

-- Social & user-data tables (idempotent guards)
DO $$
BEGIN
  IF to_regclass('app.follows') IS NOT NULL THEN
    DROP POLICY IF EXISTS follows_select ON app.follows;
    CREATE POLICY follows_select ON app.follows FOR SELECT USING (true);
    DROP POLICY IF EXISTS follows_modify_own ON app.follows;
    CREATE POLICY follows_modify_own ON app.follows
      FOR ALL USING (follower_id::text = app.current_actor_id())
      WITH CHECK (follower_id::text = app.current_actor_id());
  END IF;

  IF to_regclass('app.comments') IS NOT NULL THEN
    DROP POLICY IF EXISTS comments_select ON app.comments;
    CREATE POLICY comments_select ON app.comments
      FOR SELECT USING (deleted_at IS NULL);
    DROP POLICY IF EXISTS comments_modify_own ON app.comments;
    CREATE POLICY comments_modify_own ON app.comments
      FOR ALL USING (user_id::text = app.current_actor_id())
      WITH CHECK (user_id::text = app.current_actor_id());
  END IF;

  IF to_regclass('app.notifications') IS NOT NULL THEN
    DROP POLICY IF EXISTS notifications_owner_only ON app.notifications;
    CREATE POLICY notifications_owner_only ON app.notifications
      FOR ALL USING (recipient_id::text = app.current_actor_id())
      WITH CHECK (recipient_id::text = app.current_actor_id());
  END IF;

  IF to_regclass('app.push_tokens') IS NOT NULL THEN
    DROP POLICY IF EXISTS push_tokens_owner_only ON app.push_tokens;
    CREATE POLICY push_tokens_owner_only ON app.push_tokens
      FOR ALL USING (user_id::text = app.current_actor_id())
      WITH CHECK (user_id::text = app.current_actor_id());
  END IF;

  IF to_regclass('app.blocks') IS NOT NULL THEN
    DROP POLICY IF EXISTS blocks_owner_only ON app.blocks;
    CREATE POLICY blocks_owner_only ON app.blocks
      FOR ALL USING (blocker_id::text = app.current_actor_id())
      WITH CHECK (blocker_id::text = app.current_actor_id());
  END IF;

  IF to_regclass('app.reports') IS NOT NULL THEN
    DROP POLICY IF EXISTS reports_owner_only ON app.reports;
    CREATE POLICY reports_owner_only ON app.reports
      FOR ALL USING (reporter_id::text = app.current_actor_id())
      WITH CHECK (reporter_id::text = app.current_actor_id());
  END IF;

  IF to_regclass('app.route_recordings') IS NOT NULL THEN
    DROP POLICY IF EXISTS route_recordings_owner_only ON app.route_recordings;
    CREATE POLICY route_recordings_owner_only ON app.route_recordings
      FOR ALL USING (user_id::text = app.current_actor_id())
      WITH CHECK (user_id::text = app.current_actor_id());
  END IF;

  IF to_regclass('app.mystery_state') IS NOT NULL THEN
    DROP POLICY IF EXISTS mystery_state_owner_only ON app.mystery_state;
    CREATE POLICY mystery_state_owner_only ON app.mystery_state
      FOR ALL USING (user_id::text = app.current_actor_id())
      WITH CHECK (user_id::text = app.current_actor_id());
  END IF;

  IF to_regclass('app.nominations') IS NOT NULL THEN
    DROP POLICY IF EXISTS nominations_owner_only ON app.nominations;
    CREATE POLICY nominations_owner_only ON app.nominations
      FOR ALL USING (user_id::text = app.current_actor_id())
      WITH CHECK (user_id::text = app.current_actor_id());
  END IF;
END
$$;
