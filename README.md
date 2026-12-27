# Waymark

Dark-mode-first, iOS-compatible Liquid Glass exploration app built with **Expo React Native (iOS · Android · Web)** and **FastAPI Clean Architecture (Python 3.12+)**.

- Architecture & specs: [atlasquest-v1-architecture.md](../docs/designs/atlasquest-v1-architecture.md)
- Release history: [CHANGELOG.md](CHANGELOG.md)

## Quick Start (Windows Local Testing)

### 1. Run the FastAPI Backend
```powershell
cd backend
uv run uvicorn app.main:app --reload --port 8000
```
- API Docs: `http://localhost:8000/docs`
- Health: `http://localhost:8000/healthz` · Readiness: `http://localhost:8000/readyz`

Run tests:
```powershell
cd backend
uv run pytest -v
```

### 2. Run the Mobile App (Web Preview, Android Emulator, or Phone via Expo Go)
```powershell
cd mobile
npm install
npx expo start --web      # Instant Chrome preview
npx expo start            # Scan QR code in Expo Go (iOS / Android)
```
> **Note:** On startup the app connects to `http://localhost:8000/v1` (configurable via `EXPO_PUBLIC_API_URL` in `mobile/.env`). If the backend isn't started yet, it transparently falls back to local seeded demo mode so you can still test onboarding, profile creation, quests, badges, snaps, and World Pulse immediately.

### 3. Docker Compose (Optional Full Stack w/ PostGIS)
```powershell
docker compose up --build
```

## Build for Google Play Store & Apple App Store (EAS Build)
1. Install EAS CLI & log in:
   ```powershell
   npm install -g eas-cli
   eas login
   ```
2. Configure secrets in Expo EAS (`EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`).
3. Build store binaries from `mobile/` (no Mac required for iOS):
   ```powershell
   cd mobile
   eas build --platform android --profile production   # Play Store .aab
   eas build --platform ios --profile production       # App Store / TestFlight .ipa
   ```
4. Submit:
   ```powershell
   eas submit --platform android
   eas submit --platform ios
   ```

## Security & Observability Defaults
- **Exact GPS & timestamps are NEVER exposed** on public feeds, profiles, search, or leaderboards (`PrivacySanitizer` choke-point).
- **EXIF GPS metadata stripped** synchronously on every uploaded snap via Pillow (`MediaService.finalize`).
- **Single-use `check_in_nonce`** (5 min TTL) prevents snap replay across spots.
- **Structured JSON logs** with `request_id`, `latency_ms`, `error_code`, and HMAC-SHA256 `user_id_hash`.
- Maintain [CHANGELOG.md](CHANGELOG.md) on every feature/PR following Keep a Changelog 1.1.0.
