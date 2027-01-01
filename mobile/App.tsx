import '@/tasks/locationTask';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import { Geist_400Regular } from '@expo-google-fonts/geist/400Regular';
import { Geist_500Medium } from '@expo-google-fonts/geist/500Medium';
import { Geist_600SemiBold } from '@expo-google-fonts/geist/600SemiBold';
import { Geist_700Bold } from '@expo-google-fonts/geist/700Bold';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  NavigationContainer,
  useNavigationContainerRef,
} from '@react-navigation/native';
import {
  createBottomTabNavigator,
  type BottomTabBarProps,
  type BottomTabScreenProps,
} from '@react-navigation/bottom-tabs';
import {
  createNativeStackNavigator,
  type NativeStackScreenProps,
} from '@react-navigation/native-stack';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { OfflineSyncProvider } from '@/hooks/useOfflineSync';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import {
  asyncStoragePersister,
  QUERY_CACHE_MAX_AGE_MS,
  queryClient,
  setupQueryFocusManager,
  setupQueryOnlineManager,
  shouldDehydrateQuery,
} from '@/lib/queryClient';
import { useQuestsQuery } from '@/hooks/queries';
import { ToastProvider } from '@/components/ui/ToastProvider';
import { FloatingTabBar } from '@/components/ui/FloatingTabBar';
import { AppButton } from '@/components/ui/AppButton';
import { AppText } from '@/components/ui/AppText';
import { ErrorBanner } from '@/components/ui/StateViews';
import { navigationLinking } from '@/navigation/linking';
import {
  ExplorerProfileScreen,
  goBackOrHome,
  QuestDetailScreen,
  TripDetailScreen,
} from '@/navigation/routeScreens';
import type { MainTabParamList, RootStackParamList } from '@/navigation/types';
import { SplashScreen } from '@/screens/SplashScreen';
import { AuthScreen } from '@/screens/AuthScreen';
import { WelcomeSuccessScreen } from '@/screens/WelcomeSuccessScreen';
import { OnboardingScreen } from '@/screens/OnboardingScreen';
import { PulseScreen } from '@/screens/PulseScreen';
import { QuestsScreen } from '@/screens/QuestsScreen';
import { PartiesScreen } from '@/screens/PartiesScreen';
import { BoardScreen } from '@/screens/BoardScreen';
import { CheckInModal, formatDuration, RoutePoint } from '@/screens/CheckInModal';
import {
  getActiveLocalTrip,
  getRecentTripRoutePoints,
  getRecordingLocalTrip,
  initGpsStore,
  updateLocalTripStatus,
} from '@/services/gpsStore';
import { API_CONFIG_ERROR } from '@/services/api';
import { configureTripSyncAuth, flushAllPendingTrips, startTripSyncLoop } from '@/services/tripSync';
import { stopTripLocationTracking } from '@/tasks/locationTask';
import { theme } from '@/theme/tokens';
import { TabKey } from '@/types/domain';

const RootStack = createNativeStackNavigator<RootStackParamList>();
const MainTab = createBottomTabNavigator<MainTabParamList>();

interface ShellNavContextValue {
  isRecording: boolean;
  activeLocalTripId: string | null;
  routePoints: RoutePoint[];
  snaps: string[];
  selectedSpot: { questId: string | null; spotId: string | null };
  openCheckIn: (questId?: string | null, spotId?: string | null) => void;
  setIsRecording: (recording: boolean) => void;
  setActiveLocalTripId: (id: string | null) => void;
  setRoutePoints: (pts: RoutePoint[]) => void;
  setSnaps: React.Dispatch<React.SetStateAction<string[]>>;
  setCheckInOpen: (open: boolean) => void;
  resetSession: () => void;
}

const ShellNavContext = createContext<ShellNavContextValue | null>(null);
const ElapsedSecondsContext = createContext<number>(0);

function useShellNav(): ShellNavContextValue {
  const ctx = useContext(ShellNavContext);
  if (!ctx) {
    throw new Error('useShellNav must be used inside ShellNavContext.Provider');
  }
  return ctx;
}

