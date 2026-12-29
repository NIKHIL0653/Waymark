import * as SQLite from 'expo-sqlite';
import { FilterableGpsPoint, haversineMeters, shouldKeepPoint } from '@/services/gpsFilter';

const DB_NAME = 'waymark_gps.db';

export type LocalTripStatus =
  | 'recording'
  | 'paused'
  | 'pending_complete'
  | 'completed'
  | 'discarded';

export interface LocalTripRow {
  local_id: string;
  remote_trip_id: string | null;
  owner_user_id: string;
  title: string;
  status: LocalTripStatus;
  started_at_ms: number;
  ended_at_ms: number | null;
  total_distance_m: number;
  next_seq: number;
  last_error: string | null;
  updated_at_ms: number;
}

export interface PendingPointRow {
  id: number;
  local_trip_id: string;
  seq: number;
  recorded_at_ms: number;
  lat: number;
  lng: number;
  elevation_m: number;
  accuracy_m: number | null;
  speed_mps: number | null;
  client_batch_id: string | null;
  synced: number;
}

export interface IncomingGpsSample {
  lat: number;
  lng: number;
  recordedAtMs: number;
  elevationM?: number;
  accuracyM?: number | null;
  speedMps?: number | null;
}

export interface LocalTripStats {
  localTripId: string;
  remoteTripId: string | null;
  title: string;
  status: LocalTripStatus;
  startedAtMs: number;
  endedAtMs: number | null;
  totalDistanceM: number;
  totalPoints: number;
  unsyncedCount: number;
  syncedCount: number;
  lastError: string | null;
}

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DB_NAME);
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;

        CREATE TABLE IF NOT EXISTS local_trips (
          local_id TEXT PRIMARY KEY NOT NULL,
          remote_trip_id TEXT,
          owner_user_id TEXT NOT NULL,
          title TEXT NOT NULL,
          status TEXT NOT NULL,
          started_at_ms INTEGER NOT NULL,
          ended_at_ms INTEGER,
          total_distance_m REAL NOT NULL DEFAULT 0,
          next_seq INTEGER NOT NULL DEFAULT 0,
          last_error TEXT,
          updated_at_ms INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS pending_points (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          local_trip_id TEXT NOT NULL,
          seq INTEGER NOT NULL,
          recorded_at_ms INTEGER NOT NULL,
          lat REAL NOT NULL,
          lng REAL NOT NULL,
          elevation_m REAL NOT NULL DEFAULT 0,
          accuracy_m REAL,
          speed_mps REAL,
          client_batch_id TEXT,
          synced INTEGER NOT NULL DEFAULT 0,
          UNIQUE(local_trip_id, seq),
          FOREIGN KEY (local_trip_id) REFERENCES local_trips(local_id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_local_trips_status
          ON local_trips(status, updated_at_ms DESC);

        CREATE INDEX IF NOT EXISTS idx_pending_points_trip_synced
          ON pending_points(local_trip_id, synced, seq ASC);

        CREATE INDEX IF NOT EXISTS idx_pending_points_batch
          ON pending_points(client_batch_id);
      `);
      return db;
    })();
  }
  return dbPromise;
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
  const db = await getDb();
  const now = params.startedAtMs ?? Date.now();
  await db.runAsync(
    `INSERT INTO local_trips (
      local_id, remote_trip_id, owner_user_id, title, status,
      started_at_ms, ended_at_ms, total_distance_m, next_seq, last_error, updated_at_ms
    ) VALUES (?, NULL, ?, ?, 'recording', ?, NULL, 0, 0, NULL, ?)`,
    [params.localId, params.ownerUserId, params.title, now, now],
  );
  const created = await getLocalTrip(params.localId);
  if (!created) {
    throw new Error('Failed to persist local trip in SQLite.');
  }
  return created;
}

export async function getLocalTrip(localTripId: string): Promise<LocalTripRow | null> {
  const db = await getDb();
  return db.getFirstAsync<LocalTripRow>(
    'SELECT * FROM local_trips WHERE local_id = ?',
    [localTripId],
  );
}

/**
 * Returns the most recent active trip (recording or paused) so tracking survives app kills.
 */
export async function getActiveLocalTrip(ownerUserId?: string): Promise<LocalTripRow | null> {
  const db = await getDb();
  if (ownerUserId) {
    return db.getFirstAsync<LocalTripRow>(
      `SELECT * FROM local_trips
       WHERE owner_user_id = ? AND status IN ('recording', 'paused')
       ORDER BY updated_at_ms DESC LIMIT 1`,
      [ownerUserId],
    );
  }
  return db.getFirstAsync<LocalTripRow>(
    `SELECT * FROM local_trips
     WHERE status IN ('recording', 'paused')
     ORDER BY updated_at_ms DESC LIMIT 1`,
  );
}

/**
 * Returns the most recent trip actively in `recording` status.
 * Used by background location callbacks so paused trips are never pinned or resumed implicitly.
 */
export async function getRecordingLocalTrip(ownerUserId?: string): Promise<LocalTripRow | null> {
  const db = await getDb();
  if (ownerUserId) {
    return db.getFirstAsync<LocalTripRow>(
      `SELECT * FROM local_trips
       WHERE owner_user_id = ? AND status = 'recording'
       ORDER BY updated_at_ms DESC LIMIT 1`,
      [ownerUserId],
    );
  }
  return db.getFirstAsync<LocalTripRow>(
    `SELECT * FROM local_trips
     WHERE status = 'recording'
     ORDER BY updated_at_ms DESC LIMIT 1`,
  );
}

/**
 * Returns trips waiting to be synced or finalized (recording/paused with unsynced points, or pending_complete).
 */
export async function getTripsPendingSync(ownerUserId: string): Promise<LocalTripRow[]> {
  const db = await getDb();
  return db.getAllAsync<LocalTripRow>(
    `SELECT DISTINCT t.* FROM local_trips t
     LEFT JOIN pending_points p ON p.local_trip_id = t.local_id AND p.synced = 0
     WHERE t.owner_user_id = ?
       AND (t.status = 'pending_complete' OR p.id IS NOT NULL)
     ORDER BY t.started_at_ms ASC`,
    [ownerUserId],
  );
}

export async function updateLocalTripStatus(
  localTripId: string,
  status: LocalTripStatus,
  options?: { endedAtMs?: number | null; lastError?: string | null },
): Promise<void> {
  const db = await getDb();
  const now = Date.now();
  const hasEnded = options && 'endedAtMs' in options;
  const hasError = options && 'lastError' in options;
  if (hasEnded && hasError) {
    await db.runAsync(
      `UPDATE local_trips
       SET status = ?, ended_at_ms = ?, last_error = ?, updated_at_ms = ?
       WHERE local_id = ?`,
      [status, options.endedAtMs ?? null, options.lastError ?? null, now, localTripId],
    );
    return;
  }
  if (hasEnded) {
    await db.runAsync(
      `UPDATE local_trips
       SET status = ?, ended_at_ms = ?, updated_at_ms = ?
       WHERE local_id = ?`,
      [status, options.endedAtMs ?? null, now, localTripId],
    );
    return;
  }
  if (hasError) {
    await db.runAsync(
      `UPDATE local_trips
       SET status = ?, last_error = ?, updated_at_ms = ?
       WHERE local_id = ?`,
      [status, options.lastError ?? null, now, localTripId],
    );
    return;
  }
  await db.runAsync(
    `UPDATE local_trips SET status = ?, updated_at_ms = ? WHERE local_id = ?`,
    [status, now, localTripId],
  );
}

export async function setLocalTripRemoteId(
  localTripId: string,
  remoteTripId: string,
): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `UPDATE local_trips
     SET remote_trip_id = ?, last_error = NULL, updated_at_ms = ?
     WHERE local_id = ?`,
    [remoteTripId, Date.now(), localTripId],
  );
}

export async function setLocalTripError(
  localTripId: string,
  errorMessage: string | null,
): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `UPDATE local_trips SET last_error = ?, updated_at_ms = ? WHERE local_id = ?`,
    [errorMessage, Date.now(), localTripId],
  );
}

/**
 * Applies the pure noise filter against the last accepted point and appends accepted points
 * directly to SQLite. Safe to call from background TaskManager callbacks (no React/network).
 */
export async function appendFilteredPoints(
  localTripId: string,
  samples: IncomingGpsSample[],
): Promise<{ acceptedCount: number; unsyncedCount: number }> {
  if (samples.length === 0) {
    return { acceptedCount: 0, unsyncedCount: await getUnsyncedCount(localTripId) };
  }

  const db = await getDb();
  let acceptedCount = 0;

  await db.withTransactionAsync(async () => {
    const trip = await db.getFirstAsync<LocalTripRow>(
      'SELECT * FROM local_trips WHERE local_id = ?',
      [localTripId],
    );
    if (!trip || trip.status !== 'recording') {
      return;
    }

    const lastRow = await db.getFirstAsync<{
      lat: number;
      lng: number;
      recorded_at_ms: number;
      accuracy_m: number | null;
    }>(
      `SELECT lat, lng, recorded_at_ms, accuracy_m
       FROM pending_points
       WHERE local_trip_id = ?
       ORDER BY seq DESC LIMIT 1`,
      [localTripId],
    );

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

      await db.runAsync(
        `INSERT INTO pending_points (
          local_trip_id, seq, recorded_at_ms, lat, lng,
          elevation_m, accuracy_m, speed_mps, client_batch_id, synced
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0)`,
        [
          localTripId,
          nextSeq,
          sample.recordedAtMs,
          sample.lat,
          sample.lng,
          sample.elevationM ?? 0,
          sample.accuracyM ?? null,
          sample.speedMps ?? null,
        ],
      );

      prev = candidate;
      nextSeq += 1;
      acceptedCount += 1;
    }

    if (acceptedCount > 0) {
      await db.runAsync(
        `UPDATE local_trips
         SET next_seq = ?, total_distance_m = total_distance_m + ?, updated_at_ms = ?
         WHERE local_id = ?`,
        [nextSeq, distanceDeltaM, Date.now(), localTripId],
      );
    }
  });

  const unsyncedCount = await getUnsyncedCount(localTripId);
  return { acceptedCount, unsyncedCount };
}

export async function getUnsyncedCount(localTripId: string): Promise<number> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ count: number }>(
    'SELECT COUNT(*) AS count FROM pending_points WHERE local_trip_id = ? AND synced = 0',
    [localTripId],
  );
  return row?.count ?? 0;
}

/**
 * Returns the next idempotent batch of up to `limit` unsynced points.
 * If an in-flight batch already has a `client_batch_id` assigned, returns that exact batch
 * first so retries always reuse the same UUID.
 */
export async function claimNextBatch(
  localTripId: string,
  createBatchId: () => string,
  limit = 50,
): Promise<{ clientBatchId: string; points: PendingPointRow[] } | null> {
  const db = await getDb();
  let result: { clientBatchId: string; points: PendingPointRow[] } | null = null;

  await db.withTransactionAsync(async () => {
    const existing = await db.getFirstAsync<{ client_batch_id: string }>(
      `SELECT client_batch_id FROM pending_points
       WHERE local_trip_id = ? AND synced = 0 AND client_batch_id IS NOT NULL
       ORDER BY seq ASC LIMIT 1`,
      [localTripId],
    );

    if (existing?.client_batch_id) {
      const rows = await db.getAllAsync<PendingPointRow>(
        `SELECT * FROM pending_points
         WHERE local_trip_id = ? AND synced = 0 AND client_batch_id = ?
         ORDER BY seq ASC`,
        [localTripId, existing.client_batch_id],
      );
      if (rows.length > 0) {
        result = { clientBatchId: existing.client_batch_id, points: rows };
        return;
      }
    }

    const candidates = await db.getAllAsync<PendingPointRow>(
      `SELECT * FROM pending_points
       WHERE local_trip_id = ? AND synced = 0 AND client_batch_id IS NULL
       ORDER BY seq ASC LIMIT ?`,
      [localTripId, limit],
    );
    if (candidates.length === 0) {
      return;
    }

    const batchId = createBatchId();
    const ids = candidates.map((p) => p.id);
    const placeholders = ids.map(() => '?').join(', ');
    await db.runAsync(
      `UPDATE pending_points SET client_batch_id = ? WHERE id IN (${placeholders})`,
      [batchId, ...ids],
    );
    result = {
      clientBatchId: batchId,
      points: candidates.map((p) => ({ ...p, client_batch_id: batchId })),
    };
  });

  return result;
}

export async function markBatchSynced(
  localTripId: string,
  clientBatchId: string,
): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `UPDATE pending_points
     SET synced = 1
     WHERE local_trip_id = ? AND client_batch_id = ?`,
    [localTripId, clientBatchId],
  );
}

export async function getLocalTripStats(localTripId: string): Promise<LocalTripStats | null> {
  const db = await getDb();
  const trip = await getLocalTrip(localTripId);
  if (!trip) return null;

  const counts = await db.getFirstAsync<{
    total_points: number;
    unsynced_count: number;
    synced_count: number;
  }>(
    `SELECT
       COUNT(*) AS total_points,
       COALESCE(SUM(CASE WHEN synced = 0 THEN 1 ELSE 0 END), 0) AS unsynced_count,
       COALESCE(SUM(CASE WHEN synced = 1 THEN 1 ELSE 0 END), 0) AS synced_count
     FROM pending_points
     WHERE local_trip_id = ?`,
    [localTripId],
  );

  return {
    localTripId: trip.local_id,
    remoteTripId: trip.remote_trip_id,
    title: trip.title,
    status: trip.status,
    startedAtMs: trip.started_at_ms,
    endedAtMs: trip.ended_at_ms,
    totalDistanceM: trip.total_distance_m,
    totalPoints: counts?.total_points ?? 0,
    unsyncedCount: counts?.unsynced_count ?? 0,
    syncedCount: counts?.synced_count ?? 0,
    lastError: trip.last_error,
  };
}

export async function getRecentTripRoutePoints(
  localTripId: string,
  limit = 500,
): Promise<Array<{ lat: number; lng: number }>> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ lat: number; lng: number }>(
    `SELECT lat, lng FROM (
       SELECT seq, lat, lng FROM pending_points
       WHERE local_trip_id = ?
       ORDER BY seq DESC LIMIT ?
     ) ORDER BY seq ASC`,
    [localTripId, limit],
  );
  return rows;
}

export async function getLatestAcceptedPoint(
  localTripId: string,
): Promise<{ lat: number; lng: number; accuracyM: number | null; recordedAtMs: number } | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{
    lat: number;
    lng: number;
    accuracy_m: number | null;
    recorded_at_ms: number;
  }>(
    `SELECT lat, lng, accuracy_m, recorded_at_ms
     FROM pending_points
     WHERE local_trip_id = ?
     ORDER BY seq DESC LIMIT 1`,
    [localTripId],
  );
  if (!row) return null;
  return {
    lat: row.lat,
    lng: row.lng,
    accuracyM: row.accuracy_m,
    recordedAtMs: row.recorded_at_ms,
  };
}
