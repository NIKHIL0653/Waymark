"""12-factor validated application settings."""

from __future__ import annotations

from functools import lru_cache
from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Environment-backed runtime settings; fails fast on invalid config."""

    model_config = SettingsConfigDict(
        env_file=".env",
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

    max_media_bytes: int = Field(default=2 * 1024 * 1024, ge=1024)
    check_in_nonce_ttl_seconds: int = Field(default=300, ge=30, le=900)

    @model_validator(mode="after")
    def reject_dev_secrets_in_production(self) -> "Settings":
        if self.env == "production":
            if self.app_secret_key.startswith("dev-"):
                raise ValueError("APP_SECRET_KEY must be overridden in production.")
            if self.log_hash_secret.startswith("dev-"):
                raise ValueError("LOG_HASH_SECRET must be overridden in production.")
        return self

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached validated Settings instance."""
    return Settings()
