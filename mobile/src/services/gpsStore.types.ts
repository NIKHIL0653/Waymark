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

/**
 * Persistent checkpoint record captured offline (with offline coords + timestamp).
 * Synced idempotently using client_event_id.
 */
export interface PendingCheckpointRow {
  id: number;
  local_trip_id: string;
  client_event_id: string; // Idempotency key (UUID)
  quest_id: string;
  spot_id: string;
  lat: number; // Offline coords captured at log time
  lng: number;
  accuracy_m: number;
  is_mock_location: boolean;
  caption: string;
  captured_at_ms: number; // Checkpoint timestamp (bounded within trip window)
  synced: number; // 0 or 1
}

/**
 * Persistent media record (Blob on web, persistent URI on native).
 * Synced via M4 presigned pipeline (presign -> PUT -> finalize).
 */
export interface PendingMediaRow {
  local_media_id: string; // PK, UUID
  local_trip_id: string;
  checkpoint_client_id: string | null; // FK to PendingCheckpointRow.client_event_id
  blob_or_uri: Blob | string; // Blob on web, persistent document-directory URI on native
  content_type: 'image/jpeg' | 'image/png' | 'image/webp';
  size_bytes: number;
  captured_at_ms: number;
  remote_media_id: string | null; // Set after finalize succeeds
  synced: number; // 0 or 1
}