function PulseTabScreen({
  navigation,
}: BottomTabScreenProps<MainTabParamList, 'pulse'>): React.ReactElement {
  const { openCheckIn } = useShellNav();
  return (
    <PulseScreen
      onPressCheckIn={() => openCheckIn()}
      onPressProfile={() => navigation.navigate('board')}
    />
  );
}

function QuestsTabScreen(): React.ReactElement {
  const { openCheckIn } = useShellNav();
  return <QuestsScreen onSelectSpot={(questId, spotId) => openCheckIn(questId, spotId)} />;
}

function PartiesTabScreen({
  route,
}: BottomTabScreenProps<MainTabParamList, 'parties'>): React.ReactElement {
  return <PartiesScreen initialInviteCode={route.params?.code} />;
}

function MainTabBar({ state, navigation }: BottomTabBarProps): React.ReactElement {
  const { isRecording, openCheckIn } = useShellNav();
  const activeRouteName = state.routes[state.index]?.name as TabKey | undefined;
  return (
    <FloatingTabBar
      activeTab={activeRouteName ?? 'pulse'}
      isRecording={isRecording}
      onSelectTab={(nextTab) => navigation.navigate(nextTab)}
      onPressCheckIn={() => openCheckIn()}
    />
  );
}

function MainTabsScreen(): React.ReactElement {
  return (
    <MainTab.Navigator
      initialRouteName="pulse"
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: theme.colors.canvas },
      }}
      tabBar={(props) => <MainTabBar {...props} />}
    >
      <MainTab.Screen name="pulse" component={PulseTabScreen} />
      <MainTab.Screen name="quests" component={QuestsTabScreen} />
      <MainTab.Screen name="parties" component={PartiesTabScreen} />
      <MainTab.Screen name="board" component={BoardScreen} />
    </MainTab.Navigator>
  );
}

function CheckInRouteScreen({
  navigation,
  route,
}: NativeStackScreenProps<RootStackParamList, 'CheckIn'>): React.ReactElement {
  const shell = useShellNav();
  const elapsedSeconds = useContext(ElapsedSecondsContext);
  return (
    <CheckInModal
      visible
      presentation="screen"
      initialQuestId={route.params?.questId ?? shell.selectedSpot.questId}
      initialSpotId={route.params?.spotId ?? shell.selectedSpot.spotId}
      recording={shell.isRecording}
      activeLocalTripId={shell.activeLocalTripId}
      elapsedSeconds={elapsedSeconds}
      routePoints={shell.routePoints}
      snaps={shell.snaps}
      onSetRecording={shell.setIsRecording}
      onSetActiveLocalTripId={shell.setActiveLocalTripId}
      onSetRoutePoints={shell.setRoutePoints}
      onSetSnaps={shell.setSnaps}
      onResetSession={shell.resetSession}
      onClose={() => {
        shell.setCheckInOpen(false);
        goBackOrHome(navigation);
      }}
    />
  );
}

function LiveRecordingBanner({ label }: { label: string }): React.ReactElement {
  const { openCheckIn } = useShellNav();
  const elapsedSeconds = useContext(ElapsedSecondsContext);
  return (
    <Pressable
      onPress={() => openCheckIn()}
      style={({ pressed }) => [styles.liveBanner, pressed && { opacity: 0.9, transform: [{ scale: 0.985 }] }]}
      accessibilityRole="button"
      accessibilityLabel="Return to active quest recording"
    >
      <View style={styles.liveDot} />
      <Text style={styles.liveSpot} numberOfLines={1}>
        Recording · {label}
      </Text>
      <Text style={styles.liveTimer}>{formatDuration(elapsedSeconds)}</Text>
    </Pressable>
  );
}

