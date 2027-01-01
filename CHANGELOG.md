# Changelog

All notable changes to **Waymark** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed (v1.0 Architecture Refinement — Layers 1–5)
- **Navigation & Onboarding (Layer 1):** Locked the `Squads` tab in `FloatingTabBar.tsx` with a lock badge and disabled state so it is unopenable in v1.0. Hidden Apple Sign-In on non-iOS platforms in `AuthScreen.tsx`. Enforced strong passwords (`>= 8 chars`, `>= 1 uppercase`, `>= 1 symbol`) on both client and backend Pydantic schemas (`SignupRequest`, `PasswordResetRequest`), keeping 6-digit email OTP verification. Refactored `OnboardingScreen.tsx` to 3 steps (`Identity + DOB + unique username`, `Activities grid`, `Type of explorer?`) with inline red `"username already exists"` and zero location prompts during onboarding. Added a location permission gate in `CheckInModal.tsx` that redirects back to the previous page if location access is denied or unavailable.
- **Unified Profile & Split (Layer 2):** Extracted `mobile/src/features/profile/` (`ProfileView`, `TrendChart`, `MonthlyStreakMatrix`, `WeeklyStreakStrip`). Rewired both `BoardScreen.tsx` (1,606 → ~510 lines) and `ExplorerProfileModal.tsx` (448 → ~255 lines) to render the exact same 4-tab layout (`Progress`, `Activities`, `Gallery`, `More`), hiding edit/export/sign-out/delete controls on other users' profiles and showing `0 week streak` when `activityCount === 0`.
- **Recording & Post-Trip Flow (Layer 3):** Extracted `recordingMath.ts` and `WebLiveCamera.tsx` into `mobile/src/features/recording/` (re-exported from `CheckInModal.tsx` for full compatibility). Refined `PostTripSheet.tsx` to display a horizontal strip of logged photos and explicit **Post to Feed** / **Save Activity** actions alongside visibility (`Only me` / `Followers` / `Everyone`) and the 24h Story toggle.
- **Feed Modularization (Layer 4):** Extracted memoized `TripFeedCard` and `PulseFeedCard` into `mobile/src/features/feed/`, reducing `PulseScreen.tsx` by 377 lines while keeping `FlatList` virtualization and static map snapshot previews intact.
- **Backend Boundaries & Extensibility (Layer 5):** Extracted `validate_strong_password` to `backend/app/domain/validators.py` and added `docs/BACKEND_MODULARIZATION.md` documenting quest/badge seeding (`data/quests/` + `seed_quests`), god-file split boundaries, and the public `/v1/users/{id}/stats` follow-up contract.

### Changed (M8B — Mobile EAS Production Config & 2026–2027 Store Compliance)
- Hardened `mobile/eas.json`: kept `development` (`developmentClient: true`, `distribution: "internal"`), set `preview` (`android.buildType: "apk"`, `env.EXPO_PUBLIC_DEMO_MODE: "false"`), `production` (`autoIncrement: true`, `android.buildType: "app-bundle"`, `env.EXPO_PUBLIC_DEMO_MODE: "false"`), and populated the `submit.production` skeleton (Android `internal` / `draft`, empty iOS placeholders).
- Installed `expo-build-properties` (SDK 52 compatible) and updated `mobile/app.json`: pinned `jsEngine: "hermes"`, configured Android `compileSdkVersion: 36` / `targetSdkVersion: 36` / `buildToolsVersion: "36.0.0"`, deduplicated `android.permissions`, and removed unused `android.permission.RECORD_AUDIO` (deferred until M11 Voice Postcards). Note: true 16 KB ELF `.so` alignment (Play Store Feb 1, 2027 requirement) requires upgrading Expo SDK 52 → 54+ in a dedicated follow-up before store submission.
- Added iOS `privacyManifests` (`NSPrivacyTracking: false` + Expo required-reason API categories), `LSApplicationQueriesSchemes: ["instagram-stories"]`, `associatedDomains: ["applinks:waymark.app"]`, and Android `intentFilters` for `/trips/`, `/quests/`, and `/join/`. Confirmed `usesAppleSignIn: true` matches `AuthScreen.tsx`.
- Generated static brand assets (`mobile/assets/icon.png` 1024×1024, `mobile/assets/adaptive-icon.png` 1024×1024, `mobile/assets/splash.png` 1284×2778) and replaced stale `#FBFAF8` backgrounds with `#FFFFFF` (splash) and `#5848CC` (adaptive icon).
- Updated `mobile/.env.example` with the 5 missing `EXPO_PUBLIC_*` variables (`EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_PRIVACY_POLICY_URL`, `EXPO_PUBLIC_TERMS_URL`, `EXPO_PUBLIC_ENABLE_V1_2`).
- Hardened `mobile/src/services/api.ts` (and `TripDetailModal.tsx` GPX export) to refuse silent `http://localhost:8000` fallback when `!__DEV__`, exporting `API_CONFIG_ERROR` and rendering an `ErrorBanner` in `mobile/App.tsx` when `EXPO_PUBLIC_API_URL` is missing in a release build.

