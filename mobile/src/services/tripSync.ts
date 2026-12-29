import { Platform } from 'react-native';
import NetInfo, { NetInfoState } from '@react-native-community/netinfo';
import * as Crypto from 'expo-crypto';
import { ApiError, apiRequestWithStatus } from '@/services/api';
import {
  claimNextBatch,
  getLocalTrip,
  getTripsPendingSync,
  getUnsyncedCount,
  markBatchSynced,
  setLocalTripError,
  setLocalTripRemoteId,
  updateLocalTripStatus,
} from '@/services/gpsStore';
import {
  TripCompleteResponseDto,
  TripDetailDto,
  TripPointBatchResponseDto,
  TripPointInputDto,
} from '@/types/domain';

export const SYNC_TRIGGER_POINT_COUNT = 25;
export const MAX_BATCH_SIZE = 50;
export const SYNC_INTERVAL_MS = 60_000;
const BASE_BACKOFF_MS = 2_000;
const MAX_BACKOFF_MS = 60_000;
const MAX_BACKOFF_RETRIES = 4;

export type SyncStateKind =
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'offline_buffered'
  | 'pending_complete'
  | 'error';

export interface TripSyncStatusSnapshot {
  state: SyncStateKind;
  unsyncedCount: number;
  lastError: string | null;
  lastErrorCode: string | null;
  lastSyncedAtMs: number | null;
}

type SyncListener = (snapshot: TripSyncStatusSnapshot) => void;

const listeners = new Set<SyncListener>();
let activeAuthToken: string | null = null;
let activeOwnerUserId: string | null = null;
let isSyncing = false;
let pendingFlushRequested = false;
let pausedForAuth = false;
const permanentlyFailedTripIds = new Set<string>();
let isOnline =
  Platform.OS === 'web' && typeof navigator !== 'undefined' ? navigator.onLine !== false : true;
let syncTimer: ReturnType<typeof setInterval> | null = null;
let netInfoUnsub: (() => void) | null = null;
let webOnlineCleanup: (() => void) | null = null;
let backoffAttempt = 0;
let lastSnapshot: TripSyncStatusSnapshot = {
  state: 'idle',
  unsyncedCount: 0,
  lastError: null,
  lastErrorCode: null,
  lastSyncedAtMs: null,
};

function emitStatus(partial: Partial<TripSyncStatusSnapshot>): void {
  lastSnapshot = { ...lastSnapshot, ...partial };
  for (const listener of listeners) {
    listener(lastSnapshot);
  }
}

export function subscribeTripSyncStatus(listener: SyncListener): () => void {
  listeners.add(listener);
  listener(lastSnapshot);
  return () => {
    listeners.delete(listener);
  };
}

export function getTripSyncStatus(): TripSyncStatusSnapshot {
  return lastSnapshot;
}

export function configureTripSyncAuth(params: {
  token: string | null;
  ownerUserId: string | null;
}): void {
  if (params.token !== activeAuthToken) {
    pausedForAuth = false;
    backoffAttempt = 0;
  }
  activeAuthToken = params.token;
  activeOwnerUserId = params.ownerUserId;
}

function isNetworkOnline(state: NetInfoState): boolean {
  if (Platform.OS === 'web') {
    if (typeof navigator !== 'undefined') {
      return navigator.onLine !== false;
    }
    return state.isConnected !== false;
  }
  if (state.isConnected === false) return false;
  if (state.isInternetReachable === false) return false;
  return true;
}

function isLikelyNetworkError(err: unknown): boolean {
  if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (err instanceof ApiError) {
    return false;
  }
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return (
      err.name === 'AbortError' ||
      err.name === 'TypeError' ||
      msg.includes('network request failed') ||
      msg.includes('failed to fetch') ||
      msg.includes('load failed')
    );
  }
  return false;
}

function formatSyncError(err: unknown): { message: string; code: string | null } {
  if (err instanceof ApiError) {
    if (err.code === 'insufficient_trip_points') {
      return {
        message:
          'Not enough GPS points to save this trip. Record a bit longer outdoors or discard this draft.',
        code: err.code,
      };
    }
    return {
      message: err.message || `Sync failed (HTTP ${err.status}).`,
      code: err.code || `http_${err.status}`,
    };
  }
  return {
    message: err instanceof Error ? err.message : 'Sync failed.',
    code: null,
  };
}

function isAcceptedSuccessStatus(status: number): boolean {
  return status === 200 || status === 201;
}

