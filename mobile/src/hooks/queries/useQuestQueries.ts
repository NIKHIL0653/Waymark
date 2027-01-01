import { useCallback, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { ApiError, apiRequest } from '@/services/api';
import { triggerLightHaptic } from '@/services/shareStudio';
import { MediaUploadError, type MediaUploadState, uploadMediaPresigned } from '@/services/mediaUpload';
import {
  enqueueCheckIn,
  loadOfflineQueue,
  mergeQuestProgressWithPending,
} from '@/services/offlineQueue';
import { useAuth } from '@/context/AuthContext';
import { queryKeys } from '@/hooks/queries/keys';
import { useToast } from '@/components/ui/ToastProvider';
import type {
  CheckInIntentRequestDto,
  GallerySnapModel,
  PaginatedQuestsResponse,
  PulsePostModel,
  QuestModel,
  UserBadgeModel,
} from '@/types/domain';
import type { BoardResponse } from '@/hooks/queries/useProfileQueries';

interface CompleteCheckInResponse {
  check_in_id: string;
  quest_completed: boolean;
  cleared_spots: number;
  total_spots: number;
  points_awarded: number;
  snap_bonus_points: number;
  total_award: number;
  new_total_points: number;
  explorer_level: number;
  badge_unlocked: { name: string };
}

export interface CheckInSpotInput {
  questId: string;
  spotId: string;
  localTripId?: string | null;
  caption: string;
  snapDataUrls: string[];
  routePoints?: [number, number][];
  publishToPulse: boolean;
  coords?: { lat: number; lng: number; accuracyMeters: number; isMockLocation: boolean };
  capturedAtIso?: string;
  onUploadStateChange?: (state: MediaUploadState) => void;
}

export function useQuestsQuery() {
  const { token, demoMode, profile } = useAuth();
  const userId = profile?.id ?? null;

  return useQuery<QuestModel[]>({
    queryKey: queryKeys.quests.nearby(userId),
    queryFn: async () => {
      if (!token || demoMode || !userId) return [];
      const [res, pendingCps] = await Promise.all([
        apiRequest<PaginatedQuestsResponse>('/v1/quests/nearby?page=1&page_size=50', { token }),
        loadOfflineQueue(userId),
      ]);
      return mergeQuestProgressWithPending(res.items, pendingCps, userId);
    },
    enabled: Boolean(token && !demoMode && userId),
    initialData: demoMode ? [] : undefined,
  });
}

export function useToggleBookmarkMutation() {
  const { token, demoMode, profile } = useAuth();
  const { showToast } = useToast();
  const userId = profile?.id ?? null;
  const queryClient = useQueryClient();
  const questsKey = queryKeys.quests.nearby(userId);
  const pulseKey = queryKeys.feed.pulse(userId);
  const bookmarkInFlightRef = useRef<Set<string>>(new Set());

  const mutation = useMutation({
    mutationFn: async (questId: string) => {
      if (!token || demoMode) return null;
      await apiRequest(`/v1/quests/${questId}/bookmark`, { method: 'POST', token });
      return true;
    },
    onMutate: async (questId: string) => {
      void triggerLightHaptic();
      await Promise.all([
        queryClient.cancelQueries({ queryKey: questsKey }),
        queryClient.cancelQueries({ queryKey: pulseKey }),
      ]);
      const prevQuests = queryClient.getQueryData<QuestModel[]>(questsKey);
      const prevPulse = queryClient.getQueryData<PulsePostModel[]>(pulseKey);
      const target = prevQuests?.find((q) => q.id === questId);
      const nextBookmarked = !target?.bookmarked;

      if (prevQuests) {
        queryClient.setQueryData<QuestModel[]>(
          questsKey,
          prevQuests.map((q) => (q.id === questId ? { ...q, bookmarked: nextBookmarked } : q)),
        );
      }
      if (prevPulse) {
        queryClient.setQueryData<PulsePostModel[]>(
          pulseKey,
          prevPulse.map((p) =>
            p.quest_id === questId ? { ...p, bookmarked_by_me: nextBookmarked } : p,
          ),
        );
      }
      return { prevQuests, prevPulse, nextBookmarked };
    },
    onSuccess: (_data, _questId, context) => {
      showToast({
        kind: 'info',
        title: context?.nextBookmarked ? 'Quest saved' : 'Removed from saved',
      });
    },
    onError: (err, _questId, context) => {
      if (context?.prevQuests) {
        queryClient.setQueryData(questsKey, context.prevQuests);
      }
      if (context?.prevPulse) {
        queryClient.setQueryData(pulseKey, context.prevPulse);
      }
      showToast({
        kind: 'error',
        title: 'Could not update bookmark',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    },
    onSettled: (_data, _err, questId) => {
      bookmarkInFlightRef.current.delete(questId);
    },
  });

  const mutateAsyncGuarded = useCallback(
    async (questId: string) => {
      if (bookmarkInFlightRef.current.has(questId)) return null;
      bookmarkInFlightRef.current.add(questId);
      return mutation.mutateAsync(questId);
    },
    [mutation],
  );

  return { ...mutation, mutateAsync: mutateAsyncGuarded };
}

export function useCheckInSpotMutation() {
  const { token, demoMode, profile, updateLocalProfile } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const userId = profile?.id ?? null;

  return useMutation<'verified' | 'queued', Error, CheckInSpotInput>({
    mutationFn: async (payload) => {
      const snaps = payload.snapDataUrls.slice(0, 3);
      const primarySnap = snaps[0] ?? null;
      const capturedAtIso = payload.capturedAtIso ?? new Date().toISOString();

      if (token && !demoMode) {
        try {
          const mediaIds: string[] = [];
          for (const snap of snaps) {
            const uploaded = await uploadMediaPresigned(snap, token, payload.onUploadStateChange);
            mediaIds.push(uploaded.mediaId);
          }
          const intentBody: CheckInIntentRequestDto = {
            quest_id: payload.questId,
            spot_id: payload.spotId,
          };
          const intent = await apiRequest<{ nonce: string }>('/v1/check-ins/intent', {
            method: 'POST',
            token,
            body: intentBody,
          });
          const res = await apiRequest<CompleteCheckInResponse>('/v1/check-ins/complete', {
            method: 'POST',
            token,
            body: {
              nonce: intent.nonce,
              quest_id: payload.questId,
              spot_id: payload.spotId,
              lat: payload.coords?.lat ?? 0,
              lng: payload.coords?.lng ?? 0,
              accuracy_meters: payload.coords?.accuracyMeters ?? 15,
              is_mock_location: payload.coords?.isMockLocation ?? false,
              simulate_at_spot: false,
              media_ids: mediaIds,
              route_points: payload.routePoints ?? [],
              caption: payload.caption,
              publish_to_pulse: payload.publishToPulse,
              captured_at: capturedAtIso,
            },
          });
          payload.onUploadStateChange?.('ready');
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          showToast({
            kind: 'success',
            title: `Badge Unlocked: ${res.badge_unlocked.name}`,
            description: `+${res.total_award} pts verified & privacy-buffered.`,
          });
          return 'verified';
        } catch (err) {
          if (err instanceof ApiError || err instanceof MediaUploadError) throw err;
          const ownerId = userId ?? 'unknown';
          const queuedEntry = await enqueueCheckIn({
            localTripId: payload.localTripId ?? null,
            ownerUserId: ownerId,
            questId: payload.questId,
            spotId: payload.spotId,
            caption: payload.caption,
            snapDataUrls: snaps,
            publishToPulse: payload.publishToPulse,
            coords: payload.coords,
            capturedAtIso,
          });
          queryClient.setQueryData<QuestModel[]>(
            queryKeys.quests.nearby(ownerId),
            (prev: QuestModel[] | undefined) =>
              prev ? mergeQuestProgressWithPending(prev, [queuedEntry], ownerId) : prev,
          );
          showToast({
            kind: 'warning',
            title: 'Saved offline',
            description: 'Check-in and photos saved locally and will sync when signal returns.',
          });
          return 'queued';
        }
      }

      // Demo mode local update
      const questsKey = queryKeys.quests.nearby(userId);
      const quests = queryClient.getQueryData<QuestModel[]>(questsKey) ?? [];
      const quest = quests.find((q) => q.id === payload.questId);
      const spot = quest?.spots.find((s) => s.id === payload.spotId);
      if (!quest || !spot || !profile) return 'verified';

      const snapBonus = snaps.length > 0 ? Math.round(spot.points * 0.15) : 0;
      const totalAward = spot.points + snapBonus;
      const newPoints = profile.total_points + totalAward;

      const updatedQuests = quests.map((q) => {
        if (q.id !== quest.id) return q;
        const spots = q.spots.map((s) => (s.id === spot.id ? { ...s, cleared: true } : s));
        return { ...q, spots, cleared_spots: spots.filter((s) => s.cleared).length };
      });
      const updatedQuest = updatedQuests.find((q) => q.id === quest.id) ?? quest;
      queryClient.setQueryData(questsKey, updatedQuests);

      const nowMs = Date.now();
      const newSnaps: GallerySnapModel[] = snaps.map((uri, idx) => ({
        id: `snp_${nowMs}_${idx}`,
        user_id: profile.id,
        quest_id: quest.id,
        quest_title: quest.title,
        spot_id: spot.id,
        spot_name: spot.name,
        badge_icon: spot.badge.icon,
        badge_name: spot.badge.name,
        image_data_url: uri,
        exif_stripped: true,
        captured_at_bucket: 'Recently',
      }));

      queryClient.setQueryData<BoardResponse>(
        queryKeys.board.me(userId),
        (prev: BoardResponse | undefined) => {
        if (!prev) return prev;
        return {
          ...prev,
          gallery: [...newSnaps, ...prev.gallery],
          activity: [
            {
              id: `act_${nowMs}`,
              kind: 'check_in',
              title: `Cleared ${spot.name}`,
              subtitle: `${quest.title} · ${spot.region}`,
              points_delta: totalAward,
              time_bucket: 'Recently',
            },
            ...prev.activity,
          ],
        };
      });

      queryClient.setQueryData<UserBadgeModel[]>(
        queryKeys.badges.me(userId),
        (prev: UserBadgeModel[] | undefined) => {
          const list = prev ?? [];
          if (list.some((b: UserBadgeModel) => b.badge.id === spot.badge.id)) return list;
        return [
          {
            id: `ub_${nowMs}`,
            user_id: profile.id,
            badge: spot.badge,
            quest_id: quest.id,
            spot_id: spot.id,
            earned_at_bucket: 'Recently',
            points_awarded: totalAward,
          },
          ...list,
        ];
      });

      if (payload.publishToPulse && profile.pulse_visibility !== 'private') {
        const newPost: PulsePostModel = {
          id: `pp_${nowMs}`,
          author_handle: profile.handle ?? 'explorer',
          author_name: profile.display_name,
          author_avatar_preset: profile.avatar_preset_id,
          quest_id: quest.id,
          quest_title: quest.title,
          spot_name: spot.name,
          region: spot.region,
          badge_icon: spot.badge.icon,
          badge_name: spot.badge.name,
          points_awarded: totalAward,
          elevation_label: `${spot.elevation_meters}m`,
          quest_progress: `${updatedQuest.cleared_spots} / ${updatedQuest.total_spots} cleared`,
          caption: payload.caption.trim() || `Verified check-in at ${spot.name}.`,
          image_url: primarySnap,
          route_points: payload.routePoints ?? [],
          feed_scope: 'global',
          kudos_count: 0,
          liked_by_me: false,
          bookmarked_by_me: false,
          posted_bucket: 'Recently',
        };
        queryClient.setQueryData<PulsePostModel[]>(
          queryKeys.feed.pulse(userId),
          (prev: PulsePostModel[] | undefined) => [newPost, ...(prev ?? [])],
        );
        queryClient.setQueryData<PulsePostModel[]>(
          queryKeys.feed.stories(userId),
          (prev: PulsePostModel[] | undefined) => [newPost, ...(prev ?? [])],
        );
      }

      await updateLocalProfile((p) => ({
        ...p,
        total_points: newPoints,
        explorer_level: Math.max(1, 1 + Math.floor(newPoints / 250)),
      }));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      showToast({
        kind: 'success',
        title: `Badge Unlocked: ${spot.badge.name}`,
        description:
          snapBonus > 0 ? `+${totalAward} pts (includes +15% live snap bonus)` : `+${totalAward} pts`,
      });
      return 'verified';
    },
    onSuccess: (status) => {
      if (status === 'verified' && !demoMode) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.board.all });
        void queryClient.invalidateQueries({ queryKey: queryKeys.badges.all });
        void queryClient.invalidateQueries({ queryKey: queryKeys.quests.all });
        void queryClient.invalidateQueries({ queryKey: queryKeys.feed.all });
      }
    },
  });
}