### Changed (M8A — Backend Production Hardening & Response-Speed Tuning)
- Replaced single-stage `pip install` in `backend/Dockerfile` with a reproducible multi-stage `uv sync --frozen --no-dev --no-install-project --extra gcp --extra observability` build (installing `sentry-sdk[fastapi]` in production), copying `app/`, `alembic/`, `alembic.ini`, and `data/quests/` (omitting archived raw SQL `migrations/`), running as non-root `appuser`, and binding `0.0.0.0:${PORT:-8000}` with `--proxy-headers --forwarded-allow-ips='*' --timeout-keep-alive 30`.
- Added `backend/.dockerignore` excluding `.venv/`, caches, `tests/`, `migrations/`, `waymark.db`, and `.env*` (except `.env.example`).
- Added `GZipMiddleware(minimum_size=500)` in `backend/app/main.py` and HTTP caching helper `backend/app/core/http_cache.py` enforcing `Cache-Control: private, no-store` on auth/me/mutation endpoints and short `public`/`private` `Cache-Control` + weak `ETag` (`304 Not Modified`) on `/v1/quests/nearby`, `/v1/quests/{slug}`, and `/v1/meta/options`.
- Updated `backend/.env.example` to match exact live variable names and removed obsolete `FIREBASE_PROJECT_ID` (also removed from `Settings`).
- Hardened `Settings` validation to fail fast when `ENV=production` if `DATABASE_URL`, `GCS_BUCKET_NAME`, `SUPABASE_URL`, or `SUPABASE_SERVICE_ROLE_KEY` is empty (alongside existing `dev-` secret and wildcard `CORS_ORIGINS` checks).
- Updated `.github/workflows/deploy.yml` Cloud Run flags to `--max-instances=2`, `--memory=1Gi`, and `--no-cpu-throttling`, preserving WIF auth, `--env-vars-file=./cloudrun-env.yaml`, and all existing `--update-secrets` bindings (no `--remove-secrets`).
- Added `docs/DEPLOY_BACKEND.md` runbook covering Supabase pooler `alembic upgrade head`, `seed_quests` CLI, Cloud Run revision rollback, Secret Manager rotation (including optional `SENTRY_DSN` setup), and legacy `waymark-db` retirement verification.
- Added `backend/tests/test_http_cache_and_settings.py`.

### Changed (M7.7B — Native Vector MapLibre SDK Parity)
- Installed `@maplibre/maplibre-react-native` (`10.4.2`, React 18 / Expo SDK 52 compatible) and `expo-constants` in `mobile/package.json` and registered the `@maplibre/maplibre-react-native` plugin in `mobile/app.json` for EAS dev/production builds.
- Upgraded `mobile/src/components/ui/LiveMapView.native.tsx` with a guarded lazy `require` that falls back to SVG `RoutePolyline` only when running inside Expo Go (`ExecutionEnvironment.StoreClient` / `appOwnership === 'expo'`) or when `EXPO_PUBLIC_MAPTILER_KEY` is unset (or if style loading fails).
- Implemented full visual and layer parity with `LiveMapView.web.tsx`: MapTiler light vector style, geodesic waypoint geofence circle polygons (`wm-cp-ring-fill` / `wm-cp-ring-line` dashed), checkpoint dots, recorded route `LineLayer` (`wm-route-line`), start/finish pins (`wm-endpoint-dot`), selected location halo/pin, 2D `#5848CC` diamond user marker + accuracy halo (`MarkerView`), and debounced camera framing.

### Changed (M7.7A — Native Navigation Stack & Deep Linking)
- Installed `@react-navigation/native`, `@react-navigation/native-stack`, `@react-navigation/bottom-tabs`, and `react-native-screens` compatible with Expo SDK 52 (without adding native MapLibre or TanStack Query).
- Added typed route definitions (`mobile/src/navigation/types.ts`), deep-linking config (`mobile/src/navigation/linking.ts`) for `/trips/:tripId`, `/quests/:slug`, `/users/:handle`, and `/join/:code`, and stack screen adapters (`mobile/src/navigation/routeScreens.tsx`).
- Added `"scheme": "waymark"` in `mobile/app.json`.
- Replaced manual `useState<TabKey>` and nested `<Modal>` rendering in `mobile/App.tsx` with `NavigationContainer` + `RootStack.Navigator` + `MainTab.Navigator` using custom `FloatingTabBar`, unlocking native iOS swipe-back, Android hardware back button handling, and screen focus lifecycle (`useFocusEffect` on `PulseScreen`).
- Added optional `presentation?: 'modal' | 'screen'` prop to `TripDetailModal`, `QuestDetailModal`, `ExplorerProfileModal`, and `CheckInModal` while preserving `BoardScreen.tsx` (all 4 Profile sub-tabs, streak dots, 12-week chart, and Export/Delete controls) untouched.

### Changed (M7.6 — Relational Persistence Unification & Single DB Pool)
- Added idempotent Alembic migration `0011_m76_relational_unification` and SQLAlchemy 2.0 ORM models in `backend/app/infra/db_models.py` completing all v1.0 relational tables (`users_profile`, `auth_accounts`, `refresh_tokens`, `email_otps`, `media_assets`, `gallery_snaps`, `check_in_nonces`, `check_ins`, `quest_bookmarks`, `party_quests`, `activities`, `audit_logs`).
- Retired `psycopg_pool.ConnectionPool` (`PostgresStore`), `app.kv_snapshot` `load_into`/`save_from`, and the global `asyncio.Lock` `persist_lock` middleware block from `backend/app/main.py`.
- Consolidated database pooling into a single SQLAlchemy `Engine` (`pool_size=5`, `max_overflow=2`, `pool_pre_ping=True`, `prepare_threshold=None` for Supabase pooler compatibility) and wired `/readyz` to `ping_db(db_engine)`.
- Added one-time idempotent backfill CLI `backend/app/cli/migrate_kv_snapshot.py` for any legacy `app.kv_snapshot` rows.
- Persisted `MediaService`/`AsyncMediaProcessor` upload lifecycle rows to `app.media_assets` and `SocialService` `follow`/`unfollow`/`block`/`unblock`/`submit_report` mutations to PostgreSQL via per-request SQLAlchemy transactions.

### Changed (M7.5F — Perceived Speed, Virtualization, `expo-image`, Token Hygiene & Bundle Slimming)
- Virtualized scrolling lists with `FlatList` (`initialNumToRender={5}`, `windowSize={5}`, `removeClippedSubviews` on native) across `PulseScreen`, `QuestsScreen`, `NotificationsScreen`, `CommentsSheet`, and `UserSearchModal`.
- Memoized `TripFeedCard`, `PulseFeedCard`, `QuestGridCard`, `NotificationRow`, `RoutePolyline`, `Badge`, and `BadgeIcon` with `React.memo` to prevent full-list re-renders.
- Added `expo-image` and themed `AppImage` wrapper (memory+disk caching, 150ms fade transition, `surfaceMuted` placeholder) across Gallery (`thumb_url`), Feed carousel (`feed_url`), `PhotoLightboxModal` (`full_url`), and `Avatar`.
- Completed optimistic UI polish with web-guarded `triggerLightHaptic()`, in-flight double-tap guards, and rollback + error toast on Like/Kudos, Follow/Unfollow, Quest Bookmark, and Trip Visibility switches.
- Replaced remaining raw hex color literals across `mobile/src/screens/` and `mobile/src/components/` with `theme.colors.*` tokens (retaining only the 4 official Google brand SVG hex colors in `AuthScreen.tsx`) and removed 339 LOC of unused exports/styles from `MagicUI.tsx`, `MotionPrimitives.tsx`, and `Primitives.tsx`.

