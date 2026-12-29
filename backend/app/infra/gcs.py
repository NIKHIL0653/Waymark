"""Google Cloud Storage (GCS) adapter for EXIF-stripped private media objects."""

from __future__ import annotations

import time
from datetime import timedelta
from typing import Protocol


class MediaObjectStore(Protocol):
    """Storage interface for direct presigned uploads and processed WebP variants."""

    def generate_presigned_put_url(
        self,
        object_key: str,
        content_type: str,
        expires_seconds: int = 300,
        max_bytes: int | None = None,
    ) -> str: ...

    def object_exists(self, object_key: str) -> bool: ...

    def get_object_size(self, object_key: str) -> int | None: ...

    def download_object(self, object_key: str) -> bytes: ...

    def upload_webp(self, object_key: str, data: bytes) -> str: ...

    def get_signed_read_url(self, object_key: str, expires_minutes: int = 15) -> str: ...

    def delete_object(self, object_key: str) -> None: ...


class GCSMediaStore:
    """Private GCS bucket uploader using Application Default Credentials on Cloud Run."""

    _SIGNING_SCOPES: tuple[str, ...] = ("https://www.googleapis.com/auth/cloud-platform",)

    def __init__(self, bucket_name: str, project_id: str | None = None) -> None:
        from google.cloud import storage  # lazy import so local tests stay dependency-light

        self._client = storage.Client(project=project_id or None)
        self._bucket = self._client.bucket(bucket_name)
        self._signing_creds: object | None = None
        self._signed_url_cache: dict[str, tuple[str, float]] = {}

    def _get_signing_credentials(self) -> object | None:
        if self._signing_creds is None:
            try:
                import google.auth

                creds, _ = google.auth.default(scopes=list(self._SIGNING_SCOPES))
                self._signing_creds = creds
            except Exception:  # noqa: BLE001 - fall back to existing client credentials if ADC lookup fails
                self._signing_creds = self._client._credentials
        return self._signing_creds

    def _iam_signing_kwargs(self) -> dict[str, object]:
        kwargs: dict[str, object] = {}
        client_creds = self._client._credentials
        # If the client already holds a local signing key (e.g., service-account JSON), sign directly.
        if client_creds is not None and hasattr(client_creds, "sign_bytes"):
            return kwargs
        creds = self._get_signing_credentials()
        # Cloud Run ADC tokens lack a private key; request cloud-platform scope and refresh before IAM signing.
        if creds is not None and not hasattr(creds, "sign_bytes"):
            import google.auth.transport.requests

            if (
                not getattr(creds, "valid", False)
                or getattr(creds, "expired", False)
                or not getattr(creds, "token", None)
            ):
                creds.refresh(google.auth.transport.requests.Request())  # type: ignore[attr-defined]
            email = getattr(creds, "service_account_email", None) or getattr(
                client_creds, "service_account_email", None
            )
            token = getattr(creds, "token", None)
            if email and token:
                kwargs["service_account_email"] = email
                kwargs["access_token"] = token
        return kwargs

    def generate_presigned_put_url(
        self,
        object_key: str,
        content_type: str,
        expires_seconds: int = 300,
        max_bytes: int | None = None,
    ) -> str:
        blob = self._bucket.blob(object_key)
        kwargs: dict[str, object] = {
            "version": "v4",
            "expiration": timedelta(seconds=expires_seconds),
            "method": "PUT",
            "content_type": content_type,
            **self._iam_signing_kwargs(),
        }
        if max_bytes is not None:
            kwargs["headers"] = {"x-goog-content-length-range": f"1,{max_bytes}"}
        return str(blob.generate_signed_url(**kwargs))

    def object_exists(self, object_key: str) -> bool:
        blob = self._bucket.blob(object_key)
        return bool(blob.exists(timeout=10))

    def get_object_size(self, object_key: str) -> int | None:
        blob = self._bucket.get_blob(object_key, timeout=10)
        if blob is None or blob.size is None:
            return None
        return int(blob.size)

    def download_object(self, object_key: str) -> bytes:
        blob = self._bucket.blob(object_key)
        return bytes(blob.download_as_bytes(timeout=30))

    def upload_webp(self, object_key: str, data: bytes) -> str:
        blob = self._bucket.blob(object_key)
        blob.cache_control = "private, max-age=300"
        blob.upload_from_string(data, content_type="image/webp", timeout=10)
        self._signed_url_cache.pop(object_key, None)
        return object_key

    def get_signed_read_url(self, object_key: str, expires_minutes: int = 15) -> str:
        now = time.monotonic()
        cached = self._signed_url_cache.get(object_key)
        if cached and cached[1] > now:
            return cached[0]

        blob = self._bucket.blob(object_key)
        kwargs: dict[str, object] = {
            "version": "v4",
            "expiration": timedelta(minutes=expires_minutes),
            "method": "GET",
            **self._iam_signing_kwargs(),
        }
        url = str(blob.generate_signed_url(**kwargs))
        # Cache signed URL for 10 min (buffer before 15-min expiry) to cut signing calls & egress churn.
        ttl_seconds = max(60, (expires_minutes - 5) * 60)
        if len(self._signed_url_cache) > 1000:
            self._signed_url_cache.clear()
        self._signed_url_cache[object_key] = (url, now + ttl_seconds)
        return url

    def delete_object(self, object_key: str) -> None:
        self._signed_url_cache.pop(object_key, None)
        blob = self._bucket.blob(object_key)
        try:
            blob.delete(timeout=10)
        except Exception as exc:
            if "404" in str(exc) or exc.__class__.__name__ == "NotFound":
                return
            raise
