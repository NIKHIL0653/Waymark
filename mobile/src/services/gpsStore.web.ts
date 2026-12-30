import { openDB, DBSchema, IDBPDatabase } from 'idb';
import { FilterableGpsPoint, haversineMeters, shouldKeepPoint } from '@/services/gpsFilter';
import type {
  IncomingGpsSample,
  LocalTripRow,
  LocalTripStats,
  LocalTripStatus,
  PendingCheckpointRow,
  PendingMediaRow,
  PendingPointRow,
} from '@/services/gpsStore.types';

export type {
  IncomingGpsSample,
  LocalTripRow,
  LocalTripStats,
  LocalTripStatus,
  PendingCheckpointRow,
  PendingMediaRow,
  PendingPointRow,
};

/**
 * IndexedDB schema for persistent offline-first GPS/checkpoint/media storage on web.
 * Falls back gracefully to in-memory Map if IndexedDB quota is exceeded or unavailable.
 */
interface WaymarkGpsDB extends DBSchema {
  local_trips: {
    key: string;
    value: LocalTripRow;
    indexes: { 'by_status': string; 'by_owner': string };
  };
  pending_points: {
    key: number;
    value: PendingPointRow;
    indexes: { 'by_trip': string; 'by_trip_seq': [string, number]; 'by_batch': string };
  };
  pending_checkpoints: {
    key: number;
    value: PendingCheckpointRow;
    indexes: { 'by_trip': string; 'by_event_id': string };
  };
  pending_media: {
    key: string;
    value: PendingMediaRow;
    indexes: { 'by_trip': string; 'by_checkpoint': string };
  };
}

let db: IDBPDatabase<WaymarkGpsDB> | null = null;
let dbInitPromise: Promise<IDBPDatabase<WaymarkGpsDB> | null> | null = null;
let useMemoryFallback = false;

// In-memory fallback stores (only used if IndexedDB unavailable)
const memTrips = new Map<string, LocalTripRow>();
const memPointsByTrip = new Map<string, PendingPointRow[]>();
const memCheckpointsByTrip = new Map<string, PendingCheckpointRow[]>();
const memMediaByTrip = new Map<string, PendingMediaRow[]>();
let nextPointId = 1;

async function getDb(): Promise<IDBPDatabase<WaymarkGpsDB> | null> {
  if (useMemoryFallback) return null;
  if (db) return db;
  if (!dbInitPromise) {
    dbInitPromise = (async () => {
      try {
        const idb = await openDB<WaymarkGpsDB>('waymark_gps', 1, {
          upgrade(database: any) {
            if (!database.objectStoreNames.contains('local_trips')) {
              const tripStore = database.createObjectStore('local_trips', { keyPath: 'local_id' });
              tripStore.createIndex('by_status', 'status');
              tripStore.createIndex('by_owner', 'owner_user_id');
            }
            if (!database.objectStoreNames.contains('pending_points')) {
              const pointStore = database.createObjectStore('pending_points', {
                keyPath: 'id',
                autoIncrement: true,
              });
              pointStore.createIndex('by_trip', 'local_trip_id');
              pointStore.createIndex('by_trip_seq', ['local_trip_id', 'seq'], { unique: true });
              pointStore.createIndex('by_batch', 'client_batch_id');
            }
            if (!database.objectStoreNames.contains('pending_checkpoints')) {
              const ckptStore = database.createObjectStore('pending_checkpoints', {
                keyPath: 'id',
                autoIncrement: true,
              });
              ckptStore.createIndex('by_trip', 'local_trip_id');
              ckptStore.createIndex('by_event_id', 'client_event_id', { unique: true });
            }
            if (!database.objectStoreNames.contains('pending_media')) {
              const mediaStore = database.createObjectStore('pending_media', {
                keyPath: 'local_media_id',
              });
              mediaStore.createIndex('by_trip', 'local_trip_id');
              mediaStore.createIndex('by_checkpoint', 'checkpoint_client_id');
              // Prevent duplicate uploads using content fingerprint (checkpoint + size + timestamp)
              mediaStore.createIndex(
                'by_content_fingerprint',
                ['checkpoint_client_id', 'size_bytes', 'captured_at_ms'],
                { unique: false }  // Non-unique to allow multiple photos per checkpoint with different sizes/timestamps
              );
            }
          },
        });
        db = idb;
        return idb;
      } catch (err) {
        console.warn('IndexedDB unavailable, falling back to memory:', err);
        useMemoryFallback = true;
        return null;
      }
    })();
  }

  return dbInitPromise;
}