### Added & Fixed (Refinements & Audit Fixes)
- Added `DELETE /v1/trips/{trip_id}` with strict owner enforcement (`403` non-owner, `404` missing) and `TripDetailModal` full-screen map layout with owner-only 3-dots **Delete post** menu and confirmation overlay.
- Added Alembic migration `0007_streak_default_zero` and updated `001_init_schema.sql` and `UserProfile.current_streak_weeks` default from `1` to `0` so new users start at `0 week streak`.
- Viewport-gated `RouteMapPreview` WebGL `MapLibre` mounting on web via `IntersectionObserver` (`rootMargin: '200px 0px'`), falling back to lightweight SVG `RoutePolyline` off-screen to prevent Safari WebGL context eviction and reduce tile requests.
- Compressed custom badge & hero trail PNG assets (~14.0 MB) to high-quality WebP (~0.47 MB, 96.6% reduction) and switched `mobile/App.tsx` to direct `@expo-google-fonts/geist` subpath imports (4 weights instead of 18).
- Moved `Badge.tsx` difficulty tier colors into `mobile/src/theme/tokens.ts` (`colors.difficultyTier`) and aligned the Profile header streak `Flame` icon when streak is `0`.
- Enabled profile navigation from `UserSearchModal` and `CommentsSheet` into `ExplorerProfileModal`, plus full-width `RouteMapPreview` and read-only `TripDetailModal` from other users' profiles.
- Added `backend/tests/test_m6_profiles_safety.py::test_delete_trip_enforces_ownership_and_removes_from_feed` and WebP/IntersectionObserver regression tests in `mobile/tests/p1_regressions.test.mjs`.

### Changed (Map Stack — MapLibre + MapTiler Light Mode)
- Replaced Leaflet + `tile.openstreetmap.org` iframe maps in `LiveMapView` and `RouteMapPreview` with a platform-split **MapLibre (`maplibre-gl`) + MapTiler** architecture (`LiveMapView.types.ts`, `LiveMapView.web.tsx`, `LiveMapView.native.tsx`, `mobile/src/config/mapConfig.ts`).
- Added 12-Factor map provider config reading `EXPO_PUBLIC_MAPTILER_KEY` and `EXPO_PUBLIC_MAP_STYLE_URL` with clean fallback to SVG `RoutePolyline` when unconfigured, offline, on style/tile error, or on `webglcontextlost`.
- Enforced free-tier & leak protections: mount-once GeoJSON `setData` updates (no remount on GPS ticks), strict `map.remove()` unmount cleanup, debounced `fitBounds`/`easeTo` (`350ms`), clamped zoom (`3–17`), background tab pause (`document.hidden`), and static non-interactive `RouteMapPreview`.
- Switched scrolling lists (`PulseScreen`, `BoardScreen`, `ExplorerProfileModal`) and Share Studio (`ShareCardTemplates`, `shareStudio.web.ts`) strictly to `RoutePolyline` / vector-only Canvas rendering (0 WebGL map loads, 0 `tile.openstreetmap.org` or `unpkg.com/leaflet` references remaining).
- Added `EXPO_PUBLIC_MAPTILER_KEY` / `EXPO_PUBLIC_MAP_STYLE_URL` placeholders to `mobile/.env.example`, full setup guide in `docs/MAP_SETUP.md`, and regression tests in `mobile/tests/p1_regressions.test.mjs`.

### Added (M7 — Push Notifications, Real Content, Observability & Polish)
- Added Alembic migration `backend/alembic/versions/0006_m7_push_notifications.py` (`app.device_push_tokens` and `app.notifications` with RLS policies and `app_user` grants) and matching SQLAlchemy ORM models (`DevicePushTokenRow`, `NotificationRow`) in `backend/app/infra/db_models.py`.
- Added `POST /v1/users/me/push-token` and `DELETE /v1/users/me/push-token`, plus `backend/app/infra/push.py` (`ExpoPushNotifier` non-blocking daemon-thread dispatch with timeout & bounded retries, `NoOpPushNotifier` for tests).
- Wired persisted `notifications` rows and non-blocking push dispatch for `follow`, `like`, `comment`, and `badge_earned` (via `QuestEvaluationService.register_hook`).
- Added stricter rate-limit buckets for `/v1/media/presign`, comment writes, and `/v1/reports` alongside `/v1/auth/` using the existing sliding-window limiter.
- Added optional Sentry initialization gated by `SENTRY_DSN` (`observability` extra in `backend/pyproject.toml`) and strict production validation rejecting wildcard `*` in `CORS_ORIGINS` (keeping `PATCH` explicitly allowed).
- Added `data/quests/launch_pack.json` with 12 Eastern India quests (15 total catalog quests, flagged `osm_verification_required: true` for OpenStreetMap coordinate double-check prior to production launch).
- Enabled `edgeToEdgeEnabled: true` in `mobile/app.json` for Android 16 (API 36), added `useSafeAreaInsets` + `LoadingSkeleton`/`ErrorBanner` to `MysteryModal.tsx`, and upgraded `NotificationsScreen.tsx` to use theme `LoadingSkeleton`, `EmptyState`, and `ErrorBanner`.
- Regenerated `mobile/src/types/api.generated.ts` from FastAPI OpenAPI schema and added `backend/tests/test_m7_push_and_hardening.py`.