function Shell(): React.ReactElement {
  const {
    hydrating,
    profile,
    token,
    onboardingCompleted,
    pendingWelcome,
    dismissWelcome,
    syncError,
    retrySync,
    demoMode,
  } = useAuth();
  const { data: quests = [] } = useQuestsQuery();
  const navigationRef = useNavigationContainerRef<RootStackParamList>();
  const [authMode, setAuthMode] = useState<'welcome' | 'signup' | 'login'>('welcome');
  const [checkInOpen, setCheckInOpen] = useState(false);

  // Persistent quest recording state (keeps ticking across the whole app!)
  const [isRecording, setIsRecording] = useState(false);
  const [activeLocalTripId, setActiveLocalTripId] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [routePoints, setRoutePoints] = useState<RoutePoint[]>([]);
  const [snaps, setSnaps] = useState<string[]>([]);
  const [selectedSpot, setSelectedSpot] = useState<{ questId: string | null; spotId: string | null }>({
    questId: null,
    spotId: null,
  });

  const resetSession = useCallback(() => {
    setIsRecording(false);
    setActiveLocalTripId(null);
    setElapsedSeconds(0);
    setRoutePoints([]);
    setSnaps([]);
  }, []);

  const prevOwnerIdRef = useRef<string | null>(null);
  const activeLocalTripIdRef = useRef<string | null>(null);

  useEffect(() => {
    activeLocalTripIdRef.current = activeLocalTripId;
  }, [activeLocalTripId]);

  useEffect(() => {
    const prevOwnerId = prevOwnerIdRef.current;
    const currentOwnerId = profile?.id ?? null;
    if (prevOwnerId !== null && prevOwnerId !== currentOwnerId) {
      const tripIdToPause = activeLocalTripIdRef.current;
      void stopTripLocationTracking();
      if (tripIdToPause) {
        void updateLocalTripStatus(tripIdToPause, 'paused').catch(() => {});
      } else {
        void getRecordingLocalTrip(prevOwnerId)
          .then((row) => (row ? updateLocalTripStatus(row.local_id, 'paused') : undefined))
          .catch(() => {});
      }
      resetSession();
    }
    prevOwnerIdRef.current = currentOwnerId;
    configureTripSyncAuth({
      token: demoMode ? null : token,
      ownerUserId: currentOwnerId,
    });
    if (currentOwnerId && token && !demoMode) {
      void flushAllPendingTrips();
    }
  }, [demoMode, profile?.id, resetSession, token]);

  useEffect(() => {
    const cleanupFocus = setupQueryFocusManager();
    const cleanupOnline = setupQueryOnlineManager();
    return () => {
      cleanupFocus();
      cleanupOnline();
    };
  }, []);

  useEffect(() => {
    const stopLoop = startTripSyncLoop();
    return () => stopLoop();
  }, []);

  useEffect(() => {
    if (!profile?.id) return;
    let active = true;
    (async () => {
      try {
        await initGpsStore();
        const recovered = await getActiveLocalTrip(profile.id);
        if (!active || !recovered) return;
        setActiveLocalTripId(recovered.local_id);
        setElapsedSeconds(Math.max(0, Math.floor((Date.now() - recovered.started_at_ms) / 1000)));
        if (recovered.status === 'recording') {
          setIsRecording(true);
        }
        const savedRoute = await getRecentTripRoutePoints(recovered.local_id, 200);
        if (active && savedRoute.length > 0) {
          setRoutePoints(savedRoute);
        }
      } catch {
        // Non-blocking SQLite recovery guard; errors surface in recorder UI.
      }
    })();
    return () => {
      active = false;
    };
  }, [profile?.id]);

  useEffect(() => {
    if (!isRecording) return;
    const timer = setInterval(() => {
      setElapsedSeconds((s) => s + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [isRecording]);

  const openCheckIn = useCallback(
    (questId: string | null = null, spotId: string | null = null) => {
      if (questId || spotId) {
        setSelectedSpot({ questId, spotId });
      } else if (!isRecording) {
        setSelectedSpot({ questId: null, spotId: null });
      }
      setCheckInOpen(true);
      if (navigationRef.isReady()) {
        navigationRef.navigate('CheckIn', {
          questId: questId ?? null,
          spotId: spotId ?? null,
        });
      }
    },
    [isRecording, navigationRef],
  );

  const shellNavValue = useMemo<ShellNavContextValue>(
    () => ({
      isRecording,
      activeLocalTripId,
      routePoints,
      snaps,
      selectedSpot,
      openCheckIn,
      setIsRecording,
      setActiveLocalTripId,
      setRoutePoints,
      setSnaps,
      setCheckInOpen,
      resetSession,
    }),
    [activeLocalTripId, isRecording, openCheckIn, resetSession, routePoints, selectedSpot, snaps],
  );

  const syncActiveTabFromNav = useCallback(() => {
    if (!navigationRef.isReady()) return;
    const currentRoute = navigationRef.getCurrentRoute();
    const name = currentRoute?.name;
    setCheckInOpen(name === 'CheckIn');
  }, [navigationRef]);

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

  const activeQuest = selectedSpot.questId
    ? (quests.find((q) => q.id === selectedSpot.questId) ?? null)
    : null;
  const activeSpot = activeQuest
    ? (activeQuest.spots.find((s) => s.id === selectedSpot.spotId) ?? activeQuest.spots[0] ?? null)
    : null;

  return (
    <ShellNavContext.Provider value={shellNavValue}>
      <ElapsedSecondsContext.Provider value={elapsedSeconds}>
        <View style={styles.root}>
          {syncError && !demoMode ? (
            <View style={styles.syncBannerWrap}>
              <ErrorBanner message={syncError} onRetry={() => void retrySync()} />
            </View>
          ) : null}

          <NavigationContainer
            ref={navigationRef}
            linking={navigationLinking}
            onReady={syncActiveTabFromNav}
            onStateChange={syncActiveTabFromNav}
          >
            <RootStack.Navigator
              initialRouteName="MainTabs"
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: theme.colors.canvas },
              }}
            >
              <RootStack.Screen name="MainTabs" component={MainTabsScreen} />
              <RootStack.Screen
                name="TripDetail"
                component={TripDetailScreen}
                options={{ presentation: 'card', animation: 'slide_from_right' }}
              />
              <RootStack.Screen
                name="QuestDetail"
                component={QuestDetailScreen}
                options={{ presentation: 'card', animation: 'slide_from_right' }}
              />
              <RootStack.Screen
                name="ExplorerProfile"
                component={ExplorerProfileScreen}
                options={{ presentation: 'card', animation: 'slide_from_right' }}
              />
              <RootStack.Screen
                name="CheckIn"
                component={CheckInRouteScreen}
                options={{ presentation: 'fullScreenModal', animation: 'slide_from_bottom' }}
              />
            </RootStack.Navigator>
          </NavigationContainer>

          {/* Persistent Live Quest Recording Bar (visible on every screen while recording) */}
          {isRecording && !checkInOpen ? (
            <LiveRecordingBanner label={activeSpot?.name ?? (activeQuest?.title ?? 'Free Walk')} />
          ) : null}
        </View>
      </ElapsedSecondsContext.Provider>
    </ShellNavContext.Provider>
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
          <AppText variant="h2" color="primary">
            Something went wrong
          </AppText>
          <AppText variant="body" color="secondary" align="center">
            {this.state.message}
          </AppText>
          <AppButton
            label="Try again"
            onPress={() => this.setState({ hasError: false, message: '' })}
            style={styles.errorBtn}
          />
        </View>
      );
    }
    return this.props.children;
  }
}

