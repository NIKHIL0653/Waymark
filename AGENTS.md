# AGENTS.md — Waymark Engineering Rules

Enforceable rules for all coding agents working in this repository. Aligned with **v5.2 Optimal** (`docs/WAYMARK_MASTER_PLAN_V5_2.md`).

**Stack:** Expo React Native + TypeScript (`mobile/`) · FastAPI + Python 3.12 + `uv` (`backend/`) · PostgreSQL 16 / PostGIS · Supabase (**Auth only**) · Private GCS (**media storage**).

---

## 1. Architecture Boundaries
- **FastAPI owns the domain.** FastAPI is the ONLY layer allowed to read/write domain tables, evaluate quests, award badges, or return public user/trip data. Mobile may ONLY use the Supabase SDK for **Authentication** (never for domain queries or media storage).
- **One canonical activity entity (`Trip`).** Every recorded walk, hike, or quest completion produces a `Trip` in Postgres owning its route geometry, stats, chronological `media_assets`, visibility (`private` default / `followers` / `public`), `share_to_stories` (`false` default), likes, comments, and awarded badges.
- **Privacy gate is mandatory.** Never bypass `PrivacySanitizer` (`backend/app/domain/privacy.py`) on any public-facing or anonymous response (visibility, blocks, PII, forbidden keys). No route trimming is performed for any viewer. `feed_polyline` and `detail_polyline` always carry the exact full recorded path; users control their own start and end points.
- **Bidirectional (symmetric) blocks.** Every feed, comment list, user search, story strip, and follow action MUST filter out relationships where *either* the viewer blocked the author *or* the author blocked the viewer.
- **Alembic is the single schema SSOT.** All new database schema changes MUST use Alembic migrations under `backend/alembic/versions/` with a working `downgrade()`. Do not add new raw SQL files under `backend/migrations/`.
- **Atomic hard-delete ordering.** Account deletion (`ProfileService.delete_account`) MUST purge durable Postgres rows first (preserving parent-then-child `FOR UPDATE` lock order in `delete_user_account_data`), clean up GCS media best-effort, and call Supabase Admin hard-delete (`should_soft_delete: false`) LAST so failed DB purges never orphan PII and deleted emails are immediately released.
- **No blocking CPU work on the event loop.** Never run CPU-bound work (image resizing, EXIF stripping, heavy geometry) synchronously inside `async def` FastAPI routes. Offload to a thread pool / worker.
- **Modular monolith only (no Rust rewrite).** Do not introduce microservices, Kubernetes, or Rust. Current bottlenecks are architectural and I/O-bound, not Python CPU limits.

## 2. Zero Silent Fallbacks
- Never catch an API error and silently return mock or demo data. Surface real error states to the caller/UI.
- Demo mode may ONLY activate when `EXPO_PUBLIC_DEMO_MODE === "true"`.
- Never treat transient network/timeout/5xx drops during token refresh as revoked sessions; only clear auth state on explicit `401`/`403` revocation.

## 3. Data-Driven Only
- Never hardcode quests, waypoints, badges, or coordinates in application code or UI.
- All domain content lives in PostgreSQL and is seeded via idempotent CLI scripts from `data/quests/`.
- Resolve badge tier strictly from the canonical backend `badge.tier` (never override with quest difficulty).

## 4. API Contract Rule
- Backend Pydantic schemas (`backend/app/api/v1/schemas.py`) are the single source of truth.
- Any Pydantic schema change MUST regenerate `mobile/src/types/api.generated.ts` in the same commit (enforced in CI). No hand-rolled duplicate response interfaces.

## 5. UI/UX & Performance Standards (Strava-Style Light Mode)
- No hardcoded hex colors (except official Google brand SVG colors in `AuthScreen`), magic spacing numbers, raw `<Text>` styling, or unstyled loading/error states inside screens. Build strictly from `mobile/src/theme/tokens.ts` and `mobile/src/components/ui/` (`AppText`, `AppButton`, `SurfaceCard`, `StatBlock`, `ErrorBanner`).
- **Scrolling & media performance:**
  - Use `FlatList` + `React.memo` for scrolling lists (never `ScrollView` + `.map()` for feeds, quests, notifications, comments, or search).
  - Never mount live WebGL MapLibre instances inside scrolling lists; render lightweight vector `RoutePolyline.tsx` only. Reserve interactive `LiveMapView` strictly for active recording (`CheckInModal.tsx`) and `TripDetailModal.tsx`.
  - Use `expo-image` with WebP variant sizing (`thumb` 320 px for grids, `feed` 1080 px for carousels, `full` 2048 px only inside fullscreen lightbox).
- **Feature-based folders for new code:** Place all new post-v1.0 UI and hooks under `mobile/src/features/<domain>/` (e.g., `friends/`, `notifications/`, `parties/`, `mystery-buddy/`) instead of bloating flat `screens/`.
- **Preserve existing working layouts (do not wipe):**
  - Floating bottom navigation bar (`FloatingTabBar.tsx`)
  - 4 profile sub-tabs (`Progress`, `Activities`, `Gallery`, `More`)
  - Weekly streak dots
  - 12-week activity chart
  - `Export my data` and `Delete account` controls