### Fixed (Route Path Parity & Profile Follow Counts 404)
- `PrivacySanitizer.sanitize_trip_feed_item` and `sanitize_trip_detail` now canonically prefer `detail_polyline` over legacy simplified `feed_polyline` so existing stored trips render the exact recorded path on Feed, Profile → Activities, Explorer Profile, Trip Detail, and Share Studio without leaking `detail_polyline` keys on feed items.
- `CheckInService.complete_check_in` now preserves all validated `route_points` via `sanitize_route_points` instead of downsampling to 60 points.
- `ExplorerProfileModal` now renders `RouteMapPreview` (Leaflet + OpenStreetMap map with full route path) instead of the flat tileless `RoutePolyline` SVG.
- Fixed `scripts/check_prod.ps1` default Cloud Run region (`us-central1`), default API URL, and Cloud Logging filter quoting.
- Redeployed `waymark-api` (`us-central1`) so `GET /v1/users/{user_id_or_handle}/profile` and full-path trip serialization are live instead of the stale revision returning HTTP 404.

### Added (M6 — Profiles, Auth Polish & Store-Mandated Safety)
- Backend profile & safety endpoints: `GET /v1/users/{user_id_or_handle}/profile` (via `PrivacySanitizer`, with follower/following counts, block/follow state, badges, trips, and gallery), `PATCH /v1/users/me`, `DELETE /v1/users/me` (deletes Supabase Auth user via `HttpSupabaseAdminClient` when `SUPABASE_SERVICE_ROLE_KEY` is configured and cleans up/anonymizes trips, comments, likes, follows, blocks, badges, media keys, and profile), and ID-or-handle support on `POST/DELETE /v1/users/{user_id_or_handle}/block`.
- Extended `POST /v1/reports` and `ReportRecord` to support `target_kind: "trip"` alongside `"post"`, `"comment"`, and `"user"`.
- Added `UserBlockRow` (`app.blocks`) and `ContentReportRow` (`app.reports`) ORM models in `backend/app/infra/db_models.py` and Alembic migration `backend/alembic/versions/0005_m6_profiles_safety.py`.
- Added `TripService._can_view` block checks so blocked users' trips are hidden in trip detail and comments as well as feeds.
- Added `backend/tests/test_m6_profiles_safety.py` covering profile sanitization, unauthorized/conflicting edits, blocking hiding trips & comments, report creation for trip/comment/user, and account deletion cleanup with mocked Supabase Admin.
- Mobile M6 polish: added `Followers` count beside `Following` and `Edit profile` button on `BoardScreen`, moved Settings (`Export my data`, `Sign out`, `Delete account` with typed `DELETE` confirmation modal, Privacy Policy, Terms of Service) behind a top-right gear icon (`SettingsModal`), and dedicated the 4th profile sub-tab to `Trophies`.
- Added `EditProfileModal`, `ExplorerProfileModal`, and reusable `ReportBlockMenu` (three-dot Report & Block menu wired on trips, comments, feed posts, and explorer profiles), plus interactive Privacy Policy & Terms links on `AuthScreen`.
- Regenerated `mobile/src/types/api.generated.ts` from FastAPI OpenAPI schema.

### Added
- M5.5 Strava-style Share Studio (`ShareStudioModal`, `ShareCardTemplates`) with 1:1 feed, 9:16 story, and transparent PNG sticker templates mapped to `mobile/src/theme/tokens.ts`.
- Platform-safe share/capture shims (`shareStudio.native.ts` via `react-native-view-shot` + `expo-sharing`, `shareStudio.web.ts` via direct Canvas PNG export with Web Share API / download fallback) and web-safe haptic no-ops.
- Completed trips integration: `TripDetailModal` (`GET /v1/trips/{trip_id}`), `PostTripSheet` after "Finish & sync trip", `RECENT TRIPS` strip on `PulseScreen`, and completed trips inside the Profile `Activities` tab (`BoardScreen`).
- `RoutePolyline` waypoint markers, optional reduced-motion-safe draw-on-mount animation, and custom/transparent background support; replaced native `LiveMapView` placeholder sketch with `RoutePolyline`.
- `docs/design-refs/m5.5.md` design reference mapped to Waymark theme tokens.

### Fixed
- Tightened `gpsFilter.ts` `MAX_ACCURACY_METERS` from `30` to `25` and added a consecutive-point spike guard (`MAX_SPEED_MPS = 12`, `SPIKE_MIN_JUMP_METERS = 40`) without trimming route endpoints.
- `CheckInModal` now displays a checkmark icon only when inside the waypoint geofence (warning icon when out of range).
- Updated `CheckInModal` sharing subtitle to accurately reflect the exact-route policy.

