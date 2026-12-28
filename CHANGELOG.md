# Changelog

All notable changes to **Waymark** will be documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed
- **Rebrand & Workspace Layout:** Moved all generated code (`backend/`, `mobile/`, `docker-compose.yml`, `.gitignore`, `README.md`, `CHANGELOG.md`) into the `Waymark/` folder and renamed the app, package IDs (`com.waymark.app`), API service (`waymark-api`), invite codes (`WAYMARK-*`), and UI branding from AtlasQuest to **Waymark**.

### Added
- **Architecture & Governance:** Approved v1 architecture design doc (`docs/designs/atlasquest-v1-architecture.md`), `CHANGELOG.md`, `docker-compose.yml`, and `README.md` with Windows local + EAS App Store/Play Store instructions.
- **Backend (`backend/`):**
  - Clean Architecture FastAPI `/v1` gateway (`core/`, `domain/`, `infra/`, `api/v1/`).
  - 12-factor validated config via `pydantic-settings` and structured JSON logging (`structlog` + HMAC-SHA256 `user_id_hash`, `request_id`, `latency_ms`, `error_code`).
  - Health probes: `/healthz` (liveness) and `/readyz` (readiness).
  - In-process sliding-window `RateLimiter` protocol (drop-in swappable to Upstash Redis for Stage 1 multi-instance scale).
  - `PrivacySanitizer` single choke-point stripping exact GPS coordinates, accuracy, raw altitude, and precise timestamps from all public/social payloads.
  - `MediaService.finalize` synchronous Pillow EXIF/XMP/IPTC GPS metadata stripper (`<= 2 MB` limit, pixel-only WebP re-encode).
  - Single-use `check_in_nonce` replay-attack protection bound to `{user_id, spot_id, quest_id}` with 5-minute TTL.
  - Auth & Profile creation APIs: signup/login/demo-token auth, live `@handle` availability check, onboarding completion, macro-region-only privacy defaults, profile export (`GET /v1/me/export`), and soft-delete (`DELETE /v1/me`).
  - Seeded dual-track quests (Expedition, City Micro-Quest, Seasonal Drop, Anywhere), verified spots, enamel badges, Co-op Party Quest demo data, and World Pulse feed.
  - Automated `pytest` suite covering `PrivacySanitizer`, EXIF stripping, `check_in_nonce` replay protection, handle validation/conflict, account deletion, and full happy-path flows.
- **Mobile (`mobile/`):**
  - Expo React Native + TypeScript (`strict: true`) + Expo Router app supporting **iOS, Android, and Web Preview**.
  - Dark-mode-first **iOS-compatible Liquid Glass** theme (`#090D0B` OLED canvas, `expo-blur` fixed-chrome glass tab bar/FAB/modals, solid translucent cards for 60fps Android scrolling).
  - shadcn-inspired component foundation (`components/ui/`) + toast/animation UX (`ToastProvider` modeled on Sonner) + haptic feedback (`expo-haptics`).
  - Full interactive flows working out-of-the-box locally (connects to FastAPI when running, with seamless local demo fallback):
    - Auth / Login / Sign Up (Email, Google/Apple buttons ready for Supabase OAuth)
    - Onboarding Profile Creation (`@handle` live check, display name, enamel avatar picker, macro-region, terrain preference, locked privacy summary)
    - `Pulse` (World Pulse Global/Following/Near You feed + Kudos + Bookmark Quest)
    - `Quests` (Filter by Expedition / City / Seasonal / Anywhere + spot checklist + download offline toggle)
    - `+ Check In` (Live geofence simulation/real GPS + optional live snap capture + stamp unlock + toast + haptic)
    - `Parties` (Co-op Friend Quests with Async Relay progress)
    - `Board` (`Board` pin showcase · `Gallery` live snaps with bottom-right Quest badge · `Activity` timeline · Settings with Data Export & Delete Account)
  - `app.json` + `eas.json` configured for **Google Play Store (AAB)** and **Apple App Store / TestFlight (IPA)** via EAS Build.

