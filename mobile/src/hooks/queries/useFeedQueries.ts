import { useCallback, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/services/api';
import { triggerLightHaptic } from '@/services/shareStudio';
import { useAuth } from '@/context/AuthContext';
import { queryKeys } from '@/hooks/queries/keys';
import type { PulsePostModel, TripFeedItemDto, TripFeedResponseDto } from '@/types/domain';

const FEED_POLL_INTERVAL_MS = 60_000;

export function usePulseFeedQuery(options?: { pollingActive?: boolean }) {
  const { token, demoMode, profile } = useAuth();
  const userId = profile?.id ?? null;
  const pollingActive = options?.pollingActive ?? false;

  return useQuery<PulsePostModel[]>({
    queryKey: queryKeys.feed.pulse(userId),
    queryFn: async () => {
      if (!token || demoMode) return [];
      return apiRequest<PulsePostModel[]>('/v1/pulse', { token });
    },
    enabled: Boolean(token && !demoMode),
    refetchInterval: pollingActive && token && !demoMode ? FEED_POLL_INTERVAL_MS : false,
    refetchIntervalInBackground: false,
    initialData: demoMode ? [] : undefined,
  });
}

export function useStoriesQuery(options?: { pollingActive?: boolean }) {
  const { token, demoMode, profile } = useAuth();
  const userId = profile?.id ?? null;
  const pollingActive = options?.pollingActive ?? false;

  return useQuery<PulsePostModel[]>({
    queryKey: queryKeys.feed.stories(userId),
    queryFn: async () => {
      if (!token || demoMode) return [];
      return apiRequest<PulsePostModel[]>('/v1/pulse/stories', { token });
    },
    enabled: Boolean(token && !demoMode),
    refetchInterval: pollingActive && token && !demoMode ? FEED_POLL_INTERVAL_MS : false,
    refetchIntervalInBackground: false,
    initialData: demoMode ? [] : undefined,
  });
}

export function useTripFeedQuery(options?: {
  scope?: 'discover' | 'following';
  pollingActive?: boolean;
}) {
  const { token, demoMode, profile } = useAuth();
  const userId = profile?.id ?? null;
  const scope = options?.scope ?? 'discover';
  const pollingActive = options?.pollingActive ?? false;

  return useQuery<TripFeedItemDto[]>({
    queryKey: queryKeys.feed.trips(scope, userId),
    queryFn: async () => {
      if (!token || demoMode) return [];
      const res = await apiRequest<TripFeedResponseDto>(
        `/v1/trips/feed?scope=${scope}&limit=20`,
        { token },
      );
      return res.items ?? [];
    },
    enabled: Boolean(token && !demoMode),
    refetchInterval: pollingActive && token && !demoMode ? FEED_POLL_INTERVAL_MS : false,
    refetchIntervalInBackground: false,
    initialData: demoMode ? [] : undefined,
  });
}

export function useRefreshFeed() {
  const queryClient = useQueryClient();
  return useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.feed.all });
  }, [queryClient]);
}

export function useToggleKudosMutation() {
  const { token, demoMode, profile } = useAuth();
  const userId = profile?.id ?? null;
  const queryClient = useQueryClient();
  const pulseKey = queryKeys.feed.pulse(userId);
  const kudosInFlightRef = useRef<Set<string>>(new Set());

  const mutation = useMutation({
    mutationFn: async (postId: string) => {
      if (!token || demoMode) return null;
      return apiRequest<{ kudos_count: number; liked_by_me: boolean }>(
        `/v1/pulse/${postId}/kudos`,
        { method: 'POST', token },
      );
    },
    onMutate: async (postId: string) => {
      void triggerLightHaptic();
      await queryClient.cancelQueries({ queryKey: pulseKey });
      const previous = queryClient.getQueryData<PulsePostModel[]>(pulseKey);
      if (previous) {
        queryClient.setQueryData<PulsePostModel[]>(
          pulseKey,
          previous.map((p) => {
            if (p.id !== postId) return p;
            const nextLiked = !p.liked_by_me;
            return {
              ...p,
              liked_by_me: nextLiked,
              kudos_count: Math.max(0, p.kudos_count + (nextLiked ? 1 : -1)),
            };
          }),
        );
      }
      return { previous };
    },
    onSuccess: (res, postId) => {
      if (!res) return;
      queryClient.setQueryData<PulsePostModel[]>(pulseKey, (prev: PulsePostModel[] | undefined) =>
        prev?.map((p: PulsePostModel) =>
          p.id === postId
            ? { ...p, kudos_count: res.kudos_count, liked_by_me: res.liked_by_me }
            : p,
        ),
      );
    },
    onError: (_err, _postId, context) => {
      if (context?.previous) {
        queryClient.setQueryData(pulseKey, context.previous);
      }
    },
    onSettled: (_data, _err, postId) => {
      kudosInFlightRef.current.delete(postId);
    },
  });

  const mutateAsyncGuarded = useCallback(
    async (postId: string) => {
      if (kudosInFlightRef.current.has(postId)) return null;
      kudosInFlightRef.current.add(postId);
      return mutation.mutateAsync(postId);
    },
    [mutation],
  );

  return { ...mutation, mutateAsync: mutateAsyncGuarded };
}