### Added (M5 — Social Graph & Engagement)
- Added Alembic migration `backend/alembic/versions/0004_m5_social_graph.py` (revising `0003_trip_quest_evaluated_at`) defining `app.follows` (`follower_id`, `followee_id`, `created_at`, composite PK, `CHECK (follower_id <> followee_id)`, guarded with `CREATE TABLE IF NOT EXISTS` for databases that already applied `003_social_prod.sql`), `app.likes` (`user_id`, `trip_id`, `created_at`, composite PK), and `app.trip_comments` (`id`, `trip_id`, `user_id`, `body`, `created_at`, `deleted_at`) with RLS policies and `app_user` grants.
- Added `FollowRow`, `LikeRow`, and `TripCommentRow` ORM models in `backend/app/infra/db_models.py`, `TripCommentRecord` in `backend/app/domain/models.py`, and corresponding in-memory collections in `backend/app/infra/store.py`.
- Updated `POST/DELETE /v1/users/{user_id_or_handle}/follow` to resolve either UUID `user_id` or `handle` (idempotent, rejects self-follow with `422`).
- Added `POST/DELETE /v1/trips/{trip_id}/like` (idempotent, updates `trips.like_count` in the same transaction only when a row changes), `GET/POST /v1/trips/{trip_id}/comments` (cursor-paginated, enforces visibility so private/unfollowed trips return `403`), and `DELETE /v1/comments/{comment_id}` (soft-delete via `deleted_at`, allowed for comment author or trip owner, decrements `trips.comment_count` in the same transaction).
- Updated `GET /v1/trips/feed` with `scope=following|discover`, cursor pagination (`cursor`, `limit`, `next_cursor`, `has_next`), and `viewer_has_liked` via `PrivacySanitizer.sanitize_trip_feed_item` (still `feed_polyline` only).
- Added lightweight SVG vector polyline component `mobile/src/components/ui/RoutePolyline.tsx` (using `react-native-svg`, exported from `mobile/src/components/ui/index.ts`) and replaced embedded `<LiveMapView interactive={false} />` in scrolling Feed (`PulseScreen.tsx`) and Activities (`BoardScreen.tsx`) cards.
- Fixed the truncated `"Your stat..."` label in the top feed stories row by hiding the row when no live statuses exist and shortening the self label to `"You"`.
- Updated `toggleKudos` in `mobile/src/context/AppContext.tsx` to perform optimistic updates with rollback and error toast on failure; extended `mobile/src/screens/CommentsSheet.tsx` to support cursor-paginated trip comments and author/owner deletion.
- Regenerated `mobile/src/types/api.generated.ts` from the updated FastAPI OpenAPI schema.
- Added `backend/tests/test_m5_social_graph.py` covering self-follow rejection, idempotent follow/unfollow, duplicate like/unlike, private trip comment auth, author vs trip-owner comment deletion, cursor pagination, `following`/`discover` scopes, and `PrivacySanitizer` gating.

### Added (M4 — Direct Presigned Media Pipeline & Privacy Audit)
- Added M4 presigned upload configuration (`max_presigned_media_bytes = 15 MB`, `media_presign_ttl_seconds = 300`, `media_raw_prefix`, `media_processed_prefix`) in `backend/app/core/config.py`.
- Added `MediaStatus` and `MediaAsset` models in `backend/app/domain/models.py` and `media_assets` store map in `backend/app/infra/store.py`.
- Added `MediaObjectStore` protocol and GCS methods (`generate_presigned_put_url`, `object_exists`, `download_object`) sharing `_iam_signing_kwargs` in `backend/app/infra/gcs.py`.
- Extended `MediaService` and added `MediaProcessor` protocol + `AsyncMediaProcessor` (`BackgroundTasks` + `asyncio.to_thread`) in `backend/app/domain/media.py`: validates `image/jpeg`, `image/png`, `image/webp` up to 15 MB, strips ALL EXIF/XMP/IPTC metadata via fresh pixel copy, generates WebP variants (`thumb` 320px, `feed` 1080px, `full` 2048px), deletes raw unstripped object, sets `exif_stripped_at` when `ready`, and logs structured JSON while marking `failed` on error.
- Added `POST /v1/media/presign`, `POST /v1/media/{media_id}/finalize` (`202 Accepted`), and `GET /v1/media/{media_id}` in `backend/app/api/v1/routes.py`, plus `media_ids` on `CompleteCheckInRequest` (deprecating `snap_base64` / `snap_base64_list`).
- Tightened `PrivacySanitizer` (`backend/app/domain/privacy.py`) to forbid `raw_object_key` and `upload_url`, added `sanitize_gallery_snap`, `sanitize_comment`, `sanitize_party`, and `sanitize_relic`, and routed gallery snaps, comments, parties, and relics through `PrivacySanitizer`.
- Added mobile direct presigned upload service (`mobile/src/services/mediaUpload.ts`) wired into `mobile/src/context/AppContext.tsx` and `mobile/src/screens/CheckInModal.tsx` with explicit `uploading` / `processing` / `error` UI states.
- Added `backend/tests/test_m4_media_and_privacy.py` covering presign validation, `202` finalize + ownership/missing-object checks, real synthetic JPEG EXIF GPS stripping + 3 WebP variants + raw object deletion, failure handling, and `PrivacySanitizer` gating.

