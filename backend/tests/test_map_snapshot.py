"""Focused tests for server-side Strava-style static map snapshot generation."""

from __future__ import annotations

import io
import time
from datetime import UTC, datetime
from unittest.mock import MagicMock, patch

from PIL import Image

from app.domain.map_snapshot import (
    MAX_URL_LENGTH,
    MIN_SNAPSHOT_BYTES,
    build_maptiler_static_url,
    generate_and_store_map_snapshot,
    map_snapshot_object_key,
    resolve_snapshot_polyline,
)
from app.domain.models import Trip
from app.domain.quest_evaluation import InMemoryQuestEvaluationRepository, QuestEvaluationService
from app.domain.trip_service import InMemoryTripRepository, TripService, encode_polyline
from app.infra.store import InMemoryStore


def _make_large_webp_bytes() -> bytes:
    img = Image.new("RGB", (256, 256))
    pixels = img.load()
    for y in range(256):
        for x in range(256):
            pixels[x, y] = ((x * 3) % 256, (y * 5) % 256, ((x ^ y) * 7) % 256)
    buf = io.BytesIO()
    img.save(buf, format="WEBP", quality=90)
    data = buf.getvalue()
    assert len(data) > MIN_SNAPSHOT_BYTES
    return data


def _make_sample_trip(*, trip_id: str = "trip-snap-1") -> Trip:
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


def _fake_urlopen_response(status: int, content_type: str, content: bytes) -> MagicMock:
    resp = MagicMock()
    resp.status = status
    resp.headers = {"content-type": content_type}
    resp.read.return_value = content
    resp.__enter__.return_value = resp
    resp.__exit__.return_value = False
    return resp


def test_map_snapshot_url_requests_webp_and_guards_length() -> None:
    coords = [[37.77 + i * 0.0005, -122.42 - i * 0.0005] for i in range(500)]
    url = build_maptiler_static_url(coords, "test-key-value")
    assert url is not None
    assert "@2x.webp?" in url
    assert len(url) <= MAX_URL_LENGTH
    assert "path=" in url


def test_map_snapshot_skipped_when_api_key_unset() -> None:
    trip = _make_sample_trip()
    store = MagicMock()
    with patch("app.domain.map_snapshot.urlopen") as mock_open:
        key = generate_and_store_map_snapshot(trip, api_key="", object_store=store)
    assert key is None
    mock_open.assert_not_called()
    store.upload_webp.assert_not_called()


def test_map_snapshot_non_200_does_not_upload_error_image() -> None:
    trip = _make_sample_trip()
    store = MagicMock()
    fake_resp = _fake_urlopen_response(403, "image/webp", _make_large_webp_bytes())
    with patch("app.domain.map_snapshot.urlopen", return_value=fake_resp):
        key = generate_and_store_map_snapshot(trip, api_key="bad-key", object_store=store)
    assert key is None
    store.upload_webp.assert_not_called()


def test_map_snapshot_too_small_body_rejected_without_upload() -> None:
    trip = _make_sample_trip()
    store = MagicMock()
    tiny_bytes = b"RIFF" + b"\x00" * 100
    assert len(tiny_bytes) <= MIN_SNAPSHOT_BYTES
    fake_resp = _fake_urlopen_response(200, "image/webp", tiny_bytes)
    with patch("app.domain.map_snapshot.urlopen", return_value=fake_resp):
        key = generate_and_store_map_snapshot(trip, api_key="valid-test-key", object_store=store)
    assert key is None
    store.upload_webp.assert_not_called()


def test_map_snapshot_generates_single_exact_full_route_key() -> None:
    trip = _make_sample_trip()
    assert resolve_snapshot_polyline(trip) == trip.detail_polyline

    uploaded: dict[str, bytes] = {}
    store = MagicMock()
    store.upload_webp.side_effect = lambda k, data: uploaded.__setitem__(k, data) or k
    webp_bytes = _make_large_webp_bytes()
    fake_resp = _fake_urlopen_response(200, "image/webp", webp_bytes)

    with patch("app.domain.map_snapshot.urlopen", return_value=fake_resp) as mock_open:
        key = generate_and_store_map_snapshot(
            trip, api_key="valid-test-key", object_store=store
        )

    assert key == f"processed/maps/{trip.id}.webp"
    assert key == map_snapshot_object_key(trip.id)
    assert uploaded[key] == webp_bytes
    assert len(uploaded) == 1
    assert mock_open.call_count == 1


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
        maptiler_api_key="valid-test-key",
    )

    try:
        # First claim succeeds and transitions status to generating.
        assert repo.claim_map_snapshot_generation(trip_id=trip.id) is True
        assert mem.trips[trip.id].map_snapshot_status == "generating"
        # Concurrent claim while generating is rejected.
        assert repo.claim_map_snapshot_generation(trip_id=trip.id) is False

        # Failure sets status='failed' and enforces TTL cooldown.
        repo.update_map_snapshot_state(trip_id=trip.id, key=None, status="failed")
        svc._map_snapshot_retry_after[trip.id] = time.monotonic() + 60.0
        assert svc._enqueue_map_snapshot_generation(
            mem.trips[trip.id], allow_retry_failed=True
        ) is False

        # Once cooldown expires, retry succeeds and can claim again.
        svc._map_snapshot_retry_after[trip.id] = time.monotonic() - 1.0
        with patch.object(svc._snapshot_executor, "submit") as mock_submit:
            assert svc._enqueue_map_snapshot_generation(
                mem.trips[trip.id], allow_retry_failed=True
            ) is True
            mock_submit.assert_called_once()

        # Once marked ready with a key, resolve returns signed URL without hitting object_exists.
        repo.update_map_snapshot_state(
            trip_id=trip.id, key="processed/maps/trip-atomic-1.webp", status="ready"
        )
        signed = svc.resolve_map_snapshot_url(mem.trips[trip.id])
        assert signed == "https://storage.example/signed/trip.webp"
        obj_store.object_exists.assert_not_called()
    finally:
        svc._snapshot_executor.shutdown(wait=False)
