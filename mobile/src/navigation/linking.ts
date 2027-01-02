import { Platform } from 'react-native';
import type { LinkingOptions } from '@react-navigation/native';
import type { RootStackParamList } from '@/navigation/types';

function getWebPrefixes(): string[] {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin) {
    return [window.location.origin];
  }
  return [];
}

export const navigationLinking: LinkingOptions<RootStackParamList> = {
  prefixes: ['waymark://', ...getWebPrefixes()],
  config: {
    initialRouteName: 'MainTabs',
    screens: {
      MainTabs: {
        screens: {
          pulse: '',
          quests: 'quests',
          parties: 'join/:code',
          board: 'profile',
        },
      },
      TripDetail: 'trips/:tripId',
      QuestDetail: 'quests/:slug',
      ExplorerProfile: 'users/:handle',
      CheckIn: 'record',
    },
  },
};