### Added (M3 — Offline-First Mobile GPS Tracking & Batch Sync)
- Installed `expo-sqlite`, `expo-task-manager`, and `@react-native-community/netinfo` (Expo SDK 52 compatible) in `mobile/package.json`.
- Updated `mobile/app.json` with iOS `NSLocationAlwaysAndWhenInUseUsageDescription`, `UIBackgroundModes: ["location"]`, Android `ACCESS_BACKGROUND_LOCATION`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_LOCATION`, `expo-location` plugin background/foreground-service flags, and `expo-sqlite` plugin.
- Added pure GPS noise filter (`mobile/src/services/gpsFilter.ts`): `shouldKeepPoint(prev, next)` discards null/invalid/`> 30m` accuracy points, keeps the first point, and accepts subsequent points only when Haversine distance `>= 5m` or elapsed time `>= 30s`.
- Added async `expo-sqlite` buffer (`mobile/src/services/gpsStore.ts`) with `local_trips` and `pending_points` tables (WAL mode, survives app kills), idempotent `client_batch_id` assignment/claiming, and `pending_complete` status tracking.
- Added top-level background location task (`mobile/src/tasks/locationTask.ts`) imported once in `mobile/App.tsx`: writes accepted points directly to SQLite (zero React state mutations or network calls), enables Android foreground service notification and iOS `showsBackgroundLocationIndicator: true` / `pausesUpdatesAutomatically: false`, and falls back to foreground `watchPositionAsync` with a non-blocking warning banner when `TaskManager.isAvailableAsync()` is false (Expo Go / Web).
- Added idempotent batch sync engine (`mobile/src/services/tripSync.ts`) syncing to existing M2 endpoints (`POST /v1/trips`, `POST /v1/trips/{trip_id}/points/batch`, `POST /v1/trips/{trip_id}/complete`) on 25+ unsynced points, 60s online interval, NetInfo reconnect, or Finish Trip, using stable UUID `client_batch_id` (up to 50 points), exponential backoff retries, strict HTTP `200`/`201` check before marking `synced = 1`, and offline `pending_complete` deferral.
- Added `apiRequestWithStatus` in `mobile/src/services/api.ts` and M2 trip DTOs in `mobile/src/types/domain.ts`.
- Wired Start/Stop/Finish trip controls, SQLite recovery on app launch, elapsed time, distance, buffered count (`tabular-nums`), explicit sync status, retry banner, and foreground-only fallback warning into `mobile/App.tsx` and `mobile/src/screens/CheckInModal.tsx` using Strava-style light-mode tokens/primitives.

### Added (M2 — Offline-First Trip Backend & Polyline Simplification)
- Added SQLAlchemy 2.0 + GeoAlchemy2 ORM models (`TripRow`, `TripPointRow`, `TripPointBatchRow`) in `backend/app/infra/db_models.py` and Alembic migration `backend/alembic/versions/0002_m2_trips_polylines.py` revising `0001_m1_quests_badges`, defining `app.trips` (`GEOGRAPHY(LINESTRINGZ, 4326)`, `feed_polyline`, `detail_polyline`, `distance_m`, `elevation_gain_m`, `visibility`, `status`), `app.trip_points` (`GEOGRAPHY(POINTZ, 4326)`, `UNIQUE (trip_id, seq)`), and `app.trip_point_batches` (`client_batch_id` PK) with GiST/feed indexes, RLS policies, and `app_user` grants.
- Added `TripVisibility`, `TripStatus`, `TripPoint`, `TripPointBatch`, and `Trip` domain models in `backend/app/domain/models.py`, in-memory collections in `backend/app/infra/store.py`, and `TripService` (`InMemoryTripRepository` + `PostGISTripRepository`) in `backend/app/domain/trip_service.py` with idempotent batch ingestion, single-transaction completion, PostGIS `ST_Length` & `ST_AsEncodedPolyline(ST_Force2D(ST_SimplifyPreserveTopology(...)), 5)` simplification (`0.0005` feed / `0.00005` detail), elevation gain ignoring deltas `< 2m`, and automatic `QuestEvaluationService.evaluate_linestring(...)` triggering.
- Added `PrivacySanitizer.sanitize_trip_feed_item` (returns `feed_polyline` only, never raw points/`route_geom`/`detail_polyline`) and `PrivacySanitizer.sanitize_trip_detail` in `backend/app/domain/privacy.py`.
- Added Pydantic schemas in `backend/app/api/v1/schemas.py` and `/v1/trips` endpoints in `backend/app/api/v1/routes.py` (`POST /v1/trips`, `POST /v1/trips/{trip_id}/points/batch`, `POST /v1/trips/{trip_id}/complete`, `GET /v1/trips/feed`, `GET /v1/trips/{trip_id}`), wired in `backend/app/main.py`.
- Regenerated `mobile/src/types/api.generated.ts` from the updated FastAPI OpenAPI schema.
- Added `backend/tests/test_m2_trips.py` covering batch insert, ownership checks, duplicate `client_batch_id` idempotency/conflict, `< 2` points `400` guard, polyline simplification & length/elevation threshold, idempotent quest badge triggering, and feed privacy/visibility enforcement.

### Added (M1 — Data-Driven Quest & 2-Layer Badge Engine)
- Added SQLAlchemy 2.0 + GeoAlchemy2 + Alembic setup (`backend/alembic.ini`, `backend/alembic/env.py`, `backend/app/infra/db_models.py`, `backend/app/infra/database.py`, `backend/alembic/versions/0001_m1_quests_badges.py`) in schema `app`, reusing existing `app.users_profile` (UUID PK) with additive server-managed `xp`, `level`, and `country_code` columns, `quests`, `quest_waypoints` (`GEOGRAPHY(POINT, 4326)` + GiST index), `badges` (2-layer `tier`, `emblem_key`, nullable `asset_key`, `design_metadata_json`), `user_quest_progress`, `user_waypoint_completions`, and `user_badges`, complete with `downgrade()` and `app_user` RLS/grants matching `004_rls_and_app_user.sql`.
- Added `QuestEvaluationService` (`backend/app/domain/quest_evaluation.py`) supporting single `(lat, lng)` points and PostGIS `LineString` tracks via `ST_DWithin`, sequential `order_index` enforcement for `is_ordered=true`, single-transaction idempotent `ON CONFLICT DO NOTHING` writes, and a `PostEvaluationHook` registry for future co-op/buddy/XP logic.
- Created `data/quests/sample_pack.json` (3 multi-waypoint quests across `easy`/`moderate`/`hard` tiers, 1 ordered) and idempotent CLI seeder `uv run python -m app.cli.seed_quests data/quests/`.
- Removed hardcoded test quests/badges from `backend/app/infra/store.py`, `mobile/src/data/seed.ts`, `mobile/src/components/Badge.tsx`, and `mobile/src/context/AppContext.tsx`.
- Added `GET /v1/quests/nearby` (paginated), `GET /v1/quests/{slug}`, and `GET /v1/users/me/badges`; updated `CheckInService` to respect `min_waypoints_required`.
- Regenerated `mobile/src/types/api.generated.ts`, updated `Badge.tsx` for `bronze`/`silver`/`gold`/`obsidian` tiers + optional `asset_key` override, and rewired `AppContext.tsx`, `BoardScreen.tsx`, and `QuestsScreen.tsx` so Progress `BADGES EARNED` and More `Trophy Case` both read from `/v1/users/me/badges` (fixing mismatched counts).
- Added `backend/tests/test_m1_quests_badges.py` covering nearby pagination, slug lookup, ordered vs unordered evaluation, idempotent re-submission, post-evaluation hooks, server-managed `xp`/`level`, and seeder idempotency.

### Added (M0.5 — Strava-Style Design System & UI Primitives)
- Updated `mobile/src/theme/tokens.ts` (and added `mobile/src/theme/index.ts`) to the Strava-style clean light-mode palette (`#FFFFFF` canvas, `#F8F9FA` / `#F3F4F6` subtle surfaces, `#E5E7EB` hairline borders, `#5848CC` Waymark Indigo Purple accent with `#4335A7` dark / `#EDE9FE` soft / `#F5F3FF` chart fill, `#111827` / `#4B5563` / `#6B7280` typography, `#059669` / `#D97706` / `#DC2626` semantic colors, and `bronze` / `silver` / `gold` / `obsidian` badge tier colors), spacing scale (`4..40`), radii (`sm`, `md`, `lg`, `pill`), and typography scale (`display`, `h1`, `h2`, `body`, `caption`, `stat` with `tabular-nums`).
- Added reusable UI primitives under `mobile/src/components/ui/`: `Screen.tsx`, `SurfaceCard.tsx`, `AppText.tsx`, `AppButton.tsx` (with `expo-haptics` and loading/disabled states), `StatBlock.tsx`, `StateViews.tsx` (`LoadingSkeleton`, `EmptyState`, `ErrorBanner` with Retry), and barrel `index.ts`.
- Reskinned `BoardScreen.tsx` in place using theme tokens (preserving all 4 profile sub-tabs, weekly streak dots, 12-week chart, `Export my data`, and `Delete account` controls) and preserved `FloatingTabBar.tsx`.

