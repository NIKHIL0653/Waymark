"""Focused tests for server-side Geoapify static map snapshot generation."""

from __future__ import annotations

import io
import time
from datetime import UTC, datetime
from unittest.mock import AsyncMock, MagicMock, patch

from PIL import Image

from app.domain.maps import (
    DEFAULT_MAP_STYLE,
    GEOAPIFY_STATIC_MAP_URL,
    MIN_SNAPSHOT_BYTES,
    GeoapifySnapshotProvider,
    build_geoapify_static_payload,
    generate_and_store_map_snapshot,
    map_snapshot_object_key,
    resolve_snapshot_polyline,
)
from app.domain.models import Trip
from app.domain.quest_evaluation import InMemoryQuestEvaluationRepository, QuestEvaluationService
from app.domain.trip_service import InMemoryTripRepository, TripService, encode_polyline
from app.infra.store import InMemoryStore


def _make_large_png_bytes() -> bytes:
    img = Image.new("RGB", (256, 256))
    pixels = img.load()
    for y in range(256):
        for x in range(256):
            pixels[x, y] = ((x * 3) % 256, (y * 5) % 256, ((x ^ y) * 7) % 256)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    data = buf.getvalue()
    assert len(data) > MIN_SNAPSHOT_BYTES
    return data


def _make_sample_trip(*, trip_id: str = "trip-snap-1") -> Trip:
    coords = [
        (37.7700, -122.4200),
        (37.7710, -122.4205),
        (37.7730, -122.4210),
        (37.7760, -122.4215),
        (37.7790, -122.4220),
        (37.7810, -122.4225),
        (37.7820, -122.4230),
    ]
    enc = encode_polyline(coords)
    now = datetime.now(UTC)
    return Trip(
        id=trip_id,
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
    )


def _fake_httpx_client(status_code: int, content_type: str, content: bytes) -> AsyncMock:
    resp = MagicMock()
    resp.status_code = status_code
    resp.headers = {"content-type": content_type}
    resp.content = content

    client = AsyncMock()
    client.post = AsyncMock(return_value=resp)
    client.__aenter__ = AsyncMock(return_value=client)
    client.__aexit__ = AsyncMock(return_value=False)
    return client


def test_geoapify_payload_uses_lon_lat_order_and_osm_bright_smooth() -> None:
    coords = [[37.7700, -122.4200], [37.7820, -122.4230]]
    payload = build_geoapify_static_payload(coords)

    assert payload["style"] == DEFAULT_MAP_STYLE == "osm-bright-smooth"
    assert payload["width"] == 640
    assert payload["height"] == 360
    assert payload["scaleFactor"] == 2
    assert payload["format"] == "png"

    line_coords = payload["geojson"]["features"][0]["geometry"]["coordinates"]
    # Input was [lat, lng]; Geoapify payload must be [lon, lat].
    assert line_coords == [[-122.42, 37.77], [-122.423, 37.782]]
    props = payload["geojson"]["features"][0]["properties"]
    assert props["linecolor"] == "#5848CC"
    assert props["linewidth"] == 4

    markers = payload["markers"]
    assert len(markers) == 2
    assert markers[0]["lon"] == -122.42
    assert markers[0]["lat"] == 37.77
    assert markers[1]["lon"] == -122.423
    assert markers[1]["lat"] == 37.782


def test_map_snapshot_skipped_when_api_key_unset() -> None:
    trip = _make_sample_trip()
    store = MagicMock()
    with patch("app.domain.maps.snapshot_provider.httpx.AsyncClient") as mock_client:
        key = generate_and_store_map_snapshot(
            trip, provider=GeoapifySnapshotProvider(""), object_store=store
        )
    assert key is None
    mock_client.assert_not_called()
    store.upload_webp.assert_not_called()


def test_map_snapshot_non_200_does_not_upload_error_image() -> None:
    trip = _make_sample_trip()
    store = MagicMock()
    fake_client = _fake_httpx_client(403, "image/png", _make_large_png_bytes())
    with patch(
        "app.domain.maps.snapshot_provider.httpx.AsyncClient",
        return_value=fake_client,
    ):
        key = generate_and_store_map_snapshot(
            trip, provider=GeoapifySnapshotProvider("bad-key"), object_store=store
        )
    assert key is None
    store.upload_webp.assert_not_called()


