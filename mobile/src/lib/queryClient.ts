import { AppState, type AppStateStatus, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import {
  focusManager,
  onlineManager,
  QueryClient,
  type Query,
  type DehydratedState,
} from '@tanstack/react-query';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { ApiError } from '@/services/api';

export const QUERY_CACHE_STORAGE_KEY = 'waymark_rq_cache_v1';
export const QUERY_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const MAX_INLINE_IMAGE_LEN = 100_000;

function isTerminalClientError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return (
      error.status === 400 ||
      error.status === 401 ||
      error.status === 403 ||
      error.status === 404 ||
      error.status === 422
    );
  }
  return false;
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: QUERY_CACHE_MAX_AGE_MS,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
      retry: (failureCount, error) => {
        if (isTerminalClientError(error)) return false;
        return failureCount < 2;
      },
      retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 8000),
    },
    mutations: {
      retry: false,
    },
  },
});

/** Wire TanStack Query focus refetching to AppState (native) and visibilitychange (web). */
export function setupQueryFocusManager(): () => void {
  if (Platform.OS === 'web') {
    const onVisibility = () => {
      if (typeof document !== 'undefined') {
        focusManager.setFocused(document.visibilityState === 'visible');
      }
    };
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibility);
      return () => {
        document.removeEventListener('visibilitychange', onVisibility);
      };
    }
    return () => {};
  }

  const sub = AppState.addEventListener('change', (status: AppStateStatus) => {
    focusManager.setFocused(status === 'active');
  });
  return () => sub.remove();
}

/** Wire TanStack Query online state to NetInfo. */
export function setupQueryOnlineManager(): () => void {
  let unsubscribe: (() => void) | undefined;
  onlineManager.setEventListener((setOnline) => {
    unsubscribe?.();
    const nextUnsub = NetInfo.addEventListener((state) => {
      setOnline(Boolean(state.isConnected));
    });
    unsubscribe = nextUnsub;
    return () => {
      nextUnsub();
      if (unsubscribe === nextUnsub) {
        unsubscribe = undefined;
      }
    };
  });
  return () => {
    unsubscribe?.();
    unsubscribe = undefined;
  };
}

function stripLargeGalleryBlobs(data: unknown): unknown {
  if (!data || typeof data !== 'object') return data;
  const record = data as Record<string, unknown>;
  if (!Array.isArray(record.gallery)) return data;
  // Preserve Android 6 MB CursorWindow safeguard when persisting board cache.
  const compactGallery = record.gallery.map((item) => {
    if (
      item &&
      typeof item === 'object' &&
      typeof (item as { image_data_url?: unknown }).image_data_url === 'string' &&
      (item as { image_data_url: string }).image_data_url.length > MAX_INLINE_IMAGE_LEN
    ) {
      return { ...(item as Record<string, unknown>), image_data_url: '' };
    }
    return item;
  });
  return { ...record, gallery: compactGallery };
}

export const asyncStoragePersister = createAsyncStoragePersister({
  storage: AsyncStorage,
  key: QUERY_CACHE_STORAGE_KEY,
  throttleTime: 1500,
  serialize: (persistedClient) => {
    const queries = (persistedClient.clientState as DehydratedState | undefined)?.queries ?? [];
    const compacted = queries.map((q) => {
      if (Array.isArray(q.queryKey) && q.queryKey[0] === 'board') {
        return {
          ...q,
          state: {
            ...q.state,
            data: stripLargeGalleryBlobs(q.state.data),
          },
        };
      }
      return q;
    });
    return JSON.stringify({
      ...persistedClient,
      clientState: {
        ...persistedClient.clientState,
        queries: compacted,
      },
    });
  },
});

export function shouldDehydrateQuery(query: Query): boolean {
  return query.state.status === 'success';
}

export async function clearPersistedQueryCache(): Promise<void> {
  queryClient.clear();
  try {
    await AsyncStorage.removeItem(QUERY_CACHE_STORAGE_KEY);
  } catch {
    // Non-blocking storage cleanup
  }
}
