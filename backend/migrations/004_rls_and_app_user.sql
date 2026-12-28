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

-- Enable RLS on user-owned tables (defense-in-depth behind API auth checks)
ALTER TABLE IF EXISTS app.users_profile ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.check_ins ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.user_badges ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.gallery_snaps ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.pulse_posts ENABLE ROW LEVEL SECURITY;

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