def test_map_snapshot_non_image_content_type_rejected_without_upload() -> None:
    trip = _make_sample_trip()
    store = MagicMock()
    fake_client = _fake_httpx_client(200, "application/json", b'{"error":"bad"}' * 200)
    with patch(
        "app.domain.maps.snapshot_provider.httpx.AsyncClient",
        return_value=fake_client,
    ):
        key = generate_and_store_map_snapshot(
            trip, provider=GeoapifySnapshotProvider("valid-test-key"), object_store=store
        )
    assert key is None
    store.upload_webp.assert_not_called()


def test_map_snapshot_too_small_body_rejected_without_upload() -> None:
    trip = _make_sample_trip()
    store = MagicMock()
    tiny_bytes = b"\x89PNG" + b"\x00" * 100
    assert len(tiny_bytes) <= MIN_SNAPSHOT_BYTES
    fake_client = _fake_httpx_client(200, "image/png", tiny_bytes)
    with patch(
        "app.domain.maps.snapshot_provider.httpx.AsyncClient",
        return_value=fake_client,
    ):
        key = generate_and_store_map_snapshot(
            trip, provider=GeoapifySnapshotProvider("valid-test-key"), object_store=store
        )
    assert key is None
    store.upload_webp.assert_not_called()


def test_map_snapshot_posts_full_route_converts_png_to_webp_and_uploads() -> None:
    trip = _make_sample_trip()
    assert resolve_snapshot_polyline(trip) == trip.detail_polyline

    uploaded: dict[str, bytes] = {}
    store = MagicMock()
    store.upload_webp.side_effect = lambda k, data: uploaded.__setitem__(k, data) or k
    png_bytes = _make_large_png_bytes()
    fake_client = _fake_httpx_client(200, "image/png", png_bytes)

    with patch(
        "app.domain.maps.snapshot_provider.httpx.AsyncClient",
        return_value=fake_client,
    ):
        key = generate_and_store_map_snapshot(
            trip,
            provider=GeoapifySnapshotProvider("valid-test-key"),
            object_store=store,
        )

    assert key == f"processed/maps/{trip.id}.webp"
    assert key == map_snapshot_object_key(trip.id)
    assert len(uploaded) == 1
    assert uploaded[key][:4] == b"RIFF"
    assert uploaded[key][8:12] == b"WEBP"

    assert fake_client.post.call_count == 1
    call_args, call_kwargs = fake_client.post.call_args
    assert call_args[0] == GEOAPIFY_STATIC_MAP_URL
    assert call_kwargs["params"] == {"apiKey": "valid-test-key"}
    line_coords = call_kwargs["json"]["geojson"]["features"][0]["geometry"]["coordinates"]
    assert len(line_coords) == 7
    assert line_coords[0] == [-122.42, 37.77]


def test_trip_service_atomic_claim_and_ttl_retry() -> None:
    mem = InMemoryStore()
    repo = InMemoryTripRepository(mem)
    quest_eval = QuestEvaluationService(InMemoryQuestEvaluationRepository(mem))
    obj_store = MagicMock()
    obj_store.get_signed_read_url.return_value = "https://storage.example/signed/trip.webp"

    trip = _make_sample_trip(trip_id="trip-atomic-1")
    mem.trips[trip.id] = trip

    svc = TripService(
        repo,
        mem,
        quest_eval,
        object_store=obj_store,
        snapshot_provider=GeoapifySnapshotProvider("valid-test-key"),
    )

    try:
        assert repo.claim_map_snapshot_generation(trip_id=trip.id) is True
        assert mem.trips[trip.id].map_snapshot_status == "generating"
        assert repo.claim_map_snapshot_generation(trip_id=trip.id) is False

        repo.update_map_snapshot_state(trip_id=trip.id, key=None, status="failed")
        svc._map_snapshot_retry_after[trip.id] = time.monotonic() + 60.0
        assert (
            svc._enqueue_map_snapshot_generation(mem.trips[trip.id], allow_retry_failed=True)
            is False
        )

        svc._map_snapshot_retry_after[trip.id] = time.monotonic() - 1.0
        with patch.object(svc._snapshot_executor, "submit") as mock_submit:
            assert (
                svc._enqueue_map_snapshot_generation(mem.trips[trip.id], allow_retry_failed=True)
                is True
            )
            mock_submit.assert_called_once()

        repo.update_map_snapshot_state(
            trip_id=trip.id, key="processed/maps/trip-atomic-1.webp", status="ready"
        )
        signed = svc.resolve_map_snapshot_url(mem.trips[trip.id])
        assert signed == "https://storage.example/signed/trip.webp"
        obj_store.object_exists.assert_not_called()
    finally:
        svc._snapshot_executor.shutdown(wait=False)
