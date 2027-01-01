"""Trip geometry, elevation smoothing, polyline encoding, GPX export, and streak stats."""

from __future__ import annotations

import itertools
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


def compute_longest_week_streak(active_dates: Sequence[datetime]) -> int:
    """Compute longest consecutive run of active ISO weeks. Returns 0 for 0 activities."""
    if not active_dates:
        return 0
    mondays = sorted(
        {
            (d := (dt.astimezone(UTC) if dt.tzinfo else dt.replace(tzinfo=UTC)).date())
            - timedelta(days=d.weekday())
            for dt in active_dates
        }
    )
    if not mondays:
        return 0
    longest = 1
    current = 1
    for prev_m, cur_m in itertools.pairwise(mondays):
        if (cur_m - prev_m).days == 7:
            current += 1
            longest = max(longest, current)
        else:
            current = 1
    return longest


def compute_month_streak(active_dates: Sequence[datetime], *, now_utc: datetime | None = None) -> int:
    """Compute consecutive active calendar months ending at current/previous month (0 if empty)."""
    if not active_dates:
        return 0
    months = {
        (
            (dt.astimezone(UTC) if dt.tzinfo else dt.replace(tzinfo=UTC)).year,
            (dt.astimezone(UTC) if dt.tzinfo else dt.replace(tzinfo=UTC)).month,
        )
        for dt in active_dates
    }
    if not months:
        return 0
    ref = (now_utc or datetime.now(UTC)).astimezone(UTC).date()
    cur_ym = (ref.year, ref.month)
    prev_ym = (ref.year - 1, 12) if ref.month == 1 else (ref.year, ref.month - 1)
    if cur_ym in months:
        yr, mo = cur_ym
    elif prev_ym in months:
        yr, mo = prev_ym
    else:
        return 0
    streak = 0
    while (yr, mo) in months:
        streak += 1
        yr, mo = (yr - 1, 12) if mo == 1 else (yr, mo - 1)
    return streak


def compute_twelve_week_series(
    trips: Sequence[Trip],
    *,
    now_utc: datetime | None = None,
) -> list[dict[str, object]]:
    """Return 12 chronological ISO-week buckets zero-filled for inactive weeks (no NaN/gaps)."""
    ref = (now_utc or datetime.now(UTC)).astimezone(UTC).date()
    current_monday = ref - timedelta(days=ref.weekday())
    buckets: dict[tuple[int, int], dict[str, float | int | str]] = {}
    ordered_keys: list[tuple[int, int]] = []
    for offset in range(11, -1, -1):
        wk_start = current_monday - timedelta(days=offset * 7)
        iso_key = wk_start.isocalendar()[:2]
        ordered_keys.append(iso_key)
        buckets[iso_key] = {
            "week_start": wk_start.isoformat(),
            "activity_count": 0,
            "distance_m": 0.0,
            "elevation_gain_m": 0.0,
            "duration_s": 0,
        }
    for trip in trips:
        if trip.status != "published":
            continue
        ts = trip.started_at if trip.started_at.tzinfo else trip.started_at.replace(tzinfo=UTC)
        iso_key = ts.astimezone(UTC).date().isocalendar()[:2]
        bucket = buckets.get(iso_key)
        if bucket is None:
            continue
        bucket["activity_count"] = int(bucket["activity_count"]) + 1
        bucket["distance_m"] = round(float(bucket["distance_m"]) + float(trip.distance_m or 0.0), 2)
        bucket["elevation_gain_m"] = round(
            float(bucket["elevation_gain_m"]) + float(trip.elevation_gain_m or 0.0), 2
        )
        if trip.ended_at is not None and trip.started_at is not None:
            dur = max(0, int((trip.ended_at - trip.started_at).total_seconds()))
            bucket["duration_s"] = int(bucket["duration_s"]) + dur
    return [dict(buckets[k]) for k in ordered_keys]


def compute_lifetime_totals(trips: Sequence[Trip]) -> dict[str, float | int]:
    """Compute canonical lifetime stats from completed/published trips."""
    published = [t for t in trips if t.status == "published"]
    total_distance_m = round(sum(float(t.distance_m or 0.0) for t in published), 2)
    total_elevation_gain_m = round(sum(float(t.elevation_gain_m or 0.0) for t in published), 2)
    total_duration_s = sum(
        max(0, int((t.ended_at - t.started_at).total_seconds()))
        for t in published
        if t.ended_at is not None and t.started_at is not None
    )
    return {
        "total_activities": len(published),
        "total_distance_m": total_distance_m,
        "total_elevation_gain_m": total_elevation_gain_m,
        "total_duration_s": total_duration_s,
    }