function isAuthError(err: unknown): boolean {
  return err instanceof ApiError && err.status === 401;
}

function isPermanentClientError(err: unknown): boolean {
  if (err instanceof ApiError) {
    if (err.code === 'insufficient_trip_points') return true;
    return (
      err.status >= 400 &&
      err.status < 500 &&
      err.status !== 401 &&
      err.status !== 408 &&
      err.status !== 429
    );
  }
  return false;
}

export async function discardLocalTripDraft(localTripId: string): Promise<void> {
  permanentlyFailedTripIds.delete(localTripId);
  await updateLocalTripStatus(localTripId, 'discarded', {
    endedAtMs: Date.now(),
    lastError: null,
  });
  emitStatus({
    state: 'idle',
    unsyncedCount: 0,
    lastError: null,
    lastErrorCode: null,
  });
}

function computeBackoffMs(attempt: number): number {
  const exp = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, attempt));
  return exp;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function ensureRemoteTripId(localTripId: string, token: string): Promise<string> {
  const trip = await getLocalTrip(localTripId);
  if (!trip) {
    throw new Error('Local trip not found in SQLite.');
  }
  if (trip.remote_trip_id) {
    return trip.remote_trip_id;
  }

  const res = await apiRequestWithStatus<TripDetailDto>('/v1/trips', {
    method: 'POST',
    token,
    body: {
      title: trip.title,
      visibility: 'private',
    },
  });

  if (!isAcceptedSuccessStatus(res.status)) {
    throw new Error(`Unexpected status HTTP ${res.status} when creating trip.`);
  }

  await setLocalTripRemoteId(localTripId, res.data.id);
  return res.data.id;
}

async function uploadPendingBatches(
  localTripId: string,
  remoteTripId: string,
  token: string,
): Promise<void> {
  while (true) {
    const batch = await claimNextBatch(
      localTripId,
      () => Crypto.randomUUID(),
      MAX_BATCH_SIZE,
    );
    if (!batch) {
      break;
    }

    const payloadPoints: TripPointInputDto[] = batch.points.map((pt) => ({
      seq: pt.seq,
      recorded_at: new Date(pt.recorded_at_ms).toISOString(),
      lat: pt.lat,
      lng: pt.lng,
      elevation_m: pt.elevation_m,
      accuracy_m: pt.accuracy_m,
      speed_mps: pt.speed_mps,
    }));

    const res = await apiRequestWithStatus<TripPointBatchResponseDto>(
      `/v1/trips/${remoteTripId}/points/batch`,
      {
        method: 'POST',
        token,
        body: {
          client_batch_id: batch.clientBatchId,
          points: payloadPoints,
        },
      },
    );

    // Mark synced = 1 ONLY after HTTP 200 or 201.
    if (!isAcceptedSuccessStatus(res.status)) {
      throw new Error(`Batch upload returned HTTP ${res.status}; keeping points buffered.`);
    }

    await markBatchSynced(localTripId, batch.clientBatchId);
    const remaining = await getUnsyncedCount(localTripId);
    emitStatus({ unsyncedCount: remaining, lastSyncedAtMs: Date.now() });
  }
}

