"""Google Cloud Storage (GCS) adapter for EXIF-stripped private media objects."""

from __future__ import annotations

from datetime import timedelta


class GCSMediaStore:
    """Private GCS bucket uploader using Application Default Credentials on Cloud Run."""

    def __init__(self, bucket_name: str, project_id: str | None = None) -> None:
        from google.cloud import storage  # lazy import so local tests stay dependency-light

        self._client = storage.Client(project=project_id or None)
        self._bucket = self._client.bucket(bucket_name)

    def upload_webp(self, object_key: str, data: bytes) -> str:
        blob = self._bucket.blob(object_key)
        blob.cache_control = "private, max-age=300"
        blob.upload_from_string(data, content_type="image/webp", timeout=10)
        return object_key

    def get_signed_read_url(self, object_key: str, expires_minutes: int = 15) -> str:
        blob = self._bucket.blob(object_key)
        creds = self._client._credentials
        kwargs: dict[str, object] = {
            "version": "v4",
            "expiration": timedelta(minutes=expires_minutes),
            "method": "GET",
        }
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
        return str(blob.generate_signed_url(**kwargs))

    def delete_object(self, object_key: str) -> None:
        blob = self._bucket.blob(object_key)
        try:
            blob.delete(timeout=10)
        except Exception as exc:
            if "404" in str(exc) or exc.__class__.__name__ == "NotFound":
                return
            raise
