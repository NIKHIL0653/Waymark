"""Synchronous Pillow EXIF/XMP/IPTC GPS metadata stripper."""

from __future__ import annotations

import asyncio
import base64
import io

from PIL import Image, ImageOps, UnidentifiedImageError

from app.core.errors import MediaValidationError

MAX_IMAGE_PIXELS = 4096 * 4096
ALLOWED_IMAGE_FORMATS = frozenset({"JPEG", "PNG", "WEBP"})
Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS


class MediaService:
    """Re-encodes uploaded snaps from raw pixels into clean WebP with zero metadata."""

    def __init__(self, max_bytes: int = 2 * 1024 * 1024, max_dimension: int = 1280) -> None:
        self._max_bytes = max_bytes
        self._max_dimension = max_dimension

    def strip_exif_to_webp_bytes(self, raw_bytes: bytes) -> bytes:
        if len(raw_bytes) == 0:
            raise MediaValidationError("Uploaded image is empty.")
        if len(raw_bytes) > self._max_bytes:
            raise MediaValidationError(
                f"Image exceeds max allowed size ({self._max_bytes // 1024} KB)."
            )

        try:
            with Image.open(io.BytesIO(raw_bytes)) as src:
                if src.format not in ALLOWED_IMAGE_FORMATS:
                    raise MediaValidationError("Unsupported image format. Use JPEG, PNG, or WebP.")
                if src.width * src.height > MAX_IMAGE_PIXELS:
                    raise MediaValidationError("Image dimensions exceed maximum allowed pixels.")
                oriented = ImageOps.exif_transpose(src)
                rgb = oriented.convert("RGB")
                rgb.thumbnail((self._max_dimension, self._max_dimension))

                # Copy pixel data into a fresh Image instance so no EXIF/XMP/IPTC carries over.
                clean = Image.new("RGB", rgb.size)
                clean.putdata(list(rgb.getdata()))

                output = io.BytesIO()
                clean.save(output, format="WEBP", quality=82, method=4)
                return output.getvalue()
        except (UnidentifiedImageError, Image.DecompressionBombError) as exc:
            raise MediaValidationError("Unsupported or corrupted image format.") from exc

    def finalize_data_url(self, image_base64: str) -> str:
        """Accept a base64 payload (optionally data-URL prefixed) and return clean WebP data URL."""
        encoded = image_base64.strip()
        if "," in encoded and encoded.startswith("data:"):
            _, encoded = encoded.split(",", 1)

        try:
            raw_bytes = base64.b64decode(encoded, validate=True)
        except Exception as exc:
            raise MediaValidationError("Invalid base64 image payload.") from exc

        cleaned = self.strip_exif_to_webp_bytes(raw_bytes)
        b64_clean = base64.b64encode(cleaned).decode("ascii")
        return f"data:image/webp;base64,{b64_clean}"

    async def finalize(self, image_base64: str) -> str:
        """Async wrapper offloading CPU-bound Pillow EXIF stripping to a worker thread."""
        return await asyncio.to_thread(self.finalize_data_url, image_base64)