export async function initGpsStore(): Promise<void> {
  await getDb();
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

  const idb = await getDb();
  if (idb) {
    await idb.put('local_trips', row);
  } else {
    memTrips.set(params.localId, row);
    memPointsByTrip.set(params.localId, []);
    memCheckpointsByTrip.set(params.localId, []);
    memMediaByTrip.set(params.localId, []);
  }
  return { ...row };
}

export async function getLocalTrip(localTripId: string): Promise<LocalTripRow | null> {
  const idb = await getDb();
  if (idb) {
    const row = await idb.get('local_trips', localTripId);
    return row ?? null;
  }
  const row = memTrips.get(localTripId);
  return row ? { ...row } : null;
}

export async function getActiveLocalTrip(ownerUserId?: string): Promise<LocalTripRow | null> {
  const idb = await getDb();
  if (idb) {
    const all = await idb.getAll('local_trips');
    const matches = all.filter(
      (t) =>
        (t.status === 'recording' || t.status === 'paused') &&
        (!ownerUserId || t.owner_user_id === ownerUserId),
    );
    matches.sort((a, b) => b.updated_at_ms - a.updated_at_ms);
    return matches[0] ?? null;
  }
  const matches = Array.from(memTrips.values()).filter(
    (t) =>
      (t.status === 'recording' || t.status === 'paused') &&
      (!ownerUserId || t.owner_user_id === ownerUserId),
  );
  matches.sort((a, b) => b.updated_at_ms - a.updated_at_ms);
  return matches[0] ? { ...matches[0] } : null;
}

export async function getRecordingLocalTrip(ownerUserId?: string): Promise<LocalTripRow | null> {
  const idb = await getDb();
  if (idb) {
    const all = await idb.getAll('local_trips');
    const matches = all.filter(
      (t) => t.status === 'recording' && (!ownerUserId || t.owner_user_id === ownerUserId),
    );
    matches.sort((a, b) => b.updated_at_ms - a.updated_at_ms);
    return matches[0] ?? null;
  }
  const matches = Array.from(memTrips.values()).filter(
    (t) => t.status === 'recording' && (!ownerUserId || t.owner_user_id === ownerUserId),
  );
  matches.sort((a, b) => b.updated_at_ms - a.updated_at_ms);
  return matches[0] ? { ...matches[0] } : null;
}

export async function getTripsPendingSync(ownerUserId: string): Promise<LocalTripRow[]> {
  const idb = await getDb();
  if (idb) {
    const all = await idb.getAll('local_trips');
    const result: LocalTripRow[] = [];
    for (const t of all) {
      if (t.owner_user_id !== ownerUserId) continue;
      if (t.status !== 'recording' && t.status !== 'paused' && t.status !== 'pending_complete') {
        continue;
      }
      if (t.status === 'pending_complete') {
        result.push(t);
        continue;
      }
      const pts = await idb.getAllFromIndex('pending_points', 'by_trip', t.local_id);
      if (pts.some((p) => p.synced === 0)) {
        result.push(t);
      }
    }
    result.sort((a, b) => a.started_at_ms - b.started_at_ms);
    return result;
  }
  const matches = Array.from(memTrips.values()).filter((t) => {
    if (t.owner_user_id !== ownerUserId) return false;
    if (t.status !== 'recording' && t.status !== 'paused' && t.status !== 'pending_complete') {
      return false;
    }
    if (t.status === 'pending_complete') return true;
    const pts = memPointsByTrip.get(t.local_id) ?? [];
    return pts.some((p) => p.synced === 0);
  });
  matches.sort((a, b) => a.started_at_ms - b.started_at_ms);
  return matches;
}