## 6. Pixlpin MCP Budget
- NEVER call the `pixlpin` MCP tool unless the user explicitly writes `"Use Pixlpin MCP"` in the prompt. Never call it during backend-only tasks or code reviews.
- When authorized, make strictly **1 search call per prompt** using a specific query, and immediately save visual takeaways to `docs/design-refs/<screen>.md` so future sessions reuse it.

## 7. Mandatory Workflow & 9-Gate Verification
- **Single-branch workflow (`main` only):** Never create separate or feature branches (no `feat/<milestone>`, no PR workflow). Make all changes directly on `main`, and stage, commit, and push directly to `origin/main` once verified (and confirmed by the user). Keep only the single `main` branch locally and remotely.
- **Plan gate:** For non-trivial tasks, output a **numbered plan listing exact files to touch** (ideally 15 or fewer files) and wait for `"proceed"` before editing.
- **Verification via GitHub Actions CI (no mandatory local verification):** Do **not** run the full local verification suite or `scripts/verify_local.ps1` unless the user explicitly asks. GitHub Actions CI runs on push to `main` and is the authoritative gate.
- Reference checks (run locally only on explicit request):
  1. Lockfile sync: `cd backend && uv lock --check`
  2. Backend lint: `uv run ruff check .`
  3. Backend strict types: `uv run --extra dev mypy app`
  4. Unit tests (isolated): `ENV=test` with `DATABASE_URL` unset -> `uv run --extra dev --extra gcp pytest -v`
  5. Live PostGIS integration (`0 skipped`): start `docker compose up -d db`, set `DATABASE_URL=postgresql://waymark:waymark_dev@localhost:5432/waymark`, run `uv run --extra dev --extra gcp pytest tests/test_postgres_integration.py -v`, then unset `DATABASE_URL`
  6. OpenAPI TS parity: diff `app.openapi()` against `mobile/src/types/api.generated.ts`
  7. Mobile TypeScript: `cd mobile && npx tsc --noEmit`
  8. Mobile regressions: `node --experimental-strip-types --test tests/*.test.mjs`
  9. Web bundle & native-leak scan: `EXPO_NO_TELEMETRY=1 npx expo export --platform web` and confirm `0` matches for `ExpoSQLite|TaskManager|RNShare` in `dist/_expo/static/js/web/*.js`
- Update `CHANGELOG.md` under `[Unreleased]` for user-facing changes, and do **not** stage, commit, or push until the user confirms.

## 8. Anti-Loop Rules & Locked Live Infra Contract
1. **Optional local verification:** when local triage is explicitly requested, run `powershell -ExecutionPolicy Bypass -File scripts/verify_local.ps1` (covers gates 2–4 and 6–9; run gates 1 and 5 alongside it).
2. **Use read-only prod diagnostics first:** run `powershell -ExecutionPolicy Bypass -File scripts/check_prod.ps1` when triaging live Cloud Run incidents (never prints secret values).
3. **Never loop on terminal 4xx:** client retry loops must halt on non-retryable `400`, `404`, `422`, and `insufficient_trip_points`.
4. **Route parity:** No route trimming is performed for any viewer. `feed_polyline` and `detail_polyline` always carry the exact full recorded path; users control their own start and end points. One static map snapshot is generated per trip at `processed/maps/{trip_id}.webp`. SQL feed polyline simplification (`ST_SimplifyPreserveTopology`) is deferred to `M12B`.
5. **Respect Pixlpin budget:** reuse saved `docs/design-refs/*.md` files before requesting any new MCP lookup.
6. **Protect live deploy config:** never remove Secret Manager bindings, add `--remove-secrets`, or remove non-secret fallbacks in `.github/workflows/deploy.yml`, and never commit `.env` files or secrets.
7. **2-Strike anti-spiral rule:** if the same bug fails twice in a row, stop, revert only that file, and re-plan the root cause instead of layering workarounds.

**Locked Live Infra Contract:**
- **API runtime:** Google Cloud Run (`waymark-api`, `us-central1`), configured with **`ENV`** (never `ENVIRONMENT`). Rate limiter lives at `backend/app/infra/rate_limit.py`.
- **Database:** Supabase PostgreSQL 16 + PostGIS Pooler (`DATABASE_URL` stored in Secret Manager). Legacy Cloud SQL `waymark-db` is retired.
- **Secrets (Google Secret Manager):** `DATABASE_URL`, `APP_SECRET_KEY`, `LOG_HASH_SECRET`, `SUPABASE_SERVICE_ROLE_KEY` (required for hard account deletion), plus optional `SENTRY_DSN` and `RESEND_API_KEY`.
- **Media storage:** Private GCS bucket (`GCS_BUCKET_NAME`, signed V4 URLs via IAM `SignBlob` with `cloud-platform` scope, `required_headers` parity, and 24-hour auto-delete lifecycle rule on `raw/`).
- **Web frontend:** GitHub Pages (`https://nikhil0653.github.io/Waymark/`).