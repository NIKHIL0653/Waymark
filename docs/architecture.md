# Waymark — Architecture & Workflows

Last updated: **2026-12-28** · Repo HEAD: `8cb0efa`

## 1. High-Level System Architecture

```mermaid
flowchart TB
    subgraph Client["Client Layer — Expo React Native (SDK 52 / TS strict)"]
        Web["GitHub Pages Web PWA\nnikhil0653.github.io/Waymark"]
        Native["iOS / Android App\n(EAS Build + expo-updates OTA)"]
        Ctx["AppContext + ToastProvider\n(State, Auth, Live Recording)"]
        API["api.ts\n(REST Client + Token Refresh)"]
        Maps["LiveMapView\n(OpenStreetMap Tiles + Trail)"]
        Web --> Ctx
        Native --> Ctx
        Ctx --> API
        Ctx --> Maps
    end

    subgraph Transport["Transport & Security Boundary — FastAPI /v1 (Cloud Run)"]
        MW["RequestID · CORS · RateLimiter · Security Headers"]
        Routes["app/api/v1/routes.py\n(Pydantic v2 Schemas + Envelope)"]
        MW --> Routes
    end

    subgraph Domain["Domain Layer (Pure Business Logic)"]
        Auth["AuthService\n(Signup, Login, OTP, OAuth, Reset)"]
        Profile["ProfileService\n(Handles, Onboarding, Export, Delete)"]
        Quest["QuestService & CheckInService\n(Geofence, Nonce, Multi-Stop Trail)"]
        Social["PulseService, SocialService,\nPartyService, Phase2 Services"]
        Privacy["PrivacySanitizer & MediaService\n(Strip GPS/EXIF, WebP Re-encode)"]
    end

    subgraph Infra["Infrastructure Layer (GCP project-f7dbacd9-8e41-418c-8f2)"]
        Email["ResendEmailSender\n(UnconfiguredEmailSender on hosted if missing key)"]
        GCS["GCSMediaStore\nwaymark-media-project-... (Private, Signed URLs)"]
        SQLite["SQLitePersistence\n(Active today — ephemeral on Cloud Run)"]
        PG["PostgresStore\nCloud SQL waymark-db (PG16, STOPPED — not yet wired)"]
    end

    API -- "HTTPS / Bearer JWT" --> MW
    Routes --> Auth
    Routes --> Profile
    Routes --> Quest
    Routes --> Social
    Quest --> Privacy
    Profile --> Privacy
    Auth --> Email
    Profile --> GCS
    Quest --> GCS
    Auth -. "current" .-> SQLite
    Social -. "current" .-> SQLite
    PG -. "provisioned, pending wiring" .- SQLite
```

---

## 2. Layer-by-Layer Breakdown

### Layer 1: Client (`mobile/`)
| Module | Responsibility | Key Files |
|---|---|---|
| **App Shell & Safety** | Font loading (`Newsreader`, `Inter`), `RootErrorBoundary`, 1.5s font timeout fallback, persistent floating recording bar | `mobile/App.tsx` |
| **State & Networking** | Auth tokens, offline/demo fallback, live quest recording state, backend sync | `mobile/src/context/AppContext.tsx`, `mobile/src/services/api.ts` |
| **Auth & Onboarding** | Welcome splash, Email+Password+OTP, Google (`GoogleAuthBridge` gated by `EXPO_PUBLIC_GOOGLE_CLIENT_ID`), Apple (iOS native), Handle check, minimal purple `WelcomeSuccessScreen` | `mobile/src/screens/AuthScreen.tsx`, `OnboardingScreen.tsx`, `WelcomeSuccessScreen.tsx` |
| **Core Screens** | Flat Home Feed (`PulseScreen`), 2-col Explore (`QuestsScreen`), Live Recording (`CheckInModal`), Quest Complete Summary (`QuestCompleteModal`), Squads (`PartiesScreen`), 4-tab Profile (`BoardScreen`) | `mobile/src/screens/` |
| **Social Overlays** | 24h dark-obsidian `StoryViewerModal` (4.5s auto-advance), `CommentsSheet`, `NotificationsScreen`, `UserSearchModal` | `mobile/src/components/` |
| **Design System** | Tokens (`#FBFAF8`, `#5B4BD5`, `Newsreader`, `Inter`), inline SVG `Badge.tsx` (`viewBox="0 0 120 136"`), `MotionPrimitives.tsx` | `mobile/src/theme/tokens.ts`, `mobile/src/components/ui/` |

