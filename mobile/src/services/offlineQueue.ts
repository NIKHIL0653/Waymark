import AsyncStorage from '@react-native-async-storage/async-storage';

const QUEUE_KEY = 'waymark_offline_queue_v1';
const MAX_ATTEMPTS = 5;
const MAX_INLINE_SNAP_CHARS = 100_000;

export interface QueuedCheckIn {
  id: string;
  ownerUserId: string;
  questId: string;
  spotId: string;
  caption: string;
  snapDataUrls: string[];
  publishToPulse: boolean;
  coords?: { lat: number; lng: number; accuracyMeters: number; isMockLocation: boolean };
  status: 'queued' | 'syncing' | 'failed';
  attempts: number;
  createdAt: string;
  lastError?: string;
}

export async function loadOfflineQueue(): Promise<QueuedCheckIn[]> {
  try {
    const raw = await AsyncStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QueuedCheckIn[]) : [];
  } catch {
    return [];
  }
}

async function saveOfflineQueue(items: QueuedCheckIn[]): Promise<void> {
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(items));
}

export async function clearOfflineQueue(): Promise<void> {
  await AsyncStorage.removeItem(QUEUE_KEY);
}

export async function enqueueCheckIn(
  item: Omit<QueuedCheckIn, 'id' | 'status' | 'attempts' | 'createdAt'>,
): Promise<QueuedCheckIn> {
  // shortcut: drop oversized inline base64 snaps (>100 KB) to avoid Android AsyncStorage 6 MB CursorWindow crash; store expo-file-system URIs before beta.
  const safeSnaps = item.snapDataUrls.filter((u) => u.length <= MAX_INLINE_SNAP_CHARS).slice(0, 3);
  const entry: QueuedCheckIn = {
    ...item,
    snapDataUrls: safeSnaps,
    id: `off_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    status: 'queued',
    attempts: 0,
    createdAt: new Date().toISOString(),
  };
  const current = await loadOfflineQueue();
  await saveOfflineQueue([entry, ...current]);
  return entry;
}

export async function flushOfflineQueue(
  ownerUserId: string,
  send: (item: QueuedCheckIn) => Promise<void>,
): Promise<{ synced: number; remaining: QueuedCheckIn[] }> {
  const current = await loadOfflineQueue();
  if (current.length === 0) return { synced: 0, remaining: [] };

  let synced = 0;
  const remaining: QueuedCheckIn[] = [];

  for (const item of current) {
    // Never send another user's queued check-in with the active user's token.
    if (item.ownerUserId !== ownerUserId) {
      remaining.push(item);
      continue;
    }
    if (item.status === 'failed' || item.attempts >= MAX_ATTEMPTS) {
      remaining.push({ ...item, status: 'failed' });
      continue;
    }
    try {
      await send({ ...item, status: 'syncing' });
      synced += 1;
    } catch (err) {
      const nextAttempts = item.attempts + 1;
      remaining.push({
        ...item,
        status: nextAttempts >= MAX_ATTEMPTS ? 'failed' : 'queued',
        attempts: nextAttempts,
        lastError: err instanceof Error ? err.message : 'Network error',
      });
    }
  }

  await saveOfflineQueue(remaining);
  return { synced, remaining };
}
