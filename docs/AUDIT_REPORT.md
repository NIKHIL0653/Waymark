# Waymark — Read-Only Repository Audit Report

> **Scope:** Read-only audit of `backend/`, `mobile/`, `docs/`, `.github/workflows/`, `docker-compose.yml`, and `README.md`. Zero source files were modified, created, or deleted; only this report was written.
>
> **Verification snapshot:** `uv run pytest -v` passed **42/42** tests (1 Starlette `httpx` deprecation warning, 39.83s).

---

## 1. Architecture & Drift

### 1.1 Documentation vs. Actual Code
- **[P1] Broken architecture link in README** — `README.md:5` links to `[atlasquest-v1-architecture.md](../docs/designs/atlasquest-v1-architecture.md)`, which does not exist anywhere in the repo (actual docs are `docs/ARCHITECTURE.md`, `docs/AUDIT.md`, and `docs/NEXT_STEPS_PRODUCTION.md`).
  - *Fix:* Update `README.md:5` to point to `docs/ARCHITECTURE.md` and remove the nonexistent `../docs/designs/` path.
- **[P2] Stale test counts across docs** — `docs/NEXT_STEPS_PRODUCTION.md:8` reports `pytest 34/34` and `docs/AUDIT.md:21` reports `32/32`, while actual `uv run pytest -v` runs **42/42** tests.
  - *Fix:* Remove hardcoded test counts from static docs or update them as part of release notes.
- **[P1] `docs/ARCHITECTURE.md` falsely claims `deploy.yml` forwards `RESEND_API_KEY` and `EMAIL_FROM_ADDRESS`** — `docs/ARCHITECTURE.md:101` states `backend-cloudrun` forwards optional `RESEND_API_KEY` and `EMAIL_FROM_ADDRESS`, whereas `.github/workflows/deploy.yml:133-155` only forwards `ENV`, `CORS_ORIGINS`, `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_JWT_SECRET`, `GCS_BUCKET_NAME`, `APP_SECRET_KEY`, and `LOG_HASH_SECRET`.
  - *Fix:* Either forward `RESEND_API_KEY` and `EMAIL_FROM_ADDRESS` in `.github/workflows/deploy.yml` or remove that claim from `docs/ARCHITECTURE.md`.
- **[P1] Deployment pipeline drift (`cloudbuild.yaml` vs. `.github/workflows/deploy.yml`)** — `backend/cloudbuild.yaml:36-38` attaches `--add-cloudsql-instances` and reads `APP_SECRET_KEY`, `LOG_HASH_SECRET`, and `DATABASE_URL` from GCP Secret Manager, while `.github/workflows/deploy.yml:166-170` actively calls `--remove-secrets=...` and injects plain env vars from GitHub Secrets without Cloud SQL attachment.
  - *Fix:* Standardize on a single Cloud Run deployment path and remove or align the conflicting Secret Manager stripping logic.
- **[P1] `docs/ARCHITECTURE.md` and `docs/NEXT_STEPS_PRODUCTION.md` claim `PostgresStore` is "pending wiring"** — `backend/app/main.py:45-48,70-74,212-215` already wires `PostgresStore.load_into()` / `save_from()` when `database_url` is set in `staging`/`production`, but via a full-state JSONB `app.kv_snapshot` blob rather than the normalized tables in `migrations/001..004`.
  - *Fix:* Update the architecture docs to describe the active `app.kv_snapshot` persistence path and note that the relational tables in `migrations/001..004` are not yet used by domain services.
- **[P1] Seed catalog drift between `store.py` and `migrations/002_seed_catalog.sql`** — `backend/app/infra/store.py:131-177` seeds only `q_neighbourhood` (Kolkata) and leaves `relics`, `league_seed`, `pulse_posts`, and `party_quests` empty, whereas `backend/migrations/002_seed_catalog.sql:4-43` seeds `q_himachal_ridge`, `q_lisbon_golden`, `q_solstice_drop`, `q_anywhere_day1`, `traveling_relics`, and `league_members` without `q_neighbourhood`, `bdg_neighbourhood`, `bdg_kirana`, or `bdg_sminka`.
  - *Fix:* Make a single canonical seed source shared by both `store.py` and `migrations/002_seed_catalog.sql`.
- **[P2] `README.md` omits Supabase Auth setup & misstates backend default env behavior** — `README.md:30` documents `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_SUPABASE_URL`, and `EXPO_PUBLIC_SUPABASE_ANON_KEY` only in the EAS section, while `mobile/src/services/supabase.ts:1-15` silently switches signup/login away from FastAPI whenever those keys are present.
  - *Fix:* Document the dual auth mode (`supabase` vs. `legacy` FastAPI JWT) in `README.md` and `mobile/.env.example`.

### 1.2 Rename Leftovers (`"atlasquest"` vs. `"waymark"`)
- **[P2] `README.md:5`** — `[atlasquest-v1-architecture.md](../docs/designs/atlasquest-v1-architecture.md)` still references the old name.
  - *Fix:* Replace with `docs/ARCHITECTURE.md`.
