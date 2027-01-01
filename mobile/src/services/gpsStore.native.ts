import * as FileSystem from 'expo-file-system';
import * as SQLite from 'expo-sqlite';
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

const DB_NAME = 'waymark_gps.db';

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
          last_error_code TEXT,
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

        CREATE TABLE IF NOT EXISTS pending_checkpoints (
          id TEXT PRIMARY KEY NOT NULL,
          local_trip_id TEXT,
          owner_user_id TEXT NOT NULL,
          quest_id TEXT NOT NULL,
          spot_id TEXT NOT NULL,
          caption TEXT NOT NULL DEFAULT '',
          publish_to_pulse INTEGER NOT NULL DEFAULT 1,
          media_local_ids_json TEXT NOT NULL DEFAULT '[]',
          lat REAL,
          lng REAL,
          accuracy_meters REAL,
          is_mock_location INTEGER NOT NULL DEFAULT 0,
          captured_at_iso TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'queued',
          attempts INTEGER NOT NULL DEFAULT 0,
          last_error TEXT,
          last_error_code TEXT,
          created_at_ms INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS pending_media (
          id TEXT PRIMARY KEY NOT NULL,
          local_trip_id TEXT,
          checkpoint_id TEXT NOT NULL,
          content_type TEXT NOT NULL,
          data_url TEXT,
          remote_media_id TEXT,
          status TEXT NOT NULL DEFAULT 'pending_upload',
          last_error TEXT,
          created_at_ms INTEGER NOT NULL
        );
      `);
      const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(local_trips)');
      if (!columns.some((col) => col.name === 'last_error_code')) {
        await db.execAsync('ALTER TABLE local_trips ADD COLUMN last_error_code TEXT');
      }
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
     LEFT JOIN pending_checkpoints c
       ON c.local_trip_id = t.local_id
      AND c.owner_user_id = t.owner_user_id
      AND c.status IN ('queued', 'syncing')
     WHERE t.owner_user_id = ?
       AND t.status IN ('recording', 'paused', 'pending_complete')
       AND (t.status = 'pending_complete' OR p.id IS NOT NULL OR c.id IS NOT NULL)
     ORDER BY t.started_at_ms ASC`,
    [ownerUserId],
  );
}

export async function updateLocalTripStatus(
  localTripId: string,
  status: LocalTripStatus,
  options?: { endedAtMs?: number | null; lastError?: string | null; lastErrorCode?: string | null },
): Promise<void> {
  const db = await getDb();
  const now = Date.now();
  const sets: string[] = ['status = ?', 'updated_at_ms = ?'];
  const params: Array<string | number | null> = [status, now];
  if (options && 'endedAtMs' in options) {
    sets.push('ended_at_ms = ?');
    params.push(options.endedAtMs ?? null);
  }
  if (options && 'lastError' in options) {
    sets.push('last_error = ?');
    params.push(options.lastError ?? null);
  }
  if (options && 'lastErrorCode' in options) {
    sets.push('last_error_code = ?');
    params.push(options.lastErrorCode ?? null);
  }
  params.push(localTripId);
  await db.runAsync(
    `UPDATE local_trips SET ${sets.join(', ')} WHERE local_id = ?`,
    params,
  );
}

export async function setLocalTripRemoteId(
  localTripId: string,
  remoteTripId: string,
): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `UPDATE local_trips
     SET remote_trip_id = ?, last_error = NULL, last_error_code = NULL, updated_at_ms = ?
     WHERE local_id = ?`,
    [remoteTripId, Date.now(), localTripId],
  );
}

export async function setLocalTripError(
  localTripId: string,
  errorMessage: string | null,
  errorCode?: string | null,
): Promise<void> {
  const db = await getDb();
  if (errorCode !== undefined) {
    await db.runAsync(
      `UPDATE local_trips SET last_error = ?, last_error_code = ?, updated_at_ms = ? WHERE local_id = ?`,
      [errorMessage, errorCode, Date.now(), localTripId],
    );
    return;
  }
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

// --- Offline Checkpoints & Media (SQLite-backed on Native) ---

export async function savePendingCheckpoint(row: PendingCheckpointRow): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT OR REPLACE INTO pending_checkpoints (
      id, local_trip_id, owner_user_id, quest_id, spot_id, caption, publish_to_pulse,
      media_local_ids_json, lat, lng, accuracy_meters, is_mock_location,
      captured_at_iso, status, attempts, last_error, last_error_code, created_at_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      row.id,
      row.local_trip_id,
      row.owner_user_id,
      row.quest_id,
      row.spot_id,
      row.caption,
      row.publish_to_pulse ? 1 : 0,
      JSON.stringify(row.media_local_ids),
      row.lat,
      row.lng,
      row.accuracy_meters,
      row.is_mock_location ? 1 : 0,
      row.captured_at_iso,
      row.status,
      row.attempts,
      row.last_error,
      row.last_error_code,
      row.created_at_ms,
    ],
  );
}