export async function syncLocalTrip(
  localTripId: string,
  options?: { completeAfterSync?: boolean; force?: boolean },
): Promise<{
  completed: boolean;
  completeResult?: TripCompleteResponseDto;
  unsyncedCount: number;
  deferredOffline?: boolean;
  deferredInFlight?: boolean;
}> {
  const token = activeAuthToken;
  const trip = await getLocalTrip(localTripId);
  if (!trip) {
    return { completed: false, unsyncedCount: 0 };
  }

  const currentUnsynced = await getUnsyncedCount(localTripId);
  if (
    !options?.force &&
    !options?.completeAfterSync &&
    trip.status !== 'pending_complete' &&
    currentUnsynced === 0
  ) {
    emitStatus({ state: 'synced', unsyncedCount: 0, lastError: null });
    return { completed: trip.status === 'completed', unsyncedCount: 0 };
  }

  if (!token) {
    const message = 'Sign in required to sync trip.';
    await setLocalTripError(localTripId, message);
    emitStatus({
      state: 'error',
      unsyncedCount: currentUnsynced,
      lastError: message,
    });
    return { completed: false, unsyncedCount: currentUnsynced };
  }

  if (!isOnline) {
    const nextState: SyncStateKind =
      options?.completeAfterSync || trip.status === 'pending_complete'
        ? 'pending_complete'
        : 'offline_buffered';
    emitStatus({
      state: nextState,
      unsyncedCount: currentUnsynced,
      lastError: null,
    });
    return { completed: false, unsyncedCount: currentUnsynced, deferredOffline: true };
  }

  if (isSyncing) {
    pendingFlushRequested = true;
    if (options?.completeAfterSync || trip.status === 'pending_complete') {
      emitStatus({
        state: 'pending_complete',
        unsyncedCount: currentUnsynced,
        lastError: null,
      });
    }
    return { completed: false, unsyncedCount: currentUnsynced, deferredInFlight: true };
  }

  isSyncing = true;
  let terminatedWithError = false;
  emitStatus({ state: 'syncing', unsyncedCount: currentUnsynced, lastError: null });

  try {
    let completeResult: TripCompleteResponseDto | undefined;
    let completed = trip.status === 'completed';

    for (let attempt = 0; attempt <= MAX_BACKOFF_RETRIES; attempt += 1) {
      try {
        const remoteTripId = await ensureRemoteTripId(localTripId, token);
        await uploadPendingBatches(localTripId, remoteTripId, token);

        const shouldComplete =
          options?.completeAfterSync ||
          (await getLocalTrip(localTripId))?.status === 'pending_complete';
        if (shouldComplete && !completed) {
          const res = await apiRequestWithStatus<TripCompleteResponseDto>(
            `/v1/trips/${remoteTripId}/complete`,
            {
              method: 'POST',
              token,
            },
          );
          if (!isAcceptedSuccessStatus(res.status)) {
            throw new Error(`Trip complete returned HTTP ${res.status}.`);
          }
          completeResult = res.data;
          completed = true;
          await updateLocalTripStatus(localTripId, 'completed', {
            endedAtMs: trip.ended_at_ms ?? Date.now(),
            lastError: null,
          });
        } else {
          await setLocalTripError(localTripId, null);
        }

        backoffAttempt = 0;
        permanentlyFailedTripIds.delete(localTripId);
        const remaining = await getUnsyncedCount(localTripId);
        emitStatus({
          state: 'synced',
          unsyncedCount: remaining,
          lastError: null,
          lastErrorCode: null,
          lastSyncedAtMs: Date.now(),
        });
        return { completed, completeResult, unsyncedCount: remaining };
      } catch (err) {
        const formatted = formatSyncError(err);
        if (isAuthError(err)) {
          terminatedWithError = true;
          pausedForAuth = true;
          await setLocalTripError(localTripId, formatted.message);
          const remaining = await getUnsyncedCount(localTripId);
          emitStatus({
            state: 'error',
            unsyncedCount: remaining,
            lastError: formatted.message,
            lastErrorCode: formatted.code,
          });
          return { completed: false, unsyncedCount: remaining };
        }
        if (isPermanentClientError(err) || attempt >= MAX_BACKOFF_RETRIES) {
          terminatedWithError = true;
          backoffAttempt = attempt + 1;
          if (isPermanentClientError(err)) {
            // Move only stuck pending_complete drafts back to paused so active recordings keep capturing GPS.
            const latestTrip = await getLocalTrip(localTripId);
            if (latestTrip?.status === 'pending_complete') {
              permanentlyFailedTripIds.add(localTripId);
              await updateLocalTripStatus(localTripId, 'paused', {
                lastError: formatted.message,
              });
            } else {
              await setLocalTripError(localTripId, formatted.message);
            }
          } else {
            await setLocalTripError(localTripId, formatted.message);
          }
          const remaining = await getUnsyncedCount(localTripId);
          emitStatus({
            state: isLikelyNetworkError(err) ? 'offline_buffered' : 'error',
            unsyncedCount: remaining,
            lastError: formatted.message,
            lastErrorCode: formatted.code,
          });
          return { completed: false, unsyncedCount: remaining };
        }
        await sleep(computeBackoffMs(backoffAttempt + attempt));
      }
    }

    const remaining = await getUnsyncedCount(localTripId);
    return { completed: false, unsyncedCount: remaining };
  } finally {
    isSyncing = false;
    if (pendingFlushRequested) {
      pendingFlushRequested = false;
      if (!terminatedWithError && activeOwnerUserId && activeAuthToken && isOnline) {
        void flushAllPendingTrips();
      }
    }
  }
}

