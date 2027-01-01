import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/services/api';
import { uploadMediaBlobPresigned, uploadMediaPresigned } from '@/services/mediaUpload';
import { flushOfflineQueue, loadOfflineQueue } from '@/services/offlineQueue';
import {
  getTripsPendingReview,
  type LocalTripRow,
  updateLocalTripStatus,
  updatePendingMedia,
} from '@/services/gpsStore';
import { type PendingReviewEvent, subscribePendingReview } from '@/services/tripSync';
import { requestAndRegisterPushTokenSoftly } from '@/services/pushNotifications';
import { useAuth } from '@/context/AuthContext';
import { queryKeys } from '@/hooks/queries/keys';
import { useToast } from '@/components/ui/ToastProvider';

interface OfflineSyncContextValue {
  pendingOfflineCount: number;
  pendingReviewEvent: PendingReviewEvent | null;
  pendingReviewTrips: LocalTripRow[];
  dismissPendingReview: (localTripId: string) => Promise<void>;
}

const OfflineSyncContext = createContext<OfflineSyncContextValue | null>(null);

/**
 * Manages offline checkpoint flushing and pending-review trip notifications.
 * Mounted once at app root inside AuthProvider so flushing runs on launch.
 */
export function OfflineSyncProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const value = useOfflineSyncState();
  return React.createElement(OfflineSyncContext.Provider, { value }, children);
}

export function useOfflineSync(): OfflineSyncContextValue {
  const ctx = useContext(OfflineSyncContext);
  if (!ctx) {
    throw new Error('useOfflineSync must be used inside OfflineSyncProvider');
  }
  return ctx;
}

function useOfflineSyncState(): OfflineSyncContextValue {
  const { token, demoMode, backendOnline, profile } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const activeUserId = profile?.id ?? null;

  const [pendingOfflineCount, setPendingOfflineCount] = useState(0);
  const [pendingReviewEvent, setPendingReviewEvent] = useState<PendingReviewEvent | null>(null);
  const [pendingReviewTrips, setPendingReviewTrips] = useState<LocalTripRow[]>([]);
  const flushingRef = useRef(false);
  const tokenRef = useRef(token);
  const demoRef = useRef(demoMode);
  tokenRef.current = token;
  demoRef.current = demoMode;

  const dismissPendingReview = useCallback(async (localTripId: string) => {
    await updateLocalTripStatus(localTripId, 'completed', {
      lastError: null,
      lastErrorCode: null,
    });
    setPendingReviewEvent((prev) => (prev?.localTripId === localTripId ? null : prev));
    setPendingReviewTrips((prev) => prev.filter((t) => t.local_id !== localTripId));
  }, []);

  useEffect(() => {
    const unsub = subscribePendingReview((event) => {
      setPendingReviewEvent(event);
      if (tokenRef.current && !demoRef.current) {
        void requestAndRegisterPushTokenSoftly(tokenRef.current);
      }
      showToast({
        kind: 'success',
        title: 'Offline trip synced',
        description: 'Your saved trip finished syncing and is ready to review.',
      });
    });
    return unsub;
  }, [showToast]);

  useEffect(() => {
    if (!activeUserId) {
      setPendingReviewTrips([]);
      setPendingOfflineCount(0);
      return;
    }
    let active = true;
    void loadOfflineQueue(activeUserId)
      .then((q) => {
        if (active) setPendingOfflineCount(q.length);
      })
      .catch(() => {});

    void getTripsPendingReview(activeUserId)
      .then((rows) => {
        if (!active) return;
        setPendingReviewTrips(rows);
        if (rows.length > 0) {
          showToast({
            kind: 'success',
            title: 'Synced trip ready to review',
            description: 'Open tracking to review your completed offline trip.',
          });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [activeUserId, showToast]);

  useEffect(() => {
    if (!backendOnline || !token || demoMode || !activeUserId || flushingRef.current) {
      return;
    }
    let active = true;
    flushingRef.current = true;
    const activeToken = token;

    flushOfflineQueue(
      activeUserId,
      async (item, mediaItems) => {
        const mediaIds: string[] = [];
        for (const media of mediaItems) {
          if (media.remote_media_id) {
            mediaIds.push(media.remote_media_id);
            continue;
          }
          await updatePendingMedia(media.id, { status: 'uploading', last_error: null });
          try {
            const uploaded = media.blob
              ? await uploadMediaBlobPresigned(media.blob, activeToken, undefined, media.content_type)
              : media.data_url
                ? await uploadMediaPresigned(media.data_url, activeToken, undefined, media.content_type)
                : null;
            if (uploaded) {
              await updatePendingMedia(media.id, {
                remote_media_id: uploaded.mediaId,
                status: 'ready',
                last_error: null,
              });
              mediaIds.push(uploaded.mediaId);
            }
          } catch (err) {
            await updatePendingMedia(media.id, {
              status: 'failed',
              last_error: err instanceof Error ? err.message : 'Media upload failed',
            });
            throw err;
          }
        }
        const intent = await apiRequest<{ nonce: string }>('/v1/check-ins/intent', {
          method: 'POST',
          token: activeToken,
          body: { quest_id: item.questId, spot_id: item.spotId },
        });
        await apiRequest('/v1/check-ins/complete', {
          method: 'POST',
          token: activeToken,
          body: {
            nonce: intent.nonce,
            quest_id: item.questId,
            spot_id: item.spotId,
            lat: item.coords?.lat ?? 0,
            lng: item.coords?.lng ?? 0,
            accuracy_meters: item.coords?.accuracyMeters ?? 15,
            is_mock_location: item.coords?.isMockLocation ?? false,
            simulate_at_spot: false,
            media_ids: mediaIds,
            caption: item.caption,
            publish_to_pulse: item.publishToPulse,
            captured_at: item.createdAt,
          },
        });
      },
      { localTripId: null },
    )
      .then(({ synced, remaining }) => {
        if (!active) return;
        setPendingOfflineCount(remaining.length);
        if (synced > 0) {
          void queryClient.invalidateQueries({ queryKey: queryKeys.board.all });
          void queryClient.invalidateQueries({ queryKey: queryKeys.badges.all });
          void queryClient.invalidateQueries({ queryKey: queryKeys.quests.all });
          void queryClient.invalidateQueries({ queryKey: queryKeys.feed.all });
          showToast({
            kind: 'success',
            title: `Synced ${synced} offline check-in${synced === 1 ? '' : 's'}`,
          });
        }
      })
      .catch((err) => {
        if (!active) return;
        showToast({
          kind: 'warning',
          title: 'Offline sync delayed',
          description: err instanceof Error ? err.message : 'Will retry when back online.',
        });
      })
      .finally(() => {
        flushingRef.current = false;
      });
    return () => {
      active = false;
    };
  }, [activeUserId, backendOnline, demoMode, queryClient, showToast, token]);

  return {
    pendingOfflineCount,
    pendingReviewEvent,
    pendingReviewTrips,
    dismissPendingReview,
  };
}