- **[P2] `backend/tests/test_api_and_security.py:218-219,319-320,334-335,389-390`** — 8 occurrences of `*-for-atlasquest-unit-tests-1234` in `app_secret_key` and `log_hash_secret` test fixtures.
  - *Fix:* Rename the test secret strings to `*-for-waymark-unit-tests-1234`.
- **[P2] `CHANGELOG.md:60`** — Historical note mentions the rename from AtlasQuest to Waymark (expected in changelog).
  - *Fix:* Leave unchanged as historical record.

### 1.3 Unused / Dead Files, Components & Routes
- **[P2] Dead modal: `mobile/src/screens/MysteryModal.tsx`** — Imported and mounted in `mobile/src/screens/BoardScreen.tsx:24,103,439`, but `setMysteryOpen(true)` is never called anywhere in the codebase (`setMysteryOpen` only appears twice: declaration and `false` close handler).
  - *Fix:* Either restore the entry point to open `MysteryModal` or remove the dead modal and its mount in `BoardScreen.tsx`.
- **[P2] Dead overlay: `CheckInCelebrationOverlay`** — Rendered in `mobile/src/screens/CheckInModal.tsx:996-1005`, but `setCelebration(...)` is only ever called with `null` in `onDone` (`CheckInModal.tsx:1002`), never triggered with data.
  - *Fix:* Remove the unreachable `celebration` state and overlay or wire it into mid-quest checkpoint completion.
- **[P2] Unused exports in `mobile/src/data/seed.ts:103-104`** — `SEED_PULSE` and `SEED_PARTIES` have 0 external references.
  - *Fix:* Delete `SEED_PULSE` and `SEED_PARTIES`.
- **[P2] Unused export in `mobile/src/components/Badge.tsx:491`** — `PROFILE_SAMPLE_BADGES` is no longer used by `BoardScreen.tsx` (only referenced as a default prop inside `BadgeGrid` itself).
  - *Fix:* Remove `PROFILE_SAMPLE_BADGES` from production code or move it to a dedicated test/fixture file.
- **[P2] Unused component: `NumberTicker` (`mobile/src/components/ui/MagicUI.tsx:7`)** — 0 external references in `mobile/`.
  - *Fix:* Remove `NumberTicker` to reduce dead code.
- **[P2] Dead/uncalled backend endpoints (not used anywhere in `mobile/src/`)**:
  - `POST /v1/auth/logout` (`backend/app/api/v1/routes.py:394`) — legacy refresh tokens are never revoked on sign-out.
  - `POST /v1/auth/password/reset` (`backend/app/api/v1/routes.py:400`) — no password-reset UI exists in `mobile/`.
  - `GET /v1/me/export` (`backend/app/api/v1/routes.py:290`) — `BoardScreen.tsx:403` calls local `exportMyData()` instead.
  - `GET /v1/users/{handle}` (`backend/app/api/v1/routes.py:428`) — no public profile viewer screen exists.
  - `DELETE /v1/users/{handle}/block` (`backend/app/api/v1/routes.py:461`) — no unblock UI exists.
  - `GET /v1/nominations` (`backend/app/api/v1/routes.py:604`) — no nomination status list UI exists.
  - `POST /v1/mystery/notes`, `POST /v1/mystery/advance`, `POST /v1/mystery/repair`, `GET /v1/mystery` (`routes.py:570-600`) — unreachable because `MysteryModal` has no trigger.
  - *Fix:* Wire `/v1/auth/logout` and `/v1/me/export` immediately and either build UI for or remove unused v1 endpoints.

---

## 2. Critical Bugs & Logic Flaws (P0/P1)

- **[P0] Sync blocking DB snapshot save inside `async def` middleware** — `backend/app/main.py:155,207-217` runs synchronous `db_store.save_from(store)` (network Postgres roundtrip + `json.dumps` of the entire in-memory database) or `sqlite_store.save_from(store)` directly inside the `async def observability_and_rate_limit` middleware after every `POST`/`PUT`/`PATCH`/`DELETE` with `status_code < 400`, blocking the entire FastAPI asyncio event loop.
  - *Fix:* Offload persistence calls with `starlette.concurrency.run_in_threadpool` or switch to per-entity async Postgres writes inside the route/service layer.
- **[P0] Silent data loss on DB load/save failure** — `backend/app/main.py:73-74` catches `Exception` on startup `db_store.load_into(store)` and continues running with an empty `InMemoryStore()`, and `backend/app/main.py:212-215` catches `Exception` on `db_store.save_from(store)` and still returns `200 OK` to the client.
  - *Fix:* Fail fast on startup DB load failure in `staging`/`production` and return `503` (or abort the request) if persisting a mutation fails.
- **[P0] Missing transaction / lost-update race condition on snapshot persistence** — `backend/app/main.py:212-215` saves the whole store snapshot *after* the route handler finishes and releases `store.lock`, so two concurrent mutations can persist out of order or overwrite newer state if the app scales past 1 worker/instance.
  - *Fix:* Replace whole-store snapshot dumps with row-level Postgres transactions using unique constraints and atomic `UPDATE`s.
