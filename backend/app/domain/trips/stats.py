"""Trip geometry, elevation smoothing, polyline encoding, GPX export, and streak stats."""

from __future__ import annotations

import math
import re
import xml.etree.ElementTree as ET
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.core.errors import ValidationDomainError
from app.domain.models import Trip, TripPoint
from app.domain.privacy import haversine_meters
from app.domain.quest_evaluation import Coordinate

FEED_SIMPLIFY_TOLERANCE_DEG = 0.0005
DETAIL_SIMPLIFY_TOLERANCE_DEG = 0.00005
ELEVATION_HYSTERESIS_M = 3.0
POLYLINE_PRECISION = 5

_LEGACY_TZ_ALIASES: dict[str, str] = {
    "Asia/Calcutta": "Asia/Kolkata",
    "Asia/Saigon": "Asia/Ho_Chi_Minh",
    "Asia/Katmandu": "Asia/Kathmandu",
    "Europe/Kiev": "Europe/Kyiv",
    "US/Eastern": "America/New_York",
    "US/Central": "America/Chicago",
    "US/Mountain": "America/Denver",
    "US/Pacific": "America/Los_Angeles",
}


def median_smooth_elevations(elevations: Sequence[float]) -> list[float]:
    n = len(elevations)
    if n < 3:
        return [float(e) for e in elevations]
    out = [float(elevations[0])]
    for i in range(1, n - 1):
        out.append(float(sorted((elevations[i - 1], elevations[i], elevations[i + 1]))[1]))
    out.append(float(elevations[-1]))
    return out


def compute_elevation_gain_m(points: Sequence[TripPoint]) -> float:
    """Apply 3-point rolling median filter + 3.0m hysteresis before summing positive gain."""
    if len(points) < 2:
        return 0.0
    smoothed = median_smooth_elevations([float(pt.elevation_m) for pt in points])
    gain = 0.0
    anchor_alt = smoothed[0]
    for alt in smoothed[1:]:
        delta = alt - anchor_alt
        if delta >= ELEVATION_HYSTERESIS_M:
            gain += delta
            anchor_alt = alt
        elif delta <= -ELEVATION_HYSTERESIS_M:
            anchor_alt = alt
    return round(gain, 2)


def resolve_timezone(tz_name: str) -> tuple[str, ZoneInfo]:
    raw = (tz_name or "UTC").strip() or "UTC"
    clean = _LEGACY_TZ_ALIASES.get(raw, raw)
    try:
        return clean, ZoneInfo(clean)
    except (ZoneInfoNotFoundError, KeyError, ValueError) as exc:
        raise ValidationDomainError(
            f"Unsupported timezone: {raw}",
            code="invalid_timezone",
            status_code=400,
        ) from exc


def build_gpx_xml(trip: Trip, points: Sequence[TripPoint]) -> tuple[str, str]:
    """Serialize a trip's recorded points into standard GPX 1.1 XML."""
    gpx = ET.Element(
        "gpx",
        attrib={
            "version": "1.1",
            "creator": "Waymark",
            "xmlns": "http://www.topografix.com/GPX/1/1",
        },
    )
    meta = ET.SubElement(gpx, "metadata")
    meta_name = ET.SubElement(meta, "name")
    meta_name.text = trip.title
    meta_time = ET.SubElement(meta, "time")
    started = trip.started_at if trip.started_at.tzinfo else trip.started_at.replace(tzinfo=UTC)
    meta_time.text = started.astimezone(UTC).isoformat().replace("+00:00", "Z")

    trk = ET.SubElement(gpx, "trk")
    trk_name = ET.SubElement(trk, "name")
    trk_name.text = trip.title
    trkseg = ET.SubElement(trk, "trkseg")
    for pt in points:
        trkpt = ET.SubElement(
            trkseg,
            "trkpt",
            attrib={"lat": f"{pt.lat:.7f}", "lon": f"{pt.lng:.7f}"},
        )
        ele = ET.SubElement(trkpt, "ele")
        ele.text = f"{float(pt.elevation_m):.2f}"
        pt_time = ET.SubElement(trkpt, "time")
        ts = pt.recorded_at if pt.recorded_at.tzinfo else pt.recorded_at.replace(tzinfo=UTC)
        pt_time.text = ts.astimezone(UTC).isoformat().replace("+00:00", "Z")

    xml_bytes = ET.tostring(gpx, encoding="utf-8", xml_declaration=True)
    slug = re.sub(r"[^a-z0-9]+", "-", trip.title.lower()).strip("-")[:48] or trip.id[:8]
    return xml_bytes.decode("utf-8"), f"waymark-{slug}.gpx"


