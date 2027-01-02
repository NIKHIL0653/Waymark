"""12-factor validated application settings."""

from __future__ import annotations

import os
from functools import lru_cache
from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Environment-backed runtime settings; fails fast on invalid config."""

    model_config = SettingsConfigDict(
        env_file=None if os.environ.get("ENV", "").strip().lower() == "test" else ".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    env: Literal["development", "test", "staging", "production"] = "development"
    service_name: str = "waymark-api"
    api_version: str = "0.1.0"
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"

    app_secret_key: str = Field(
        default="dev-only-waymark-secret-key-change-in-prod-32chars",
        min_length=16,
    )
    log_hash_secret: str = Field(
        default="dev-only-log-hash-secret-change-in-prod",
        min_length=16,
    )
    cors_origins: str = "http://localhost:8081,http://localhost:19006,http://localhost:3000"
    jwt_algorithm: str = "HS256"
    jwt_ttl_seconds: int = Field(default=60 * 60 * 24 * 7, ge=300)

    rate_limit_requests: int = Field(default=120, ge=1)
    rate_limit_window_seconds: int = Field(default=60, ge=1)
    auth_rate_limit_requests: int = Field(default=20, ge=1)
    presign_rate_limit_requests: int = Field(default=30, ge=1)
    comment_rate_limit_requests: int = Field(default=30, ge=1)
    report_rate_limit_requests: int = Field(default=10, ge=1)

    sentry_dsn: str = ""
    geoapify_api_key: str = ""
    maptiler_api_key: str = ""  # deprecated; kept optional for backwards compatibility
    expo_push_enabled: bool = True

    max_media_bytes: int = Field(default=2 * 1024 * 1024, ge=1024)
    max_presigned_media_bytes: int = Field(default=15 * 1024 * 1024, ge=1024)
    media_presign_ttl_seconds: int = Field(default=300, ge=60, le=3600)
    media_raw_prefix: str = "raw/"
    media_processed_prefix: str = "processed/"
    check_in_nonce_ttl_seconds: int = Field(default=300, ge=30, le=900)

    # All-in-one cloud settings (Supabase Free Tier Postgres + Auth + optional GCS)
    gcp_project_id: str = ""
    gcp_region: str = "us-central1"
    gcs_bucket_name: str = ""
    database_url: str = ""
    supabase_url: str = ""
    supabase_jwt_secret: str = ""
    supabase_service_role_key: str = ""
    privacy_policy_url: str = "https://waymark.app/privacy"
    terms_of_service_url: str = "https://waymark.app/terms"

    # Comma-separated OAuth client IDs allowed as JWT `aud` claims
    google_oauth_client_ids: str = ""
    apple_oauth_client_ids: str = ""

    # Email OTP verification settings (Resend API for prod; dev-log fallback in dev/test)
    email_otp_ttl_seconds: int = Field(default=600, ge=60, le=1800)
    email_otp_max_attempts: int = Field(default=5, ge=1, le=10)
    email_otp_resend_cooldown_seconds: int = Field(default=45, ge=1, le=300)
    resend_api_key: str = ""
    email_from_address: str = "Waymark <onboarding@resend.dev>"
    sqlite_path: str = "waymark.db"

    @property
    def google_client_id_list(self) -> list[str]:
        return [c.strip() for c in self.google_oauth_client_ids.split(",") if c.strip()]

    @property
    def apple_client_id_list(self) -> list[str]:
        return [c.strip() for c in self.apple_oauth_client_ids.split(",") if c.strip()]

    @model_validator(mode="after")
    def reject_dev_secrets_in_production(self) -> Settings:
        # Strip stray CR/LF introduced when piping secrets from Windows shells.
        self.app_secret_key = self.app_secret_key.strip()
        self.log_hash_secret = self.log_hash_secret.strip()
        self.database_url = self.database_url.strip()
        self.gcs_bucket_name = self.gcs_bucket_name.strip()
        self.supabase_url = self.supabase_url.strip().rstrip("/")
        self.supabase_jwt_secret = self.supabase_jwt_secret.strip()
        self.supabase_service_role_key = self.supabase_service_role_key.strip()
        self.sentry_dsn = self.sentry_dsn.strip()
        self.geoapify_api_key = self.geoapify_api_key.strip()
        self.maptiler_api_key = self.maptiler_api_key.strip()
        if self.env == "production":
            if self.app_secret_key.startswith("dev-"):
                raise ValueError("APP_SECRET_KEY must be overridden in production.")
            if self.log_hash_secret.startswith("dev-"):
                raise ValueError("LOG_HASH_SECRET must be overridden in production.")
            if not self.database_url:
                raise ValueError("DATABASE_URL is required in production.")
            if not self.gcs_bucket_name:
                raise ValueError("GCS_BUCKET_NAME is required in production.")
            if not self.supabase_url:
                raise ValueError("SUPABASE_URL is required in production.")
            if not self.supabase_service_role_key:
                raise ValueError("SUPABASE_SERVICE_ROLE_KEY is required in production.")
            if any(origin == "*" for origin in self.cors_origin_list):
                raise ValueError("CORS_ORIGINS must not contain wildcard '*' in production.")
        return self

    @property
    def cors_origin_list(self) -> list[str]:
        return [
            origin.strip().rstrip("/")
            for origin in self.cors_origins.split(",")
            if origin.strip().rstrip("/")
        ]


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached validated Settings instance."""
    return Settings()