- **[P0] Account deletion has zero confirmation dialog** — `mobile/src/screens/BoardScreen.tsx:427-432` calls `deleteAccount()` directly on a single tap of the `"Delete account"` row, immediately issuing `DELETE /v1/me` and wiping local state.
  - *Fix:* Gate `deleteAccount()` behind an explicit confirmation modal requiring a second tap (or handle confirmation).
- **[P1] Contradictory badge counts across `Progress` and `More` tabs** — `mobile/src/screens/BoardScreen.tsx:299` displays `BADGES EARNED` as `badges.length` (which counts *every* spot badge + quest completion badge, e.g. `3` for `q_neighbourhood`), while `BoardScreen.tsx:146-153,383` renders the Trophy Case on the `More` tab using `quests.filter(q => q.cleared_spots >= q.total_spots)` (which counts only quest completion badges, e.g. `1`).
  - *Fix:* Derive both the `Progress` badge KPI and the `More` Trophy Case from the same canonical source (or label them distinctly as `Spot Pins` vs. `Quests Completed`).
- **[P1] `BoardScreen` `myPosts` and `KMS TRAVELLED` silently truncate after 20 global posts** — `mobile/src/screens/BoardScreen.tsx:116-134` computes `myPosts` and `totalKms` by filtering `pulse` (fetched from `/v1/pulse` with default `limit=20` in `routes.py:356`), so once 20 newer global posts exist, a user's `Activities` tab, `activitiesCount`, and `KMS TRAVELLED` KPI drop to `0`.
  - *Fix:* Fetch the user's own posts and aggregated distance from a dedicated backend field on `/v1/me/board` instead of filtering the global feed page.
- **[P1] Stale closure / lost-update races in `AppContext.tsx`** — `toggleKudos` (`AppContext.tsx:785-812`), `toggleBookmark` (`837-851`), `createParty` (`853-874`), `completeOnboarding` (`545-597`), and `checkInSpot` (`599-783`) capture `state` in `useCallback` and call `persist({ ...state, ... })` instead of reading `stateRef.current` or using functional state updates; overlapping calls with the 15s `refreshFeed()` interval (`AppContext.tsx:829-835`) can silently overwrite each other.
  - *Fix:* Update `persist` to accept an updater `(prev: PersistedState) => PersistedState` (or always read `stateRef.current`).
- **[P1] Phantom `kudos_count=1` on every newly created post** — `backend/app/domain/services.py:1174` initializes `PulsePost.kudos_count=1` while leaving `kudos_by_user` empty, so the backend reports `1 gave kudos` with `liked_by_me=False` (and liking your own post jumps it to `2`).
  - *Fix:* Initialize `kudos_count=0` in `CheckInService.complete_check_in` (and `0` with `liked_by_me: false` in `AppContext.tsx:734-735`).
- **[P1] `toggleKudos` does not update `stories`** — `mobile/src/context/AppContext.tsx:793-809` updates `pulse` only, leaving `stories` stale.
  - *Fix:* Apply the kudos toggle update to both `pulse` and `stories`.
- **[P1] `verifyEmailOtp` and `loginWithOAuth` drop `refresh_token`** — `backend/app/api/v1/routes.py:194,225` returns `refresh_token` for both `/v1/auth/oauth` and `/v1/auth/email-otp/verify`, but `mobile/src/context/AppContext.tsx:419-424,462-467` ignores it and never persists `refreshToken`.
  - *Fix:* Persist `refreshToken: res.refresh_token ?? null` and `authProvider: 'legacy'` in both handlers.
- **[P1] `signOut` never revokes legacy refresh tokens on the server** — `mobile/src/context/AppContext.tsx:899-908` only calls `supabaseSignOut` when `authProvider === 'supabase'`; legacy JWT sessions never call `POST /v1/auth/logout`.
  - *Fix:* Call `POST /v1/auth/logout` with `state.refreshToken` during `signOut` when signed in via legacy auth.
- **[P1] `PulseService.list_stories` ignores block lists** — `backend/app/domain/services.py:1249-1267` does not filter `self._store.blocks_by_user` (unlike `list_feed` at `services.py:1227`), so blocked users still appear in the 24h stories bar.
  - *Fix:* Exclude `blocked` user IDs in `PulseService.list_stories` just as `list_feed` does.
- **[P1] `SocialService.list_comments` skips post-existence and author-block checks** — `backend/app/domain/social_services.py:149-165` returns `[]` for nonexistent post IDs and filters commenters by the caller's block list, without checking if the caller is blocked by the post author.
  - *Fix:* Verify the post exists (`404` otherwise) and exclude comments on posts owned by users who blocked the caller.
- **[P1] `AppContext` startup cache wipes non-`q_neighbourhood` quests** — `mobile/src/context/AppContext.tsx:197-205` checks `parsed.quests.every((q) => q.id === 'q_neighbourhood')` and replaces the cached list with `SEED_QUESTS` if any other quest ID exists.
  - *Fix:* Remove the hardcoded `'q_neighbourhood'` filter and trust the backend `/v1/quests` response.