export async function flushAllPendingTrips(options?: {
  onlyIfThresholdMet?: boolean;
}): Promise<void> {
  if (!activeOwnerUserId || !activeAuthToken || !isOnline || isSyncing || pausedForAuth) {
    return;
  }
  const trips = await getTripsPendingSync(activeOwnerUserId);
  for (const trip of trips) {
    if (permanentlyFailedTripIds.has(trip.local_id)) {
      continue;
    }
    if (options?.onlyIfThresholdMet && trip.status !== 'pending_complete') {
      const count = await getUnsyncedCount(trip.local_id);
      if (count < SYNC_TRIGGER_POINT_COUNT) {
        continue;
      }
    }
    await syncLocalTrip(trip.local_id, {
      completeAfterSync: trip.status === 'pending_complete',
      force: true,
    });
  }
}

/**
 * Finishes a local trip:
 * - If online: uploads all remaining batches and calls POST /v1/trips/{id}/complete.
 * - If offline: marks local trip `pending_complete` so it finalizes automatically on reconnect.
 */
export async function finishTripAndSync(localTripId: string): Promise<{
  status: 'completed' | 'pending_complete' | 'error';
  completeResult?: TripCompleteResponseDto;
  error?: string;
}> {
  const endedAtMs = Date.now();
  await updateLocalTripStatus(localTripId, 'pending_complete', {
    endedAtMs,
    lastError: null,
  });

  if (!activeAuthToken) {
    const unsynced = await getUnsyncedCount(localTripId);
    const error = 'Sign in required to sync trip.';
    await setLocalTripError(localTripId, error);
    emitStatus({
      state: 'error',
      unsyncedCount: unsynced,
      lastError: error,
    });
    return { status: 'error', error };
  }

  if (!isOnline) {
    const unsynced = await getUnsyncedCount(localTripId);
    emitStatus({
      state: 'pending_complete',
      unsyncedCount: unsynced,
      lastError: null,
    });
    return { status: 'pending_complete' };
  }

  const result = await syncLocalTrip(localTripId, {
    completeAfterSync: true,
    force: true,
  });

  if (result.completed) {
    return { status: 'completed', completeResult: result.completeResult };
  }
  if (result.deferredOffline || result.deferredInFlight) {
    return { status: 'pending_complete' };
  }
  return {
    status: 'error',
    error: lastSnapshot.lastError ?? 'Could not finalize trip right now.',
  };
}

/**
 * Starts the global NetInfo reconnect listener and 60s periodic sync timer.
 */
export function startTripSyncLoop(): () => void {
  stopTripSyncLoop();

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    let previouslyOnline = typeof navigator !== 'undefined' ? navigator.onLine !== false : true;
    isOnline = previouslyOnline;

    const handleOnlineChange = () => {
      const nextOnline = typeof navigator !== 'undefined' ? navigator.onLine !== false : true;
      const reconnected = !previouslyOnline && nextOnline;
      previouslyOnline = nextOnline;
      isOnline = nextOnline;

      if (!nextOnline) {
        emitStatus({
          state: lastSnapshot.state === 'pending_complete' ? 'pending_complete' : 'offline_buffered',
        });
        return;
      }

      if (reconnected) {
        backoffAttempt = 0;
        void flushAllPendingTrips();
      }
    };

    window.addEventListener('online', handleOnlineChange);
    window.addEventListener('offline', handleOnlineChange);
    webOnlineCleanup = () => {
      window.removeEventListener('online', handleOnlineChange);
      window.removeEventListener('offline', handleOnlineChange);
    };
  } else {
    let previouslyOnline = isOnline;
    netInfoUnsub = NetInfo.addEventListener((state) => {
      const nextOnline = isNetworkOnline(state);
      const reconnected = !previouslyOnline && nextOnline;
      previouslyOnline = nextOnline;
      isOnline = nextOnline;

      if (!nextOnline) {
        emitStatus({
          state: lastSnapshot.state === 'pending_complete' ? 'pending_complete' : 'offline_buffered',
        });
        return;
      }

      if (reconnected) {
        backoffAttempt = 0;
        void flushAllPendingTrips();
      }
    });
  }

  syncTimer = setInterval(() => {
    if (isOnline) {
      void flushAllPendingTrips();
    }
  }, SYNC_INTERVAL_MS);

  return stopTripSyncLoop;
}

export function stopTripSyncLoop(): void {
  if (webOnlineCleanup) {
    webOnlineCleanup();
    webOnlineCleanup = null;
  }
  if (netInfoUnsub) {
    netInfoUnsub();
    netInfoUnsub = null;
  }
  if (syncTimer) {
    clearInterval(syncTimer);
    syncTimer = null;
  }
}
