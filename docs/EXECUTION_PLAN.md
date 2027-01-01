# Waymark Execution Plan (v5.2 Optimal)

> Single source of truth for Waymark's architecture, design system, badge composition, milestone roadmap, and future-proofing hooks.
> Grounded in [AGENTS.md](../AGENTS.md) and the full prompt playbook in [WAYMARK_MASTER_PLAN_V5_2.md](./WAYMARK_MASTER_PLAN_V5_2.md).
> **Last Updated:** January 1, 2027 · **Current Position:** `M7.5A` Pushed · **Next Up:** `M7.5B`

---

## Current Repository Snapshot

```text
backend/
  alembic/versions/          # Single schema SSOT (Alembic migrations with downgrade())
  app/api/v1/{routes.py, schemas.py}
  app/cli/seed_quests.py
  app/core/{config.py, errors.py, logging.py}
  app/domain/{constants.py, media.py, models.py, phase2_services.py, privacy.py, quest_evaluation.py, services.py, social_services.py, trip_service.py}
  app/infra/{database.py, db_models.py, email.py, gcs.py, persistence.py, postgres.py, push.py, rate_limit.py, store.py, supabase_admin.py}
  migrations/                # Legacy raw SQL (archived in M7.5E — do not add new files)
  tests/                     # Unit tests + test_postgres_integration.py (PostGIS)
mobile/
  src/components/{Badge.tsx, BadgeIcon.tsx}
  src/components/share/{PostTripSheet.tsx, ShareCardTemplates.tsx, ShareStudioModal.tsx}
  src/components/ui/{AppButton, AppText, Avatar, FloatingTabBar, LiveMapView.{native,web}, MagicUI, MotionPrimitives, Primitives, ReportBlockMenu, RouteMapPreview, RoutePolyline, Screen, StatBlock, StateViews, StravaMotion, SurfaceCard, ToastProvider}.tsx
  src/context/AppContext.tsx
  src/features/              # Post-v1.0 feature-based folders (friends, notifications, parties, mystery-buddy)
  src/screens/{AuthScreen, BoardScreen, CheckInModal, CommentsSheet, EditProfileModal, ExplorerProfileModal, MysteryModal, NotificationsScreen, OnboardingScreen, PartiesScreen, PulseScreen, QuestCompleteModal, QuestDetailModal, QuestsScreen, SettingsModal, SplashScreen, StoryViewerModal, TripDetailModal, UserSearchModal, WelcomeSuccessScreen}.tsx
  src/services/{api.ts, gpsFilter.ts, gpsStore.{native,web}.ts, mediaUpload.ts, oauth.ts, offlineQueue.ts, shareStudio.{native,web}.ts, supabase.ts, tripSync.ts}
  src/theme/tokens.ts
  src/types/{api.generated.ts, domain.ts}
scripts/
  {check_prod.ps1, verify_local.ps1}
docs/
  {architecture.md, AUDIT.md, AUDIT_REPORT.md, EXECUTION_PLAN.md, MAP_SETUP.md, NEXT_STEPS_PRODUCTION.md, WAYMARK_MASTER_PLAN_V5_2.md}
```

---

## 1. Modular Monolith & Golden Rules

**Stack:** FastAPI + Python 3.12 (`uv`) + PostgreSQL 16 / PostGIS + Private GCS + Expo React Native (TypeScript). Supabase is used **only** for **Authentication** (and hosting the Postgres/PostGIS database).

