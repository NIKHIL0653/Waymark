import React, { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import { Newsreader_500Medium } from '@expo-google-fonts/newsreader';
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold } from '@expo-google-fonts/inter';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppProvider, useApp } from '@/context/AppContext';
import { ToastProvider } from '@/components/ui/ToastProvider';
import { FloatingTabBar } from '@/components/ui/FloatingTabBar';
import { ScreenTransition } from '@/components/ui/MotionPrimitives';
import { SplashScreen } from '@/screens/SplashScreen';
import { AuthScreen } from '@/screens/AuthScreen';
import { WelcomeSuccessScreen } from '@/screens/WelcomeSuccessScreen';
import { OnboardingScreen } from '@/screens/OnboardingScreen';
import { PulseScreen } from '@/screens/PulseScreen';
import { QuestsScreen } from '@/screens/QuestsScreen';
import { PartiesScreen } from '@/screens/PartiesScreen';
import { BoardScreen } from '@/screens/BoardScreen';
import { CheckInModal, formatDuration, RoutePoint } from '@/screens/CheckInModal';
import { theme } from '@/theme/tokens';
import { TabKey } from '@/types/domain';

function Shell(): React.ReactElement {
  const {
    hydrating,
    profile,
    onboardingCompleted,
    pendingWelcome,
    dismissWelcome,
    quests,
    syncError,
    retrySync,
    demoMode,
  } = useApp();
  const [authMode, setAuthMode] = useState<'welcome' | 'signup' | 'login'>('welcome');
  const [tab, setTab] = useState<TabKey>('pulse');
  const [checkInOpen, setCheckInOpen] = useState(false);

  // Persistent quest recording state (keeps ticking across the whole app!)
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [routePoints, setRoutePoints] = useState<RoutePoint[]>([]);
  const [snaps, setSnaps] = useState<string[]>([]);
  const [selectedSpot, setSelectedSpot] = useState<{ questId: string | null; spotId: string | null }>({
    questId: null,
    spotId: null,
  });

  useEffect(() => {
    if (!isRecording) return;
    const timer = setInterval(() => {
      setElapsedSeconds((s) => s + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [isRecording]);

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

  if (pendingWelcome) {
    return <WelcomeSuccessScreen onStartExploring={dismissWelcome} />;
  }

  if (!onboardingCompleted) {
    return <OnboardingScreen />;
  }

  const openCheckIn = (questId: string | null = null, spotId: string | null = null) => {
    if (questId || spotId) {
      setSelectedSpot({ questId, spotId });
    }
    setCheckInOpen(true);
  };

  const resetSession = () => {
    setIsRecording(false);
    setElapsedSeconds(0);
    setRoutePoints([]);
    setSnaps([]);
  };

  const activeQuest = quests.find((q) => q.id === selectedSpot.questId) ?? quests[0];
  const activeSpot = activeQuest?.spots.find((s) => s.id === selectedSpot.spotId) ?? activeQuest?.spots[0];

  return (
    <View style={styles.root}>
      {syncError && !demoMode ? (
        <View style={styles.syncBanner} accessibilityRole="alert">
          <Text style={styles.syncBannerText} numberOfLines={2}>
            {syncError}
          </Text>
          <Pressable
            onPress={() => void retrySync()}
            style={styles.syncRetryBtn}
            accessibilityRole="button"
            accessibilityLabel="Retry syncing with server"
          >
            <Text style={styles.syncRetryText}>Retry</Text>
          </Pressable>
        </View>
      ) : null}
      <ScreenTransition key={tab}>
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
      </ScreenTransition>

      {/* Persistent Live Quest Recording Bar (visible on every screen while recording) */}
      {isRecording && !checkInOpen ? (
        <Pressable
          onPress={() => setCheckInOpen(true)}
          style={({ pressed }) => [styles.liveBanner, pressed && { opacity: 0.9, transform: [{ scale: 0.985 }] }]}
          accessibilityRole="button"
          accessibilityLabel="Return to active quest recording"
        >
          <View style={styles.liveDot} />
          <Text style={styles.liveSpot} numberOfLines={1}>
            Recording · {activeSpot?.name ?? 'Active Quest'}
          </Text>
          <Text style={styles.liveTimer}>{formatDuration(elapsedSeconds)}</Text>
        </Pressable>
      ) : null}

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
        recording={isRecording}
        elapsedSeconds={elapsedSeconds}
        routePoints={routePoints}
        snaps={snaps}
        onSetRecording={setIsRecording}
        onAddRoutePoint={(pt) => setRoutePoints((prev) => [...prev, pt])}
        onSetSnaps={setSnaps}
        onResetSession={resetSession}
        onClose={() => setCheckInOpen(false)}
      />
    </View>
  );
}

class RootErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): { hasError: boolean; message: string } {
    return { hasError: true, message: error?.message || 'Unexpected error occurred.' };
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <View style={styles.errorFallback}>
          <Text style={styles.errorTitle}>Something went wrong</Text>
          <Text style={styles.errorSub}>{this.state.message}</Text>
          <Pressable
            onPress={() => this.setState({ hasError: false, message: '' })}
            style={styles.errorBtn}
          >
            <Text style={styles.errorBtnText}>Try again</Text>
          </Pressable>
        </View>
      );
    }
    return this.props.children;
  }
}