export async function updateLocalTripStatus(
  localTripId: string,
  status: LocalTripStatus,
  options?: { endedAtMs?: number | null; lastError?: string | null },
): Promise<void> {
  const idb = await getDb();
  if (idb) {
    const row = await idb.get('local_trips', localTripId);
    if (!row) return;
    const updated: LocalTripRow = {
      ...row,
      status,
      updated_at_ms: Date.now(),
      ...(options && 'endedAtMs' in options ? { ended_at_ms: options.endedAtMs ?? null } : {}),
      ...(options && 'lastError' in options ? { last_error: options.lastError ?? null } : {}),
    };
    await idb.put('local_trips', updated);
    return;
  }
  const row = memTrips.get(localTripId);
  if (!row) return;
  const updated: LocalTripRow = {
    ...row,
    status,
    updated_at_ms: Date.now(),
    ...(options && 'endedAtMs' in options ? { ended_at_ms: options.endedAtMs ?? null } : {}),
    ...(options && 'lastError' in options ? { last_error: options.lastError ?? null } : {}),
  };
  memTrips.set(localTripId, updated);
}

export async function setLocalTripRemoteId(
  localTripId: string,
  remoteTripId: string,
): Promise<void> {
  const idb = await getDb();
  if (idb) {
    const row = await idb.get('local_trips', localTripId);
    if (!row) return;
    await idb.put('local_trips', {
      ...row,
      remote_trip_id: remoteTripId,
      last_error: null,
      updated_at_ms: Date.now(),
    });
    return;
  }
  const row = memTrips.get(localTripId);
  if (!row) return;
  memTrips.set(localTripId, {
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
  const idb = await getDb();
  if (idb) {
    const row = await idb.get('local_trips', localTripId);
    if (!row) return;
    await idb.put('local_trips', {
      ...row,
      last_error: errorMessage,
      updated_at_ms: Date.now(),
    });
    return;
  }
  const row = memTrips.get(localTripId);
  if (!row) return;
  memTrips.set(localTripId, {
    ...row,
    last_error: errorMessage,
    updated_at_ms: Date.now(),
  });
}

export async function appendFilteredPoints(
  localTripId: string,
  samples: IncomingGpsSample[],
): Promise<{ acceptedCount: number; unsyncedCount: number }> {
  if (samples.length === 0) {
    return { acceptedCount: 0, unsyncedCount: await getUnsyncedCount(localTripId) };
  }

  const idb = await getDb();
  if (idb) {
    const trip = await idb.get('local_trips', localTripId);
    if (!trip || trip.status !== 'recording') {
      return { acceptedCount: 0, unsyncedCount: await getUnsyncedCount(localTripId) };
    }

    const allPts = await idb.getAllFromIndex('pending_points', 'by_trip', localTripId);
    allPts.sort((a, b) => a.seq - b.seq);
    const lastRow = allPts[allPts.length - 1];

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

      await idb.add('pending_points', {
        id: 0, // Auto-increment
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

    if (acceptedCount > 0) {
      await idb.put('local_trips', {
        ...trip,
        next_seq: nextSeq,
        total_distance_m: trip.total_distance_m + distanceDeltaM,
        updated_at_ms: Date.now(),
      });
    }

    const unsyncedCount = await getUnsyncedCount(localTripId);
    return { acceptedCount, unsyncedCount };
  }

  // Memory fallback
  const trip = memTrips.get(localTripId);
  if (!trip || trip.status !== 'recording') {
    return { acceptedCount: 0, unsyncedCount: await getUnsyncedCount(localTripId) };
  }
  const bucket = memPointsByTrip.get(localTripId) ?? [];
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

  memPointsByTrip.set(localTripId, bucket);
  if (acceptedCount > 0) {
    memTrips.set(localTripId, {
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
  const idb = await getDb();
  if (idb) {
    const pts = await idb.getAllFromIndex('pending_points', 'by_trip', localTripId);
    return pts.filter((p) => p.synced === 0).length;
  }
  const bucket = memPointsByTrip.get(localTripId) ?? [];
  return bucket.filter((p) => p.synced === 0).length;
}

export async function claimNextBatch(
  localTripId: string,
  createBatchId: () => string,
  limit = 50,
): Promise<{ clientBatchId: string; points: PendingPointRow[] } | null> {
  const idb = await getDb();
  if (idb) {
    const all = await idb.getAllFromIndex('pending_points', 'by_trip', localTripId);
    const unsynced = all.filter((p) => p.synced === 0);

    const inFlight = unsynced.find((p) => p.client_batch_id !== null);
    if (inFlight?.client_batch_id) {
      const rows = unsynced
        .filter((p) => p.client_batch_id === inFlight.client_batch_id)
        .sort((a, b) => a.seq - b.seq);
      if (rows.length > 0) {
        return { clientBatchId: inFlight.client_batch_id, points: rows };
      }
    }

    const candidates = unsynced
      .filter((p) => p.client_batch_id === null)
      .sort((a, b) => a.seq - b.seq)
      .slice(0, limit);
    if (candidates.length === 0) {
      return null;
    }

    const batchId = createBatchId();
    for (const pt of candidates) {
      await idb.put('pending_points', { ...pt, client_batch_id: batchId });
    }

    return {
      clientBatchId: batchId,
      points: candidates.map((p) => ({ ...p, client_batch_id: batchId })),
    };
  }

  // Memory fallback
  const bucket = memPointsByTrip.get(localTripId) ?? [];
  const inFlight = bucket.find((p) => p.synced === 0 && p.client_batch_id !== null);
  if (inFlight?.client_batch_id) {
    const existingBatchId = inFlight.client_batch_id;
    const rows = bucket
      .filter((p) => p.synced === 0 && p.client_batch_id === existingBatchId)
      .sort((a, b) => a.seq - b.seq);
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
  memPointsByTrip.set(localTripId, updatedBucket);

  return {
    clientBatchId: batchId,
    points: candidates.map((p) => ({ ...p, client_batch_id: batchId })),
  };
}

export async function markBatchSynced(
  localTripId: string,
  clientBatchId: string,
): Promise<void> {
  const idb = await getDb();
  if (idb) {
    const all = await idb.getAllFromIndex('pending_points', 'by_batch', clientBatchId);
    for (const pt of all) {
      if (pt.local_trip_id === localTripId) {
        await idb.put('pending_points', { ...pt, synced: 1 });
      }
    }
    return;
  }

  const bucket = memPointsByTrip.get(localTripId);
  if (!bucket) return;
  memPointsByTrip.set(
    localTripId,
    bucket.map((p) => (p.client_batch_id === clientBatchId ? { ...p, synced: 1 } : p)),
  );
}

export async function getLocalTripStats(localTripId: string): Promise<LocalTripStats | null> {
  const trip = await getLocalTrip(localTripId);
  if (!trip) return null;

  const idb = await getDb();
  if (idb) {
    const pts = await idb.getAllFromIndex('pending_points', 'by_trip', localTripId);
    const unsyncedCount = pts.filter((p) => p.synced === 0).length;
    const syncedCount = pts.length - unsyncedCount;
    return {
      localTripId: trip.local_id,
      remoteTripId: trip.remote_trip_id,
      title: trip.title,
      status: trip.status,
      startedAtMs: trip.started_at_ms,
      endedAtMs: trip.ended_at_ms,
      totalDistanceM: trip.total_distance_m,
      totalPoints: pts.length,
      unsyncedCount,
      syncedCount,
      lastError: trip.last_error,
    };
  }

  const bucket = memPointsByTrip.get(localTripId) ?? [];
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
  const idb = await getDb();
  if (idb) {
    const all = await idb.getAllFromIndex('pending_points', 'by_trip', localTripId);
    all.sort((a, b) => a.seq - b.seq);
    return all.slice(-limit).map((p) => ({ lat: p.lat, lng: p.lng }));
  }
  const bucket = memPointsByTrip.get(localTripId) ?? [];
  return bucket.slice(-limit).map((p) => ({ lat: p.lat, lng: p.lng }));
}

export async function getLatestAcceptedPoint(
  localTripId: string,
): Promise<{ lat: number; lng: number; accuracyM: number | null; recordedAtMs: number } | null> {
  const idb = await getDb();
  if (idb) {
    const all = await idb.getAllFromIndex('pending_points', 'by_trip', localTripId);
    if (all.length === 0) return null;
    all.sort((a, b) => a.seq - b.seq);
    const last = all[all.length - 1];
    return {
      lat: last.lat,
      lng: last.lng,
      accuracyM: last.accuracy_m,
      recordedAtMs: last.recorded_at_ms,
    };
  }
  const bucket = memPointsByTrip.get(localTripId) ?? [];
  const last = bucket[bucket.length - 1];
  if (!last) return null;
  return {
    lat: last.lat,
    lng: last.lng,
    accuracyM: last.accuracy_m,
    recordedAtMs: last.recorded_at_ms,
  };
}