### Layer 2: Transport & API (`backend/app/api/v1/`, `backend/app/main.py`)
- FastAPI app with `ApiEnvelope` (`ok`, `data`, `error`, `request_id`).
- Middleware injects `X-Request-ID`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, CORS (`https://nikhil0653.github.io`, `http://localhost:8081`), and sliding-window rate limiting.
- Typed `DomainError` subclasses map directly to HTTP status codes (`401`, `403`, `404`, `409`, `422`, `429`, `503`).
- Structured JSON logging via `structlog` with HMAC-SHA256 `user_id_hash`, `latency_ms`, and `error_code`.
- Health probes: `/healthz` (liveness) and `/readyz` (readiness).

### Layer 3: Domain (`backend/app/domain/`)
- **`AuthService`**: bcrypt/salted password hashing, JWT access + 30-day rotating refresh tokens, 6-digit HMAC-hashed OTPs (single-use, max attempts, cooldown), duplicate signup rejection (`409 email_taken`), verified-account OTP guard (`409 email_already_verified`), clean account deletion freeing `accounts_by_email` and `email_otps`.
- **`QuestService` & `CheckInService`**: single-use `check_in_nonce` (5-min TTL), strict geofence check (`15 m` radius + `±35 m` GPS accuracy gate on `Neighbourhood Quest`), mock-location rejection, duplicate `(user_id, spot_id)` block (`409 spot_already_cleared`), max 3 EXIF-stripped snaps per check-in with single `+15%` bonus cap.
- **`PrivacySanitizer` & `MediaService`**: strips exact GPS coords, accuracy, raw altitude, and precise timestamps from all public payloads; Pillow re-encodes snaps to pixel-only WebP (`<= 2 MB`).
- **`SocialService`, `PulseService`, `PartyService`, `Phase2 Services`**: feed, kudos, comments, follows, notifications, squads with invite codes, Mystery Buddy, Spot Nominations (safety gate), Traveling Relics, Shadow Leagues.

### Layer 4: Infrastructure (`backend/app/infra/`)
- **`email.py`**: `ResendEmailSender` (5s timeout, clear 403/sandbox message), `UnconfiguredEmailSender` (fails loudly with `503` on Cloud Run / staging / production if `RESEND_API_KEY` is missing), `DevLogEmailSender` (local dev/test only).
- **`gcs.py`**: `GCSMediaStore` uploads private `.webp` objects, caches V4 signed read URLs (10-min cache / 15-min expiry), deletes objects on account deletion.
- **`persistence.py` / `store.py`**: Active storage today (`InMemoryStore` + SQLite snapshot file).
- **`postgres.py` + `migrations/001..004`**: `PostgresStore` is wired in `app/main.py` when `DATABASE_URL` is set in `staging`/`production` via the `app.kv_snapshot` JSONB table (offloaded via `asyncio.to_thread` with fail-fast startup load and `503` on save failure). Normalized relational tables in `migrations/001..004` are provisioned with RLS and ready for future domain-service migration.

### Layer 5: CI/CD (`.github/workflows/`)
- **`ci.yml`**: PR & push verification (`pytest` + `tsc --noEmit`).
- **`deploy.yml`** (on push to `main`):
  - `verify-backend` → `backend-cloudrun` (runs `ruff check .` and `pytest -v`, forwards `ENV`, `CORS_ORIGINS`, `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_JWT_SECRET`, `GCS_BUCKET_NAME`, `APP_SECRET_KEY`, and `LOG_HASH_SECRET`).
  - `verify-mobile` → `mobile-ota` (EAS Update `preview` branch when `EXPO_TOKEN` is set) **and** `Deploy Web PWA to GitHub Pages` (`baseUrl: '/Waymark'`, `.nojekyll`, `404.html`).

---

## 3. Core User Workflows