### Fixed & Hardened (Stabilization Pass)
- Offloaded DB/SQLite snapshot saves in `backend/app/main.py` via `asyncio.to_thread` (serialized with `asyncio.Lock`), failed fast on startup DB load failure, and returned `503` when persistence fails.
- Added `async def finalize` using `asyncio.to_thread` in `MediaService` and converted `/v1/profiles/onboarding` and `/v1/check-ins/complete` to `async def` offloading Pillow processing.
- Trimmed public `route_points` by a 200 m start/end privacy buffer in `PrivacySanitizer.sanitize_pulse_post`.
- Fixed phantom `kudos_count=1` on newly created posts (`0` now) and tightened PostgreSQL RLS/grants in `migrations/004_rls_and_app_user.sql`.
- Added `*.db` ignores to `.gitignore` and removed stale `atlasquest` secret fixture names in backend tests.
- Fixed duplicate username header on Profile More tab and added explicit confirmation modal for `Delete account`.
- Removed silent demo-mode fallbacks in `mobile/`; gated demo mode strictly behind `EXPO_PUBLIC_DEMO_MODE === "true"` with error states and Retry controls when offline/failing.
- Added `gen:api-types` (`openapi-typescript`) script in `mobile/package.json` and fixed P0/P1 API contract mismatches (`NotificationModel.kind`, `refresh_token` persistence, dropped duplicate `snap_base64`, `/v1/relics` auth header).
- Made `ruff check .` blocking in `.github/workflows/ci.yml` and aligned `deploy.yml` verification steps (`ruff check .`, `pytest -v`, `npx tsc --noEmit`).
- Fixed broken architecture doc link in `README.md` and updated `docs/ARCHITECTURE.md` to match current code.

### Current Live Deployment State (2026-12-28)
- **Web PWA (GitHub Pages):** `https://nikhil0653.github.io/Waymark/` — live, zero console errors, auto-deployed from `main` via `.github/workflows/deploy.yml`.
- **Backend API (GCP Cloud Run):** `https://waymark-api-5ntvoxpjdq-uc.a.run.app` (`us-central1`, `min-instances=0`, `max-instances=2`, `512Mi`).
- **Cloud SQL (PostgreSQL 16):** `waymark-db` (`us-central1`, `db-f1-micro`) — **provisioned, currently `STOPPED`** (compute paused to save cost).
- **Cloud Storage (GCS):** `waymark-media-project-f7dbacd9-8e41-418c-8f2` (`US-CENTRAL1`, private bucket for EXIF-stripped `.webp` snaps).
- **Verification:** `pytest` **34/34 passed** · `tsc --noEmit` **0 errors** · HEAD at `8cb0efa`.

