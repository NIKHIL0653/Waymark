import type { NavigatorScreenParams } from '@react-navigation/native';
import type { TripDetailDto, TripFeedItemDto } from '@/types/domain';

export type MainTabParamList = {
  pulse: undefined;
  quests: undefined;
  parties: { code?: string } | undefined;
  board: undefined;
};

export type RootStackParamList = {
  MainTabs: NavigatorScreenParams<MainTabParamList> | undefined;
  TripDetail: {
    tripId: string;
    initialTrip?: TripDetailDto | TripFeedItemDto | null;
  };
  QuestDetail: {
    slug: string;
    questId?: string;
  };
  ExplorerProfile: {
    handle: string;
  };
  CheckIn:
    | {
        questId?: string | null;
        spotId?: string | null;
      }
    | undefined;
};
