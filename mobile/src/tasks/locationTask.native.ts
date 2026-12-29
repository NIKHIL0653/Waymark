import { Platform } from 'react-native';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import {
  appendFilteredPoints,
  getRecordingLocalTrip,
  IncomingGpsSample,
} from '@/services/gpsStore';
import type { TrackingMode, TrackingStartResult } from '@/tasks/locationTask.types';

export type { TrackingMode, TrackingStartResult };

export const LOCATION_TASK_NAME = 'waymark-background-location-v1';

interface LocationTaskPayload {
  locations?: Location.LocationObject[];
}

let cachedActiveLocalTripId: string | null = null;
let foregroundWatchSub: Location.LocationSubscription | null = null;

function toSample(loc: Location.LocationObject): IncomingGpsSample {
  return {
    lat: loc.coords.latitude,
    lng: loc.coords.longitude,
    recordedAtMs: typeof loc.timestamp === 'number' ? loc.timestamp : Date.now(),
    elevationM: typeof loc.coords.altitude === 'number' ? loc.coords.altitude : 0,
    accuracyM: typeof loc.coords.accuracy === 'number' ? loc.coords.accuracy : null,
    speedMps:
      typeof loc.coords.speed === 'number' && loc.coords.speed >= 0
        ? loc.coords.speed
        : null,
  };
}

/**
 * Top-level background task registration (native only).
 * Must be imported once from the root entry file (App.tsx), never inside a React component.
 * Writes accepted points directly to SQLite — no React state mutations or network calls here.
 */
if (Platform.OS !== 'web' && !TaskManager.isTaskDefined(LOCATION_TASK_NAME)) {
  TaskManager.defineTask<LocationTaskPayload>(
    LOCATION_TASK_NAME,
    async ({ data, error }) => {
      if (error || !data?.locations || data.locations.length === 0) {
        return;
      }

      const activeTripId =
        cachedActiveLocalTripId ?? (await getRecordingLocalTrip())?.local_id ?? null;
      if (!activeTripId) {
        return;
      }

      cachedActiveLocalTripId = activeTripId;
      const samples = data.locations.map(toSample);
      await appendFilteredPoints(activeTripId, samples);
    },
  );
}

export async function isBackgroundLocationAvailable(): Promise<boolean> {
  try {
    return await TaskManager.isAvailableAsync();
  } catch {
    return false;
  }
}

async function stopForegroundWatch(): Promise<void> {
  if (foregroundWatchSub) {
    foregroundWatchSub.remove();
    foregroundWatchSub = null;
  }
}

async function startForegroundFallback(localTripId: string): Promise<TrackingStartResult> {
  await stopForegroundWatch();

  foregroundWatchSub = await Location.watchPositionAsync(
    {
      accuracy: Location.Accuracy.BestForNavigation,
      distanceInterval: 5,
      timeInterval: 5000,
    },
    (loc) => {
      void appendFilteredPoints(localTripId, [toSample(loc)]);
    },
  );

  return {
    mode: 'foreground_fallback',
    warning:
      'Background GPS is unavailable in Expo Go. Keep Waymark open while recording your route.',
  };
}

export async function startTripLocationTracking(
  localTripId: string,
): Promise<TrackingStartResult> {
  cachedActiveLocalTripId = localTripId;

  const fgPerm = await Location.requestForegroundPermissionsAsync();
  if (fgPerm.status !== 'granted') {
    return {
      mode: 'unavailable',
      warning: 'Foreground location permission is required to record your trip.',
    };
  }

  const taskManagerAvailable = await isBackgroundLocationAvailable();
  if (!taskManagerAvailable) {
    return startForegroundFallback(localTripId);
  }

  const bgPerm = await Location.requestBackgroundPermissionsAsync();
  if (bgPerm.status !== 'granted') {
    const fallback = await startForegroundFallback(localTripId);
    return {
      mode: fallback.mode,
      warning:
        'Background location permission not granted. Keep Waymark open while recording your route.',
    };
  }

  await stopForegroundWatch();

  const alreadyStarted = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
  if (!alreadyStarted) {
    await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME, {
      accuracy: Location.Accuracy.BestForNavigation,
      distanceInterval: 5,
      timeInterval: 5000,
      deferredUpdatesInterval: 5000,
      activityType: Location.ActivityType.Fitness,
      showsBackgroundLocationIndicator: true,
      pausesUpdatesAutomatically: false,
      foregroundService: {
        notificationTitle: 'Waymark Trip Recording',
        notificationBody: 'Recording your GPS route offline in the background.',
        notificationColor: '#5848CC',
      },
    });
  }

  return { mode: 'background' };
}

export async function stopTripLocationTracking(): Promise<void> {
  cachedActiveLocalTripId = null;
  await stopForegroundWatch();

  try {
    const taskManagerAvailable = await isBackgroundLocationAvailable();
    if (!taskManagerAvailable) {
      return;
    }
    const started = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
    if (started) {
      await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
    }
  } catch {
    // Ignore stop errors if the OS already tore down the task.
  }
}