- **No microservices, Kubernetes, or Rust.** Keep all domain logic, persistence, and API routes inside the single FastAPI modular monolith (`backend/app/{api,core,domain,infra}`) until measured load triggers `M12A–C`.
- **FastAPI owns the domain.** FastAPI is the sole layer permitted to read/write domain tables, evaluate quests, award badges, or return public user/trip data. Mobile may only use the Supabase SDK for Auth.
- **One canonical activity entity (`Trip`).** All recorded walks, hikes, and quest completions produce a `Trip` in Postgres with idempotent `client_trip_id` creation, default `visibility = "private"`, and opt-in `share_to_stories = false`.
- **Presigned GCS uploads only — no bytes through FastAPI RAM.** Clients request short-lived presigned V4 URLs from FastAPI, upload directly to the private GCS bucket (`raw/` has a 24-hour auto-delete lifecycle rule), and finalize for async EXIF stripping and WebP variant generation (`thumb` 320 / `feed` 1080 / `full` 2048).
- **No sync CPU-bound work in `async def`.** Image resizing, EXIF stripping, and heavy geometry must be offloaded to a thread pool / worker so the event loop stays non-blocking.
- **Route parity:** No route trimming is performed for any viewer. `feed_polyline` and `detail_polyline` always carry the exact full recorded path; users control their own start and end points. One static map snapshot is generated per trip at `processed/maps/{trip_id}.webp`. SQL Douglas-Peucker simplification (`ST_SimplifyPreserveTopology`) is deferred to **`M12B`**.
- **Offline-first GPS & media outbox.** Buffer GPS points, checkpoints, and media locally (**SQLite** on native via `gpsStore.native.ts`, **IndexedDB** on web via `gpsStore.web.ts`) and flush in strict dependency order with idempotent batch keys and terminal `4xx` quarantine.
- **No WebGL maps on scrolling lists.** Scrolling feed/trip cards must render lightweight SVG `RoutePolyline.tsx` inside virtualized `FlatList` + `React.memo` components; reserve interactive `LiveMapView` (MapTiler/MapLibre) strictly for active recording (`CheckInModal.tsx`) and `TripDetailModal.tsx`.
- **Mandatory privacy gate & symmetric blocks.** Never bypass `PrivacySanitizer` (`backend/app/domain/privacy.py`). Enforce **bidirectional (symmetric) block filtering** across feeds, comments, search, stories, and follows.
- **Alembic as single schema SSOT.** All schema changes live in `backend/alembic/versions/` with a working `downgrade()`.
- **Zero silent fallbacks & data-driven content.** Surface real API errors to the UI (demo mode only when `EXPO_PUBLIC_DEMO_MODE === "true"`). Seed quests, waypoints, badges, and coordinates from `data/quests/` via idempotent CLI scripts.
- **API contract rule.** Backend Pydantic schemas (`backend/app/api/v1/schemas.py`) are the single source of truth; regenerate `mobile/src/types/api.generated.ts` whenever schemas change (enforced in CI).

---

## 2. Design System (Strava-Style Clean Light Mode)

All UI must consume tokens from `mobile/src/theme/tokens.ts` and primitives from `mobile/src/components/ui/`—no hardcoded hex colors (except official Google brand SVG colors in `AuthScreen`), magic spacing numbers, raw `<Text>` styling, or unstyled loading/error states inside screens.

| Token Role | Value | Usage |
|---|---|---|
| Canvas | `#FFFFFF` | Primary app background and screen canvas |
| Surface (subtle) | `#F8F9FA` | Cards, secondary containers, subtle sections |
| Surface (muted) | `#F3F4F6` | Input fills, chips, inactive controls |
| Hairline Border | `#E5E7EB` | Dividers, card outlines, list separators |
| Primary Text | `#111827` | Headings, key metrics, body copy |
| Secondary Text | `#6B7280` | Labels, timestamps, metadata |
| Primary Accent | `#5848CC` | Indigo Purple — CTAs, active tabs, highlights, polylines |
| Numeric Typography | `tabular-nums` | Distances, durations, elevations, streaks, XP, leaderboards |

**Layouts to preserve (do not wipe):**
- Floating bottom navigation bar (`mobile/src/components/ui/FloatingTabBar.tsx`)
- 4 profile sub-tabs (`Progress`, `Activities`, `Gallery`, `More`)
- Weekly streak dots
- 12-week activity chart
- `Export my data` and `Delete account` controls

---

## 3. 2-Layer Composable Badges

Badges are composed from two independent layers plus an optional custom art override (`mobile/src/components/Badge.tsx`, `mobile/src/components/BadgeIcon.tsx`):

1. **Layer 1 — Tier Frame:** Resolved strictly from the canonical backend `badge.tier` (never overridden by quest difficulty): `bronze`, `silver`, `gold`, `obsidian`.
2. **Layer 2 — Reusable Emblem:** Shared vector/icon glyph referenced via `emblem_key` so quests and milestones reuse a consistent icon catalog across tiers.
3. **Optional Override — `asset_key`:** Nullable field allowing a bespoke raster/vector badge asset to replace the composed emblem when a signature quest warrants custom artwork, without breaking the tier-frame schema.

---

## 4. Milestones (v5.2 Launch-First Status)