### Added
- **Architecture & Roadmap Docs:**
  - [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — layer-by-layer system diagram, Auth/OTP & multi-stop quest verification sequences, user workflows, and Editorial Purple design workflow.
  - [docs/NEXT_STEPS_PRODUCTION.md](docs/NEXT_STEPS_PRODUCTION.md) — prioritized production-readiness checklist (Postgres wiring, migrations, Resend domain, OAuth, observability, native builds).
- **CI/CD Pipeline (GitHub → Cloud Run + GitHub Pages + EAS OTA):**
  - `.github/workflows/deploy.yml`: runs `verify-backend` (`pytest`), `verify-mobile` (`npm ci` + `tsc --noEmit`), `backend-cloudrun` (Service Account Key / WIF auth, automated `CORS_ORIGINS`, conditional `RESEND_API_KEY` & `EMAIL_FROM_ADDRESS` forwarding), `mobile-ota` (`eas-cli update --branch preview`), and `Deploy Web PWA to GitHub Pages` (`baseUrl: '/Waymark'`, `.nojekyll`, `404.html` SPA fallback).
- **Editorial Purple Design System & Redesigned Screens:**
  - Visual direction: Strava data energy + Substack editorial calm (`#FBFAF8` warm paper, `#5B4BD5` primary purple, `Newsreader_500Medium` serif headings, `Inter` tabular numerals).
  - Reusable inline SVG `Badge.tsx` (`viewBox="0 0 120 136"`, 4 tiers: `starter`, `explorer`, `summit`, `monster`; 7 emblems; `earned`/`locked`/`unlocking` states; `BadgeGrid`).
  - Redesigned **Feed (`PulseScreen.tsx`)**: flat editorial layout (no card boxes), blurred top bar, chat icon removed, 24h status rings, real `LiveMapView` trail rendering.
  - Redesigned **Explore (`QuestsScreen.tsx`)**: 2-column Strava-style grid with SVG reward badges, underline tabs, filter pills.
  - Redesigned **Story Viewer (`StoryViewerModal.tsx`)**: high-contrast dark obsidian poster with 4.5s auto-advancing segmented progress bar across users.
  - Redesigned **Profile (`BoardScreen.tsx`)**: 4 flat tabs (`Progress` with 7-day streak + 12-week trend chart + 2×2 KPI grid, `Activities`, `Gallery`, `More` with Trophy Case and hairline-divided `Export my data` / `Sign out` / `Delete account`).
  - Minimal full-screen purple `WelcomeSuccessScreen.tsx` (`Welcome` + plain `Start exploring`, shown only once after initial signup + OTP verification).
- **Real Quest & Multi-Stop Trail Recording:**
  - Replaced seeded dummy quests with the single real **`Neighbourhood Quest`** (`q_neighbourhood`) in Picnic Garden, Kolkata: **Sanjay Kirana Store** (`22.527571, 88.388681`, `15 m` radius, `100 pts`) and **Sminka** (`22.52762, 88.38848`, `15 m` radius, `100 pts`).
  - Continuous multi-stop GPS trail recording (`CheckInModal.tsx` + `LiveMapView.tsx` using free OpenStreetMap tiles + `QuestCompleteModal.tsx`), persistent floating recording bar across tabs, `Exit Quest?` confirmation prompt, `WebLiveCamera` capture on web, `STOPS` metric replacing dummy elevation, and `±35 m` GPS accuracy gate.
- **Social Backend Production Layer:**
  - Added `backend/migrations/003_social_prod.sql` and `backend/migrations/004_rls_and_app_user.sql`.
  - Added `SocialService` (`backend/app/domain/social_services.py`), refresh/logout/password reset endpoints, `GET /v1/users/me/following`, `CommentsSheet.tsx`, `NotificationsScreen.tsx`, `UserSearchModal.tsx`, and Join Squad by invite code.

### Fixed
- **Duplicate Signup OTP Hijack (`8cb0efa`):**
  - Stopped `AuthScreen.tsx` from catching `email_taken` (HTTP `409`) and auto-sending a passwordless login OTP; it now clears the password and switches cleanly to **Log in** mode.
  - Blocked `send_email_otp(purpose="verify_email")` on already-verified accounts (`409 email_already_verified`) in `backend/app/domain/services.py`.
  - Added regression tests in `backend/tests/test_email_otp.py` (34/34 backend tests passing).
- **Silent OTP Delivery Failure (`92c8647`):**
  - Added `UnconfiguredEmailSender` and `EmailDeliveryError` (HTTP `503`) so Cloud Run (`K_SERVICE` / `staging` / `production`) fails loudly instead of silently returning `{"sent": true}` when `RESEND_API_KEY` is missing.
  - Cleared burned OTP cooldown records when email delivery throws.
  - Updated `AuthScreen.tsx` so `"code sent"` is only shown when `sendEmailOtp` actually succeeds.
- **AuthScreen Web Crash (`ea4070f`):**
  - Isolated `Google.useIdTokenAuthRequest` into `GoogleAuthBridge` (mounted only when `EXPO_PUBLIC_GOOGLE_CLIENT_ID` is configured) so clicking **Let's go** on GitHub Pages no longer throws `webClientId must be defined`.
- **GitHub Pages Blank Screen (`153f1fd` + `f4b7484` + `25fa8b3`):**
  - Added `dist/.nojekyll` so GitHub Pages serves `_expo/` static assets.
  - Pinned `expo-font@13.0.4` and `expo-updates@0.27.5` (SDK 52) to eliminate `Uncaught Error: Module implementation must be a class` caused by `expo-font@58` calling 2-arg `registerWebModule`.
  - Synced 36 missing `@babel/preset-env` transitive entries in `mobile/package-lock.json` so `npm ci` passes in GitHub Actions.
- **Workflow & Security Fixes:**
  - Removed `dev_code` leakage from API responses outside `env == "test"`.
  - Fixed `delete_account()` to remove `accounts_by_email` and `email_otps` entries so deleted accounts can cleanly re-register.
  - Gated `WelcomeSuccessScreen` on `!onboarding_completed` so returning logins skip it.
  - Switched `LiveMapView` from CartoDB (API key required) to free OpenStreetMap tiles.

### Changed
- **Rebrand & Workspace Layout:** Moved all generated code (`backend/`, `mobile/`, `docker-compose.yml`, `.gitignore`, `README.md`, `CHANGELOG.md`) into `Waymark/` and renamed package IDs (`com.waymark.app`), API service (`waymark-api`), invite codes (`WAYMARK-*`), and UI branding from AtlasQuest to **Waymark**.
- **Web-First Testing Strategy:** Chosen **GitHub Pages Web PWA** for instant iPhone testing via Safari → Add to Home Screen (bypassing the iOS App Store Expo Go SDK 58 vs project SDK 52 mismatch).

### Security
- Blocked `simulate_at_spot` outside `development`/`test` environments (`403 simulation_disabled`).
- Fail-fast startup validation rejecting `dev-` placeholder secrets (`APP_SECRET_KEY`, `LOG_HASH_SECRET`) when `ENV=production`.
- Duplicate `(user_id, spot_id)` check-in rejection (`409 spot_already_cleared`).
- Single-use `check_in_nonce` replay protection bound to `{user_id, spot_id, quest_id}` (5-min TTL).
- Zero public exact GPS coordinates or precise UTC timestamps (`PrivacySanitizer` choke-point).
- EXIF/XMP/IPTC GPS metadata stripping via Pillow before storing `.webp` snaps.
- Duplicate signup rejection (`409 email_taken`) and verified-email OTP block (`409 email_already_verified`).
- No hardcoded secrets; all environment settings validated via `pydantic-settings`.

### Known Gaps (Tracked in [docs/NEXT_STEPS_PRODUCTION.md](docs/NEXT_STEPS_PRODUCTION.md))
- `PostgresStore` is instantiated in `backend/app/main.py` as `app.state.db`, **but domain services still read/write `InMemoryStore` + ephemeral local SQLite** — Cloud Run restarts reset data until services persist through Postgres.
- Cloud SQL `waymark-db` is currently `STOPPED` (to avoid ~$9–10/mo idle cost).
- `EMAIL_FROM_ADDRESS` is not yet configured on Cloud Run (Resend sandbox sender delivers only to the Resend account owner).
- `EXPO_PUBLIC_GOOGLE_CLIENT_ID` is not yet set in GitHub Actions Secrets for the GitHub Pages web build.
