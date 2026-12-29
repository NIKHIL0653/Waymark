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
 * Web-safe no-op implementation of gpsStore.
 * Keeps `expo-sqlite` completely out of the web bundle while preserving identical types and signatures.
 */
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
  return {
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
}

export async function getLocalTrip(_localTripId: string): Promise<LocalTripRow | null> {
  return null;
}

export async function getActiveLocalTrip(_ownerUserId?: string): Promise<LocalTripRow | null> {
  return null;
}

export async function getRecordingLocalTrip(_ownerUserId?: string): Promise<LocalTripRow | null> {
  return null;
}

export async function getTripsPendingSync(_ownerUserId: string): Promise<LocalTripRow[]> {
  return [];
}

export async function updateLocalTripStatus(
  _localTripId: string,
  _status: LocalTripStatus,
  _options?: { endedAtMs?: number | null; lastError?: string | null },
): Promise<void> {
  return undefined;
}

export async function setLocalTripRemoteId(
  _localTripId: string,
  _remoteTripId: string,
): Promise<void> {
  return undefined;
}

export async function setLocalTripError(
  _localTripId: string,
  _errorMessage: string | null,
): Promise<void> {
  return undefined;
}

export async function appendFilteredPoints(
  _localTripId: string,
  _samples: IncomingGpsSample[],
): Promise<{ acceptedCount: number; unsyncedCount: number }> {
  return { acceptedCount: 0, unsyncedCount: 0 };
}

export async function getUnsyncedCount(_localTripId: string): Promise<number> {
  return 0;
}

export async function claimNextBatch(
  _localTripId: string,
  _createBatchId: () => string,
  _limit = 50,
): Promise<{ clientBatchId: string; points: PendingPointRow[] } | null> {
  return null;
}

export async function markBatchSynced(
  _localTripId: string,
  _clientBatchId: string,
): Promise<void> {
  return undefined;
}

export async function getLocalTripStats(_localTripId: string): Promise<LocalTripStats | null> {
  return null;
}

export async function getRecentTripRoutePoints(
  _localTripId: string,
  _limit = 500,
): Promise<Array<{ lat: number; lng: number }>> {
  return [];
}

export async function getLatestAcceptedPoint(
  _localTripId: string,
): Promise<{ lat: number; lng: number; accuracyM: number | null; recordedAtMs: number } | null> {
  return null;
}