interface NativeCheckpointSqlRow {
  id: string;
  local_trip_id: string | null;
  owner_user_id: string;
  quest_id: string;
  spot_id: string;
  caption: string;
  publish_to_pulse: number;
  media_local_ids_json: string;
  lat: number | null;
  lng: number | null;
  accuracy_meters: number | null;
  is_mock_location: number;
  captured_at_iso: string;
  status: PendingCheckpointStatus;
  attempts: number;
  last_error: string | null;
  last_error_code: string | null;
  created_at_ms: number;
}

export async function getPendingCheckpoints(options?: {
  ownerUserId?: string;
  localTripId?: string | null;
  includeTerminal?: boolean;
}): Promise<PendingCheckpointRow[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<NativeCheckpointSqlRow>(
    'SELECT * FROM pending_checkpoints ORDER BY created_at_ms ASC',
  );
  return rows
    .map((r): PendingCheckpointRow => ({
      id: r.id,
      local_trip_id: r.local_trip_id,
      owner_user_id: r.owner_user_id,
      quest_id: r.quest_id,
      spot_id: r.spot_id,
      caption: r.caption,
      publish_to_pulse: r.publish_to_pulse === 1,
      media_local_ids: (() => {
        try {
          const parsed = JSON.parse(r.media_local_ids_json);
          return Array.isArray(parsed) ? (parsed as string[]) : [];
        } catch {
          return [];
        }
      })(),
      lat: r.lat,
      lng: r.lng,
      accuracy_meters: r.accuracy_meters,
      is_mock_location: r.is_mock_location === 1,
      captured_at_iso: r.captured_at_iso,
      status: r.status,
      attempts: r.attempts,
      last_error: r.last_error,
      last_error_code: r.last_error_code,
      created_at_ms: r.created_at_ms,
    }))
    .filter((c) => {
      if (options?.ownerUserId && c.owner_user_id !== options.ownerUserId) return false;
      if (options?.localTripId !== undefined && c.local_trip_id !== options.localTripId) {
        return false;
      }
      if (!options?.includeTerminal && (c.status === 'synced' || c.status === 'failed')) {
        return false;
      }
      return true;
    });
}

export async function updatePendingCheckpoint(
  id: string,
  patch: Partial<Pick<PendingCheckpointRow, 'status' | 'attempts' | 'last_error' | 'last_error_code'>>,
): Promise<void> {
  const all = await getPendingCheckpoints({ includeTerminal: true });
  const existing = all.find((c) => c.id === id);
  if (!existing) return;
  await savePendingCheckpoint({ ...existing, ...patch });
}

export async function deletePendingCheckpoint(id: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM pending_checkpoints WHERE id = ?', [id]);
}

const OFFLINE_MEDIA_DIR = FileSystem.documentDirectory
  ? `${FileSystem.documentDirectory}waymark_media/`
  : null;

function extForContentType(contentType: PendingMediaRow['content_type']): string {
  if (contentType === 'image/png') return 'png';
  if (contentType === 'image/webp') return 'webp';
  return 'jpg';
}

async function persistDataUrlToFileUri(
  mediaId: string,
  contentType: PendingMediaRow['content_type'],
  dataUrl: string | null,
): Promise<string | null> {
  if (!dataUrl || !dataUrl.startsWith('data:') || !OFFLINE_MEDIA_DIR) {
    return dataUrl;
  }
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    return dataUrl;
  }
  const base64Body = dataUrl.slice(commaIdx + 1);
  await FileSystem.makeDirectoryAsync(OFFLINE_MEDIA_DIR, { intermediates: true });
  const fileUri = `${OFFLINE_MEDIA_DIR}${mediaId}.${extForContentType(contentType)}`;
  await FileSystem.writeAsStringAsync(fileUri, base64Body, {
    encoding: FileSystem.EncodingType.Base64,
  });
  return fileUri;
}

