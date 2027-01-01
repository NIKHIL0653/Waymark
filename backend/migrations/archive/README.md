# Archived Legacy Raw SQL Migrations

Alembic (`backend/alembic/versions/`) is the **single source of truth (SSOT)** for Waymark's database schema.

These legacy raw SQL files (`001_init_schema.sql` through `004_rls_and_app_user.sql`, plus `004_rls_and_app_user.down.sql`) are retained here solely for historical reference and as the idempotent bootstrap baseline invoked by `backend/alembic/versions/0001_m1_quests_badges.py` when running `alembic upgrade head` against a completely fresh PostGIS database where `app.users_profile` does not yet exist.

**Do NOT add new SQL files here.** All new schema changes must be authored as Alembic revisions under `backend/alembic/versions/` with a working `downgrade()`.

To migrate any database (fresh or existing):

```bash
cd backend
uv run alembic upgrade head
```
