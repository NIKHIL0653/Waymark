-- Rollback companion for 004_rls_and_app_user.sql
-- Drops RLS policies, disables RLS on user-owned tables, removes app.current_actor_id(),
-- and revokes schema/table grants from app_user. Does not drop the role itself in case
-- it is referenced elsewhere. Safe to run multiple times (idempotent).

DROP POLICY IF EXISTS users_profile_select ON app.users_profile;
DROP POLICY IF EXISTS users_profile_modify_own ON app.users_profile;
DROP POLICY IF EXISTS check_ins_owner_only ON app.check_ins;
DROP POLICY IF EXISTS user_badges_select ON app.user_badges;
DROP POLICY IF EXISTS user_badges_insert_own ON app.user_badges;
DROP POLICY IF EXISTS gallery_snaps_owner ON app.gallery_snaps;
DROP POLICY IF EXISTS pulse_posts_select ON app.pulse_posts;
DROP POLICY IF EXISTS pulse_posts_modify_own ON app.pulse_posts;

DO $$
BEGIN
  IF to_regclass('app.follows') IS NOT NULL THEN
    DROP POLICY IF EXISTS follows_select ON app.follows;
    DROP POLICY IF EXISTS follows_modify_own ON app.follows;
  END IF;
  IF to_regclass('app.comments') IS NOT NULL THEN
    DROP POLICY IF EXISTS comments_select ON app.comments;
    DROP POLICY IF EXISTS comments_modify_own ON app.comments;
  END IF;
  IF to_regclass('app.notifications') IS NOT NULL THEN
    DROP POLICY IF EXISTS notifications_owner_only ON app.notifications;
  END IF;
  IF to_regclass('app.push_tokens') IS NOT NULL THEN
    DROP POLICY IF EXISTS push_tokens_owner_only ON app.push_tokens;
  END IF;
  IF to_regclass('app.blocks') IS NOT NULL THEN
    DROP POLICY IF EXISTS blocks_owner_only ON app.blocks;
  END IF;
  IF to_regclass('app.reports') IS NOT NULL THEN
    DROP POLICY IF EXISTS reports_owner_only ON app.reports;
  END IF;
  IF to_regclass('app.route_recordings') IS NOT NULL THEN
    DROP POLICY IF EXISTS route_recordings_owner_only ON app.route_recordings;
  END IF;
  IF to_regclass('app.mystery_state') IS NOT NULL THEN
    DROP POLICY IF EXISTS mystery_state_owner_only ON app.mystery_state;
  END IF;
  IF to_regclass('app.nominations') IS NOT NULL THEN
    DROP POLICY IF EXISTS nominations_owner_only ON app.nominations;
  END IF;
END
$$;

ALTER TABLE IF EXISTS app.users_profile DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.check_ins DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.user_badges DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.gallery_snaps DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.pulse_posts DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.follows DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.comments DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.notifications DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.push_tokens DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.blocks DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.reports DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.route_recordings DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.mystery_state DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS app.nominations DISABLE ROW LEVEL SECURITY;

DROP FUNCTION IF EXISTS app.current_actor_id();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA app FROM app_user;
    REVOKE USAGE ON SCHEMA app FROM app_user;
  END IF;
END
$$;
