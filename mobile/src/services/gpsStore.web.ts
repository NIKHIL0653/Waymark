import { FilterableGpsPoint, haversineMeters, shouldKeepPoint } from '@/services/gpsFilter';
import type {
  IncomingGpsSample,
  LocalTripRow,
  LocalTripStats,
  LocalTripStatus,
  PendingPointRow,
} from '@/services/gpsStore.types';

export type {
  IncomingGpsSample,
  LocalTripRow,
  LocalTripStats,
  LocalTripStatus,
  PendingPointRow,
};

/**
 * Web-safe in-memory session implementation of gpsStore.
 * Keeps `expo-sqlite` completely out of the web bundle while retaining exact
 * filtered GPS points for the active browser tab session.
 */
const trips = new Map<string, LocalTripRow>();
const pointsByTrip = new Map<string, PendingPointRow[]>();
let nextPointId = 1;

export async function initGpsStore(): Promise<void> {
  return undefined;
}

export async function createLocalTrip(params: {
  localId: string;
  ownerUserId: string;
  title: string;
  startedAtMs?: number;
}): Promise<LocalTripRow> {
  const now = params.startedAtMs ?? Date.now();
  const row: LocalTripRow = {
    local_id: params.localId,
    remote_trip_id: null,
    owner_user_id: params.ownerUserId,
    title: params.title,
    status: 'recording',
    started_at_ms: now,
    ended_at_ms: null,
    total_distance_m: 0,
    next_seq: 0,
    last_error: null,
    updated_at_ms: now,
  };
  trips.set(params.localId, row);
  pointsByTrip.set(params.localId, []);
  return { ...row };
}

export async function getLocalTrip(localTripId: string): Promise<LocalTripRow | null> {
  const row = trips.get(localTripId);
  return row ? { ...row } : null;
}

export async function getActiveLocalTrip(ownerUserId?: string): Promise<LocalTripRow | null> {
  const matches = Array.from(trips.values()).filter(
    (t) =>
      (t.status === 'recording' || t.status === 'paused') &&
      (!ownerUserId || t.owner_user_id === ownerUserId),
  );
  matches.sort((a, b) => b.updated_at_ms - a.updated_at_ms);
  return matches[0] ? { ...matches[0] } : null;
}

export async function getRecordingLocalTrip(ownerUserId?: string): Promise<LocalTripRow | null> {
  const matches = Array.from(trips.values()).filter(
    (t) => t.status === 'recording' && (!ownerUserId || t.owner_user_id === ownerUserId),
  );
  matches.sort((a, b) => b.updated_at_ms - a.updated_at_ms);
  return matches[0] ? { ...matches[0] } : null;
}

export async function getTripsPendingSync(ownerUserId: string): Promise<LocalTripRow[]> {
  const matches = Array.from(trips.values()).filter((t) => {
    if (t.owner_user_id !== ownerUserId) return false;
    if (t.status !== 'recording' && t.status !== 'paused' && t.status !== 'pending_complete') {
      return false;
    }
    if (t.status === 'pending_complete') return true;
    const pts = pointsByTrip.get(t.local_id) ?? [];
    return pts.some((p) => p.synced === 0);
  });
  matches.sort((a, b) => a.started_at_ms - b.started_at_ms);
  return matches.map((t) => ({ ...t }));
}

export async function updateLocalTripStatus(
  localTripId: string,
  status: LocalTripStatus,
  options?: { endedAtMs?: number | null; lastError?: string | null },
): Promise<void> {
  const row = trips.get(localTripId);
  if (!row) return;
  const updated: LocalTripRow = {
    ...row,
    status,
    updated_at_ms: Date.now(),
    ...(options && 'endedAtMs' in options ? { ended_at_ms: options.endedAtMs ?? null } : {}),
    ...(options && 'lastError' in options ? { last_error: options.lastError ?? null } : {}),
  };
  trips.set(localTripId, updated);
}

export async function setLocalTripRemoteId(
  localTripId: string,
  remoteTripId: string,
): Promise<void> {
  const row = trips.get(localTripId);
  if (!row) return;
  trips.set(localTripId, {
    ...row,
    remote_trip_id: remoteTripId,
    last_error: null,
    updated_at_ms: Date.now(),
  });
}

export async function setLocalTripError(
  localTripId: string,
  errorMessage: string | null,
): Promise<void> {
  const row = trips.get(localTripId);
  if (!row) return;
  trips.set(localTripId, {
    ...row,
    last_error: errorMessage,
    updated_at_ms: Date.now(),
  });
}

