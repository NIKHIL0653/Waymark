import { Platform } from 'react-native';
import type { LinkingOptions } from '@react-navigation/native';
import type { RootStackParamList } from '@/navigation/types';

function getWebPrefixes(): string[] {
  const prefixes = ['https://nikhil0653.github.io/Waymark', 'https://nikhil0653.github.io/Waymark/'];
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin) {
    prefixes.push(window.location.origin);
    prefixes.push(`${window.location.origin}/Waymark`);
  }
  return prefixes;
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