### A. Sign Up → Email OTP → Onboarding → Welcome
```mermaid
sequenceDiagram
    actor U as User
    participant A as AuthScreen
    participant API as FastAPI /v1
    participant R as Resend API

    U->>A: Enter email + password, tap Sign Up
    A->>API: POST /v1/auth/signup
    alt Email already exists
        API-->>A: 409 email_taken
        A-->>U: Toast error, clear password, switch to Log in
    else New account
        API-->>A: 200 (account created, unverified)
        A->>API: POST /v1/auth/email-otp/send (verify_email)
        API->>R: Send 6-digit code (5s timeout)
        R-->>U: Email delivered
        API-->>A: 200 { sent: true, cooldown_seconds }
        U->>A: Enter 6-digit OTP
        A->>API: POST /v1/auth/email-otp/verify
        API-->>A: 200 { access_token, profile, onboarding_completed: false }
        A-->>U: Onboarding (handle + name + region) -> Purple Welcome -> Feed
    end
```

### B. Continuous Multi-Stop Quest Trail Recording
```mermaid
flowchart LR
    Start["Tap Record (center purple button)"] --> Select["Select Quest\n(e.g. Neighbourhood Quest)"]
    Select --> Track["Live GPS Tracking on OSM Map\n(Floating bar visible across all tabs)"]
    Track --> Arrive1["Reach Stop 1 (<=15m, acc<=35m)\nTap Log (+ optional WebLiveCamera photo)"]
    Arrive1 --> Verify1{"Server verifies\nnonce + geofence"}
    Verify1 -- "Verified" --> Done1["Dot turns green, Stop 1 removed\nTrail continues uninterrupted"]
    Verify1 -- "Too far / weak GPS" --> Track
    Done1 --> Arrive2["Walk to Stop 2 -> Tap Log"]
    Arrive2 --> AutoEnd["Last stop verified -> Auto-complete quest\nRecording stops"]
    AutoEnd --> Recap["QuestCompleteModal\n(Full trail map snap + photos + caption)"]
    Recap --> Share["Post to Feed + 24h Status Ring\n(Likes, Comments, Badge unlock)"]
```

### C. Global Feed & 24h Status Bar
- All users see public activity posts (newest first, flat editorial layout, zero exact GPS).
- Top horizontal avatar rings show **24-hour active stories**.
- Opening a story launches `StoryViewerModal` (dark obsidian, 4.5s auto-advancing segmented progress bar across a user's stories, then transitions to the next user).

---

## 4. Design System & Design Workflow

### Tokens (`mobile/src/theme/tokens.ts`)
| Token | Value | Usage |
|---|---|---|
| Canvas | `#FBFAF8` | Warm paper app background |
| Primary Accent | `#5B4BD5` | Primary CTAs, active nav, progress, Record button |
| Headings | `Newsreader_500Medium` | Screen titles and editorial headers |
| UI & Metrics | `Inter` (tabular numerals) | Labels, buttons, stats (`28px` semibold), uppercase eyebrows (`11px`, `+0.08em`) |
| Neutrals | `ink-900 #14121A`, `ink-600 #4B4758`, `ink-400 #8A8696`, `ink-200 #E4E2EA`, `ink-100 #F2F1F5` | Text, borders, subtle surfaces |

### Motion & Interaction Rules
- Standard ease `[0.2, 0, 0, 1]`, emphasis ease `[0.3, 0, 0, 1.15]`.
- Durations: `150ms` taps, `240ms` sheets/tab indicators, `400ms` transitions.
- Animate `transform` and `opacity` only; respect `prefers-reduced-motion` (120ms fade).
- Sentence case, verb-led buttons, numbers include units.

### Badge Architecture (`Badge.tsx`)
- Inline SVG `viewBox="0 0 120 136"`.
- Rounded hexagon shell (`starter #8B7BEA`, `explorer #5B4BD5`, `summit #E08A1E`); double-ring shield (`monster #D6453D`).
- States: `earned` (full color + ring), `locked` (`#F2F1F5` + progress arc + lock glyph), `unlocking` (0.6→1 scale + ring draw + tier glow).

### Design → Ship Workflow
```mermaid
flowchart LR
    Ref["Reference / UX Spec"] --> Token["Update tokens.ts & Primitives"]
    Token --> Screen["Build/Refine Screen\n(Flat editorial, empty/loading/error states)"]
    Screen --> Check["tsc --noEmit + pytest"]
    Check --> Push["Push to main"]
    Push --> Deploy["GitHub Actions -> GitHub Pages + Cloud Run"]
    Deploy --> Verify["Browser / iPhone Safari PWA Verification"]
```
