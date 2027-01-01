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

export const ELEVATION_HYSTERESIS_METERS = 3.0;
export const AUTO_PAUSE_SPEED_MPS = 0.4;
export const AUTO_PAUSE_DISPLACEMENT_M = 6;
export const AUTO_PAUSE_DURATION_MS = 20_000;

/**
 * 3-point rolling median filter preserving endpoints to reject isolated GPS altitude spikes.
 */
export function medianSmoothElevations(elevations: readonly number[]): number[] {
  const n = elevations.length;
  if (n < 3) {
    return elevations.map((e) => (Number.isFinite(e) ? e : 0));
  }
  const clean = elevations.map((e) => (Number.isFinite(e) ? e : 0));
  const out: number[] = [clean[0]];
  for (let i = 1; i < n - 1; i += 1) {
    const window = [clean[i - 1], clean[i], clean[i + 1]].sort((a, b) => a - b);
    out.push(window[1]);
  }
  out.push(clean[n - 1]);
  return out;
}

/**
 * Matches backend compute_elevation_gain_m: 3-point rolling median + 3m hysteresis threshold.
 */
export function computeSmoothedElevationGainM(elevations: readonly number[]): number {
  if (elevations.length < 2) {
    return 0;
  }
  const smoothed = medianSmoothElevations(elevations);
  let gain = 0;
  let anchorAlt = smoothed[0];
  for (let i = 1; i < smoothed.length; i += 1) {
    const alt = smoothed[i];
    const delta = alt - anchorAlt;
    if (delta >= ELEVATION_HYSTERESIS_METERS) {
      gain += delta;
      anchorAlt = alt;
    } else if (delta <= -ELEVATION_HYSTERESIS_METERS) {
      anchorAlt = alt;
    }
  }
  return Math.round(gain * 100) / 100;
}

export interface AutoPauseSample extends LatLngPoint {
  recordedAtMs: number;
  speedMps: number | null | undefined;
}

export interface AutoPauseState {
  isPaused: boolean;
  anchorPoint: LatLngPoint | null;
  stationarySinceMs: number | null;
  movingDurationMs: number;
  lastTickMs: number | null;
}

export function createAutoPauseState(): AutoPauseState {
  return {
    isPaused: false,
    anchorPoint: null,
    stationarySinceMs: null,
    movingDurationMs: 0,
    lastTickMs: null,
  };
}

/**
 * Pure toggleable stationary auto-pause state machine:
 * - When disabled, clears pause state and counts all elapsed time as moving duration.
 * - When enabled, transitions to paused if speed < 0.4 m/s and displacement < 6m for >= 20s.
 * - Immediately resumes when movement resumes (speed >= 0.4 m/s or displacement >= 6m).
 */
export function evaluateAutoPause(
  prev: AutoPauseState,
  sample: AutoPauseSample,
  enabled: boolean,
): AutoPauseState {
  const dtMs =
    prev.lastTickMs !== null && sample.recordedAtMs > prev.lastTickMs
      ? sample.recordedAtMs - prev.lastTickMs
      : 0;

  if (!enabled) {
    return {
      isPaused: false,
      anchorPoint: { lat: sample.lat, lng: sample.lng },
      stationarySinceMs: null,
      movingDurationMs: prev.movingDurationMs + dtMs,
      lastTickMs: sample.recordedAtMs,
    };
  }

  if (prev.anchorPoint === null) {
    return {
      isPaused: false,
      anchorPoint: { lat: sample.lat, lng: sample.lng },
      stationarySinceMs: null,
      movingDurationMs: prev.movingDurationMs,
      lastTickMs: sample.recordedAtMs,
    };
  }

  const displacementM = haversineMeters(prev.anchorPoint, sample);
  const hasExplicitSpeed =
    sample.speedMps !== null &&
    sample.speedMps !== undefined &&
    Number.isFinite(sample.speedMps) &&
    sample.speedMps >= 0;
  const impliedSpeedMps = dtMs > 0 ? displacementM / (dtMs / 1000) : 0;
  const effectiveSpeedMps = hasExplicitSpeed ? (sample.speedMps as number) : impliedSpeedMps;

  const isStationary =
    effectiveSpeedMps < AUTO_PAUSE_SPEED_MPS && displacementM < AUTO_PAUSE_DISPLACEMENT_M;

  if (!isStationary) {
    return {
      isPaused: false,
      anchorPoint: { lat: sample.lat, lng: sample.lng },
      stationarySinceMs: null,
      movingDurationMs: prev.movingDurationMs + dtMs,
      lastTickMs: sample.recordedAtMs,
    };
  }

  const stationarySinceMs = prev.stationarySinceMs ?? prev.lastTickMs ?? sample.recordedAtMs;
  const stationaryForMs = Math.max(0, sample.recordedAtMs - stationarySinceMs);
  const shouldPause = stationaryForMs >= AUTO_PAUSE_DURATION_MS;

  return {
    isPaused: shouldPause,
    anchorPoint: prev.anchorPoint,
    stationarySinceMs,
    movingDurationMs: prev.movingDurationMs + (shouldPause ? 0 : dtMs),
    lastTickMs: sample.recordedAtMs,
  };
}
