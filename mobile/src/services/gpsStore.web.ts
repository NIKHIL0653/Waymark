import { FilterableGpsPoint, haversineMeters, shouldKeepPoint } from '@/services/gpsFilter';
import type {
  IncomingGpsSample,
  LocalTripRow,
  LocalTripStats,
  LocalTripStatus,
  PendingCheckpointRow,
  PendingCheckpointStatus,
  PendingMediaRow,
  PendingMediaStatus,
  PendingPointRow,
} from '@/services/gpsStore.types';

export type {
  IncomingGpsSample,
  LocalTripRow,
  LocalTripStats,
  LocalTripStatus,
  PendingCheckpointRow,
  PendingCheckpointStatus,
  PendingMediaRow,
  PendingMediaStatus,
  PendingPointRow,
};

/**
 * Web IndexedDB implementation of gpsStore (`waymark_gps_web_v1`).
 * Persists `local_trips`, `pending_points`, `pending_checkpoints`, and `pending_media` Blobs
 * across browser reloads and offline drops. Gracefully falls back to in-memory Maps only if
 * IndexedDB is unavailable or quota/open fails.
 * Never imports `expo-sqlite`, `expo-task-manager`, or `react-native-share`.
 */
const IDB_NAME = 'waymark_gps_web_v1';
const IDB_VERSION = 1;

const STORE_TRIPS = 'local_trips';
const STORE_POINTS = 'pending_points';
const STORE_CHECKPOINTS = 'pending_checkpoints';
const STORE_MEDIA = 'pending_media';

// Graceful in-memory fallback (used only when IndexedDB is unavailable or fails).
const memTrips = new Map<string, LocalTripRow>();
const memPointsByTrip = new Map<string, PendingPointRow[]>();
const memCheckpoints = new Map<string, PendingCheckpointRow>();
const memMedia = new Map<string, PendingMediaRow>();
let memNextPointId = 1;

let idbPromise: Promise<IDBDatabase | null> | null = null;
let usingMemoryFallback = false;

function hasIndexedDb(): boolean {
  return (
    typeof globalThis !== 'undefined' &&
    typeof globalThis.indexedDB !== 'undefined' &&
    globalThis.indexedDB !== null
  );
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed.'));
  });
}

function txComplete(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
  });
}

