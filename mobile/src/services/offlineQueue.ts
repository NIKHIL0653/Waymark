import { Platform } from 'react-native';
import { ApiError } from '@/services/api';
import {
  clearUserPendingOutbox,
  deletePendingCheckpoint,
  deletePendingMediaForCheckpoint,
  getPendingCheckpoints,
  getPendingMediaForCheckpoint,
  PendingCheckpointRow,
  PendingMediaRow,
  savePendingCheckpoint,
  savePendingMedia,
  updatePendingCheckpoint,
} from '@/services/gpsStore';
import { dataUrlToBlob } from '@/services/mediaUpload';
import type { QuestModel } from '@/types/domain';

const MAX_ATTEMPTS = 5;

export interface QueuedCheckIn {
  id: string;
  localTripId: string | null;
  ownerUserId: string;
  questId: string;
  spotId: string;
  caption: string;
  mediaLocalIds: string[];
  publishToPulse: boolean;
  coords?: { lat: number; lng: number; accuracyMeters: number; isMockLocation: boolean };
  status: 'queued' | 'syncing' | 'failed';
  attempts: number;
  createdAt: string;
  lastError?: string;
  lastErrorCode?: string | null;
}

function isTerminalCheckpointError(err: unknown): boolean {
  if (err instanceof ApiError) {
    if (err.code === 'insufficient_trip_points') return true;
    return (
      err.status === 400 ||
      err.status === 404 ||
      err.status === 422 ||
      (err.status >= 400 &&
        err.status < 500 &&
        err.status !== 401 &&
        err.status !== 408 &&
        err.status !== 429)
    );
  }
  return false;
}

function rowToQueuedCheckIn(row: PendingCheckpointRow): QueuedCheckIn {
  return {
    id: row.id,
    localTripId: row.local_trip_id,
    ownerUserId: row.owner_user_id,
    questId: row.quest_id,
    spotId: row.spot_id,
    caption: row.caption,
    mediaLocalIds: row.media_local_ids,
    publishToPulse: row.publish_to_pulse,
    coords:
      typeof row.lat === 'number' && typeof row.lng === 'number'
        ? {
            lat: row.lat,
            lng: row.lng,
            accuracyMeters: row.accuracy_meters ?? 15,
            isMockLocation: row.is_mock_location,
          }
        : undefined,
    status: row.status === 'synced' ? 'queued' : row.status,
    attempts: row.attempts,
    createdAt: row.captured_at_iso,
    lastError: row.last_error ?? undefined,
    lastErrorCode: row.last_error_code,
  };
}

export async function loadOfflineQueue(ownerUserId?: string): Promise<QueuedCheckIn[]> {
  const rows = await getPendingCheckpoints({
    ownerUserId,
    includeTerminal: true,
  });
  return rows.filter((r) => r.status !== 'synced').map(rowToQueuedCheckIn);
}

export async function clearOfflineQueue(ownerUserId?: string): Promise<void> {
  if (ownerUserId) {
    await clearUserPendingOutbox(ownerUserId);
    return;
  }
  const rows = await getPendingCheckpoints({ includeTerminal: true });
  for (const row of rows) {
    await deletePendingMediaForCheckpoint(row.id);
    await deletePendingCheckpoint(row.id);
  }
}

export async function discardQueuedCheckIn(checkpointId: string): Promise<void> {
  await deletePendingMediaForCheckpoint(checkpointId);
  await deletePendingCheckpoint(checkpointId);
}

/**
 * Persists an offline check-in AND all attached photos without any 100 KB drop.
 * On Web, photos are stored as native `Blob`s in IndexedDB (`pending_media`).
 * Preserves original offline-captured GPS coordinates and timestamp for geofence verification.
 */
export async function enqueueCheckIn(item: {
  localTripId?: string | null;
  ownerUserId: string;
  questId: string;
  spotId: string;
  caption: string;
  snapDataUrls: string[];
  publishToPulse: boolean;
  coords?: { lat: number; lng: number; accuracyMeters: number; isMockLocation: boolean };
  capturedAtIso?: string;
}): Promise<QueuedCheckIn> {
  const nowMs = Date.now();
  const id = `off_${nowMs}_${Math.random().toString(36).slice(2, 8)}`;
  const capturedAtIso = item.capturedAtIso ?? new Date(nowMs).toISOString();
  const mediaLocalIds: string[] = [];

  for (let i = 0; i < item.snapDataUrls.slice(0, 3).length; i += 1) {
    const dataUrl = item.snapDataUrls[i];
    const mediaId = `med_${nowMs}_${i}_${Math.random().toString(36).slice(2, 6)}`;
    let blob: Blob | null = null;
    let contentType: 'image/jpeg' | 'image/png' | 'image/webp' = 'image/jpeg';
    if (Platform.OS === 'web') {
      try {
        const converted = await dataUrlToBlob(dataUrl);
        blob = converted.blob;
        contentType = converted.contentType;
      } catch {
        // Fallback to storing data_url if Blob conversion fails in constrained environments.
      }
    } else if (dataUrl.startsWith('data:image/png')) {
      contentType = 'image/png';
    } else if (dataUrl.startsWith('data:image/webp')) {
      contentType = 'image/webp';
    }

    const mediaRow: PendingMediaRow = {
      id: mediaId,
      local_trip_id: item.localTripId ?? null,
      checkpoint_id: id,
      content_type: contentType,
      blob,
      data_url: blob ? null : dataUrl,
      remote_media_id: null,
      status: 'pending_upload',
      last_error: null,
      created_at_ms: nowMs + i,
    };
    await savePendingMedia(mediaRow);
    mediaLocalIds.push(mediaId);
  }

  const row: PendingCheckpointRow = {
    id,
    local_trip_id: item.localTripId ?? null,
    owner_user_id: item.ownerUserId,
    quest_id: item.questId,
    spot_id: item.spotId,
    caption: item.caption,
    publish_to_pulse: item.publishToPulse,
    media_local_ids: mediaLocalIds,
    lat: item.coords?.lat ?? null,
    lng: item.coords?.lng ?? null,
    accuracy_meters: item.coords?.accuracyMeters ?? null,
    is_mock_location: item.coords?.isMockLocation ?? false,
    captured_at_iso: capturedAtIso,
    status: 'queued',
    attempts: 0,
    last_error: null,
    last_error_code: null,
    created_at_ms: nowMs,
  };
  await savePendingCheckpoint(row);
  return rowToQueuedCheckIn(row);
}