- **[P1] `QuestCompleteModal` "Post to feed" button is a no-op** — `mobile/src/screens/CheckInModal.tsx:983-990` ignores `finalCaption` in `onPublish` and only shows a `"Posted to feed"` toast because the post was already published during `handleSave` before the modal even opened.
  - *Fix:* Defer the `publishToPulse` call (or update the caption via an API endpoint) until the user taps `"Post to feed"` in `QuestCompleteModal`.
- **[P1] Offline queued check-ins drop `routePoints`** — `mobile/src/context/AppContext.tsx:654-662,937-949` does not include `routePoints` in `QueuedCheckIn`, so offline check-ins lose their recorded GPS trail when flushed later.
  - *Fix:* Persist `routePoints` in `QueuedCheckIn` and pass it when flushing to `/v1/check-ins/complete`.
- **[P1] `CheckInModal` GPS jitter filter holds stale `routePoints` length closure** — `mobile/src/screens/CheckInModal.tsx:307` initializes `lastTrailPt` from `routePoints` inside a `useEffect` whose dependency array is `[onAddRoutePoint, recording]`, so resuming/reopening uses a stale reference; additionally `onAddRoutePoint` is an inline arrow in `App.tsx:143` (`(pt) => setRoutePoints(...)`), tearing down and restarting `watchPosition` on every single render of `Shell` (every 1s timer tick!).
  - *Fix:* Wrap `onAddRoutePoint` in `useCallback` in `App.tsx` so `watchPosition` is not torn down and re-subscribed every second while recording.
- **[P2] `ResendEmailSender` passes `extra={...}` dict to `structlog`** — `backend/app/infra/email.py:55,112-119,129` and `DevLogEmailSender` pass `extra={...}` (stdlib logging idiom) to `structlog`, nesting fields under `"extra"` instead of top-level JSON keys (`request_id`, `error_code`).
  - *Fix:* Pass `request_id=request_id, error_code=...` as top-level keyword arguments to `structlog`.
- **[P2] `exportMyData` discards its own output** — `mobile/src/screens/BoardScreen.tsx:403-409` calls `exportMyData()`, ignores the returned JSON string, and shows a toast `"Data summary generated."` without downloading or sharing anything.
  - *Fix:* Call `GET /v1/me/export` and trigger a browser Blob download on Web or `Share.share` on native.
- **[P2] Unhandled `refreshFeed()` error / silent auth expiry** — `mobile/src/context/AppContext.tsx:814-827` swallows all errors in `refreshFeed()` (`catch {}`) without logging or surfacing persistent auth failure.
  - *Fix:* On `ApiError` with status `401` after refresh fails, clear the session and prompt the user to sign in again.

---

## 3. Silent Fallbacks & Hardcoded Data

### 3.1 Silent Fallbacks to Mock/Demo/Cached Data on Error
- **[P1] `completeOnboarding` silently falls through to local demo update on network error** — `mobile/src/context/AppContext.tsx:557-573` only rethrows `ApiError`; if `fetch` throws a timeout/network error, execution falls straight through to `persist({ ...state, profile: updatedProfile, onboardingCompleted: true })`, faking success locally while the server never recorded onboarding.
  - *Fix:* Return or rethrow after the `catch` block for authenticated (non-demo) users so network failures surface an error toast instead of pretending onboarding succeeded.
- **[P1] Startup backend sync silently swallows all errors** — `mobile/src/context/AppContext.tsx:221-225` catches all failures from `/v1/me/board`, `/v1/quests`, `/v1/pulse`, and `/v1/pulse/stories` and silently keeps stale `AsyncStorage` state.
  - *Fix:* Surface a non-blocking offline banner or retry affordance when authenticated startup sync fails.
- **[P1] `BoardScreen` and `PulseScreen` silently ignore `/v1/users/me/following` failures** — `mobile/src/screens/BoardScreen.tsx:111-114` and `mobile/src/screens/PulseScreen.tsx:62-66` use `.catch(() => {})`, silently showing `0 following` and resetting all `Follow` buttons.
  - *Fix:* Log/surface a warning toast or retry when the following list fails to load.
- **[P1] `PartiesScreen` silently ignores `/v1/leagues/me` and `/v1/relics` failures** — `mobile/src/screens/PartiesScreen.tsx:51-57` uses `.catch(() => {})`, leaving the user looking at a single-row local leaderboard or `"No active relics yet"`.
  - *Fix:* Track loading/error state for leagues and relics and display a retry message on failure.
- **[P1] `OnboardingScreen` silently marks handles as `"taken"` on network error** — `mobile/src/screens/OnboardingScreen.tsx:148` uses `.catch(() => setHandleState('taken'))`, misleading users into thinking an available handle is already taken when offline or when the backend fails.
  - *Fix:* Add an `'error'` state to `handleState` and display `"Could not check handle availability"` instead of `"taken"`.
- **[P1] `UserSearchModal` silently returns `[]` on search error** — `mobile/src/screens/UserSearchModal.tsx:54` uses `.catch(() => setResults([]))`, showing `"No explorers found"` on server/network errors.
  - *Fix:* Show an error state with retry instead of masquerading errors as empty results.
