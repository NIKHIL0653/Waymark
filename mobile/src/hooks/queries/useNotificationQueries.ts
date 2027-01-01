import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import { queryKeys } from '@/hooks/queries/keys';
import { useToast } from '@/components/ui/ToastProvider';
import type { NotificationModel } from '@/types/domain';

export function useNotificationsQuery(options?: { enabled?: boolean }) {
  const { token, demoMode, profile } = useAuth();
  const userId = profile?.id ?? null;
  const enabled = (options?.enabled ?? true) && Boolean(token && !demoMode);

  return useQuery<NotificationModel[]>({
    queryKey: queryKeys.notifications.list(userId),
    queryFn: async () => {
      if (!token || demoMode) return [];
      return apiRequest<NotificationModel[]>('/v1/notifications', { token });
    },
    staleTime: 30_000,
    enabled,
  });
}

export function useUnreadNotificationsCountQuery() {
  const { token, demoMode, profile } = useAuth();
  const userId = profile?.id ?? null;

  return useQuery<number>({
    queryKey: queryKeys.notifications.unreadCount(userId),
    queryFn: async () => {
      if (!token || demoMode) return 0;
      const rows = await apiRequest<Array<{ read?: boolean; read_at?: string | null }>>(
        '/v1/notifications',
        { token },
      );
      return Array.isArray(rows) ? rows.filter((n) => !n.read && !n.read_at).length : 0;
    },
    staleTime: 30_000,
    enabled: Boolean(token && !demoMode),
  });
}

export function useMarkAllNotificationsReadMutation() {
  const { token, demoMode, profile } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const userId = profile?.id ?? null;
  const listKey = queryKeys.notifications.list(userId);
  const countKey = queryKeys.notifications.unreadCount(userId);

  return useMutation({
    mutationFn: async () => {
      if (!token || demoMode) return { unread_count: 0 };
      return apiRequest<{ unread_count: number }>('/v1/notifications/read-all', {
        method: 'POST',
        token,
      });
    },
    onMutate: async () => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: listKey }),
        queryClient.cancelQueries({ queryKey: countKey }),
      ]);
      const prevList = queryClient.getQueryData<NotificationModel[]>(listKey);
      const prevCount = queryClient.getQueryData<number>(countKey);
      if (prevList) {
        queryClient.setQueryData<NotificationModel[]>(
          listKey,
          prevList.map((n) => ({ ...n, read: true })),
        );
      }
      queryClient.setQueryData<number>(countKey, 0);
      return { prevList, prevCount };
    },
    onError: (err, _vars, context) => {
      if (context?.prevList) {
        queryClient.setQueryData(listKey, context.prevList);
      }
      if (context?.prevCount !== undefined) {
        queryClient.setQueryData(countKey, context.prevCount);
      }
      showToast({
        kind: 'error',
        title: 'Update failed',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.all });
    },
  });
}
