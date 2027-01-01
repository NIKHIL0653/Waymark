import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import { queryKeys } from '@/hooks/queries/keys';
import type { CommentModel } from '@/types/domain';

interface TripCommentsPageDto {
  items: Array<{
    id: string;
    trip_id: string;
    author_handle: string | null;
    author_name: string;
    body: string;
    time_bucket: string;
  }>;
  next_cursor: string | null;
  has_next: boolean;
}

export function usePulseCommentsQuery(postId: string | null, enabled: boolean) {
  const { token, demoMode } = useAuth();
  return useQuery<CommentModel[]>({
    queryKey: queryKeys.comments.pulse(postId),
    queryFn: async () => {
      if (!postId || demoMode) return [];
      return apiRequest<CommentModel[]>(`/v1/pulse/${postId}/comments`, { token });
    },
    staleTime: 30_000,
    enabled: Boolean(enabled && postId && !demoMode),
  });
}

export function useTripCommentsQuery(tripId: string | null, enabled: boolean) {
  const { token, demoMode } = useAuth();
  return useInfiniteQuery({
    queryKey: queryKeys.comments.trip(tripId),
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      if (!tripId || demoMode) return { items: [] as CommentModel[], nextCursor: null as string | null };
      const cursor = typeof pageParam === 'string' ? pageParam : null;
      const qs = cursor
        ? `?cursor=${encodeURIComponent(cursor)}&limit=20`
        : '?limit=20';
      const res = await apiRequest<TripCommentsPageDto>(`/v1/trips/${tripId}/comments${qs}`, {
        token,
      });
      return {
        items: res.items.map((c): CommentModel => ({
          id: c.id,
          post_id: c.trip_id,
          author_handle: c.author_handle ?? '',
          author_name: c.author_name,
          body: c.body,
          time_bucket: c.time_bucket,
        })),
        nextCursor: res.has_next ? res.next_cursor : null,
      };
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    staleTime: 30_000,
    enabled: Boolean(enabled && tripId && !demoMode),
  });
}

export function useAddCommentMutation() {
  const { token, demoMode } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: { isTripMode: boolean; targetId: string; body: string }) => {
      if (demoMode) return null;
      const endpoint = input.isTripMode
        ? `/v1/trips/${input.targetId}/comments`
        : `/v1/pulse/${input.targetId}/comments`;
      return apiRequest<CommentModel>(endpoint, {
        method: 'POST',
        token,
        body: { body: input.body },
      });
    },
    onSuccess: (_data, vars) => {
      if (demoMode) return;
      const key = vars.isTripMode
        ? queryKeys.comments.trip(vars.targetId)
        : queryKeys.comments.pulse(vars.targetId);
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });
}

export function useDeleteCommentMutation() {
  const { token, demoMode } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: { isTripMode: boolean; targetId: string; commentId: string }) => {
      if (demoMode) return;
      const endpoint = input.isTripMode
        ? `/v1/comments/${input.commentId}`
        : `/v1/pulse/${input.targetId}/comments/${input.commentId}`;
      await apiRequest(endpoint, { method: 'DELETE', token });
    },
    onSuccess: (_data, vars) => {
      if (demoMode) return;
      const key = vars.isTripMode
        ? queryKeys.comments.trip(vars.targetId)
        : queryKeys.comments.pulse(vars.targetId);
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });
}
