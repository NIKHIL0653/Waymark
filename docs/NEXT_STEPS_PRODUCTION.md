# Waymark — Next Steps to Production Grade

Current baseline (**2026-12-28**, commit `8cb0efa`):
- Web PWA live at `https://nikhil0653.github.io/Waymark/` (0 console errors)
- Cloud Run API live at `https://waymark-api-5ntvoxpjdq-uc.a.run.app`
- GCS bucket ready: `waymark-media-project-f7dbacd9-8e41-418c-8f2` (5 GB Always Free)
- Cloud SQL `waymark-db` (PostgreSQL 16, `db-f1-micro`) provisioned, currently **`STOPPED`**
- Tests: `pytest` **34/34**, `tsc --noEmit` **0 errors**

---

## P0 — Real Persistence & Zero Data Loss (Required Before Real Users)

1. **Wire `PostgresStore` into application persistence**
   - *Gap:* `backend/app/main.py` creates `app.state.db = PostgresStore(cfg.database_url)` but all domain services still read/write `InMemoryStore` + ephemeral local SQLite. Cloud Run restarts erase users and posts.
   - *Smallest complete path:* Mirror `SQLitePersistence.load_into()` / `save_from()` in `PostgresStore` using a Postgres `app.kv_snapshot` table (or move entity-by-entity into `migrations/001..004` tables).
   - *Cost note:* `waymark-db` (`db-f1-micro`) costs ~$9–10/mo while running 24/7. Keep it `STOPPED` between test sessions, **or** use Neon/Supabase Free Tier Postgres (`$0/mo` with scale-to-zero) during pre-launch.

2. **Start Cloud SQL & apply migrations (001–004)**
   ```powershell
   # Start for testing
   gcloud sql instances patch waymark-db --activation-policy=ALWAYS --project=project-f7dbacd9-8e41-418c-8f2

   # Stop after testing to avoid idle compute charges
   gcloud sql instances patch waymark-db --activation-policy=NEVER --project=project-f7dbacd9-8e41-418c-8f2
   ```
   Apply [001_init_schema.sql](../backend/migrations/001_init_schema.sql), [002_seed_catalog.sql](../backend/migrations/002_seed_catalog.sql), [003_social_prod.sql](../backend/migrations/003_social_prod.sql), and [004_rls_and_app_user.sql](../backend/migrations/004_rls_and_app_user.sql) in order against `waymark-db`.

3. **Verify `GCSMediaStore` end-to-end**
   - Upload a quest snap from the live PWA, confirm `.webp` object lands in `waymark-media-project-f7dbacd9-8e41-418c-8f2`, confirm signed URL renders after reload, and confirm `DELETE /v1/me` removes the object.

---

## P1 — Authentication & Email Deliverability

4. **Verify a domain in Resend & set `EMAIL_FROM_ADDRESS`**
   - `RESEND_API_KEY` is already set on Cloud Run.
   - Without `EMAIL_FROM_ADDRESS`, Resend uses `onboarding@resend.dev` (only delivers to your own Resend account email).
   - Add `EMAIL_FROM_ADDRESS` (e.g. `Waymark <noreply@yourdomain.com>`) in **GitHub → Settings → Secrets and variables → Actions → Repository secrets**, then re-run **Waymark Deploy**.

5. **Enable Google Sign-In on GitHub Pages (optional for email-only testing)**
   - Add `EXPO_PUBLIC_GOOGLE_CLIENT_ID` to GitHub Repository Secrets.
   - Add `https://nikhil0653.github.io` under **Authorized JavaScript origins** and **Authorized redirect URIs** in Google Cloud Console.

6. **Rotate any dev/test secrets & move to GCP Secret Manager**
   - Confirm Cloud Run uses strong random values for `APP_SECRET_KEY` and `LOG_HASH_SECRET` (never `dev-` placeholders).
   - Keep `ENV=production` so `reject_dev_secrets_in_production` stays active.

---

## P2 — Hardening, Privacy & Observability

7. **Replace in-memory rate limiter for multi-instance Cloud Run**
   - `InMemorySlidingWindowRateLimiter` only tracks per-container limits. Swap to Redis/Upstash behind the existing `RateLimiter` protocol before scaling past `max-instances=1`.

8. **Verify automated GPS privacy & security gates**
   - Confirm public feed/story/route responses strip exact home start/end coordinates (or trim 200 m from both ends).
   - Add server-side speed/timestamp plausibility checks before introducing public leaderboards or rewards.

9. **Observability & Alerts**
   - Add Cloud Monitoring uptime check on `https://waymark-api-5ntvoxpjdq-uc.a.run.app/readyz`.
   - Set a GCP Billing Budget Alert (e.g. `$5` and `$15/mo`) so unexpected spend alerts immediately.
   - Configure Sentry DSN (`SENTRY_DSN`) for backend + mobile crash reporting.

---

## P3 — Testing & Quality Gates

10. **Add automated E2E coverage (Playwright, mobile viewport)**
    - Test full flow: Sign up → duplicate signup rejected (`409`) → OTP verify → onboarding → join `Neighbourhood Quest` → mocked geolocation at Stop 1 & Stop 2 → quest auto-complete → post visible in feed.
11. **Add Postgres integration tests**
    - Test `PostgresStore` persistence across app restarts, idempotent check-ins, and RLS policy enforcement (`004_rls_and_app_user.sql`).
12. **Add mobile unit tests**
    - Distance/pace math, GPS accuracy gate (`±35 m`), multi-stop completion state machine.

---

## P4 — Native Mobile Distribution (Post-PWA Validation)

13. **Upgrade to Expo SDK 58 OR create EAS Development Build**
    - App Store Expo Go only supports SDK 58, while Waymark is on SDK 52.
    - For TestFlight / Play Store Internal Testing with true native **background GPS**, **Apple Sign-In**, and **native camera**:
      - Build via `eas build --profile preview` / `--profile production` (requires Apple Developer account `$99/yr` for iOS, Google Play Console `$25` one-time for Android).
      - Continue instant JS/UI updates via `eas update --branch preview` (already wired in `.github/workflows/deploy.yml`).
14. **Pre-launch compliance**
    - Real Privacy Policy & Terms of Service URLs (linked from `AuthScreen`).
    - Verify `Export my data` and `Delete account` cover all Postgres rows + GCS media.