async function openIdb(): Promise<IDBDatabase | null> {
  if (usingMemoryFallback || !hasIndexedDb()) {
    usingMemoryFallback = true;
    return null;
  }
  if (!idbPromise) {
    idbPromise = new Promise<IDBDatabase | null>((resolve) => {
      try {
        const req = globalThis.indexedDB.open(IDB_NAME, IDB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_TRIPS)) {
            const tripsStore = db.createObjectStore(STORE_TRIPS, { keyPath: 'local_id' });
            tripsStore.createIndex('by_owner_status', ['owner_user_id', 'status'], { unique: false });
            tripsStore.createIndex('by_updated', 'updated_at_ms', { unique: false });
          }
          if (!db.objectStoreNames.contains(STORE_POINTS)) {
            const ptsStore = db.createObjectStore(STORE_POINTS, {
              keyPath: 'id',
              autoIncrement: true,
            });
            ptsStore.createIndex('by_trip_seq', ['local_trip_id', 'seq'], { unique: true });
            ptsStore.createIndex('by_trip_synced', ['local_trip_id', 'synced'], { unique: false });
            ptsStore.createIndex('by_batch', 'client_batch_id', { unique: false });
          }
          if (!db.objectStoreNames.contains(STORE_CHECKPOINTS)) {
            const cpStore = db.createObjectStore(STORE_CHECKPOINTS, { keyPath: 'id' });
            cpStore.createIndex('by_owner', 'owner_user_id', { unique: false });
            cpStore.createIndex('by_trip', 'local_trip_id', { unique: false });
            cpStore.createIndex('by_status', 'status', { unique: false });
          }
          if (!db.objectStoreNames.contains(STORE_MEDIA)) {
            const mediaStore = db.createObjectStore(STORE_MEDIA, { keyPath: 'id' });
            mediaStore.createIndex('by_trip', 'local_trip_id', { unique: false });
            mediaStore.createIndex('by_checkpoint', 'checkpoint_id', { unique: false });
            mediaStore.createIndex('by_status', 'status', { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
          usingMemoryFallback = true;
          resolve(null);
        };
        req.onblocked = () => {
          usingMemoryFallback = true;
          resolve(null);
        };
      } catch {
        usingMemoryFallback = true;
        resolve(null);
      }
    });
  }
  return idbPromise;
}

export async function initGpsStore(): Promise<void> {
  await openIdb();
}

export function isUsingMemoryFallback(): boolean {
  return usingMemoryFallback;
}

/** Test-only helper to force re-opening IndexedDB (e.g., simulating browser reload). */
export function resetIdbConnectionForTest(): void {
  idbPromise = null;
  usingMemoryFallback = false;
  memTrips.clear();
  memPointsByTrip.clear();
  memCheckpoints.clear();
  memMedia.clear();
  memNextPointId = 1;
}

async function idbGetAllTrips(db: IDBDatabase): Promise<LocalTripRow[]> {
  const tx = db.transaction(STORE_TRIPS, 'readonly');
  const rows = await requestToPromise(tx.objectStore(STORE_TRIPS).getAll());
  return (rows as LocalTripRow[]) ?? [];
}

async function idbGetPointsForTrip(db: IDBDatabase, localTripId: string): Promise<PendingPointRow[]> {
  const tx = db.transaction(STORE_POINTS, 'readonly');
  const idx = tx.objectStore(STORE_POINTS).index('by_trip_seq');
  const range = IDBKeyRange.bound([localTripId, 0], [localTripId, Number.MAX_SAFE_INTEGER]);
  const rows = await requestToPromise(idx.getAll(range));
  return ((rows as PendingPointRow[]) ?? []).sort((a, b) => a.seq - b.seq);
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
    last_error_code: null,
    updated_at_ms: now,
  };
  const db = await openIdb();
  if (db) {
    const tx = db.transaction(STORE_TRIPS, 'readwrite');
    tx.objectStore(STORE_TRIPS).put(row);
    await txComplete(tx);
    return { ...row };
  }
  memTrips.set(params.localId, row);
  memPointsByTrip.set(params.localId, []);
  return { ...row };
}

export async function getLocalTrip(localTripId: string): Promise<LocalTripRow | null> {
  const db = await openIdb();
  if (db) {
    const tx = db.transaction(STORE_TRIPS, 'readonly');
    const row = (await requestToPromise(tx.objectStore(STORE_TRIPS).get(localTripId))) as
      | LocalTripRow
      | undefined;
    return row ? { ...row } : null;
  }
  const row = memTrips.get(localTripId);
  return row ? { ...row } : null;
}

export async function getActiveLocalTrip(ownerUserId?: string): Promise<LocalTripRow | null> {
  const db = await openIdb();
  const all: LocalTripRow[] = db ? await idbGetAllTrips(db) : Array.from(memTrips.values());
  const matches = all.filter(
    (t) =>
      (t.status === 'recording' || t.status === 'paused') &&
      (!ownerUserId || t.owner_user_id === ownerUserId),
  );
  matches.sort((a, b) => b.updated_at_ms - a.updated_at_ms);
  return matches[0] ? { ...matches[0] } : null;
}

export async function getRecordingLocalTrip(ownerUserId?: string): Promise<LocalTripRow | null> {
  const db = await openIdb();
  const all: LocalTripRow[] = db ? await idbGetAllTrips(db) : Array.from(memTrips.values());
  const matches = all.filter(
    (t) => t.status === 'recording' && (!ownerUserId || t.owner_user_id === ownerUserId),
  );
  matches.sort((a, b) => b.updated_at_ms - a.updated_at_ms);
  return matches[0] ? { ...matches[0] } : null;
}

