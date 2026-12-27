import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Home, Map, User, Users } from 'lucide-react-native';
import { AppProvider, useApp } from '@/context/AppContext';
import { ToastProvider } from '@/components/ui/ToastProvider';
import { AuthScreen } from '@/screens/AuthScreen';
import { OnboardingScreen } from '@/screens/OnboardingScreen';
import { PulseScreen } from '@/screens/PulseScreen';
import { QuestsScreen } from '@/screens/QuestsScreen';
import { PartiesScreen } from '@/screens/PartiesScreen';
import { BoardScreen } from '@/screens/BoardScreen';
import { CheckInModal } from '@/screens/CheckInModal';
import { theme } from '@/theme/tokens';
import { TabKey } from '@/types/domain';

function Shell(): React.ReactElement {
  const { hydrating, profile, onboardingCompleted } = useApp();
  const [tab, setTab] = useState<TabKey>('pulse');
  const [checkInOpen, setCheckInOpen] = useState(false);
  const [selectedSpot, setSelectedSpot] = useState<{ questId: string | null; spotId: string | null }>({
    questId: null,
    spotId: null,
  });

  if (hydrating) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={theme.colors.accent} size="large" />
      </View>
    );
  }

  if (!profile) return <AuthScreen />;
  if (!onboardingCompleted) return <OnboardingScreen />;

  const openCheckIn = (questId: string | null = null, spotId: string | null = null) => {
    setSelectedSpot({ questId, spotId });
    setCheckInOpen(true);
  };

  return (
    <View style={styles.root}>
      {tab === 'pulse' ? <PulseScreen /> : null}
      {tab === 'quests' ? (
        <QuestsScreen onSelectSpot={(questId, spotId) => openCheckIn(questId, spotId)} />
      ) : null}
      {tab === 'parties' ? <PartiesScreen /> : null}
      {tab === 'board' ? <BoardScreen /> : null}

      {/* Phone 1 style crisp white bottom bar with orange active icon & double-ring Record button */}
      <View style={styles.tabBar}>
        <Pressable onPress={() => setTab('pulse')} style={styles.navBtn} hitSlop={8}>
          <Home
            size={23}
            color={tab === 'pulse' ? theme.colors.accent : theme.colors.textSecondary}
            fill={tab === 'pulse' ? theme.colors.accent : 'transparent'}
            strokeWidth={1.9}
          />
        </Pressable>
        <Pressable onPress={() => setTab('quests')} style={styles.navBtn} hitSlop={8}>
          <Map
            size={23}
            color={tab === 'quests' ? theme.colors.accent : theme.colors.textSecondary}
            strokeWidth={1.9}
          />
        </Pressable>
        <Pressable onPress={() => openCheckIn()} style={styles.recordOuter} hitSlop={6}>
          <View style={styles.recordInner} />
        </Pressable>
        <Pressable onPress={() => setTab('parties')} style={styles.navBtn} hitSlop={8}>
          <Users
            size={23}
            color={tab === 'parties' ? theme.colors.accent : theme.colors.textSecondary}
            strokeWidth={1.9}
          />
        </Pressable>
        <Pressable onPress={() => setTab('board')} style={styles.navBtn} hitSlop={8}>
          <User
            size={23}
            color={tab === 'board' ? theme.colors.accent : theme.colors.textSecondary}
            strokeWidth={1.9}
          />
        </Pressable>
      </View>

      <CheckInModal
        visible={checkInOpen}
        initialQuestId={selectedSpot.questId}
        initialSpotId={selectedSpot.spotId}
        onClose={() => setCheckInOpen(false)}
      />
    </View>
  );
}

export default function App(): React.ReactElement {
  return (
    <SafeAreaProvider>
      <ToastProvider>
        <AppProvider>
          <StatusBar style="dark" />
          <Shell />
        </AppProvider>
      </ToastProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.canvas },
  loading: {
    flex: 1,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 68,
    backgroundColor: theme.colors.surface,
    borderTopWidth: 1,
    borderTopColor: theme.colors.glassBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingBottom: 8,
  },
  navBtn: {
    flex: 1,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recordOuter: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 2,
    borderColor: theme.colors.textPrimary,
    alignItems: 'center',
    justifyContent: 'center',
    marginHorizontal: 8,
  },
  recordInner: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: theme.colors.textPrimary,
  },
});
