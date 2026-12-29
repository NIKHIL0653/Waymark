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
    ) -> str: ...

    def object_exists(self, object_key: str) -> bool: ...

    def download_object(self, object_key: str) -> bytes: ...

    def upload_webp(self, object_key: str, data: bytes) -> str: ...

    def get_signed_read_url(self, object_key: str, expires_minutes: int = 15) -> str: ...

    def delete_object(self, object_key: str) -> None: ...


class GCSMediaStore:
    """Private GCS bucket uploader using Application Default Credentials on Cloud Run."""

    def __init__(self, bucket_name: str, project_id: str | None = None) -> None:
        from google.cloud import storage  # lazy import so local tests stay dependency-light

        self._client = storage.Client(project=project_id or None)
        self._bucket = self._client.bucket(bucket_name)
        self._signed_url_cache: dict[str, tuple[str, float]] = {}

    def _iam_signing_kwargs(self) -> dict[str, object]:
        kwargs: dict[str, object] = {}
        creds = self._client._credentials
        # Cloud Run ADC tokens lack a private key; pass IAM signing params when available.
        if creds is not None and not hasattr(creds, "sign_bytes"):
            import google.auth.transport.requests

            if not getattr(creds, "valid", False):
                creds.refresh(google.auth.transport.requests.Request())
            email = getattr(creds, "service_account_email", None)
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
    ) -> str:
        blob = self._bucket.blob(object_key)
        kwargs: dict[str, object] = {
            "version": "v4",
            "expiration": timedelta(seconds=expires_seconds),
            "method": "PUT",
            "content_type": content_type,
            **self._iam_signing_kwargs(),
        }
        return str(blob.generate_signed_url(**kwargs))

    def object_exists(self, object_key: str) -> bool:
        blob = self._bucket.blob(object_key)
        return bool(blob.exists(timeout=10))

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