export default function App(): React.ReactElement {
  const [fontsLoaded, fontError] = useFonts({
    Geist_400Regular,
    Geist_500Medium,
    Geist_600SemiBold,
    Geist_700Bold,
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
          <PersistQueryClientProvider
            client={queryClient}
            persistOptions={{
              persister: asyncStoragePersister,
              maxAge: QUERY_CACHE_MAX_AGE_MS,
              dehydrateOptions: {
                shouldDehydrateQuery,
              },
            }}
          >
            <AuthProvider>
              <OfflineSyncProvider>
                <StatusBar style="dark" />
                <View style={styles.webBackdrop}>
                  <View style={[styles.frame, Platform.OS === 'web' && styles.webFrame]}>
                    {API_CONFIG_ERROR ? (
                      <View style={styles.syncBannerWrap}>
                        <ErrorBanner message={API_CONFIG_ERROR} />
                      </View>
                    ) : null}
                    <Shell />
                  </View>
                </View>
              </OfflineSyncProvider>
            </AuthProvider>
          </PersistQueryClientProvider>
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
  syncBannerWrap: {
    paddingHorizontal: theme.space.md,
    paddingVertical: theme.space.sm,
    backgroundColor: theme.colors.canvas,
    zIndex: 60,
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
    color: theme.colors.textOnAccent,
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
  errorBtn: {
    marginTop: theme.space.sm,
  },
});
