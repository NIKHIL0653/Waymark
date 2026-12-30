# Waymark Execution Plan

> Single source of truth for Waymark's architecture, design system, badge composition, milestone roadmap, and future-proofing hooks.
> Grounded in [AGENTS.md](../AGENTS.md) and the current repository layout (`backend/`, `mobile/`, `docs/`).

---

## Current Repository Snapshot

```text
backend/
  app/api/v1/{routes.py, schemas.py}
  app/core/{config.py, errors.py, logging.py}
  app/domain/{constants.py, media.py, models.py, phase2_services.py, privacy.py, services.py, social_services.py}
  app/infra/{email.py, gcs.py, persistence.py, postgres.py, rate_limit.py, store.py}
  migrations/{001_init_schema.sql, 002_seed_catalog.sql, 003_social_prod.sql, 004_rls_and_app_user.sql}
  tests/{test_api_and_security.py, test_email_otp.py, test_persistence_and_stories.py, test_phase2.py, test_postgres.py, test_postgres_integration.py, test_production_social.py}
mobile/
  src/components/{Badge.tsx, BadgeIcon.tsx}
  src/components/ui/{Avatar.tsx, FloatingTabBar.tsx, LiveMapView.tsx, MagicUI.tsx, MotionPrimitives.tsx, Primitives.tsx, ShareCardModal.tsx, StravaMotion.tsx, ToastProvider.tsx}
  src/context/AppContext.tsx
  src/data/seed.ts
  src/screens/{AuthScreen, BoardScreen, CheckInModal, CommentsSheet, MysteryModal, NotificationsScreen, OnboardingScreen, PartiesScreen, PulseScreen, QuestCompleteModal, QuestsScreen, SplashScreen, StoryViewerModal, UserSearchModal, WelcomeSuccessScreen}.tsx
  src/services/{api.ts, oauth.ts, offlineQueue.ts, supabase.ts}
  src/theme/tokens.ts
  src/types/domain.ts
docs/
  {architecture.md, AUDIT.md, AUDIT_REPORT.md, NEXT_STEPS_PRODUCTION.md, EXECUTION_PLAN.md}
```

---

## 1. Modular Monolith & Golden Rules

**Stack:** FastAPI + Python 3.12 (`uv`) + PostgreSQL/PostGIS + Expo React Native (TypeScript). Supabase is used **only** for Auth and presigned object uploads.

- **No microservices, Redis, or Celery yet.** Keep all domain logic, persistence, and API routes inside the single FastAPI modular monolith (`backend/app/{api,core,domain,infra}`) until measured load justifies extraction.
- **FastAPI owns the domain.** FastAPI is the sole layer permitted to read/write domain tables, evaluate quests, award badges, or return public user/trip data. Mobile may only use the Supabase SDK for Auth and direct presigned uploads.
- **Presigned uploads only — no bytes through FastAPI RAM.** Clients request short-lived presigned upload URLs from FastAPI, upload media directly to object storage, and send back the object key for verification/metadata persistence.
- **No sync CPU-bound work in `async def`.** Image resizing, EXIF stripping, heavy geometry, and similar CPU-bound tasks must be offloaded to a thread pool / worker so the event loop stays non-blocking.
- **PostGIS Douglas-Peucker simplified polylines.** Compute and store/serve simplified trip tracks using `ST_SimplifyPreserveTopology` + `ST_AsEncodedPolyline` so feeds and detail views stay compact and fast.
- **Offline-first SQLite GPS batching.** Record GPS points locally on device via SQLite queue/batching (`mobile/src/services/offlineQueue.ts`) and flush idempotently when connectivity returns.
- **No embedded Leaflet maps on scrolling lists.** Scrolling feed/trip cards must render lightweight SVG polylines only; reserve interactive map views (`LiveMapView.tsx`) for dedicated detail or active tracking screens.
- **Mandatory privacy gate.** Never bypass `PrivacySanitizer` (`backend/app/domain/privacy.py`) on any public-facing or anonymous response.
- **Zero silent fallbacks & data-driven content.** Surface real API errors to the UI (demo mode only when `EXPO_PUBLIC_DEMO_MODE === "true"`). Seed quests, waypoints, badges, and coordinates from `data/quests/` via idempotent CLI scripts—never hardcode them in app code or UI.
- **API contract rule.** Backend Pydantic schemas (`backend/app/api/v1/schemas.py`) are the single source of truth; regenerate mobile OpenAPI TypeScript types whenever schemas change.

---

## 2. Design System (Strava-Style Clean Light Mode)

All UI must consume tokens from `mobile/src/theme/tokens.ts` and primitives from `mobile/src/components/ui/`—no hardcoded hex colors, magic spacing numbers, raw `Text` styling, or unstyled loading/error states inside screens.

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

1. **Layer 1 — Tier Frame:** Standardized visual shell keyed by rarity/tier:
   - `bronze`
   - `silver`
   - `gold`
   - `obsidian`