async function deleteMediaFileIfLocal(uri: string | null): Promise<void> {
  if (!uri || !uri.startsWith('file://')) return;
  try {
    await FileSystem.deleteAsync(uri, { idempotent: true });
  } catch {
    // Best-effort cleanup of local offline media file.
  }
}

export async function savePendingMedia(row: PendingMediaRow): Promise<void> {
  const db = await getDb();
  const storedUri = await persistDataUrlToFileUri(row.id, row.content_type, row.data_url);
  await db.runAsync(
    `INSERT OR REPLACE INTO pending_media (
      id, local_trip_id, checkpoint_id, content_type, data_url, remote_media_id,
      status, last_error, created_at_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      row.id,
      row.local_trip_id,
      row.checkpoint_id,
      row.content_type,
      storedUri,
      row.remote_media_id,
      row.status,
      row.last_error,
      row.created_at_ms,
    ],
  );
}

interface NativeMediaSqlRow {
  id: string;
  local_trip_id: string | null;
  checkpoint_id: string;
  content_type: 'image/jpeg' | 'image/png' | 'image/webp';
  data_url: string | null;
  remote_media_id: string | null;
  status: PendingMediaStatus;
  last_error: string | null;
  created_at_ms: number;
}

export async function getPendingMediaForCheckpoint(
  checkpointId: string,
): Promise<PendingMediaRow[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<NativeMediaSqlRow>(
    'SELECT * FROM pending_media WHERE checkpoint_id = ? ORDER BY created_at_ms ASC',
    [checkpointId],
  );
  return rows.map((r) => ({
    id: r.id,
    local_trip_id: r.local_trip_id,
    checkpoint_id: r.checkpoint_id,
    content_type: r.content_type,
    blob: null,
    data_url: r.data_url,
    remote_media_id: r.remote_media_id,
    status: r.status,
    last_error: r.last_error,
    created_at_ms: r.created_at_ms,
  }));
}

export async function updatePendingMedia(
  id: string,
  patch: Partial<Pick<PendingMediaRow, 'status' | 'remote_media_id' | 'last_error' | 'blob' | 'data_url'>>,
): Promise<void> {
  const db = await getDb();
  const existing = await db.getFirstAsync<NativeMediaSqlRow>(
    'SELECT * FROM pending_media WHERE id = ?',
    [id],
  );
  if (!existing) return;
  await db.runAsync(
    `UPDATE pending_media
     SET status = ?, remote_media_id = ?, last_error = ?, data_url = ?
     WHERE id = ?`,
    [
      patch.status ?? existing.status,
      patch.remote_media_id !== undefined ? patch.remote_media_id : existing.remote_media_id,
      patch.last_error !== undefined ? patch.last_error : existing.last_error,
      patch.data_url !== undefined ? patch.data_url : existing.data_url,
      id,
    ],
  );
}

export async function deletePendingMediaForCheckpoint(checkpointId: string): Promise<void> {
  const db = await getDb();
  const existing = await db.getAllAsync<{ data_url: string | null }>(
    'SELECT data_url FROM pending_media WHERE checkpoint_id = ?',
    [checkpointId],
  );
  for (const row of existing) {
    await deleteMediaFileIfLocal(row.data_url);
  }
  await db.runAsync('DELETE FROM pending_media WHERE checkpoint_id = ?', [checkpointId]);
}

export async function clearUserPendingOutbox(ownerUserId: string): Promise<void> {
  const cps = await getPendingCheckpoints({ ownerUserId, includeTerminal: true });
  for (const cp of cps) {
    await deletePendingMediaForCheckpoint(cp.id);
    await deletePendingCheckpoint(cp.id);
  }
}

export async function getTripsPendingReview(ownerUserId: string): Promise<LocalTripRow[]> {
  const db = await getDb();
  return db.getAllAsync<LocalTripRow>(
    `SELECT * FROM local_trips
     WHERE owner_user_id = ? AND status = 'pending_review'
     ORDER BY updated_at_ms DESC`,
    [ownerUserId],
  );
}
