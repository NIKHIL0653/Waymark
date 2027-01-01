import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { apiRequest } from '@/services/api';

const PUSH_TOKEN_STORAGE_KEY = 'waymark_expo_push_token_v1';
const PUSH_PROMPTED_STORAGE_KEY = 'waymark_push_prompted_v1';

interface ExpoNotificationPermission {
  status?: string;
  granted?: boolean;
}

interface ExpoNotificationsModule {
  getPermissionsAsync: () => Promise<ExpoNotificationPermission>;
  requestPermissionsAsync: () => Promise<ExpoNotificationPermission>;
  getExpoPushTokenAsync: (options?: { projectId?: string }) => Promise<{ data?: string }>;
  setNotificationHandler?: (handler: {
    handleNotification: () => Promise<{
      shouldShowAlert: boolean;
      shouldPlaySound: boolean;
      shouldSetBadge: boolean;
    }>;
  }) => void;
}

function loadNativeNotifications(): ExpoNotificationsModule | null {
  if (Platform.OS === 'web') return null;
  try {
    // Dynamic require keeps native-only expo-notifications code out of the web runtime path.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-notifications') as ExpoNotificationsModule;
    return mod ?? null;
  } catch {
    return null;
  }
}

export function configureForegroundNotifications(): void {
  const notifications = loadNativeNotifications();
  if (!notifications?.setNotificationHandler) return;
  try {
    notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowAlert: true,
        shouldPlaySound: false,
        shouldSetBadge: true,
      }),
    });
  } catch {
    // Non-fatal in Expo Go or unsupported runtimes.
  }
}

export async function getStoredPushToken(): Promise<string | null> {
  try {
    const token = await AsyncStorage.getItem(PUSH_TOKEN_STORAGE_KEY);
    return token && token.trim().length > 0 ? token.trim() : null;
  } catch {
    return null;
  }
}

function resolveProjectId(): string | undefined {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const appConfig = require('../../app.json') as {
      expo?: { extra?: { eas?: { projectId?: string } } };
    };
    const pid = appConfig?.expo?.extra?.eas?.projectId;
    return typeof pid === 'string' && pid.trim().length > 0 ? pid.trim() : undefined;
  } catch {
    return undefined;
  }
}

async function fetchAndRegisterToken(
  notifications: ExpoNotificationsModule,
  authToken: string,
): Promise<string | null> {
  const projectId = resolveProjectId();
  const tokenRes = await notifications.getExpoPushTokenAsync(
    projectId ? { projectId } : undefined,
  );
  const expoPushToken = typeof tokenRes?.data === 'string' ? tokenRes.data.trim() : '';
  if (!expoPushToken) return null;

  const platform = Platform.OS === 'ios' ? 'ios' : 'android';
  await apiRequest('/v1/users/me/push-token', {
    method: 'POST',
    token: authToken,
    body: {
      expo_push_token: expoPushToken,
      platform,
    },
  });
  await AsyncStorage.setItem(PUSH_TOKEN_STORAGE_KEY, expoPushToken);
  return expoPushToken;
}

/**
 * Registers the device push token on login / session restore ONLY if permission
 * was already granted. Never prompts on cold launch.
 */
export async function registerExistingPushTokenIfGranted(
  authToken: string,
): Promise<string | null> {
  if (Platform.OS === 'web' || !authToken) return null;
  const notifications = loadNativeNotifications();
  if (!notifications) return null;
  try {
    const perm = await notifications.getPermissionsAsync();
    if (perm?.status !== 'granted' && perm?.granted !== true) return null;
    return await fetchAndRegisterToken(notifications, authToken);
  } catch {
    return null;
  }
}

/**
 * Softly requests notification permission after a high-intent action
 * (first completed trip or follow). Never called on cold launch.
 */
export async function requestAndRegisterPushTokenSoftly(
  authToken: string,
): Promise<boolean> {
  if (Platform.OS === 'web' || !authToken) return false;
  const notifications = loadNativeNotifications();
  if (!notifications) return false;
  try {
    const current = await notifications.getPermissionsAsync();
    let granted = current?.status === 'granted' || current?.granted === true;
    if (!granted) {
      const alreadyAsked = await AsyncStorage.getItem(PUSH_PROMPTED_STORAGE_KEY);
      if (alreadyAsked === '1') return false;
      await AsyncStorage.setItem(PUSH_PROMPTED_STORAGE_KEY, '1');
      const requested = await notifications.requestPermissionsAsync();
      granted = requested?.status === 'granted' || requested?.granted === true;
    }
    if (!granted) return false;
    const saved = await fetchAndRegisterToken(notifications, authToken);
    return saved !== null;
  } catch {
    return false;
  }
}

/**
 * Best-effort deregistration before signOut so logged-out devices stop
 * receiving push notifications for the previous account.
 */
export async function unregisterPushToken(authToken: string | null): Promise<void> {
  const storedToken = await getStoredPushToken();
  try {
    if (authToken && storedToken) {
      await apiRequest('/v1/users/me/push-token', {
        method: 'DELETE',
        token: authToken,
        body: { expo_push_token: storedToken },
      });
    }
  } catch {
    // Never block sign-out on a transient push deregistration failure.
  } finally {
    try {
      await AsyncStorage.removeItem(PUSH_TOKEN_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}