- **[P1] `QuestsScreen` & `PartiesScreen` silently fake success in demo mode** — `mobile/src/screens/QuestsScreen.tsx:107-108` (`submitNomination`) shows `"Nomination queued"` without persisting anything, and `mobile/src/screens/PartiesScreen.tsx:92-104` (`handleStamp`) shows `"Relic stamped"` without updating `relics` state.
  - *Fix:* Either persist demo mutations locally or clearly indicate demo mode disables server submissions.
- **[P2] `offlineQueue.ts` silently drops snaps larger than 100 KB** — `mobile/src/services/offlineQueue.ts:44-45` filters out `u.length > 100_000` with no user warning.
  - *Fix:* Notify the user when an offline photo is too large to queue, or store it via `expo-file-system`.
- **[P2] `AppContext.tsx` silently strips gallery images >100 KB from `AsyncStorage`** — `mobile/src/context/AppContext.tsx:147-151` replaces oversized `image_data_url` with `''` on persist, causing blank gallery tiles after reload in local/demo mode.
  - *Fix:* Rely on GCS signed URLs for authenticated users and warn in demo mode when local photos exceed storage limits.
- **[P2] `MysteryModal` falls back to hardcoded `DEFAULT_MYSTERY` on error** — `mobile/src/screens/MysteryModal.tsx:41-59,80-86` initializes state with hardcoded `Horizon #04` (`Kyoto, JP`, `UTC+9`) and keeps it on fetch failure.
  - *Fix:* Render a loading/empty state until `/v1/mystery` succeeds.
- **[P2] `AppContext.tsx` `useEffect` offline flush silently swallows errors** — `mobile/src/context/AppContext.tsx:961` has `.catch(() => {})`.
  - *Fix:* Surface a warning toast if flushing queued check-ins throws an unexpected error.

### 3.2 Hardcoded Quests, Badges, Users, Counts & Coordinates
- **[P1] Hardcoded quest & exact GPS coordinates in `mobile/src/data/seed.ts:53-101`** — `SEED_QUESTS` hardcodes `q_neighbourhood`, `Sanjay Kirana Store` (`22.527571, 88.388681`), and `Sminka` (`22.52762, 88.38848`) as `DEFAULT_STATE.quests` in `AppContext.tsx:117`.
  - *Fix:* Start authenticated state with `quests: []` and load quests strictly from `/v1/quests`, reserving `SEED_QUESTS` for explicit demo mode only.
- **[P1] Hardcoded quest & exact GPS coordinates in `backend/app/infra/store.py:131-177`** — `q_neighbourhood` (`Sanjay Kirana Store` `22.527571, 88.388681` and `Sminka` `22.52762, 88.38848`) is hardcoded in Python.
  - *Fix:* Load quests and badges from Postgres (`app.quests`, `app.spots`, `app.badges`) rather than Python seed constants.
