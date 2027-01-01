"""Focused tests for server-side Strava-style static map snapshot generation."""

from __future__ import annotations

import io
from datetime import UTC, datetime
from unittest.mock import MagicMock, patch

from PIL import Image

from app.domain.map_snapshot import (
    generate_and_store_map_snapshot,
    map_snapshot_object_key,
    resolve_snapshot_polyline,
)
from app.domain.models import Trip
from app.domain.trip_service import encode_polyline


def _make_png_bytes() -> bytes:
    img = Image.new("RGB", (64, 48), color=(240, 240, 245))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _make_sample_trip() -> Trip:
    coords = [
        (37.7700, -122.4200),
        (37.7710, -122.4200),
        (37.7730, -122.4200),
        (37.7760, -122.4200),
        (37.7790, -122.4200),
        (37.7810, -122.4200),
        (37.7820, -122.4200),
    ]
    enc = encode_polyline(coords)
    now = datetime.now(UTC)
    return Trip(
        id="trip-snap-1",
        user_id="user-owner-1",
        title="Morning Park Loop",
        visibility="public",
        status="published",
        detail_polyline=enc,
        feed_polyline=enc,
        distance_m=1334.0,
        elevation_gain_m=18.0,
        started_at=now,
        ended_at=now,
        created_at=now,
        updated_at=now,
    )


def _fake_urlopen_response(status: int, content_type: str, content: bytes) -> MagicMock:
    resp = MagicMock()
    resp.status = status
    resp.headers = {"content-type": content_type}
    resp.read.return_value = content
    resp.__enter__.return_value = resp
    resp.__exit__.return_value = False
    return resp


def test_map_snapshot_skipped_when_api_key_unset() -> None:
    trip = _make_sample_trip()
    store = MagicMock()
    with patch("app.domain.map_snapshot.urlopen") as mock_open:
        key = generate_and_store_map_snapshot(
            trip, scope="owner", api_key="", object_store=store
        )
    assert key is None
    mock_open.assert_not_called()
    store.upload_webp.assert_not_called()


def test_map_snapshot_non_200_does_not_upload_error_image() -> None:
    trip = _make_sample_trip()
    store = MagicMock()
    fake_resp = _fake_urlopen_response(403, "image/png", _make_png_bytes())
    with patch("app.domain.map_snapshot.urlopen", return_value=fake_resp):
        key = generate_and_store_map_snapshot(
            trip, scope="public", api_key="bad-key", object_store=store
        )
    assert key is None
    store.upload_webp.assert_not_called()


def test_map_snapshot_separates_owner_exact_and_public_trimmed_keys() -> None:
    trip = _make_sample_trip()
    owner_poly = resolve_snapshot_polyline(trip, "owner")
    public_poly = resolve_snapshot_polyline(trip, "public")
    assert owner_poly is not None
    assert public_poly is not None
    assert owner_poly != public_poly

    uploaded: dict[str, bytes] = {}
    store = MagicMock()
    store.upload_webp.side_effect = lambda k, data: uploaded.__setitem__(k, data) or k
    fake_resp = _fake_urlopen_response(200, "image/png", _make_png_bytes())

    with patch("app.domain.map_snapshot.urlopen", return_value=fake_resp) as mock_open:
        owner_key = generate_and_store_map_snapshot(
            trip, scope="owner", api_key="valid-test-key", object_store=store
        )
        public_key = generate_and_store_map_snapshot(
            trip, scope="public", api_key="valid-test-key", object_store=store
        )

    assert owner_key == map_snapshot_object_key(trip.id, "owner")
    assert public_key == map_snapshot_object_key(trip.id, "public")
    assert owner_key != public_key
    assert owner_key in uploaded
    assert public_key in uploaded
    assert mock_open.call_count == 2
    assert mock_open.call_args_list[0].args[0] != mock_open.call_args_list[1].args[0]
