import React from 'react';
import { StyleSheet, View } from 'react-native';
import type { NativeStackNavigationProp, NativeStackScreenProps } from '@react-navigation/native-stack';
import { AppButton } from '@/components/ui/AppButton';
import { AppText } from '@/components/ui/AppText';
import { useQuestsQuery, useRefreshFeed, useToggleBookmarkMutation } from '@/hooks/queries';
import type { RootStackParamList } from '@/navigation/types';
import { ExplorerProfileModal } from '@/screens/ExplorerProfileModal';
import { QuestDetailModal } from '@/screens/QuestDetailModal';
import { TripDetailModal } from '@/screens/TripDetailModal';
import { theme } from '@/theme/tokens';

export function goBackOrHome(navigation: NativeStackNavigationProp<RootStackParamList>): void {
  if (navigation.canGoBack()) {
    navigation.goBack();
  } else {
    navigation.navigate('MainTabs', { screen: 'pulse' });
  }
}

export function TripDetailScreen({
  navigation,
  route,
}: NativeStackScreenProps<RootStackParamList, 'TripDetail'>): React.ReactElement {
  return (
    <TripDetailModal
      visible
      presentation="screen"
      tripId={route.params.tripId}
      initialTrip={route.params.initialTrip ?? null}
      onClose={() => goBackOrHome(navigation)}
    />
  );
}

export function QuestDetailScreen({
  navigation,
  route,
}: NativeStackScreenProps<RootStackParamList, 'QuestDetail'>): React.ReactElement {
  const { data: quests = [] } = useQuestsQuery();
  const { mutateAsync: toggleBookmark } = useToggleBookmarkMutation();
  const { slug, questId } = route.params;
  const quest =
    quests.find(
      (q) =>
        (questId && q.id === questId) ||
        q.slug === slug ||
        q.id === slug,
    ) ?? null;

  if (!quest) {
    return (
      <View style={styles.emptyWrap}>
        <AppText variant="h2" color="primary">
          Quest not found
        </AppText>
        <AppText variant="body" color="secondary" align="center">
          This quest may have been removed or is not yet loaded.
        </AppText>
        <AppButton label="Go back" onPress={() => goBackOrHome(navigation)} />
      </View>
    );
  }

  return (
    <QuestDetailModal
      visible
      presentation="screen"
      quest={quest}
      onClose={() => goBackOrHome(navigation)}
      onToggleBookmark={(id) => void toggleBookmark(id)}
      onStartQuest={(selectedQuest, spotId) => {
        const nextSpotId =
          spotId ??
          (selectedQuest.spots.find((s) => !s.cleared) ?? selectedQuest.spots[0])?.id ??
          null;
        navigation.navigate('CheckIn', {
          questId: selectedQuest.id,
          spotId: nextSpotId,
        });
      }}
    />
  );
}

export function ExplorerProfileScreen({
  navigation,
  route,
}: NativeStackScreenProps<RootStackParamList, 'ExplorerProfile'>): React.ReactElement {
  const refreshFeed = useRefreshFeed();
  return (
    <ExplorerProfileModal
      visible
      presentation="screen"
      identifier={route.params.handle}
      onClose={() => goBackOrHome(navigation)}
      onBlocked={() => {
        void refreshFeed();
      }}
    />
  );
}

const styles = StyleSheet.create({
  emptyWrap: {
    flex: 1,
    backgroundColor: theme.colors.canvas,
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.space.lg,
    gap: theme.space.sm,
  },
});