### Completed Baseline
| Milestone | Status | Scope |
|---|---|---|
| **M0.1–M0.5** | **Done** | Audit, `AGENTS.md`, P0 fixes, demo gate, OpenAPI typegen, Strava-style light theme (`#5848CC`) & UI primitives. |
| **M1–M4** | **Done** | Quests/badges (PostGIS), trips/polylines, offline SQLite GPS (`25 m` filter + spike guard), presigned V4 GCS media pipeline. |
| **M5–M6** | **Done** | Social graph, Share Studio (`1:1`, `9:16`, transparent Sticker PNG), profiles, safety, lock-ordered account deletion. |
| **M6.5** | **Executed** | 6 live Cloud Run bug fixes & Anti-Loop harness (`verify_local.ps1`, `check_prod.ps1`, CI PostGIS). |
| **M7** | **Executed** | Push tokens & `notifications` table, gated Sentry, rate limits, strict CORS (`PATCH` allowed), 12 launch quests, Android 16 polish. |

### Track 1: Core v1.0 (Ship & Start 14-Day Closed Testing)
| Milestone | Status | Scope |
|---|---|---|
| **Step 0** | **Done / Partial** | Secret Manager `waymark-supabase-service-role-key`, Resend custom SMTP, 24h GCS `raw/` lifecycle rule (GH Actions secret cleanup deferred). |
| **M7.5A** | **Done** | IndexedDB web store, `client_trip_id` idempotency, unified presigned sync queue (30s poll), single `PostTripSheet` completion handoff. |
| **M7.5B** | **NEXT** | Canonical `Trip` feed + `share_to_stories` opt-in, Postgres quest/badge read parity, bidirectional blocks, chronological `media_assets`, backend `activity_count`, canonical 2-layer `Badge.tsx`, exact full-route parity (no trimming). |
| **M7.5C** | **Upcoming** | Zero WebGL in scrolling feeds, persistent `CheckInModal` map + `ResizeObserver`, 2D `#5848CC` diamond marker, `TripDetailModal` non-owner layout + `author_id`, `TripMediaCarousel` + `PhotoLightboxModal`, retire duplicate `ShareCardModal`. |
| **M7.5D** | **Upcoming** | Mount `SUPABASE_SERVICE_ROLE_KEY` in `deploy.yml`, DB-first deletion + `should_soft_delete=false`, fake-200/`429` signup UX, CI OpenAPI + leak checks, full `/v1/me/export` download, HSTS/CSP, 60s paused polling, cached `PyJWKClient`, offline-safe 401 refresh, `ENV=test` isolation. |
| **M7.5E** | **Upcoming** | Alembic SSOT + refreshed `uv.lock`, `expo-notifications` client wiring, `"Free Walk Anywhere"` recorder mode, default-private onboarding, `SafeArea` fixes & `PartiesScreen` cleanup. |
| **M7.5F** | **Upcoming** | `FlatList` + `React.memo` across 5 screens, `expo-image` + WebP variant sizing, optimistic UI, zero raw hex / raw `<Text>` drift, bundle slimming. |
| **M7.6** | **Upcoming** | **Pre-Beta Gate:** Retire `InMemoryStore`, `persist_lock`, and `app.kv_snapshot`; consolidate to a single SQLAlchemy DB pool. |
| **M8A** | **Done** | Multi-stage `uv sync` `Dockerfile` (`[observability]` + `$PORT` + `alembic/`), `GZipMiddleware` + `ETag`, `--no-cpu-throttling`, `--memory=1Gi`, `--max-instances=2`, `DEPLOY_BACKEND.md`. |
| **M8B** | **Done (SDK 54+ pending for 16 KB `.so`)** | `eas.json` profiles (`EXPO_PUBLIC_DEMO_MODE="false"`), `expo-build-properties` Android API 36, `ios.privacyManifests`, `LSApplicationQueriesSchemes`, deep links, static `#FFFFFF`/`#5848CC` icons/splash, remove premature `RECORD_AUDIO`, `!__DEV__` API guard. *Follow-up: upgrade Expo SDK 52 → 54+ for native 16 KB ELF alignment before Feb 1, 2027 Play Store submission.* |
| **M8C** | **Upcoming** | GitHub Pages `privacy.html` / `terms.html` / `support.html` + `scripts/smoke_test.py` wired into `deploy.yml`. |
| **Closed Test** | **GATE** | Delete retired `waymark-db`, run prod `alembic upgrade head` + `seed_quests`, submit EAS `.aab`/`.ipa`, start 14-day Play Store closed test (15–20 testers). |

