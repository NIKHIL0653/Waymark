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