export async function getTripsPendingSync(ownerUserId: string): Promise<LocalTripRow[]> {
  const db = await openIdb();
  if (db) {
    const all = await idbGetAllTrips(db);
    const cpTx = db.transaction(STORE_CHECKPOINTS, 'readonly');
    const allCps = ((await requestToPromise(cpTx.objectStore(STORE_CHECKPOINTS).getAll())) ??
      []) as PendingCheckpointRow[];
    const tripsWithPendingCp = new Set(
      allCps
        .filter(
          (c) =>
            c.owner_user_id === ownerUserId &&
            c.local_trip_id &&
            (c.status === 'queued' || c.status === 'syncing'),
        )
        .map((c) => c.local_trip_id as string),
    );
    const result: LocalTripRow[] = [];
    for (const t of all) {
      if (t.owner_user_id !== ownerUserId) continue;
      if (t.status !== 'recording' && t.status !== 'paused' && t.status !== 'pending_complete') {
        continue;
      }
      if (t.status === 'pending_complete' || tripsWithPendingCp.has(t.local_id)) {
        result.push({ ...t });
        continue;
      }
      const pts = await idbGetPointsForTrip(db, t.local_id);
      if (pts.some((p) => p.synced === 0)) {
        result.push({ ...t });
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
    if (pts.some((p) => p.synced === 0)) return true;
    for (const cp of memCheckpoints.values()) {
      if (
        cp.owner_user_id === ownerUserId &&
        cp.local_trip_id === t.local_id &&
        (cp.status === 'queued' || cp.status === 'syncing')
      ) {
        return true;
      }
    }
    return false;
  });
  matches.sort((a, b) => a.started_at_ms - b.started_at_ms);
  return matches.map((t) => ({ ...t }));
}

export async function updateLocalTripStatus(
  localTripId: string,
  status: LocalTripStatus,
  options?: { endedAtMs?: number | null; lastError?: string | null; lastErrorCode?: string | null },
): Promise<void> {
  const row = await getLocalTrip(localTripId);
  if (!row) return;
  const updated: LocalTripRow = {
    ...row,
    status,
    updated_at_ms: Date.now(),
    ...(options && 'endedAtMs' in options ? { ended_at_ms: options.endedAtMs ?? null } : {}),
    ...(options && 'lastError' in options ? { last_error: options.lastError ?? null } : {}),
    ...(options && 'lastErrorCode' in options
      ? { last_error_code: options.lastErrorCode ?? null }
      : {}),
  };
  const db = await openIdb();
  if (db) {
    const tx = db.transaction(STORE_TRIPS, 'readwrite');
    tx.objectStore(STORE_TRIPS).put(updated);
    await txComplete(tx);
    return;
  }
  memTrips.set(localTripId, updated);
}

export async function setLocalTripRemoteId(
  localTripId: string,
  remoteTripId: string,
): Promise<void> {
  const row = await getLocalTrip(localTripId);
  if (!row) return;
  const updated: LocalTripRow = {
    ...row,
    remote_trip_id: remoteTripId,
    last_error: null,
    last_error_code: null,
    updated_at_ms: Date.now(),
  };
  const db = await openIdb();
  if (db) {
    const tx = db.transaction(STORE_TRIPS, 'readwrite');
    tx.objectStore(STORE_TRIPS).put(updated);
    await txComplete(tx);
    return;
  }
  memTrips.set(localTripId, updated);
}

export async function setLocalTripError(
  localTripId: string,
  errorMessage: string | null,
  errorCode?: string | null,
): Promise<void> {
  const row = await getLocalTrip(localTripId);
  if (!row) return;
  const updated: LocalTripRow = {
    ...row,
    last_error: errorMessage,
    ...(errorCode !== undefined ? { last_error_code: errorCode } : {}),
    updated_at_ms: Date.now(),
  };
  const db = await openIdb();
  if (db) {
    const tx = db.transaction(STORE_TRIPS, 'readwrite');
    tx.objectStore(STORE_TRIPS).put(updated);
    await txComplete(tx);
    return;
  }
  memTrips.set(localTripId, updated);
}

export async function appendFilteredPoints(
  localTripId: string,
  samples: IncomingGpsSample[],
): Promise<{ acceptedCount: number; unsyncedCount: number }> {
  const trip = await getLocalTrip(localTripId);
  if (!trip || trip.status !== 'recording') {
    return { acceptedCount: 0, unsyncedCount: await getUnsyncedCount(localTripId) };
  }

  const db = await openIdb();
  const existing = db
    ? await idbGetPointsForTrip(db, localTripId)
    : memPointsByTrip.get(localTripId) ?? [];

  const lastRow = existing.length > 0 ? existing[existing.length - 1] : null;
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
  const toInsert: Array<Omit<PendingPointRow, 'id'>> = [];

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
    toInsert.push({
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
    const updatedTrip: LocalTripRow = {
      ...trip,
      next_seq: nextSeq,
      total_distance_m: trip.total_distance_m + distanceDeltaM,
      updated_at_ms: Date.now(),
    };
    if (db) {
      const tx = db.transaction([STORE_TRIPS, STORE_POINTS], 'readwrite');
      const ptsStore = tx.objectStore(STORE_POINTS);
      for (const item of toInsert) {
        ptsStore.add(item);
      }
      tx.objectStore(STORE_TRIPS).put(updatedTrip);
      await txComplete(tx);
      const unsyncedCount = await getUnsyncedCount(localTripId);
      return { acceptedCount, unsyncedCount };
    }
    const bucket = memPointsByTrip.get(localTripId) ?? [];
    for (const item of toInsert) {
      bucket.push({ ...item, id: memNextPointId++ });
    }
    memPointsByTrip.set(localTripId, bucket);
    memTrips.set(localTripId, updatedTrip);
  }

  return {
    acceptedCount,
    unsyncedCount: await getUnsyncedCount(localTripId),
  };
}

export async function getUnsyncedCount(localTripId: string): Promise<number> {
  const db = await openIdb();
  if (db) {
    const tx = db.transaction(STORE_POINTS, 'readonly');
    const idx = tx.objectStore(STORE_POINTS).index('by_trip_synced');
    const count = await requestToPromise(idx.count(IDBKeyRange.only([localTripId, 0])));
    return typeof count === 'number' ? count : 0;
  }
  const bucket = memPointsByTrip.get(localTripId) ?? [];
  return bucket.filter((p) => p.synced === 0).length;
}

export async function claimNextBatch(
  localTripId: string,
  createBatchId: () => string,
  limit = 50,
): Promise<{ clientBatchId: string; points: PendingPointRow[] } | null> {
  const db = await openIdb();
  if (db) {
    const pts = await idbGetPointsForTrip(db, localTripId);
    const inFlight = pts.find((p) => p.synced === 0 && p.client_batch_id !== null);
    if (inFlight?.client_batch_id) {
      const existingBatchId = inFlight.client_batch_id;
      const rows = pts
        .filter((p) => p.synced === 0 && p.client_batch_id === existingBatchId)
        .sort((a, b) => a.seq - b.seq)
        .map((p) => ({ ...p }));
      if (rows.length > 0) {
        return { clientBatchId: existingBatchId, points: rows };
      }
    }
    const candidates = pts
      .filter((p) => p.synced === 0 && p.client_batch_id === null)
      .sort((a, b) => a.seq - b.seq)
      .slice(0, limit);
    if (candidates.length === 0) {
      return null;
    }
    const batchId = createBatchId();
    const tx = db.transaction(STORE_POINTS, 'readwrite');
    const store = tx.objectStore(STORE_POINTS);
    const claimed: PendingPointRow[] = [];
    for (const row of candidates) {
      const updated = { ...row, client_batch_id: batchId };
      store.put(updated);
      claimed.push(updated);
    }
    await txComplete(tx);
    return { clientBatchId: batchId, points: claimed };
  }

  const bucket = memPointsByTrip.get(localTripId) ?? [];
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
  memPointsByTrip.set(
    localTripId,
    bucket.map((p) => (claimedIds.has(p.id) ? { ...p, client_batch_id: batchId } : p)),
  );
  return {
    clientBatchId: batchId,
    points: candidates.map((p) => ({ ...p, client_batch_id: batchId })),
  };
}

export async function markBatchSynced(
  localTripId: string,
  clientBatchId: string,
): Promise<void> {
  const db = await openIdb();
  if (db) {
    const tx = db.transaction(STORE_POINTS, 'readwrite');
    const idx = tx.objectStore(STORE_POINTS).index('by_batch');
    const rows = (await requestToPromise(
      idx.getAll(IDBKeyRange.only(clientBatchId)),
    )) as PendingPointRow[];
    const store = tx.objectStore(STORE_POINTS);
    for (const row of rows) {
      if (row.local_trip_id === localTripId) {
        store.put({ ...row, synced: 1 });
      }
    }
    await txComplete(tx);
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
  const db = await openIdb();
  const bucket: PendingPointRow[] = db
    ? await idbGetPointsForTrip(db, localTripId)
    : memPointsByTrip.get(localTripId) ?? [];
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
  const db = await openIdb();
  const bucket: PendingPointRow[] = db
    ? await idbGetPointsForTrip(db, localTripId)
    : memPointsByTrip.get(localTripId) ?? [];
  return bucket.slice(-limit).map((p) => ({ lat: p.lat, lng: p.lng }));
}

export async function getLatestAcceptedPoint(
  localTripId: string,
): Promise<{ lat: number; lng: number; accuracyM: number | null; recordedAtMs: number } | null> {
  const db = await openIdb();
  const bucket: PendingPointRow[] = db
    ? await idbGetPointsForTrip(db, localTripId)
    : memPointsByTrip.get(localTripId) ?? [];
  const last = bucket[bucket.length - 1];
  if (!last) return null;
  return {
    lat: last.lat,
    lng: last.lng,
    accuracyM: last.accuracy_m,
    recordedAtMs: last.recorded_at_ms,
  };
}

// --- Offline Checkpoints & Media Blobs (IndexedDB-backed on Web) ---

export async function savePendingCheckpoint(row: PendingCheckpointRow): Promise<void> {
  const db = await openIdb();
  if (db) {
    const tx = db.transaction(STORE_CHECKPOINTS, 'readwrite');
    tx.objectStore(STORE_CHECKPOINTS).put(row);
    await txComplete(tx);
    return;
  }
  memCheckpoints.set(row.id, { ...row });
}

export async function getPendingCheckpoints(options?: {
  ownerUserId?: string;
  localTripId?: string | null;
  includeTerminal?: boolean;
}): Promise<PendingCheckpointRow[]> {
  const db = await openIdb();
  let all: PendingCheckpointRow[];
  if (db) {
    const tx = db.transaction(STORE_CHECKPOINTS, 'readonly');
    all = ((await requestToPromise(tx.objectStore(STORE_CHECKPOINTS).getAll())) ??
      []) as PendingCheckpointRow[];
  } else {
    all = Array.from(memCheckpoints.values());
  }
  return all
    .filter((c) => {
      if (options?.ownerUserId && c.owner_user_id !== options.ownerUserId) return false;
      if (options?.localTripId !== undefined && c.local_trip_id !== options.localTripId) {
        return false;
      }
      if (!options?.includeTerminal && (c.status === 'synced' || c.status === 'failed')) {
        return false;
      }
      return true;
    })
    .sort((a, b) => a.created_at_ms - b.created_at_ms);
}

export async function updatePendingCheckpoint(
  id: string,
  patch: Partial<Pick<PendingCheckpointRow, 'status' | 'attempts' | 'last_error' | 'last_error_code'>>,
): Promise<void> {
  const all = await getPendingCheckpoints({ includeTerminal: true });
  const existing = all.find((c) => c.id === id);
  if (!existing) return;
  const updated: PendingCheckpointRow = { ...existing, ...patch };
  await savePendingCheckpoint(updated);
}

export async function deletePendingCheckpoint(id: string): Promise<void> {
  const db = await openIdb();
  if (db) {
    const tx = db.transaction(STORE_CHECKPOINTS, 'readwrite');
    tx.objectStore(STORE_CHECKPOINTS).delete(id);
    await txComplete(tx);
    return;
  }
  memCheckpoints.delete(id);
}

export async function savePendingMedia(row: PendingMediaRow): Promise<void> {
  const db = await openIdb();
  if (db) {
    const tx = db.transaction(STORE_MEDIA, 'readwrite');
    tx.objectStore(STORE_MEDIA).put(row);
    await txComplete(tx);
    return;
  }
  memMedia.set(row.id, { ...row });
}

export async function getPendingMediaForCheckpoint(
  checkpointId: string,
): Promise<PendingMediaRow[]> {
  const db = await openIdb();
  if (db) {
    const tx = db.transaction(STORE_MEDIA, 'readonly');
    const idx = tx.objectStore(STORE_MEDIA).index('by_checkpoint');
    const rows = (await requestToPromise(
      idx.getAll(IDBKeyRange.only(checkpointId)),
    )) as PendingMediaRow[];
    return (rows ?? []).sort((a, b) => a.created_at_ms - b.created_at_ms);
  }
  return Array.from(memMedia.values())
    .filter((m) => m.checkpoint_id === checkpointId)
    .sort((a, b) => a.created_at_ms - b.created_at_ms);
}

export async function updatePendingMedia(
  id: string,
  patch: Partial<Pick<PendingMediaRow, 'status' | 'remote_media_id' | 'last_error' | 'blob' | 'data_url'>>,
): Promise<void> {
  const db = await openIdb();
  if (db) {
    const tx = db.transaction(STORE_MEDIA, 'readwrite');
    const store = tx.objectStore(STORE_MEDIA);
    const existing = (await requestToPromise(store.get(id))) as PendingMediaRow | undefined;
    if (existing) {
      store.put({ ...existing, ...patch });
    }
    await txComplete(tx);
    return;
  }
  const existing = memMedia.get(id);
  if (existing) {
    memMedia.set(id, { ...existing, ...patch });
  }
}

export async function deletePendingMediaForCheckpoint(checkpointId: string): Promise<void> {
  const items = await getPendingMediaForCheckpoint(checkpointId);
  const db = await openIdb();
  if (db) {
    const tx = db.transaction(STORE_MEDIA, 'readwrite');
    const store = tx.objectStore(STORE_MEDIA);
    for (const item of items) {
      store.delete(item.id);
    }
    await txComplete(tx);
    return;
  }
  for (const item of items) {
    memMedia.delete(item.id);
  }
}

export async function clearUserPendingOutbox(ownerUserId: string): Promise<void> {
  const cps = await getPendingCheckpoints({ ownerUserId, includeTerminal: true });
  for (const cp of cps) {
    await deletePendingMediaForCheckpoint(cp.id);
    await deletePendingCheckpoint(cp.id);
  }
}

export async function getTripsPendingReview(ownerUserId: string): Promise<LocalTripRow[]> {
  const db = await openIdb();
  const all: LocalTripRow[] = db ? await idbGetAllTrips(db) : Array.from(memTrips.values());
  return all
    .filter((t) => t.owner_user_id === ownerUserId && t.status === 'pending_review')
    .sort((a, b) => b.updated_at_ms - a.updated_at_ms);
}
