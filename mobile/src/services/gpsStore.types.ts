export type LocalTripStatus =
  | 'recording'
  | 'paused'
  | 'pending_complete'
  | 'pending_review'
  | 'completed'
  | 'discarded';

export type PendingCheckpointStatus = 'queued' | 'syncing' | 'synced' | 'failed';
export type PendingMediaStatus = 'pending_upload' | 'uploading' | 'processing' | 'ready' | 'failed';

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
  last_error_code?: string | null;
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

export interface PendingCheckpointRow {
  id: string;
  local_trip_id: string | null;
  owner_user_id: string;
  quest_id: string;
  spot_id: string;
  caption: string;
  publish_to_pulse: boolean;
  media_local_ids: string[];
  lat: number | null;
  lng: number | null;
  accuracy_meters: number | null;
  is_mock_location: boolean;
  captured_at_iso: string;
  status: PendingCheckpointStatus;
  attempts: number;
  last_error: string | null;
  last_error_code: string | null;
  created_at_ms: number;
}

export interface PendingMediaRow {
  id: string;
  local_trip_id: string | null;
  checkpoint_id: string;
  content_type: 'image/jpeg' | 'image/png' | 'image/webp';
  blob: Blob | null;
  data_url: string | null;
  remote_media_id: string | null;
  status: PendingMediaStatus;
  last_error: string | null;
  created_at_ms: number;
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