def compute_track_distance_m(points: Sequence[TripPoint]) -> float:
    """Compute cumulative haversine length in meters across ordered points."""
    if len(points) < 2:
        return 0.0
    total = 0.0
    for idx in range(1, len(points)):
        a, b = points[idx - 1], points[idx]
        total += haversine_meters(a.lat, a.lng, b.lat, b.lng)
    return round(total, 2)


def _point_line_distance_deg(pt: Coordinate, start: Coordinate, end: Coordinate) -> float:
    if start == end:
        return math.hypot(pt[0] - start[0], pt[1] - start[1])
    dx = end[1] - start[1]
    dy = end[0] - start[0]
    num = abs(dy * pt[1] - dx * pt[0] + end[1] * start[0] - end[0] * start[1])
    return num / math.hypot(dy, dx)


def rdp_simplify(coords: Sequence[Coordinate], tolerance: float) -> list[Coordinate]:
    """Iterative Ramer-Douglas-Peucker simplification matching PostGIS degree tolerance."""
    if len(coords) <= 2 or tolerance <= 0:
        return list(coords)
    keep = [False] * len(coords)
    keep[0] = True
    keep[-1] = True
    stack: list[tuple[int, int]] = [(0, len(coords) - 1)]
    while stack:
        lo, hi = stack.pop()
        if hi - lo <= 1:
            continue
        max_dist = -1.0
        split_idx = -1
        for idx in range(lo + 1, hi):
            dist = _point_line_distance_deg(coords[idx], coords[lo], coords[hi])
            if dist > max_dist:
                max_dist = dist
                split_idx = idx
        if max_dist > tolerance and split_idx != -1:
            keep[split_idx] = True
            stack.append((lo, split_idx))
            stack.append((split_idx, hi))
    return [c for c, flag in zip(coords, keep, strict=True) if flag]


def _encode_signed(value: int) -> str:
    shifted = ~(value << 1) if value < 0 else (value << 1)
    chunks: list[str] = []
    while shifted >= 0x20:
        chunks.append(chr((0x20 | (shifted & 0x1F)) + 63))
        shifted >>= 5
    chunks.append(chr(shifted + 63))
    return "".join(chunks)


def encode_polyline(coords: Sequence[Coordinate], precision: int = POLYLINE_PRECISION) -> str:
    """Encode (lat, lng) coordinates using Google Encoded Polyline format."""
    if not coords:
        return ""
    factor = 10**precision
    last_lat = 0
    last_lng = 0
    parts: list[str] = []
    for lat, lng in coords:
        ilat = round(lat * factor)
        ilng = round(lng * factor)
        parts.append(_encode_signed(ilat - last_lat))
        parts.append(_encode_signed(ilng - last_lng))
        last_lat = ilat
        last_lng = ilng
    return "".join(parts)


def compute_weekly_streak(active_dates: Sequence[datetime], *, now_utc: datetime | None = None) -> int:
    """Compute consecutive active ISO weeks ending at the current/previous week.

    Returns 0 strictly when there are no recorded activities.
    """
    if not active_dates:
        return 0
    ref = (now_utc or datetime.now(UTC)).astimezone(UTC).date()
    weeks = {
        (dt.astimezone(UTC) if dt.tzinfo else dt.replace(tzinfo=UTC)).date().isocalendar()[:2]
        for dt in active_dates
    }
    if not weeks:
        return 0
    cur_year, cur_week, _ = ref.isocalendar()
    prev_ref = ref - timedelta(days=7)
    prev_year, prev_week, _ = prev_ref.isocalendar()
    if (cur_year, cur_week) in weeks:
        cursor = ref
    elif (prev_year, prev_week) in weeks:
        cursor = prev_ref
    else:
        return 0
    streak = 0
    while cursor.isocalendar()[:2] in weeks:
        streak += 1
        cursor -= timedelta(days=7)
    return streak
