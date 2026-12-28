# Waymark Codebase Audit (`docs/AUDIT.md`)

> **Phase 0 Audit — No source code changes made.**
> This audit documents the actual repository state as of `2026-12-28` and flags every conflict against the proposed `Next.js + Cloud Run + Identity Platform + Cloud SQL (RLS)` specification.

---

## 1. Stack, Framework, Router, Styling, State & Backend

| Layer | Actual Implementation in Repo | Proposed Spec | Status |
|---|---|---|---|
| **Frontend framework** | **Expo React Native SDK 52** (`expo ~52.0.0`, `react 18.3.1`, `react-native 0.76.5`, `react-native-web ~0.19.13`) in `mobile/` | Next.js App Router + TypeScript strict | **CONFLICT** |
| **Router** | State-driven tab shell in [App.tsx](file:///c:/Users/nikhil/Projects/startup_idea/Waymark/mobile/App.tsx) (`useState<TabKey>('pulse')`) + React Native `<Modal>` sheets. No URL routing (`/` `/explore` `/u/[username]` do not exist). | File-based Next.js App Router (`/`, `/explore`, `/record`, `/squads`, `/u/[username]`, `/login`, `/signup`, `/onboarding`) | **CONFLICT** |
| **Styling** | React Native `StyleSheet.create(...)` + [tokens.ts](file:///c:/Users/nikhil/Projects/startup_idea/Waymark/mobile/src/theme/tokens.ts) (`Newsreader_500Medium` + `Inter` fonts loaded via `expo-font`) | Tailwind CSS | **CONFLICT** |
| **Motion** | Custom React Native `Animated` primitives in [MotionPrimitives.tsx](file:///c:/Users/nikhil/Projects/startup_idea/Waymark/mobile/src/components/ui/MotionPrimitives.tsx) (`[0.2,0,0,1]` / `[0.3,0,0,1.15]` bezier, `useReduceMotion`) | Framer Motion (DOM-only) | **CONFLICT** |
| **Client state** | Single React Context (`AppContext.tsx`, 828 lines) persisted to `AsyncStorage` (`waymark_state_v1`) | Feature hooks + API client + IndexedDB GPS queue | **CONFLICT** |
| **Offline queue** | `AsyncStorage` (`waymark_offline_queue_v1`) in [offlineQueue.ts](file:///c:/Users/nikhil/Projects/startup_idea/Waymark/mobile/src/services/offlineQueue.ts). Drops inline base64 snaps >100 KB (`shortcut:` comment on line 43). | IndexedDB GPS point queue with client UUID idempotency | **CONFLICT** |
| **Backend** | **FastAPI (Python 3.12+)** Clean Architecture in `backend/app/` (`api/v1/routes.py`, `domain/`, `infra/`) | Next.js server routes + Cloud SQL Node.js connector | **CONFLICT** |
| **Auth** | Custom HS256 JWT (`PyJWT`) + refresh token rotation + Resend email OTP + Google/Apple ID token verification (`backend/app/domain/services.py`). `FIREBASE_PROJECT_ID` is defined in config but **not** wired to Firebase Admin SDK. | Firebase Auth SDK (client) → Admin SDK (server) → `HttpOnly`, `Secure`, `SameSite` session cookie + CSRF protection | **CONFLICT** |
| **Database** | Runtime uses **in-memory store + SQLite WAL persistence** (`backend/waymark.db`, [persistence.py](file:///c:/Users/nikhil/Projects/startup_idea/Waymark/backend/app/infra/persistence.py)). [postgres.py](file:///c:/Users/nikhil/Projects/startup_idea/Waymark/backend/app/infra/postgres.py) exists with `psycopg_pool` but is **not** the active store for app routes. Migrations `001_init_schema.sql`, `002_seed_catalog.sql`, `003_social_prod.sql` exist in `backend/migrations/` using schema `app.*`. **No PostgreSQL RLS policies** or `withUser(uid)` helper exist yet. | Cloud SQL PostgreSQL + `db/migrations/0001_core.sql` + RLS on every table + `withUser(uid)` setting `app.user_id` + `app_user` login role | **CONFLICT** |
| **Media storage** | Pillow EXIF stripping in `backend/app/domain/media.py`; optional GCS adapter in `backend/app/infra/gcs.py`. Local/dev stores base64 data URLs inline in SQLite / `AsyncStorage`. | Private Cloud Storage bucket, short-lived signed URLs, EXIF stripping | **PARTIAL** |
| **Validation** | Pydantic v2 schemas in [schemas.py](file:///c:/Users/nikhil/Projects/startup_idea/Waymark/backend/app/api/v1/schemas.py) | Zod | **CONFLICT** |
| **Tests** | `pytest` (32/32 passing in `backend/tests/`) + `tsc --noEmit` (0 errors). **No** Vitest, Playwright, pgTAP, or ESLint configured. | pgTAP (`pg_prove`), Vitest, Playwright (mobile viewport, mocked geolocation) | **MISSING** |

### Environment Variables

**Backend** ([.env.example](file:///c:/Users/nikhil/Projects/startup_idea/Waymark/backend/.env.example) & [config.py](file:///c:/Users/nikhil/Projects/startup_idea/Waymark/backend/app/core/config.py)):
- `ENV`, `LOG_LEVEL`, `APP_SECRET_KEY`, `LOG_HASH_SECRET`, `CORS_ORIGINS`, `RATE_LIMIT_REQUESTS`, `RATE_LIMIT_WINDOW_SECONDS`, `MAX_MEDIA_BYTES`, `CHECK_IN_NONCE_TTL_SECONDS`
- `GCP_PROJECT_ID`, `GCP_REGION`, `GCS_BUCKET_NAME`, `DATABASE_URL`, `FIREBASE_PROJECT_ID` (declared, unused by active auth flow)
- `GOOGLE_OAUTH_CLIENT_IDS`, `APPLE_OAUTH_CLIENT_IDS`
- `EMAIL_OTP_TTL_SECONDS`, `EMAIL_OTP_MAX_ATTEMPTS`, `EMAIL_OTP_RESEND_COOLDOWN_SECONDS`, `RESEND_API_KEY`, `EMAIL_FROM_ADDRESS`, `SQLITE_PATH`

**Mobile** (`mobile/.env`):
- `EXPO_PUBLIC_API_URL` (defaults to `http://localhost:8000`)
- `EXPO_PUBLIC_GOOGLE_CLIENT_ID`, `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`, `EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID`
- Existing Firebase client keys are present in `mobile/.env` but not wired to `AuthScreen.tsx`.

*(Secret values intentionally omitted.)*

---

## 2. Inventory of Screens, Routes & Components

### Mobile Screens (`mobile/src/screens/`)
| File | Current Role | Backing Data | Mocked / Local-Only |
|---|---|---|---|
| `SplashScreen.tsx` | Welcome & loading screen | AppContext `hydrating` | None |
| `AuthScreen.tsx` | Signup / login, Google/Apple OAuth, Email OTP | `/v1/auth/*` | Apple hidden on Web/Android; Google web redirect needs `http://localhost:8081` in GCP console |
| `OnboardingScreen.tsx` | Handle, display name, region, terrain pref, bio | `/v1/profiles/check-handle`, `/v1/profiles/onboarding` | Falls back in demo mode |
| `PulseScreen.tsx` | Flat Strava-style Home feed + 24h status rings + blurred floating top bar | `/v1/pulse`, `/v1/pulse/stories`, `/v1/users/{handle}/follow`, `/v1/pulse/{id}/kudos` | Local `followedHandles` state resets on reload (not hydrated from backend) |
| `QuestsScreen.tsx` | 2-column Strava-style Explore quest grid w/ SVG reward badges, underline tabs, filter pills, nomination sheet | `/v1/quests`, `/v1/quests/{id}/bookmark`, `/v1/nominations` | Quest catalog falls back to `SEED_QUESTS` in `mobile/src/data/seed.ts` |
| `CheckInModal.tsx` | Full-bleed map recorder, live `WebLiveCamera` / `CameraView`, `Exit Quest?` prompt, log details | `/v1/check-ins/intent`, `/v1/check-ins/complete` | Web uses `__DEV__` `simulate_at_spot` (no real browser GPS watch loop writing to IndexedDB) |
| `PartiesScreen.tsx` | Squads / Leagues / Relics with sliding white pill segmented control + Join by invite code | `/v1/parties`, `/v1/parties/join`, `/v1/leagues/me`, `/v1/relics` | Demo mode shows empty lists |
| `BoardScreen.tsx` | Profile header, stats, weekly chart, 3-column `BadgeGrid` (`Badge.tsx`), Gallery, Activity, Account actions | `/v1/me/board`, `/v1/me/export`, `DELETE /v1/me` | **`PROFILE_SAMPLE_BADGES`** (hardcoded 6 badges) is rendered directly in the Badges tab instead of deriving strictly from `checkpoint_completions` / `badges` |
| `StoryViewerModal.tsx` | Strava-style dark obsidian poster viewer, 4.5s auto-advancing segmented bar across users | `stories` / `pulse` | Share uses native `Share.share` |
| `CommentsSheet.tsx` | Post comments modal (list, post, delete own) | `/v1/pulse/{id}/comments` | Demo mode keeps comments local |
| `NotificationsScreen.tsx` | Notifications modal + mark-all-read | `/v1/notifications`, `/v1/notifications/read-all` | Demo mode shows empty list |
| `UserSearchModal.tsx` | Debounced explorer search, follow, block, report | `/v1/users/search`, `/follow`, `/block`, `/v1/reports` | Demo mode returns empty results |
| `MysteryModal.tsx` | Mystery Buddy progression modal | `/v1/mystery` | Partially wired (entry button removed during BoardScreen redesign) |

### Key UI Components (`mobile/src/components/`)
- `Badge.tsx` — Reusable inline SVG badge (`viewBox="0 0 120 136"`, 4 tiers, 7 emblems, `earned`/`locked`/`unlocking`, 3-column `BadgeGrid`, `PROFILE_SAMPLE_BADGES`).
- `BadgeIcon.tsx` — Lucide icon mapping helper.
- `ui/FloatingTabBar.tsx` — 5-slot floating white pill with raised `56px` purple Record button.
- `ui/MotionPrimitives.tsx` — Cross-platform `Animated` bezier curves, stagger, shimmer, press scale, badge glow.
- `ui/Primitives.tsx` — `Button`, `BadgeChip`, `InputField`, `ProgressBar`, `SegmentedProgressBar`, `SegmentedControl`.
- `ui/MagicUI.tsx` — `NumberTicker`, `StepProgressBar`, `RouteSketch`.
- `ui/GlassSurface.tsx`, `ui/Avatar.tsx`, `ui/HolographicBadge.tsx` (superseded by `Badge.tsx`), `ui/ShareCardModal.tsx`, `ui/StravaMotion.tsx`, `ui/ToastProvider.tsx`.

### Backend API Routes (`backend/app/api/v1/routes.py`)
- Health: `GET /healthz`, `GET /readyz`
- Auth: `POST /v1/auth/signup`, `/login`, `/oauth`, `/refresh`, `/logout`, `/password/reset`, `/email-otp/send`, `/email-otp/verify`
- Profile: `GET /v1/profiles/check-handle`, `POST /v1/profiles/onboarding`, `GET /v1/me/board`, `GET /v1/me/export`, `DELETE /v1/me`, `GET /v1/users/search`, `GET /v1/users/{handle}`
- Social: `POST`/`DELETE /v1/users/{handle}/follow`, `POST`/`DELETE /v1/users/{handle}/block`, `GET`/`POST`/`DELETE /v1/pulse/{post_id}/comments`, `GET /v1/notifications`, `POST /v1/notifications/read-all`, `POST /v1/reports`
- Quests & Recording: `GET /v1/quests`, `POST /v1/quests/{quest_id}/bookmark`, `POST /v1/check-ins/intent`, `POST /v1/check-ins/complete`, `POST /v1/nominations`
- Feed & Stories: `GET /v1/pulse`, `GET /v1/pulse/stories`, `POST /v1/pulse/{post_id}/kudos`
- Squads / Leagues / Relics / Mystery: `GET`/`POST /v1/parties`, `POST /v1/parties/join`, `GET /v1/leagues/me`, `GET /v1/relics`, `POST /v1/relics/{id}/stamp`, `GET /v1/mystery`

---

## 3. Buttons & Flows That Do Nothing or Are Incomplete

1. **Profile `Badges` tab** ([BoardScreen.tsx](file:///c:/Users/nikhil/Projects/startup_idea/Waymark/mobile/src/screens/BoardScreen.tsx)): Shows hardcoded `PROFILE_SAMPLE_BADGES` instead of deriving earned/locked state dynamically from the user's real completed checkpoints/badges.
2. **Feed `MoreHorizontal (...)` button** ([PulseScreen.tsx](file:///c:/Users/nikhil/Projects/startup_idea/Waymark/mobile/src/screens/PulseScreen.tsx)): Only pops a toast with quest metadata — no delete/edit/report/block action sheet.
3. **Feed `Follow` button state persistence** ([PulseScreen.tsx](file:///c:/Users/nikhil/Projects/startup_idea/Waymark/mobile/src/screens/PulseScreen.tsx)): Local `useState<string[]>([])` resets to `"Follow"` on reload because initial following list is not fetched from the backend.
4. **Feed Top-Bar `MessageSquare` button** ([PulseScreen.tsx](file:///c:/Users/nikhil/Projects/startup_idea/Waymark/mobile/src/screens/PulseScreen.tsx)): Opens comments on `pulse[0]` (latest post) instead of a dedicated DMs/inbox view.
5. **Feed & Record background GPS**: On web, `CheckInModal` relies on `__DEV__` `simulate_at_spot` instead of streaming browser geolocation into IndexedDB with client UUID idempotency.
6. **`MysteryModal.tsx`**: Defined and mounted in `BoardScreen.tsx`, but its trigger card was removed during the Profile redesign (`mysteryOpen` is never set `true`).
7. **Token refresh / session cookie**: `/v1/auth/refresh` and `/v1/auth/logout` exist on the backend, but `mobile/src/services/api.ts` only sends the stored bearer token and never auto-refreshes or sets an `HttpOnly` cookie.
8. **Data export on Profile**: `exportMyData()` generates a JSON string in memory and shows a toast — does not trigger a file download or share sheet.
9. **Google OAuth on web**: Blocked externally until `http://localhost:8081` is added to Authorized JavaScript origins & redirect URIs on `waymark_web` in Google Cloud Console.

---

## 4. Build, Lint & Type-Check Results

Ran on `2026-12-28`:

- **Mobile TypeScript** (`npm --prefix mobile run typecheck` / `tsc --noEmit`): **PASS** (exit code `0`, 0 errors)
- **Backend tests** (`uv --directory backend run pytest -q`): **PASS** (**32/32 tests passed**, 14s, 1 Starlette deprecation warning about `httpx`)
- **Mobile lint**: **Not configured** (no ESLint config or `lint` script in `mobile/package.json`)
- **Backend lint (`ruff`) / type-check (`mypy`)**: Configured in `pyproject.toml`, **not run in CI** (`.github/workflows/ci.yml` only runs `psql` migration check, `pytest`, and `tsc --noEmit`)
- **Vitest / Playwright / pgTAP**: **Not installed or configured**

---

## 5. Conflicts with the Spec — Decisions Required Before Phase 2

| # | Conflict | Recommendation |
|---|---|---|
| **1** | **Expo React Native + FastAPI** (working repo with 32 passing tests & full mobile/web UI) **vs. Next.js App Router + Node.js Cloud Run server** | **Decision needed:** Keep the working **Expo + FastAPI** stack and harden it with Identity Platform + Cloud SQL RLS + `withUser(uid)` + Playwright/pgTAP, **OR** rewrite the frontend/server into Next.js App Router. |
| **2** | **PostgreSQL RLS & `db/migrations/0001_core.sql`** vs. existing `backend/migrations/001..003` (`app.*` schema) | Keep `backend/migrations/` numbering and add `004_rls_and_app_user.sql` with RLS policies + `app_user` role + `with_user(uid)` transaction helper (unless you switch to a fresh `db/migrations/0001_core.sql`). |
| **3** | **Auth**: Custom HS256 JWT + Resend OTP vs. **Firebase Auth SDK + Admin SDK + `HttpOnly` cookie + CSRF** | Wire Identity Platform (Firebase Auth SDK already has keys in `mobile/.env`) in PR 3 if migrating to GCP Identity Platform. |
| **4** | **Profile `Badges` tab**: Currently shows `PROFILE_SAMPLE_BADGES` (static demo set requested earlier) vs. spec rule *"Derived from `checkpoint_completions`"* | Replace static array with derived completion state in PR 6 (keep `PROFILE_SAMPLE_BADGES` only as test fixture/storybook data). |
| **5** | **Visibility default**: Current `pulse_visibility` defaults to `'public_buffered'` vs. spec rule *"Activities are private by default"* | Flip default to `'private'` or confirm `'public_buffered'` (trimmed path cutting 200 m from both ends). |

---

> **STOP — Phase 0 complete. Waiting for your review and confirmation on Conflicts #1–#5 before making any code or dependency changes.**
