export const MAX_ACCURACY_METERS = 25;
export const MIN_DISTANCE_METERS = 5;
export const MIN_ELAPSED_MS = 30_000;
/** Reject sudden indoor/roof multipath jumps faster than ~43 km/h (12 m/s). */
export const MAX_SPEED_MPS = 12;
/** Minimum jump distance before the speed spike guard triggers (prevents jitter false-positives). */
export const SPIKE_MIN_JUMP_METERS = 40;

const EARTH_RADIUS_METERS = 6_371_000;

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface FilterableGpsPoint extends LatLngPoint {
  recordedAtMs: number;
  accuracyM: number | null | undefined;
}

export function haversineMeters(a: LatLngPoint, b: LatLngPoint): number {
  const toRad = (deg: number): number => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLng / 2);
  const q =
    s1 * s1 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * s2 * s2;
  return EARTH_RADIUS_METERS * 2 * Math.atan2(Math.sqrt(q), Math.sqrt(Math.max(0, 1 - q)));
}

/**
 * Pure noise filter for offline GPS recording:
 * - Discards points whose accuracy_m is null/undefined/NaN or > 25m.
 * - Always keeps the first accepted point (prev === null) without trimming endpoints.
 * - Rejects consecutive-point multipath/roof spikes where jump >= 40m and implied speed > 12 m/s.
 * - Otherwise keeps if haversine distance >= max(5m, accuracy * 0.5) OR elapsed time >= 30s.
 */
export function shouldKeepPoint(
  prev: FilterableGpsPoint | null,
  next: FilterableGpsPoint,
): boolean {
  if (
    !Number.isFinite(next.lat) ||
    !Number.isFinite(next.lng) ||
    !Number.isFinite(next.recordedAtMs) ||
    next.lat < -90 ||
    next.lat > 90 ||
    next.lng < -180 ||
    next.lng > 180
  ) {
    return false;
  }

  if (
    next.accuracyM === null ||
    next.accuracyM === undefined ||
    !Number.isFinite(next.accuracyM) ||
    next.accuracyM < 0 ||
    next.accuracyM > MAX_ACCURACY_METERS
  ) {
    return false;
  }

  if (prev === null) {
    return true;
  }

  const distanceM = haversineMeters(prev, next);
  const elapsedMs = next.recordedAtMs - prev.recordedAtMs;

  if (elapsedMs > 0 && distanceM >= SPIKE_MIN_JUMP_METERS) {
    const impliedSpeedMps = distanceM / (elapsedMs / 1000);
    if (impliedSpeedMps > MAX_SPEED_MPS) {
      return false;
    }
  }

  const minMoveM = Math.max(MIN_DISTANCE_METERS, next.accuracyM * 0.5);
  if (distanceM >= minMoveM) {
    return true;
  }

  if (elapsedMs >= MIN_ELAPSED_MS) {
    return true;
  }

  return false;
}
