export type TrackingMode = 'background' | 'foreground_fallback' | 'unavailable';

export interface TrackingStartResult {
  mode: TrackingMode;
  warning?: string;
}
