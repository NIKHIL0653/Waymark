import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import { queryKeys } from '@/hooks/queries/keys';
import { useToast } from '@/components/ui/ToastProvider';
import type { PartyMode, PartyQuestModel, QuestModel } from '@/types/domain';

export function usePartiesQuery() {
  const { token, demoMode, profile } = useAuth();
  const userId = profile?.id ?? null;

  return useQuery<PartyQuestModel[]>({
    queryKey: queryKeys.parties.list(userId),
    queryFn: async () => {
      if (!token || demoMode) return [];
      return apiRequest<PartyQuestModel[]>('/v1/parties', { token });
    },
    enabled: Boolean(token && !demoMode),
    initialData: demoMode ? [] : undefined,
  });
}

export function useCreatePartyMutation() {
  const { token, demoMode, profile } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const userId = profile?.id ?? null;
  const partiesKey = queryKeys.parties.list(userId);

  return useMutation({
    mutationFn: async (input: { title: string; questId: string; mode: PartyMode }) => {
      if (token && !demoMode) {
        return apiRequest<PartyQuestModel>('/v1/parties', {
          method: 'POST',
          token,
          body: { title: input.title, quest_id: input.questId, mode: input.mode },
        });
      }
      const quests = queryClient.getQueryData<QuestModel[]>(queryKeys.quests.nearby(userId)) ?? [];
      const quest = quests.find((q) => q.id === input.questId);
      if (!quest) {
        throw new Error('Quest not found.');
      }
      const demoParty: PartyQuestModel = {
        id: `pty_${Date.now()}`,
        title: input.title.trim(),
        quest_id: quest.id,
        region: quest.region,
        mode: input.mode,
        members: [profile?.handle ?? 'you'],
        cleared_spots: 0,
        total_spots: quest.total_spots,
        invite_code: `WAYMARK-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      };
      return demoParty;
    },
    onSuccess: (created) => {
      queryClient.setQueryData<PartyQuestModel[]>(
        partiesKey,
        (prev: PartyQuestModel[] | undefined) => [created, ...(prev ?? [])],
      );
      if (!demoMode) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.parties.all });
      }
      showToast({
        kind: 'success',
        title: 'Party Quest created',
        description: `Code: ${created.invite_code}`,
      });
    },
  });
}