### Track 2: v1.0.1 Strava Craft (Run During Closed Testing)
| Milestone | Status | Scope |
|---|---|---|
| **M7.7A** | **Deferred** | Native `React Navigation` stack (preserving `FloatingTabBar` & 4 Profile sub-tabs) + deep links (`/trips/:id`, `/quests/:slug`, `/users/:handle`, `/join/:code`). |
| **M7.7B** | **Deferred** | Native `@maplibre/maplibre-react-native` parity (`LiveMapView.native.tsx` + Expo Go fallback). |
| **M7.7C** | **Deferred** | Split `AppContext` (1,221 LOC) into lean `AuthContext` + `@tanstack/react-query` hooks. |
| **M7.8** | **Deferred** | Toggleable stationary GPS auto-pause (default ON), elevation smoothing, owner GPX export, server-computed 12-week chart & timezone-aware streaks. |
| **M8D** | **Deferred** | Staging environment & automated 5-flow Playwright Web PWA E2E suite in CI. |

### Track 3 & 4: Post-Launch Expansion & Trigger-Gated Scale
| Milestone | Status | Scope / Trigger |
|---|---|---|
| **M9** | **Post-Launch (v1.1)** | Mutual Friend Requests & Notifications Hub (`mobile/src/features/friends/`, `notifications/`). |
| **M10** | **Post-Launch (v1.1)** | Parties & Split-Location Co-op Quests (`mobile/src/features/parties/`). |
| **M11** | **Post-Launch (v1.2)** | XP Ledger, Levels & Movement-Locked Mystery Buddy (Day-1 teaser / Quest-1 unlock, Explorer DNA matching, 140-char walk-to-unlock notes, 30s voice postcards, mutual reveal, 72h quiet reroll). |
| **M12A** | **Trigger-Gated** | Redis distributed rate limiter (`backend/app/infra/rate_limit.py`) & hot-feed cache. *Trigger: >500 concurrent / >2 instances.* |
| **M12B** | **Trigger-Gated** | PostGIS SQL simplification (`ST_SimplifyPreserveTopology`), drop `SELECT COUNT(*)`, Cloud Tasks workers, CDN/R2 & Terraform. *Trigger: >100 QPS / >1 TB/mo / >50M rows.* |
| **M12C** | **Trigger-Gated** | `trip_points` monthly partitioning, cold Parquet archival, Mumbai (`asia-south1`) fleet, read replicas & OTel/k6. *Trigger: >250M rows / >800 QPS / >300ms India p95.* |

---

## 5. v1.1 / v1.2 Future-Proofing Hooks (Do NOT Implement Full Features Yet)

- **M1 `quests` table columns:** `xp_reward` (`INTEGER NOT NULL`), `allow_coop` (`BOOLEAN NOT NULL DEFAULT true`).
- **M1 `users` table columns:** `xp` (`INTEGER NOT NULL DEFAULT 0`), `level` (`INTEGER NOT NULL DEFAULT 1`), `country_code` (`CHAR(2) NULL`).
- **M1 `QuestEvaluationService` extension point:** Register post-completion hook callbacks cleanly without modifying core evaluation logic.
- **M7 `notifications` table:** `id`, `user_id`, `type`, `actor_id` (nullable), `payload_json`, `read_at` (nullable), `created_at`.

---

## 6. 9-Gate Verification (Before Every Commit)

Per [AGENTS.md](../AGENTS.md), run all 9 gates (and `scripts/verify_local.ps1` on Windows PowerShell 5.1 using separate lines, never `&&`):

```powershell
cd backend
uv lock --check
uv run ruff check .
uv run --extra dev mypy app
$env:ENV = "test"
Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
uv run --extra dev --extra gcp pytest -v
$env:DATABASE_URL = "postgresql://waymark:waymark_dev@localhost:5432/waymark"
uv run --extra dev --extra gcp pytest tests/test_postgres_integration.py -v
Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
cd ..\mobile
npx tsc --noEmit
node --experimental-strip-types --test tests\*.test.mjs
$env:EXPO_NO_TELEMETRY = "1"
npx expo export --platform web
```

Confirm offline OpenAPI parity against `mobile/src/types/api.generated.ts` and `0` matches for `ExpoSQLite|TaskManager|RNShare` in `mobile/dist/_expo/static/js/web/*.js`.