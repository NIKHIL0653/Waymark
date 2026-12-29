# AGENTS.md — Waymark Engineering Rules

Enforceable rules for all coding agents working in this repository.

**Stack:** Expo React Native + TypeScript (`mobile/`) · FastAPI + Python 3.12 + `uv` (`backend/`) · PostgreSQL/PostGIS · Supabase (Auth & presigned uploads only).

---

## 1. Architecture Boundaries
- **FastAPI owns the domain.** FastAPI is the ONLY layer allowed to read/write domain tables, evaluate quests, award badges, or return public user/trip data. Mobile may ONLY use the Supabase SDK for Auth (and direct presigned uploads).
- **Privacy gate is mandatory.** Never bypass `PrivacySanitizer` on any public-facing or anonymous response.
- **No blocking CPU work on the event loop.** Never run CPU-bound work (image resizing, EXIF stripping, heavy geometry) synchronously inside `async def` FastAPI routes. Offload to a thread pool / worker.

## 2. Zero Silent Fallbacks
- Never catch an API error and silently return mock or demo data. Surface real error states to the caller/UI.
- Demo mode may ONLY activate when `EXPO_PUBLIC_DEMO_MODE === "true"`.

## 3. Data-Driven Only
- Never hardcode quests, waypoints, badges, or coordinates in application code or UI.
- All domain content lives in PostgreSQL and is seeded via idempotent CLI scripts from `data/quests/`.

## 4. API Contract Rule
- Backend Pydantic schemas are the single source of truth.
- Any Pydantic schema change MUST regenerate mobile OpenAPI TypeScript types before finishing.

## 5. UI/UX Standards (Strava-Style Light Mode)
- No hardcoded hex colors, magic spacing numbers, raw `Text` styling, or unstyled loading/error states inside screens. Build strictly from `mobile/src/theme/` (e.g., `tokens.ts`) and `mobile/src/components/ui/`.
- Preserve existing working layouts instead of wiping them:
  - Floating bottom navigation bar (`FloatingTabBar.tsx`)
  - 4 profile sub-tabs (`Progress`, `Activities`, `Gallery`, `More`)
  - Weekly streak dots
  - 12-week activity chart
  - `Export my data` and `Delete account` controls

## 6. Pixlpin MCP Budget
- NEVER call the `pixlpin` MCP tool unless the user explicitly writes `"Use Pixlpin MCP"` in the prompt. Never call it during backend-only tasks or code reviews.
- When authorized, make strictly **1 search call per prompt** using a specific query, and immediately save visual takeaways to `docs/design-refs/<screen>.md` so future sessions reuse it.

## 7. Mandatory Workflow & Verification
- For non-trivial tasks, output a **numbered plan listing exact files to touch** and wait for `"proceed"` before editing.
- Keep diffs minimal and scoped strictly to the task.
- Before finishing, run and paste the output of:
  ```bash
  cd backend && uv run ruff check . && uv run --extra dev mypy app && uv run pytest -v
  cd mobile && npx tsc --noEmit
  ```
- Whenever a task modifies migrations, SQLAlchemy models, or PostGIS queries, run pytest with `DATABASE_URL` set to a local/test PostGIS instance using the same extras as CI (`uv run --extra dev --extra gcp pytest -v`) and explicitly report if `test_postgres_integration.py` was skipped instead of passed.
- Update `CHANGELOG.md` under `[Unreleased]` for user-facing changes.

## 8. Anti-Loop Rules & Locked Live Infra Contract
1. **Verify locally with one command before finishing:** run `powershell -ExecutionPolicy Bypass -File scripts/verify_local.ps1` (runs `ruff`, `mypy`, `pytest` with skipped PostGIS count, OpenAPI parity check, `tsc --noEmit`, regression tests, web export, and native-leak scan).
2. **Use read-only prod diagnostics first:** run `powershell -ExecutionPolicy Bypass -File scripts/check_prod.ps1` when triaging live Cloud Run incidents (never prints secret values).
3. **Never loop on terminal 4xx:** client retry loops must halt on non-retryable `400`, `404`, `422`, and `insufficient_trip_points`.
4. **Full route parity:** `feed_polyline` and `detail_polyline` carry the exact recorded path across Feed, Profile → Activities, Stories Viewer, Trip Detail, and Share Studio.
5. **Respect Pixlpin budget:** reuse saved `docs/design-refs/*.md` files before requesting any new MCP lookup.
6. **Protect live deploy config:** never remove Secret Manager bindings or non-secret fallbacks in `.github/workflows/deploy.yml`, and never commit `.env` files or secrets.

**Locked Live Infra Contract:**
- API runtime: **Google Cloud Run** (`waymark-api`), configured with **`ENV`** (never `ENVIRONMENT`).
- Database: **Supabase PostgreSQL Pooler** (`DATABASE_URL` stored in Secret Manager).
- Secrets: **Google Secret Manager**.
- Media storage: **Private GCS bucket** (`GCS_BUCKET_NAME`, signed V4 URLs via IAM `SignBlob` with `cloud-platform` scope).
- Web frontend: **GitHub Pages** (`https://nikhil0653.github.io`).
