# Backend Modularization & Content Extensibility Guide

This guide captures the **Layer 5** architecture blueprint for keeping Waymark's FastAPI modular monolith clean, testable, and easy to expand—without breaking `PrivacySanitizer`, bidirectional blocks, or OpenAPI parity.

## 1. Adding Quests & Badges (Zero Code Changes)

All quests, waypoints, and badges are **data-driven** and stored in PostgreSQL:

1. Edit or add a pack under `data/quests/` (see `launch_pack.json` and `sample_pack.json`).
2. Run the idempotent CLI seeder:
   ```bash
   cd backend
   uv run python -m app.cli.seed_quests
   ```
3. To backfill static route map snapshots for existing trips:
   ```bash
   uv run python -m app.cli.backfill_map_snapshots
   ```

> **Rule:** Never hardcode quests, waypoints, badges, or coordinates in application code or UI. Badge tier always resolves from canonical backend `badge.tier`.

## 2. God-File Split Blueprint (Preserving Public Imports)

Split only inside cohesive boundaries while re-exporting public classes/functions so existing callers and tests never break:

| Current file | Lines | Target modules |
|---|---:|---|
| `backend/app/domain/trip_service.py` | 2,993 | `trips/lifecycle.py` (create/patch/complete), `trips/feed.py` (discover/mine/stories), `trips/analytics.py` (12-week buckets & streaks), `trips/media_links.py` (attachments & map snapshots) |
| `backend/app/domain/services.py` | 2,525 | `services/auth_service.py`, `services/profile_service.py`, `services/quest_service.py`, `services/checkin_service.py` |
| `backend/app/api/v1/routes.py` | 953 | `api/v1/routers/{auth,profile,quests,trips,social,meta}.py` mounted onto the single `/v1` `APIRouter` |

### Non-Negotiable Invariants
- Every public/anonymous response MUST pass through `PrivacySanitizer` (`backend/app/domain/privacy.py`).
- Every feed, search, story strip, comment list, and follow/profile query MUST enforce **symmetric (bidirectional) blocks**.
- All schema changes MUST go through Alembic migrations under `backend/alembic/versions/` with a working `downgrade()`.

## 3. Next Backend Endpoint: Public User Stats

Currently `GET /v1/me/stats` serves the authenticated user's **Progress** tab (12-week trend chart + monthly/weekly streak matrix). To populate identical real analytics on searched users' profiles (`ExplorerProfileModal`):

1. Add `GET /v1/users/{user_id_or_handle}/stats?tz=UTC` reusing `TripService.get_user_analytics(...)`.
2. Enforce symmetric blocks and return only public/follower-visible trip aggregates (zero exact GPS or timestamps).
3. Regenerate `mobile/src/types/api.generated.ts` in the same commit to pass CI OpenAPI parity.