export default function App(): React.ReactElement {
  const [fontsLoaded, fontError] = useFonts({
    Newsreader_500Medium,
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
  });
  const [fontTimedOut, setFontTimedOut] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setFontTimedOut(true), 1500);
    return () => clearTimeout(timer);
  }, []);

  if (!fontsLoaded && !fontError && !fontTimedOut) {
    return <View style={styles.fontLoading} />;
  }

  return (
    <RootErrorBoundary>
      <SafeAreaProvider>
        <ToastProvider>
          <AppProvider>
            <StatusBar style="dark" />
            <View style={styles.webBackdrop}>
              <View style={[styles.frame, Platform.OS === 'web' && styles.webFrame]}>
                <Shell />
              </View>
            </View>
          </AppProvider>
        </ToastProvider>
      </SafeAreaProvider>
    </RootErrorBoundary>
  );
}

const styles = StyleSheet.create({
  fontLoading: {
    flex: 1,
    backgroundColor: theme.colors.canvas,
  },
  root: {
    flex: 1,
    backgroundColor: theme.colors.canvas,
  },
  syncBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: theme.colors.ink900,
    paddingHorizontal: 14,
    paddingVertical: 10,
    zIndex: 60,
  },
  syncBannerText: {
    flex: 1,
    fontFamily: theme.font.sans,
    color: '#FFFFFF',
    fontSize: 12.5,
  },
  syncRetryBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.purple500,
  },
  syncRetryText: {
    fontFamily: theme.font.sansSemibold,
    color: '#FFFFFF',
    fontSize: 12,
  },
  liveBanner: {
    position: 'absolute',
    left: 20,
    right: 20,
    bottom: 94,
    height: 44,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.ink900,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    zIndex: 45,
    ...theme.shadow.float,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: theme.colors.purple400,
  },
  liveSpot: {
    flex: 1,
    fontFamily: theme.font.sansMedium,
    color: '#FFFFFF',
    fontSize: 13,
  },
  liveTimer: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.purple300,
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  webBackdrop: {
    flex: 1,
    backgroundColor: theme.colors.ink100,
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
    borderColor: theme.colors.ink200,
  },
  errorFallback: {
    flex: 1,
    backgroundColor: theme.colors.canvas,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 10,
  },
  errorTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: theme.colors.ink900,
  },
  errorSub: {
    fontSize: 14,
    color: theme.colors.ink600,
    textAlign: 'center',
  },
  errorBtn: {
    marginTop: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.purple500,
  },
  errorBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
});
