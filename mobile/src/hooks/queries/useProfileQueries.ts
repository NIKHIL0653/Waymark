import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import { queryKeys } from '@/hooks/queries/keys';
import type {
  ActivityItemModel,
  GallerySnapModel,
  ProfilePublic,
  UserBadgeModel,
} from '@/types/domain';

export interface BoardResponse {
  profile: ProfilePublic;
  onboarding_completed: boolean;
  activity_count?: number;
  total_distance_m?: number;
  level_progress?: {
    explorer_level: number;
    xp_in_level: number;
    xp_per_level: number;
    points_to_next_level: number;
    level_progress: number;
  };
  badges: UserBadgeModel[];
  gallery: GallerySnapModel[];
  activity: ActivityItemModel[];
}

export function useBoardQuery() {
  const { token, demoMode, profile, setAuthProfile } = useAuth();
  const userId = profile?.id ?? null;

  const query = useQuery<BoardResponse>({
    queryKey: queryKeys.board.me(userId),
    queryFn: async () => {
      if (!token || demoMode) {
        throw new Error('Board query unavailable in demo mode');
      }
      return apiRequest<BoardResponse>('/v1/me/board', { token });
    },
    enabled: Boolean(token && !demoMode),
  });

  useEffect(() => {
    if (!demoMode && query.data?.profile) {
      void setAuthProfile(query.data.profile, query.data.onboarding_completed);
    }
  }, [demoMode, query.data?.onboarding_completed, query.data?.profile, setAuthProfile]);

  return query;
}

export function useBadgesQuery() {
  const { token, demoMode, profile } = useAuth();
  const userId = profile?.id ?? null;

  return useQuery<UserBadgeModel[]>({
    queryKey: queryKeys.badges.me(userId),
    queryFn: async () => {
      if (!token || demoMode) return [];
      return apiRequest<UserBadgeModel[]>('/v1/users/me/badges', { token });
    },
    enabled: Boolean(token && !demoMode),
    initialData: demoMode ? [] : undefined,
  });
}
