# Waymark Backend Deployment & Operations Runbook

Production API runs on **Google Cloud Run** (`waymark-api`, region `us-central1`) backed by **Supabase PostgreSQL 16 + PostGIS Pooler**, **Supabase Auth**, and a private **GCS bucket** (`GCS_BUCKET_NAME`).

> **Important:** The backend reads **`ENV`** (never `ENVIRONMENT`). Keep all secrets in Google Secret Manager — never commit `.env` files or pass `--remove-secrets` in deploy commands.

---

## 1. Run Database Migrations (`alembic upgrade head`)

`backend/alembic/` is the single source of truth for schema changes. The production container image includes `alembic/` and `alembic.ini`.

### From a local shell or Cloud Shell
Use the **Supabase Session Pooler** URL (port `5432`) or **Direct connection** URL when running DDL migrations (avoid transaction-mode pooler port `6543` for DDL/advisory locks):

```bash
cd backend
export DATABASE_URL="postgresql+psycopg://<user>:<password>@<host>:5432/postgres?sslmode=require"
uv run alembic upgrade head
uv run alembic current
```

On Windows PowerShell:

```powershell
cd backend
$env:DATABASE_URL = "postgresql+psycopg://<user>:<password>@<host>:5432/postgres?sslmode=require"
uv run alembic upgrade head
uv run alembic current
Remove-Item Env:DATABASE_URL
```

### Verify inside Cloud Run image (optional)
If testing against the built image locally:

```bash
docker run --rm -e DATABASE_URL="$DATABASE_URL" waymark-api:local alembic current
```

---

## 2. Seed Quest Catalog (`seed_quests` CLI)

Quest and badge definitions live in `data/quests/` and are loaded idempotently into PostgreSQL:

```bash
cd backend
export DATABASE_URL="postgresql+psycopg://<user>:<password>@<host>:5432/postgres?sslmode=require"
uv run python -m app.cli.seed_quests
```

Or pass an explicit directory if running outside `backend/`:

```bash
uv run python -m app.cli.seed_quests --data-dir ../data/quests
```

Verify loaded counts via `/readyz`:

```bash
curl -sf https://<waymark-api-url>/readyz
```

Expected response includes `"status":"ready"`, `"db_status":"ok"`, and non-zero `quests_loaded` / `badges_loaded`.

---

## 3. Cloud Run Revision Rollback

List recent revisions and check traffic split:

```bash
gcloud run revisions list \
  --service=waymark-api \
  --region=us-central1 \
  --limit=10
```

Shift 100% of traffic back to a known-good revision:

```bash
gcloud run services update-traffic waymark-api \
  --region=us-central1 \
  --to-revisions=<PREVIOUS_REVISION_NAME>=100
```

Verify health and logs immediately after rollback:

```bash
powershell -ExecutionPolicy Bypass -File scripts/check_prod.ps1
```

Or via `gcloud`:

```bash
gcloud run services describe waymark-api --region=us-central1 --format="value(status.url,status.traffic)"
```

---

## 4. Secret Manager Rotation

Live Secret Manager bindings mounted in `.github/workflows/deploy.yml`:

| Env Var | Secret Manager Name |
|---|---|
| `DATABASE_URL` | `waymark-database-url` |
| `APP_SECRET_KEY` | `waymark-app-secret` |
| `LOG_HASH_SECRET` | `waymark-log-hash-secret` |
| `SUPABASE_SERVICE_ROLE_KEY` | `waymark-supabase-service-role-key` |
| `MAPTILER_API_KEY` | `waymark-maptiler-api-key` |

### Rotate an existing secret
1. Add a new version (strip trailing newlines on Windows):
   ```bash
   printf '%s' "<NEW_SECRET_VALUE>" | gcloud secrets versions add <SECRET_NAME> --data-file=-
   ```
2. Trigger a new Cloud Run revision so `:latest` is mounted:
   ```bash
   gcloud run services update waymark-api \
     --region=us-central1 \
     --update-labels="secret-rotated=$(date +%Y%m%d%H%M)"
   ```
3. Confirm `/readyz` returns HTTP 200 and `"db_status":"ok"`.
4. Disable (or destroy after soaking) the previous secret version:
   ```bash
   gcloud secrets versions disable <OLD_VERSION_NUMBER> --secret=<SECRET_NAME>
   ```

### Adding `SENTRY_DSN` later (optional, when ready)
The production image installs `sentry-sdk[fastapi]` (`--extra observability`) and `app/main.py` initializes Sentry automatically when `SENTRY_DSN` is non-empty.
1. Create the secret:
   ```bash
   printf '%s' "<YOUR_SENTRY_DSN>" | gcloud secrets create waymark-sentry-dsn --replication-policy=automatic --data-file=-
   ```
2. Grant the Cloud Run runtime service account `roles/secretmanager.secretAccessor` on `waymark-sentry-dsn`.
3. Append `,SENTRY_DSN=waymark-sentry-dsn:latest` to `--update-secrets=...` in `.github/workflows/deploy.yml`.

---

## 5. Legacy `waymark-db` (Cloud SQL) Retirement Verification

Waymark uses **Supabase PostgreSQL 16 + PostGIS Pooler** (`DATABASE_URL` in Secret Manager). Legacy Cloud SQL `waymark-db` is retired.

1. Confirm Cloud Run is NOT pointing at Cloud SQL and has no Cloud SQL attachments:
   ```bash
   gcloud run services describe waymark-api \
     --region=us-central1 \
     --format="yaml(spec.template.metadata.annotations,spec.template.spec.containers[0].env)"
   ```
   Verify `run.googleapis.com/cloudsql-instances` is absent and `DATABASE_URL` references `waymark-database-url`.
2. Check whether `waymark-db` still exists:
   ```bash
   gcloud sql instances list
   ```
3. If `waymark-db` is still listed and you have verified all backups/data are on Supabase, delete it to stop billing:
   ```bash
   gcloud sql instances delete waymark-db
   ```
4. Re-run `gcloud sql instances list` and confirm `waymark-db` is gone, then probe `/readyz` to confirm live Supabase connectivity.