### Security
- Blocked `simulate_at_spot` outside `development`/`test` environments (`403 simulation_disabled`).
- Added fail-fast startup validation rejecting `dev-` placeholder secrets (`APP_SECRET_KEY`, `LOG_HASH_SECRET`) when `ENV=production`.
- Rejected duplicate `(user_id, spot_id)` check-ins (`409 spot_already_cleared`) to prevent infinite points farming.
- Evicted empty/stale IP keys from `InMemorySlidingWindowRateLimiter` and expired/used nonces from `CheckInService.create_intent`.
- Zero public exact GPS coordinates or exact UTC timestamps in any public/social response.
- All uploaded snaps pass through EXIF GPS metadata stripping before storage/display.
- No hardcoded secrets; all environment settings validated at startup.

### Fixed
- `PulseService.list_feed` and `PulseScreen` no longer fall back to global posts when `Following` or `Near You` is empty.
- `OnboardingScreen` now checks live handle availability via `GET /v1/profiles/check-handle` and loads `macro_regions` from `GET /v1/meta/options`.
- Removed dead `QuestService.get_quest_and_spot` method and unused `expo-camera`/`expo-location` dependencies/permissions until native capture is wired.
- Guarded `AsyncStorage` persistence against oversized base64 snap blobs (>100 KB).
- Added 6 backend regression tests covering prod secret validation, simulation block, geofence miss, duplicate check-in, rate limiter `429`, empty Pulse filters, kudos/bookmark/party creation, and nonce eviction.
- Finalized Phase 1 multi-snap check-in (`snap_base64_list`, max 3 EXIF-stripped snaps saved to `gallery_snaps` with a single `+15%` bonus cap) and added `test_multi_snap_check_in_saves_all_three_with_single_bonus`.
- Migrated backend infrastructure target from Cloudflare R2 / Supabase to **all-in-one GCP** (Cloud Run + Cloud SQL Postgres/PostGIS + Google Cloud Storage + Secret Manager + Firebase Auth): added `backend/cloudbuild.yaml`, `backend/app/infra/gcs.py`, optional `gcp` dependency extra, and updated `.env`/`.env.example` and `config.py`.
- **Phase 2 complete (`backend/` + `mobile/`):**
  - **Mystery Buddy** (`MysteryBuddyService`, `/v1/mystery`, `MysteryModal.tsx` embedded in `BoardScreen.tsx`): 6-stage gradual reveal, macro-region/timezone privacy, quest-gated short notes (`note_tokens`), advance/re-pair.
  - **Community Spot Nominations** (`NominationService`, `/v1/nominations`, inline card in `QuestsScreen.tsx`): automated Layer 1 Safety Gate rejecting restricted keywords (`private`, `school`, `hospital`, `military`, etc.).
  - **Traveling Digital Relics** (`RelicService`, `/v1/relics`, `PartiesScreen.tsx` `Relics` tab): chain-of-custody stamping using macro-region only.
  - **Shadow Leagues** (`LeagueService`, `/v1/leagues/me`, `PartiesScreen.tsx` `Leagues` tab): weekly matched mini-bracket rankings.
  - Added `backend/tests/test_phase2.py` (all 16 backend tests pass).
- **Phase 3 foundation:**
  - Added `GCSMediaStore.delete_object` (ignores `404`), called on `delete_account` so deleted users' `.webp` snaps are purged from GCS.
  - Added `backend/migrations/001_init_schema.sql` (idempotent Cloud SQL Postgres 16 + PostGIS schema inside private `app` schema with GiST spatial indexes).
  - Wired `expo-location` foreground GPS coordinates & mock-location flag into `CheckInModal.tsx` / `AppContext.tsx`.
  - Added `.github/workflows/ci.yml` running backend `pytest` and mobile `tsc --noEmit` on push/PR.
- Updated `README.md` paths for the `Waymark\` folder.
