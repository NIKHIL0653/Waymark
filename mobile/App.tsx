import React, { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppProvider, useApp } from '@/context/AppContext';
import { ToastProvider } from '@/components/ui/ToastProvider';
import { FloatingTabBar } from '@/components/ui/FloatingTabBar';
import { SplashScreen } from '@/screens/SplashScreen';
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
  const [authMode, setAuthMode] = useState<'welcome' | 'signup' | 'login'>('welcome');
  const [tab, setTab] = useState<TabKey>('pulse');
  const [checkInOpen, setCheckInOpen] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [selectedSpot, setSelectedSpot] = useState<{ questId: string | null; spotId: string | null }>({
    questId: null,
    spotId: null,
  });

  if (hydrating) {
    return <SplashScreen mode="loading" />;
  }

  if (!profile) {
    if (authMode === 'welcome') {
      return (
        <SplashScreen
          mode="welcome"
          onGetStarted={() => setAuthMode('signup')}
          onSignIn={() => setAuthMode('login')}
        />
      );
    }
    return (
      <AuthScreen
        initialMode={authMode}
        onClose={() => setAuthMode('welcome')}
      />
    );
  }

  if (!onboardingCompleted) {
    return <OnboardingScreen />;
  }

  const openCheckIn = (questId: string | null = null, spotId: string | null = null) => {
    setSelectedSpot({ questId, spotId });
    setCheckInOpen(true);
  };

  return (
    <View style={styles.root}>
      {tab === 'pulse' ? (
        <PulseScreen
          onPressCheckIn={() => openCheckIn()}
          onPressProfile={() => setTab('board')}
        />
      ) : null}
      {tab === 'quests' ? (
        <QuestsScreen onSelectSpot={(questId, spotId) => openCheckIn(questId, spotId)} />
      ) : null}
      {tab === 'parties' ? <PartiesScreen /> : null}
      {tab === 'board' ? <BoardScreen /> : null}

      <FloatingTabBar
        activeTab={tab}
        isRecording={isRecording}
        onSelectTab={setTab}
        onPressCheckIn={() => openCheckIn()}
      />

      <CheckInModal
        visible={checkInOpen}
        initialQuestId={selectedSpot.questId}
        initialSpotId={selectedSpot.spotId}
        onRecordingChange={setIsRecording}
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
          <StatusBar style="light" />
          <View style={styles.webBackdrop}>
            <View style={[styles.frame, Platform.OS === 'web' && styles.webFrame]}>
              <Shell />
            </View>
          </View>
        </AppProvider>
      </ToastProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.canvas,
  },
  webBackdrop: {
    flex: 1,
    backgroundColor: '#000000',
    alignItems: 'center',
  },
  frame: {
    flex: 1,
    width: '100%',
    backgroundColor: theme.colors.canvas,
  },
  webFrame: {
    maxWidth: 420,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
});