export async function appendFilteredPoints(
  localTripId: string,
  samples: IncomingGpsSample[],
): Promise<{ acceptedCount: number; unsyncedCount: number }> {
  const trip = trips.get(localTripId);
  if (!trip || trip.status !== 'recording') {
    return { acceptedCount: 0, unsyncedCount: await getUnsyncedCount(localTripId) };
  }
  const bucket = pointsByTrip.get(localTripId) ?? [];
  const lastRow = bucket.length > 0 ? bucket[bucket.length - 1] : null;
  let prev: FilterableGpsPoint | null = lastRow
    ? {
        lat: lastRow.lat,
        lng: lastRow.lng,
        recordedAtMs: lastRow.recorded_at_ms,
        accuracyM: lastRow.accuracy_m,
      }
    : null;
  let nextSeq = trip.next_seq;
  let distanceDeltaM = 0;
  let acceptedCount = 0;

  for (const sample of samples) {
    const candidate: FilterableGpsPoint = {
      lat: sample.lat,
      lng: sample.lng,
      recordedAtMs: sample.recordedAtMs,
      accuracyM: sample.accuracyM ?? null,
    };
    if (!shouldKeepPoint(prev, candidate)) {
      continue;
    }
    if (prev !== null) {
      distanceDeltaM += haversineMeters(prev, candidate);
    }
    bucket.push({
      id: nextPointId++,
      local_trip_id: localTripId,
      seq: nextSeq,
      recorded_at_ms: sample.recordedAtMs,
      lat: sample.lat,
      lng: sample.lng,
      elevation_m: sample.elevationM ?? 0,
      accuracy_m: sample.accuracyM ?? null,
      speed_mps: sample.speedMps ?? null,
      client_batch_id: null,
      synced: 0,
    });
    prev = candidate;
    nextSeq += 1;
    acceptedCount += 1;
  }

  pointsByTrip.set(localTripId, bucket);
  if (acceptedCount > 0) {
    trips.set(localTripId, {
      ...trip,
      next_seq: nextSeq,
      total_distance_m: trip.total_distance_m + distanceDeltaM,
      updated_at_ms: Date.now(),
    });
  }

  return {
    acceptedCount,
    unsyncedCount: bucket.filter((p) => p.synced === 0).length,
  };
}

export async function getUnsyncedCount(localTripId: string): Promise<number> {
  const bucket = pointsByTrip.get(localTripId) ?? [];
  return bucket.filter((p) => p.synced === 0).length;
}

export async function claimNextBatch(
  localTripId: string,
  createBatchId: () => string,
  limit = 50,
): Promise<{ clientBatchId: string; points: PendingPointRow[] } | null> {
  const bucket = pointsByTrip.get(localTripId) ?? [];
  const inFlight = bucket.find((p) => p.synced === 0 && p.client_batch_id !== null);
  if (inFlight?.client_batch_id) {
    const existingBatchId = inFlight.client_batch_id;
    const rows = bucket
      .filter((p) => p.synced === 0 && p.client_batch_id === existingBatchId)
      .sort((a, b) => a.seq - b.seq)
      .map((p) => ({ ...p }));
    if (rows.length > 0) {
      return { clientBatchId: existingBatchId, points: rows };
    }
  }

  const candidates = bucket
    .filter((p) => p.synced === 0 && p.client_batch_id === null)
    .sort((a, b) => a.seq - b.seq)
    .slice(0, limit);
  if (candidates.length === 0) {
    return null;
  }

  const batchId = createBatchId();
  const claimedIds = new Set(candidates.map((p) => p.id));
  const updatedBucket = bucket.map((p) =>
    claimedIds.has(p.id) ? { ...p, client_batch_id: batchId } : p,
  );
  pointsByTrip.set(localTripId, updatedBucket);

  return {
    clientBatchId: batchId,
    points: candidates.map((p) => ({ ...p, client_batch_id: batchId })),
  };
}

export async function markBatchSynced(
  localTripId: string,
  clientBatchId: string,
): Promise<void> {
  const bucket = pointsByTrip.get(localTripId);
  if (!bucket) return;
  pointsByTrip.set(
    localTripId,
    bucket.map((p) =>
      p.client_batch_id === clientBatchId ? { ...p, synced: 1 } : p,
    ),
  );
}

export async function getLocalTripStats(localTripId: string): Promise<LocalTripStats | null> {
  const trip = trips.get(localTripId);
  if (!trip) return null;
  const bucket = pointsByTrip.get(localTripId) ?? [];
  const unsyncedCount = bucket.filter((p) => p.synced === 0).length;
  const syncedCount = bucket.length - unsyncedCount;
  return {
    localTripId: trip.local_id,
    remoteTripId: trip.remote_trip_id,
    title: trip.title,
    status: trip.status,
    startedAtMs: trip.started_at_ms,
    endedAtMs: trip.ended_at_ms,
    totalDistanceM: trip.total_distance_m,
    totalPoints: bucket.length,
    unsyncedCount,
    syncedCount,
    lastError: trip.last_error,
  };
}

export async function getRecentTripRoutePoints(
  localTripId: string,
  limit = 500,
): Promise<Array<{ lat: number; lng: number }>> {
  const bucket = pointsByTrip.get(localTripId) ?? [];
  return bucket
    .slice(-limit)
    .map((p) => ({ lat: p.lat, lng: p.lng }));
}

export async function getLatestAcceptedPoint(
  localTripId: string,
): Promise<{ lat: number; lng: number; accuracyM: number | null; recordedAtMs: number } | null> {
  const bucket = pointsByTrip.get(localTripId) ?? [];
  const last = bucket[bucket.length - 1];
  if (!last) return null;
  return {
    lat: last.lat,
    lng: last.lng,
    accuracyM: last.accuracy_m,
    recordedAtMs: last.recorded_at_ms,
  };
}
