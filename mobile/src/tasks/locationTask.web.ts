import { appendFilteredPoints, IncomingGpsSample } from '@/services/gpsStore';
import type { TrackingMode, TrackingStartResult } from '@/tasks/locationTask.types';

export type { TrackingMode, TrackingStartResult };

export const LOCATION_TASK_NAME = 'waymark-background-location-v1';

let webWatchId: number | null = null;

/**
 * Web-safe implementation of locationTask.
 * Keeps `expo-task-manager` and background `expo-location` APIs out of the web bundle.
 */
export async function isBackgroundLocationAvailable(): Promise<boolean> {
  return false;
}

export async function startTripLocationTracking(
  localTripId: string,
): Promise<TrackingStartResult> {
  await stopTripLocationTracking();

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return {
      mode: 'unavailable',
      warning: 'Location services are unavailable in this browser.',
    };
  }

  webWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      const sample: IncomingGpsSample = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        recordedAtMs: typeof pos.timestamp === 'number' ? pos.timestamp : Date.now(),
        elevationM: typeof pos.coords.altitude === 'number' ? pos.coords.altitude : 0,
        accuracyM: typeof pos.coords.accuracy === 'number' ? pos.coords.accuracy : null,
        speedMps:
          typeof pos.coords.speed === 'number' && pos.coords.speed >= 0
            ? pos.coords.speed
            : null,
      };
      void appendFilteredPoints(localTripId, [sample]);
    },
    () => {
      // Permission or signal errors are surfaced via GPS status in the UI.
    },
    { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 },
  );

  return {
    mode: 'foreground_fallback',
    warning: 'Background tracking is unavailable on web. Keep this tab open while recording.',
  };
}

export async function stopTripLocationTracking(): Promise<void> {
  if (
    webWatchId !== null &&
    typeof navigator !== 'undefined' &&
    navigator.geolocation
  ) {
    navigator.geolocation.clearWatch(webWatchId);
    webWatchId = null;
  }
}