2. **Layer 2 — Reusable Emblem:** Shared vector/icon glyph referenced via `emblem_key` so quests and milestones reuse a consistent icon catalog across tiers.
3. **Optional Override — `asset_key`:** Nullable field allowing a bespoke raster/vector badge asset to replace the composed emblem when a signature quest warrants custom artwork, without breaking the tier-frame schema.

---

## 4. Milestones (v3.0 Status)

| Milestone | Status | Scope | Key Deliverables |
|---|---|---|---|
| **M0.5** | **Done** | Design System | Finalize `tokens.ts`, Strava-style light mode palette (`#FFFFFF`, `#F8F9FA`/`#F3F4F6`, `#E5E7EB`, `#111827`/`#6B7280`, `#5848CC`), `tabular-nums`, and reusable `components/ui/` primitives. |
| **M1** | **Done** | Quests & Badges | Data-driven quests/waypoints/badges in PostgreSQL/PostGIS, idempotent seeding from `data/quests/`, 2-layer composable badge rendering, `QuestEvaluationService`, plus v1.1/v1.2 schema hooks below. |
| **M2** | **Done** | Trips & Polylines | Trip lifecycle persistence, PostGIS track storage + encoded polylines, lightweight SVG polyline / map preview cards. |
| **M3** | **Done** | Offline GPS | Offline-first SQLite GPS batch recording, idempotent batch sync endpoint, retry/backoff handling, and resilient active-tracking state. |
| **M4** | **Done** | Presigned Media | Direct client-to-storage presigned uploads (zero bytes through FastAPI RAM), async-safe media metadata/EXIF verification, gallery integration. |
| **M5** | **Done** | Social | Feed/pulse interactions, comments, stories, user search, privacy-sanitized public views via `PrivacySanitizer`. |
| **M5.5** | **Done** | Share Studio | Composable share cards (`ShareStudioModal.tsx`) featuring route polyline, key `tabular-nums` stats, badge display, transparent Sticker PNG, and Indigo Purple brand accents. |
| **M6** | **Done** | Profiles & Safety | 4 profile sub-tabs (`Progress`, `Activities`, `Gallery`, `More`), weekly streak dots, 12-week activity chart, privacy controls, `Export my data`, and `Delete account`. |
| **M6.5** | **Active** | Stabilization & Anti-Loop Harness | Fix 6 confirmed live Cloud Run bugs (`insufficient_trip_points` loop, GCS `cloud-platform` scope, owner profile 404, Home Stories strip, full polyline parity, Trip Detail visibility UX); add `scripts/verify_local.ps1`, `scripts/check_prod.ps1`, and [m6_5_strava_flows.md](./design-refs/m6_5_strava_flows.md). |
| **M7** | **Done** | Push & Polish | `device_push_tokens` + `notifications` migration (`0006`), `POST/DELETE /v1/users/me/push-token`, non-blocking Expo Push + persistence hooks (`follow`, `like`, `comment`, `badge_earned`), rate limits (auth/presign/comment/report), gated Sentry (`SENTRY_DSN`), strict CORS (`PATCH` allowed, wildcard rejected in prod), 12 launch quests in `data/quests/launch_pack.json` (OSM coordinate verification noted before prod launch), Android 16 edge-to-edge & `StateViews` polish. |
| **M8A–C** | Upcoming | Deploy & Launch | **M8A:** Production infra/migrations/RLS & secrets hardening; **M8B:** Cloud Run + EAS build/CI/CD pipeline & canary smoke checks; **M8C:** Launch readiness, monitoring, and rollout. |

---

## 5. v1.1 / v1.2 Future-Proofing Hooks (Do NOT Implement Full Features Yet)

Add **only** these minimal schema columns, service extension points, and persistence hooks during M1/M7 so later milestones require zero destructive migrations or service rewrites:

- **M1 `quests` table columns:**
  - `xp_reward` (`INTEGER NOT NULL`) — default by difficulty: `50` / `150` / `300` / `600`
  - `allow_coop` (`BOOLEAN NOT NULL DEFAULT true`)
- **M1 `users` table columns:**
  - `xp` (`INTEGER NOT NULL DEFAULT 0`)
  - `level` (`INTEGER NOT NULL DEFAULT 1`)
  - `country_code` (`CHAR(2) NULL`) — nullable 2-character ISO country code
- **M1 `QuestEvaluationService` extension point:**
  - Support registering/attaching post-completion hooks cleanly (e.g., list of hook callbacks invoked after quest completion and badge award) so future XP, party, and notification handlers plug in without modifying core evaluation logic.
- **M7 `notifications` table:**
  - Persist dispatched push notifications with columns: `id`, `user_id`, `type`, `actor_id` (nullable), `payload_json`, `read_at` (nullable), `created_at`.
- **Deferred Milestones (out of scope for v1.0):**
  - **M9:** Mutual Friends & Notifications Hub
  - **M10:** Parties & Co-op Quests
  - **M11:** XP/Levels & Mystery Buddy

---

## Verification Gates

Per [AGENTS.md](../AGENTS.md), before shipping any code change run:

```bash
cd backend && uv run ruff check . && uv run pytest -v
cd mobile && npx tsc --noEmit
```