- **[P2] Hardcoded default map coordinates in `mobile/src/components/ui/LiveMapView.tsx:29`** — `center = { lat: 22.527571, lng: 88.388681 }` (author's neighborhood in Kolkata).
  - *Fix:* Default `center` to a neutral fallback (or user's coarse macro-region) when no GPS fix or checkpoint exists.
- **[P2] Hardcoded trend chart history in `mobile/src/screens/BoardScreen.tsx:32-44`** — `TrendChart` hardcodes the first 8 weeks to flat `y = 76` with no real backend weekly aggregation.
  - *Fix:* Return real weekly point buckets from `/v1/me/board` or hide the 12-week chart until historical data exists.
- **[P2] Hardcoded badges in `mobile/src/components/Badge.tsx:491-536`** — `PROFILE_SAMPLE_BADGES` hardcodes 6 sample badges (`Triund Ridge`, `Pine Switchbacks`, `Gallu Devi Trailhead`, `First Footstep`, `Squad Up`, `Heat Streak`).
  - *Fix:* Remove from production source or move under a storybook/test fixtures directory.
- **[P2] Hardcoded league & relic seed users in `backend/migrations/002_seed_catalog.sql:31-42`** — Seeds fake users (`maya_trails`, `leo_roams`, `arjun_peaks`, `sara_maps`, `kenji_paths`) with fixed points (`680`, `510`, `420`, `290`, `180`).
  - *Fix:* Separate demo/dev fixtures from production schema migrations.
- **[P2] Hardcoded `Buddy` / `Horizon #04` / `Drifter #12` in `backend/app/domain/phase2_services.py:66-85,143-155` and `mobile/src/screens/MysteryModal.tsx:41-59`** — Hardcoded fake buddy personas, regions (`Kyoto, JP`, `Alps, CH`), and seed notes.
  - *Fix:* Match real opted-in users or gate Mystery Buddy behind a feature flag until matchmaking is implemented.
- **[P2] Hardcoded `"Trail Tier · Week 52"` in `backend/app/domain/phase2_services.py:290`** — Week number is hardcoded instead of computed from the current ISO week.
  - *Fix:* Compute the week label dynamically using `datetime.now(timezone.utc).isocalendar().week`.
- **[P2] Hardcoded `kudos_count=1` in `backend/app/domain/services.py:1174` and `mobile/src/context/AppContext.tsx:734`** — Every new post starts with 1 fake kudos.
  - *Fix:* Initialize `kudos_count` to `0`.
- **[P2] Hardcoded placeholder `"Completed the full loop across Picnic Garden..."` in `mobile/src/screens/QuestCompleteModal.tsx:113`** — City-specific placeholder text.
  - *Fix:* Use a region-agnostic placeholder such as `"Add a note about this quest..."`.
- **[P2] Hardcoded `MACRO_REGIONS` and `AVATAR_PRESETS` duplicated across `backend/app/domain/constants.py:25-44` and `mobile/src/data/seed.ts:3-22`** — Lists have already drifted (`seed.ts` includes `'Picnic Garden, Kolkata, IN'`, while `constants.py` does not).
  - *Fix:* Treat `/v1/meta/options` as the single source of truth.

---

## 4. API Contract Mismatches

- **[P1] `NotificationModel.kind` union mismatch** — Backend (`backend/app/domain/models.py:55`) emits `Literal["kudos", "comment", "follow", "badge", "squad_invite"]`, whereas mobile (`mobile/src/types/domain.ts:148`) declares `'follow' | 'comment' | 'kudos' | 'system'` (missing `'badge'` and `'squad_invite'`, and declaring unused `'system'`).
  - *Fix:* Update `NotificationModel['kind']` in `mobile/src/types/domain.ts` to `'kudos' | 'comment' | 'follow' | 'badge' | 'squad_invite'`.
- **[P1] `signup`, `login`, `oauth`, `verifyEmailOtp` ignore backend fields** — `mobile/src/context/AppContext.tsx:419-424,462-467` omits `refresh_token` returned by `/v1/auth/oauth` (`routes.py:194`) and `/v1/auth/email-otp/verify` (`routes.py:225`).
  - *Fix:* Save `refresh_token` into `PersistedState` for all auth flows.
- **[P1] `CompleteCheckInRequest` sends unused legacy `snap_base64` alongside `snap_base64_list`** — `mobile/src/context/AppContext.tsx:627-628,944-945` sends both fields on every check-in, doubling base64 payload size on the wire (up to ~1.3x–2x larger JSON body for single-photo check-ins).
  - *Fix:* Send only `snap_base64_list` from mobile (and deprecate `snap_base64` in `CompleteCheckInRequest`).
- **[P2] `GET /v1/relics` called without auth token** — `mobile/src/screens/PartiesScreen.tsx:55` calls `apiRequest<RelicItem[]>('/v1/relics')` without passing `token`, which works today because `routes.py:624` is unauthenticated but is inconsistent with `/v1/leagues/me` and breaks if auth is added later.
  - *Fix:* Pass `{ token }` when calling `/v1/relics` from `PartiesScreen.tsx`.
- **[P2] `GET /v1/pulse` pagination header `X-Next-Cursor` is ignored by mobile** — Backend (`backend/app/api/v1/routes.py:364-365`) emits `X-Next-Cursor`, but `apiRequest` (`mobile/src/services/api.ts:72-93`) discards response headers and `AppContext` never passes `?cursor=...`.
  - *Fix:* Return pagination metadata in the JSON envelope (e.g., `next_cursor`) or expose headers in `apiRequest` for infinite scroll.
- **[P2] `GET /v1/me/board` returns `level_progress` but mobile ignores it** — `backend/app/domain/services.py:745` returns `level_progress`, which is absent from `AppContext.tsx:212-218,251-257` TypeScript response types.
  - *Fix:* Add `level_progress` to `AppContext`'s `/v1/me/board` typing and render it on `BoardScreen`.
- **[P2] `CompleteCheckInRequest` response missing from `AppContext` typing** — `CheckInService.complete_check_in` returns `quest_completed`, `cleared_spots`, `total_spots`, `pulse_post`, `snap_saved`, `snaps_saved`, etc., while `AppContext.tsx:611` types only `{ total_award, badge_unlocked }`.
  - *Fix:* Define a shared response type for `/v1/check-ins/complete` and consume `quest_completed` directly instead of recomputing it client-side in `CheckInModal.tsx:523`.

---

## 5. Security & Boundary Violations

- **[P0] Exact GPS coordinates leak in public feed & stories via `route_points`** — `backend/app/domain/privacy.py:19-36` (`FORBIDDEN_PUBLIC_KEYS`) does **not** include `route_points`, and `PrivacySanitizer.sanitize_pulse_post` (`privacy.py:105`) exposes `post.route_points` verbatim. `CheckInService.complete_check_in` (`services.py:1148-1150`) stores client-supplied raw GPS coordinates rounded to 5 decimal places (~1.1 m precision!) with **zero** start/end privacy trimming (200 m buffer). This directly contradicts `README.md:57` ("Exact GPS & timestamps are NEVER exposed on public feeds").
  - *Fix:* Trim at least 200 m from the start and end of public `route_points` (and strip `route_points` for `private`/`friends_only` posts or near a user's `home_lat`/`home_lng`).
- **[P0] Tracked SQLite database file committed to git (`backend/waymark.db`)** — `git ls-files` confirms `backend/waymark.db` is tracked in git while `.gitignore` does not exclude `*.db`.
  - *Fix:* Add `*.db` / `*.db-wal` / `*.db-shm` to `.gitignore`, remove `backend/waymark.db` from git tracking (`git rm --cached`), and verify no sensitive accounts/hashes were committed in history.
- **[P0] Incomplete Row-Level Security (RLS) in `migrations/004_rls_and_app_user.sql`** — `004_rls_and_app_user.sql:14` runs `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA app TO app_user`, yet lines `17-21` only enable RLS on 5 tables (`users_profile`, `check_ins`, `user_badges`, `gallery_snaps`, `pulse_posts`), leaving `app.kv_snapshot`, `app.auth_accounts`, `app.email_otps`, `app.refresh_tokens`, `app.follows`, `app.comments`, `app.notifications`, `app.blocks`, `app.reports`, `app.mystery_state`, `app.nominations`, and `app.audit_logs` completely unprotected by RLS.
  - *Fix:* Revoke `app_user` grants from auth/secret tables (`kv_snapshot`, `auth_accounts`, `email_otps`, `refresh_tokens`) and enable RLS policies on every remaining user-data table.
- **[P1] Mobile hits Supabase Auth directly (dual auth surface), not domain data** — `mobile/src/services/supabase.ts` does **not** bypass FastAPI to read/write domain tables (it only calls `/auth/v1/signup`, `/auth/v1/token`, `/auth/v1/logout`). However, having both Supabase Auth and legacy FastAPI `/v1/auth/*` active creates inconsistent account linking: if a Supabase user shares an email with a legacy account, `backend/app/domain/services.py:372` skips updating `accounts_by_email` and silently creates a second profile.
  - *Fix:* Choose a single authoritative auth provider (Supabase Auth **or** FastAPI JWT) and disable the alternate signup/login path in production.
- **[P1] `AuthService.verify_token` hits external JWKS on every invalid token** — `backend/app/domain/services.py:338-347,406-409` calls `PyJWKClient(f"{supabase_url}/auth/v1/.well-known/jwks.json", timeout=5)` whenever local HS256 verification fails and `supabase_jwt_secret` is unset/mismatched, creating a DoS amplification vector via bogus Bearer tokens.
  - *Fix:* Cache the `PyJWKClient` instance at startup and reject tokens lacking a valid Supabase `iss` before fetching JWKS.
- **[P1] `PrivacySanitizer.sanitize_profile_public` exposes internal UUID `id`** — `backend/app/domain/privacy.py:61` returns `"id": profile.id` on public search (`GET /v1/users/search`), public profile (`GET /v1/users/{handle}`), and auth responses.
  - *Fix:* Omit internal `id` from public search/profile payloads (key public routes strictly on `handle`) and return `id` only on `/v1/me/*` endpoints.
- **[P1] `DevLogEmailSender` logs plaintext OTP codes** — `backend/app/infra/email.py:53-54` logs `dev_otp_code` when `log_code=True` (enabled for `env in {"development", "test"}` in `main.py:113`).
  - *Fix:* Ensure `ENV=production` or `ENV=staging` is strictly enforced on all hosted environments and consider masking OTP codes even in development logs.
- **[P1] `docker-compose.yml` uses hardcoded weak dev secrets and `--forwarded-allow-ips=*`** — `docker-compose.yml:26-27` defaults `APP_SECRET_KEY`/`LOG_HASH_SECRET` to `dev-*` strings and `backend/Dockerfile:22` runs uvicorn with `--forwarded-allow-ips=*`.
  - *Fix:* Restrict `--forwarded-allow-ips` to the trusted proxy CIDR/Cloud Run ingress where applicable and never reuse compose defaults outside localhost.
- **[P2] `OnboardingScreen` calls public OpenStreetMap Nominatim directly from client browsers** — `mobile/src/screens/OnboardingScreen.tsx:194,254` sends user location queries and coarse lat/lng directly to `nominatim.openstreetmap.org` (exposing client IP + approximate coordinates to a third party and violating Nominatim rate limits at scale).
  - *Fix:* Proxy and cache geocoding requests through a rate-limited backend endpoint.
- **[P2] `LiveMapView.tsx` iframe uses `sandbox="allow-scripts allow-same-origin"` and `postMessage('*', ...)`** — `mobile/src/components/ui/LiveMapView.tsx:266,281,291,316` combines `allow-scripts` with `allow-same-origin` and broadcasts messages with target origin `'*'`.
  - *Fix:* Remove `allow-same-origin` from the iframe sandbox if not required and validate `event.origin` on `message` listeners.
- **[P2] In-memory sliding-window rate limiter does not share state across instances** — `backend/app/infra/rate_limit.py:18` stores buckets per process and resets on cold starts.
  - *Fix:* Swap to Redis/Upstash behind the existing `RateLimiter` protocol before scaling past `max-instances=1`.
- **[P2] Missing `timeout` / retry on `ResendEmailSender`** — `backend/app/infra/email.py:62,99` has a 5s timeout but zero bounded retry with backoff on transient `5xx`/`URLError`.
  - *Fix:* Add 1–2 bounded retries with short exponential backoff for transient `5xx`/network errors.

---

## 6. Test & CI Coverage Gaps

### 6.1 What `uv run pytest` Currently Tests (**42 passing tests**)
1. `backend/tests/test_api_and_security.py` (16 tests): health/readiness probes, `PrivacySanitizer` GPS/timestamp stripping (**note:** does not assert `route_points` trimming!), EXIF strip via Pillow, handle validation & conflict, check-in nonce replay/mock/snap bonus, `DELETE /v1/me` soft delete, prod dev-secret rejection, `simulate_at_spot` prod block, duplicate spot & geofence miss, rate limiter 429 & eviction, pulse empty/kudos/bookmark/party, expired nonce eviction, multi-snap single bonus, coarse home location & proximity filter, full traced route preservation (**actively locks in the `route_points` exposure!**), quest completion badge & visited spots.
2. `backend/tests/test_email_otp.py` (6 tests): OTP happy path & single-use, wrong code & cooldown, unknown email 404, duplicate signup 409 & password preservation, already-verified OTP 409, staging Supabase OTP disable (410).
3. `backend/tests/test_persistence_and_stories.py` (3 tests): level progress math, cross-user feed & 24h story expiry, SQLite persistence roundtrip.
4. `backend/tests/test_phase2.py` (8 tests): mystery buddy note-token gating, nomination safety gate, relic chain-of-custody & shadow league, mystery advance prod block, nomination word boundary & cap, check-in object store integration, GCS SDK calls (mocked), GCS IAM signing (mocked).
5. `backend/tests/test_postgres.py` (7 tests): Postgres parameterized queries (**mocked** `psycopg_pool`), `/readyz` in-memory, media GIF/size rejection, Supabase JWT auto-provision, signup/login refresh token & auth rate limit, legacy PBKDF2 verify, Postgres `kv_snapshot` roundtrip (**mocked** `psycopg_pool`).
6. `backend/tests/test_production_social.py` (2 tests): follow/comment/notify/search/block/report/join squad, refresh token rotation & password reset.

### 6.2 What `.github/workflows/` Currently Runs
- **`ci.yml`:**
  - `backend` job: spins up `postgis/postgis:16-3.4`, runs `psql` idempotency check on `migrations/001..004` (twice each), runs `ruff check app tests` with **`continue-on-error: true`** (advisory only!), runs `mypy app`, runs `uv run --extra dev pytest -v`.
  - `mobile` job: runs `npm ci` and `npm run typecheck` (`tsc --noEmit`).
- **`deploy.yml`:**
  - Runs `verify-backend` (`pytest -q`, **without** Postgres service, `mypy`, or `ruff`) and `verify-mobile` (`tsc --noEmit`).
  - Conditionally deploys `mobile-ota` (EAS Update) and `backend-cloudrun` (Cloud Run) + smoke tests `/readyz`.
  - Builds and deploys Web PWA to GitHub Pages + smoke tests HTTP headers.

### 6.3 Major Test & CI Gaps
- **[P0] Zero real PostgreSQL integration tests** — `backend/tests/test_postgres.py` mocks `psycopg_pool` with `FakeCursor`/`FakePool`; no test executes SQL against the PostGIS container in `ci.yml`, verifies `app.kv_snapshot`, or tests `004_rls_and_app_user.sql` RLS policies as `app_user`.
  - *Fix:* Add a Postgres integration test suite gated on `DATABASE_URL` in `ci.yml` that runs queries and RLS assertions as `app_user`.
- **[P0] `PrivacySanitizer` test never asserts `route_points` privacy** — `test_api_and_security.py:508` (`test_public_pulse_preserves_full_traced_route`) actually enforces keeping exact coordinates in public responses.
  - *Fix:* Update the test to assert that public `route_points` trim start/end buffers and never leak exact home/spot coordinates.
- **[P1] `ruff` lint is non-blocking (`continue-on-error: true`)** — `.github/workflows/ci.yml:45-47` allows lint failures to pass CI silently.
  - *Fix:* Clear existing lint findings and remove `continue-on-error: true`.
- **[P1] Zero mobile unit or E2E tests** — `mobile/package.json` has no Jest/Vitest, Playwright, or ESLint scripts (`ci.yml` only runs `tsc --noEmit`).
  - *Fix:* Add ESLint, unit tests for `haversineKm`/offline queue/state reducers, and a Playwright mobile-viewport E2E smoke test.
- **[P1] Zero pytest coverage floor enforced** — `pyproject.toml` installs `pytest-cov` but neither `pyproject.toml` nor `ci.yml` runs `--cov --cov-fail-under=80`.
  - *Fix:* Run `pytest --cov=app --cov-fail-under=80` in `ci.yml`.
- **[P2] No tests for `ResendEmailSender` HTTP error/timeout handling, `PulseService.list_stories` block filtering, `toggle_kudos` phantom count, or `AuthService.verify_token` JWKS caching** — Several P1 bugs found in this audit have no regression tests.
  - *Fix:* Add focused unit tests for each of those behaviors as they are fixed.
- **[P2] `deploy.yml` omits `mypy` and migration checks before deploying to production** — `.github/workflows/deploy.yml:15-28` only runs `pytest -q`.
  - *Fix:* Gate `deploy.yml` on `ci.yml` (or run `mypy` and migration checks inside `verify-backend`).