export async function getQueuedMediaItems(checkpointId: string): Promise<PendingMediaRow[]> {
  return getPendingMediaForCheckpoint(checkpointId);
}

/**
 * Flushes standalone queued checkpoints (those not tied to an active local trip).
 * Trip-scoped checkpoints are flushed strictly inside `tripSync` dependency order.
 */
export async function flushOfflineQueue(
  ownerUserId: string,
  send: (item: QueuedCheckIn, mediaItems: PendingMediaRow[]) => Promise<void>,
  options?: { localTripId?: string | null },
): Promise<{ synced: number; remaining: QueuedCheckIn[] }> {
  const current = await getPendingCheckpoints({
    ownerUserId,
    localTripId: options?.localTripId,
    includeTerminal: true,
  });
  const active = current.filter((r) => r.status !== 'synced');
  if (active.length === 0) return { synced: 0, remaining: [] };

  let synced = 0;
  const remaining: QueuedCheckIn[] = [];

  for (const row of active) {
    if (row.owner_user_id !== ownerUserId) {
      remaining.push(rowToQueuedCheckIn(row));
      continue;
    }
    if (row.status === 'failed' || row.attempts >= MAX_ATTEMPTS) {
      remaining.push(rowToQueuedCheckIn({ ...row, status: 'failed' }));
      continue;
    }
    try {
      await updatePendingCheckpoint(row.id, { status: 'syncing' });
      const mediaItems = await getPendingMediaForCheckpoint(row.id);
      await send(rowToQueuedCheckIn({ ...row, status: 'syncing' }), mediaItems);
      await deletePendingMediaForCheckpoint(row.id);
      await deletePendingCheckpoint(row.id);
      synced += 1;
    } catch (err) {
      const terminal = isTerminalCheckpointError(err);
      const nextAttempts = row.attempts + 1;
      const nextStatus = terminal || nextAttempts >= MAX_ATTEMPTS ? 'failed' : 'queued';
      const lastError = err instanceof Error ? err.message : 'Network error';
      const lastErrorCode = err instanceof ApiError ? err.code : null;
      await updatePendingCheckpoint(row.id, {
        status: nextStatus,
        attempts: nextAttempts,
        last_error: lastError,
        last_error_code: lastErrorCode,
      });
      remaining.push(
        rowToQueuedCheckIn({
          ...row,
          status: nextStatus,
          attempts: nextAttempts,
          last_error: lastError,
          last_error_code: lastErrorCode,
        }),
      );
    }
  }

  return { synced, remaining };
}

/**
 * Pure helper computing quest checkpoint progress as:
 * server cleared spots UNION local pending checkpoints (for the active user).
 * Guarantees Stop 2 never regresses from 2/2 to 1/2 while offline.
 */
export function mergeQuestProgressWithPending(
  quests: QuestModel[],
  pendingCheckpoints: ReadonlyArray<Pick<QueuedCheckIn, 'ownerUserId' | 'questId' | 'spotId' | 'status'>>,
  activeOwnerUserId: string | null,
): QuestModel[] {
  if (!activeOwnerUserId || pendingCheckpoints.length === 0) {
    return quests;
  }
  const pendingSpotKeys = new Set<string>();
  for (const cp of pendingCheckpoints) {
    if (cp.ownerUserId !== activeOwnerUserId) continue;
    if (cp.status === 'failed') continue;
    pendingSpotKeys.add(`${cp.questId}::${cp.spotId}`);
  }
  if (pendingSpotKeys.size === 0) {
    return quests;
  }
  return quests.map((q) => {
    let changed = false;
    const spots = q.spots.map((s) => {
      if (!s.cleared && pendingSpotKeys.has(`${q.id}::${s.id}`)) {
        changed = true;
        return { ...s, cleared: true };
      }
      return s;
    });
    if (!changed) return q;
    const clearedCount = spots.filter((s) => s.cleared).length;
    return {
      ...q,
      spots,
      cleared_spots: clearedCount,
    };
  });
}
