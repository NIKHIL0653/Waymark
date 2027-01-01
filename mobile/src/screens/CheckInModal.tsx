import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  BackHandler,
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Crypto from 'expo-crypto';
import * as Location from 'expo-location';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  Check,
  ChevronDown,
  MapPin,
  Trash2,
  X,
} from 'lucide-react-native';
import { useAuth } from '@/context/AuthContext';
import { useOfflineSync } from '@/hooks/useOfflineSync';
import { useCheckInSpotMutation, useQuestsQuery } from '@/hooks/queries';
import { AppButton } from '@/components/ui/AppButton';
import { AppText } from '@/components/ui/AppText';
import { ErrorBanner } from '@/components/ui/StateViews';
import { useToast } from '@/components/ui/ToastProvider';
import { EASING_STANDARD, useReduceMotion } from '@/components/ui/MotionPrimitives';
import { Button, InputField } from '@/components/ui/Primitives';
import { LiveMapView, MapCheckpoint } from '@/components/ui/LiveMapView';
import { CheckInCelebrationOverlay } from '@/components/ui/StravaMotion';
import { PostTripSheet } from '@/components/share/PostTripSheet';
import { triggerLightHaptic } from '@/services/shareStudio';
import { apiRequest } from '@/services/api';
import type { TripCompleteResponseDto, TripDetailDto } from '@/types/domain';
import {
  AutoPauseState,
  createAutoPauseState,
  evaluateAutoPause,
} from '@/services/gpsFilter';
import {
  createLocalTrip,
  getLatestAcceptedPoint,
  getLocalTripStats,
  getRecentTripRoutePoints,
  LocalTripStats,
  updateLocalTripStatus,
} from '@/services/gpsStore';
import {
  discardLocalTripDraft,
  finishTripAndSync,
  subscribeTripSyncStatus,
  SYNC_TRIGGER_POINT_COUNT,
  syncLocalTrip,
  TripSyncStatusSnapshot,
} from '@/services/tripSync';
import { startTripLocationTracking, stopTripLocationTracking } from '@/tasks/locationTask';
import { MediaUploadState } from '@/services/mediaUpload';
import { theme } from '@/theme/tokens';

const MAX_SNAPS = 3;

export interface RoutePoint {
  lat: number;
  lng: number;
}

export function haversineKm(a: RoutePoint, b: RoutePoint): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLng / 2);
  const q = s1 * s1 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * s2 * s2;
  return R * 2 * Math.atan2(Math.sqrt(q), Math.sqrt(Math.max(0, 1 - q)));
}

export function formatDuration(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
}

function FullBleedMap({
  points,
  userLocation,
  userHeading,
  checkpoints,
  recording,
}: {
  points: RoutePoint[];
  userLocation: RoutePoint | null;
  userHeading?: number | null;
  checkpoints: MapCheckpoint[];
  recording: boolean;
}): React.ReactElement {
  return (
    <View style={StyleSheet.absoluteFill}>
      <LiveMapView
        points={points}
        userLocation={userLocation}
        userHeading={userHeading}
        checkpoints={checkpoints}
        strokeColor={recording ? theme.colors.purple500 : theme.colors.purple400}
        interactive
        height="100%"
      />
    </View>
  );
}

function WebLiveCamera({
  onCapture,
  onFallbackUpload,
}: {
  onCapture: (dataUrl: string) => void;
  onFallbackUpload: () => void;
}): React.ReactElement {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [camError, setCamError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    const startCamera = async () => {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        if (active) setCamError('Live camera is not supported in this browser.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setReady(true);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Camera permission denied.';
        if (active) setCamError(msg);
      }
    };
    void startCamera();
    return () => {
      active = false;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, []);

  const handleSnap = () => {
    const video = videoRef.current;
    if (!video || !ready) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    onCapture(dataUrl);
  };

  if (camError) {
    return (
      <View style={styles.cameraFallback}>
        <Camera size={32} color={theme.colors.ink400} strokeWidth={1.5} />
        <Text style={styles.fallbackText}>{camError}</Text>
        <Button label="Choose photo from device" variant="secondary" onPress={onFallbackUpload} />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.ink900 }}>
      {React.createElement('video', {
        ref: videoRef,
        autoPlay: true,
        playsInline: true,
        muted: true,
        style: { width: '100%', height: '100%', objectFit: 'cover' },
      })}
      <View style={styles.shutterBar}>
        <Pressable onPress={handleSnap} style={styles.shutterBtn} accessibilityLabel="Take photo">
          <View style={styles.shutterInner} />
        </Pressable>
      </View>
    </View>
  );
}

export function CheckInModal({
  visible,
  initialQuestId,
  initialSpotId,
  recording,
  activeLocalTripId = null,
  elapsedSeconds,
  routePoints,
  snaps,
  onSetRecording,
  onSetActiveLocalTripId,
  onSetRoutePoints,
  onSetSnaps,
  onResetSession,
  onClose,
  presentation = 'modal',
}: {
  visible: boolean;
  initialQuestId: string | null;
  initialSpotId: string | null;
  recording: boolean;
  activeLocalTripId?: string | null;
  elapsedSeconds: number;
  routePoints: RoutePoint[];
  snaps: string[];
  onSetRecording: (recording: boolean) => void;
  onSetActiveLocalTripId?: (localTripId: string | null) => void;
  onSetRoutePoints?: (pts: RoutePoint[]) => void;
  onSetSnaps: React.Dispatch<React.SetStateAction<string[]>>;
  onResetSession: () => void;
  onClose: () => void;
  presentation?: 'modal' | 'screen';
}): React.ReactElement {
  const { profile, token } = useAuth();
  const { pendingReviewEvent, pendingReviewTrips, dismissPendingReview } = useOfflineSync();
  const { data: quests = [] } = useQuestsQuery();
  const { mutateAsync: checkInSpot } = useCheckInSpotMutation();
  const { showToast } = useToast();
  const insets = useSafeAreaInsets();
  const reduced = useReduceMotion();
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView | null>(null);

  const [step, setStep] = useState<'record' | 'camera' | 'details'>('record');
  const [isFreeWalk, setIsFreeWalk] = useState<boolean>(!initialQuestId);
  const [questId, setQuestId] = useState<string>(initialQuestId ?? quests[0]?.id ?? '');
  const [spotId, setSpotId] = useState<string>(initialSpotId ?? quests[0]?.spots[0]?.id ?? '');
  const [caption, setCaption] = useState('');
  const [publishToPulse, setPublishToPulse] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadState, setUploadState] = useState<MediaUploadState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [exitPromptOpen, setExitPromptOpen] = useState(false);
  const [discardShortPromptOpen, setDiscardShortPromptOpen] = useState(false);
  const [questPickerOpen, setQuestPickerOpen] = useState(false);

  const [gpsStatus, setGpsStatus] = useState<'idle' | 'searching' | 'locked' | 'unavailable'>('idle');
  const [, setLocationVerified] = useState(false);
  const [trackingWarning, setTrackingWarning] = useState<string | null>(null);
  const [autoPauseEnabled, setAutoPauseEnabled] = useState<boolean>(true);
  const [autoPauseState, setAutoPauseState] = useState<AutoPauseState>(() => createAutoPauseState());
  const [tripStats, setTripStats] = useState<LocalTripStats | null>(null);
  const [finishingTrip, setFinishingTrip] = useState(false);
  const [postTripResult, setPostTripResult] = useState<{
    result: TripCompleteResponseDto;
    fallbackPoints: ReadonlyArray<readonly [number, number]>;
    durationLabel: string;
    stopsLabel: string;
  } | null>(null);
  const [syncSnapshot, setSyncSnapshot] = useState<TripSyncStatusSnapshot>({
    state: 'idle',
    unsyncedCount: 0,
    lastError: null,
    lastErrorCode: null,
    lastSyncedAtMs: null,
  });
  const [lastCoords, setLastCoords] = useState<{
    lat: number;
    lng: number;
    accuracyMeters: number;
    isMockLocation: boolean;
    heading?: number | null;
  } | null>(null);
  const [celebration, setCelebration] = useState<{
    spotName: string;
    badgeName: string;
    badgeIcon: string;
    pointsEarned: number;
  } | null>(null);

  const pulseScale = useRef(new Animated.Value(1)).current;
  const pulseOpacity = useRef(new Animated.Value(0)).current;
  const handledReviewTripIdRef = useRef<string | null>(null);
  const activeReviewTripIdRef = useRef<string | null>(null);
  const wasVisibleRef = useRef<boolean>(false);

  useEffect(() => {
    if (!recording) {
      setAutoPauseState(createAutoPauseState());
      return;
    }
    const nowMs = Date.now();
    const latest = routePoints[routePoints.length - 1];
    if (!latest) {
      setAutoPauseState((prev) => {
        const dtMs = prev.lastTickMs !== null && nowMs > prev.lastTickMs ? nowMs - prev.lastTickMs : 0;
        return {
          ...prev,
          isPaused: false,
          movingDurationMs: prev.movingDurationMs + dtMs,
          lastTickMs: nowMs,
        };
      });
      return;
    }
    setAutoPauseState((prev) =>
      evaluateAutoPause(
        prev,
        {
          lat: latest.lat,
          lng: latest.lng,
          recordedAtMs: nowMs,
          speedMps: null,
        },
        autoPauseEnabled,
      ),
    );
  }, [autoPauseEnabled, elapsedSeconds, recording, routePoints]);

  useEffect(() => {
    const unsub = subscribeTripSyncStatus(setSyncSnapshot);
    return unsub;
  }, []);

  useEffect(() => {
    if (!visible || !activeLocalTripId) return;
    let active = true;

    const refreshStats = async () => {
      try {
        const stats = await getLocalTripStats(activeLocalTripId);
        if (!active || !stats) return;
        setTripStats(stats);
        if (stats.totalPoints > 0) {
          if (onSetRoutePoints) {
            const pts = await getRecentTripRoutePoints(activeLocalTripId, 200);
            if (active && pts.length > 0) {
              onSetRoutePoints(pts);
            }
          }
          const latest = await getLatestAcceptedPoint(activeLocalTripId);
          if (active && latest) {
            setLastCoords((prev) => ({
              lat: latest.lat,
              lng: latest.lng,
              accuracyMeters: latest.accuracyM ?? prev?.accuracyMeters ?? 15,
              isMockLocation: false,
            }));
          }
        }
        if (recording && stats.unsyncedCount >= SYNC_TRIGGER_POINT_COUNT) {
          void syncLocalTrip(activeLocalTripId);
        }
      } catch {
        // Ignore transient read errors while closing modal.
      }
    };

    void refreshStats();
    const interval = setInterval(() => {
      void refreshStats();
    }, 2000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [activeLocalTripId, onSetRoutePoints, recording, visible]);

  useEffect(() => {
    if (!visible) {
      wasVisibleRef.current = false;
      return;
    }
    if (wasVisibleRef.current) {
      return;
    }
    wasVisibleRef.current = true;

    if (!recording) {
      if (initialQuestId) {
        setIsFreeWalk(false);
        setQuestId(initialQuestId);
      } else {
        setIsFreeWalk(true);
      }
      if (initialSpotId) {
        setSpotId(initialSpotId);
      }
    }
    // Keep the quest picker collapsed by default so the live map is always visible
    // consistently whether opened from the Record button or from Explore.
    setQuestPickerOpen(false);
    setExitPromptOpen(false);
    setStep('record');

    // Immediately fetch user's real GPS position on open so the map centers on THEM
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.geolocation) {
      setGpsStatus('searching');
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setLastCoords({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracyMeters: pos.coords.accuracy ?? 15,
            isMockLocation: false,
            heading:
              typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)
                ? pos.coords.heading
                : null,
          });
          setGpsStatus('locked');
        },
        () => setGpsStatus('unavailable'),
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 5000 },
      );
    } else if (Platform.OS !== 'web') {
      setGpsStatus('searching');
      Location.requestForegroundPermissionsAsync()
        .then(({ status }) => {
          if (status !== 'granted') {
            setGpsStatus('unavailable');
            return null;
          }
          return Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        })
        .then((loc) => {
          if (!loc) return;
          setLastCoords({
            lat: loc.coords.latitude,
            lng: loc.coords.longitude,
            accuracyMeters: loc.coords.accuracy ?? 15,
            isMockLocation: Boolean(loc.mocked),
            heading:
              typeof loc.coords.heading === 'number' && Number.isFinite(loc.coords.heading)
                ? loc.coords.heading
                : null,
          });
          setGpsStatus('locked');
        })
        .catch(() => setGpsStatus('unavailable'));
    }
  }, [initialQuestId, initialSpotId, recording, visible]);

  const activeQuest = isFreeWalk ? null : (quests.find((q) => q.id === questId) ?? quests[0] ?? null);
  const activeSpot = isFreeWalk
    ? null
    : (activeQuest?.spots.find((s) => s.id === spotId) ?? activeQuest?.spots[0] ?? null);

  useEffect(() => {
    if (!pendingReviewEvent) {
      handledReviewTripIdRef.current = null;
      return;
    }
    if (handledReviewTripIdRef.current === pendingReviewEvent.localTripId) {
      return;
    }
    handledReviewTripIdRef.current = pendingReviewEvent.localTripId;
    activeReviewTripIdRef.current = pendingReviewEvent.localTripId;
    const durationSec = pendingReviewEvent.completeResult.trip.duration_seconds ?? 0;
    setPostTripResult({
      result: pendingReviewEvent.completeResult,
      fallbackPoints: [],
      durationLabel: formatDuration(durationSec),
      stopsLabel: '—',
    });
  }, [pendingReviewEvent]);

  const handleOpenPendingReviewTrip = async () => {
    const row = pendingReviewTrips[0];
    if (!row) return;
    if (!row.remote_trip_id || !token) {
      await dismissPendingReview(row.local_id);
      return;
    }
    try {
      const detail = await apiRequest<TripDetailDto>(
        `/v1/trips/${encodeURIComponent(row.remote_trip_id)}`,
        { method: 'GET', token },
      );
      activeReviewTripIdRef.current = row.local_id;
      setPostTripResult({
        result: {
          trip: detail,
          already_published: detail.status === 'published',
          newly_completed_quest_ids: [],
          newly_awarded_badges: [],
          xp_earned: 0,
        },
        fallbackPoints: [],
        durationLabel: formatDuration(detail.duration_seconds ?? 0),
        stopsLabel: '—',
      });
    } catch {
      showToast({
        kind: 'warning',
        title: 'Could not load synced trip',
        description: 'Check your connection and try again.',
      });
    }
  };

  const checkpoints: MapCheckpoint[] = useMemo(() => {
    if (!activeQuest) return [];
    return activeQuest.spots
      .filter((s) => typeof s.lat === 'number' && typeof s.lng === 'number')
      .map((s) => ({
        id: s.id,
        name: s.name,
        lat: s.lat!,
        lng: s.lng!,
        radiusMeters: s.radius_meters,
        cleared: s.cleared,
        active: s.id === activeSpot?.id,
      }));
  }, [activeQuest, activeSpot?.id]);

  const userLocation: RoutePoint | null =
    recording && routePoints.length > 0
      ? routePoints[routePoints.length - 1]
      : lastCoords
        ? { lat: lastCoords.lat, lng: lastCoords.lng }
        : routePoints[routePoints.length - 1] ?? null;

  const distanceToSpotMeters = useMemo(() => {
    if (!userLocation || !activeSpot || typeof activeSpot.lat !== 'number' || typeof activeSpot.lng !== 'number') {
      return null;
    }
    return Math.round(
      haversineKm(userLocation, { lat: activeSpot.lat, lng: activeSpot.lng }) * 1000,
    );
  }, [activeSpot, userLocation]);

  const effectiveCoords =
    recording && routePoints.length > 0
      ? {
          lat: routePoints[routePoints.length - 1].lat,
          lng: routePoints[routePoints.length - 1].lng,
          accuracyMeters: lastCoords?.accuracyMeters ?? 15,
          isMockLocation: lastCoords?.isMockLocation ?? false,
        }
      : lastCoords;

  const isInRange =
    distanceToSpotMeters !== null && activeSpot
      ? distanceToSpotMeters <=
        activeSpot.radius_meters + Math.min(Math.max(0, effectiveCoords?.accuracyMeters ?? 0), 25)
      : false;

  const distanceKm = useMemo(() => {
    if (tripStats && tripStats.totalDistanceM > 0) {
      return tripStats.totalDistanceM / 1000;
    }
    let total = 0;
    for (let i = 1; i < routePoints.length; i += 1) {
      total += haversineKm(routePoints[i - 1], routePoints[i]);
    }
    return total;
  }, [routePoints, tripStats]);

  const bufferedCount = tripStats?.unsyncedCount ?? syncSnapshot.unsyncedCount;

  const syncStatusLabel = useMemo(() => {
    switch (syncSnapshot.state) {
      case 'syncing':
        return 'Syncing…';
      case 'offline_buffered':
        return `Offline · ${bufferedCount} buffered`;
      case 'pending_complete':
        return 'Pending finish · will sync online';
      case 'error': {
        if (syncSnapshot.lastError) {
          return syncSnapshot.lastError;
        }
        return `Sync error · ${bufferedCount} buffered — tap to retry`;
      }
      case 'synced':
        return bufferedCount > 0 ? `${bufferedCount} buffered` : 'Synced';
      default:
        return bufferedCount > 0 ? `${bufferedCount} buffered` : 'Ready';
    }
  }, [bufferedCount, syncSnapshot.lastError, syncSnapshot.state]);

  const hasProgress =
    recording || elapsedSeconds > 0 || routePoints.length > 0 || snaps.length > 0 || caption.trim().length > 0;

  const fireSinglePulse = () => {
    if (reduced) return;
    pulseScale.setValue(1);
    pulseOpacity.setValue(0.45);
    Animated.parallel([
      Animated.timing(pulseScale, {
        toValue: 1.55,
        duration: 500,
        easing: EASING_STANDARD,
        useNativeDriver: true,
      }),
      Animated.timing(pulseOpacity, {
        toValue: 0,
        duration: 500,
        easing: EASING_STANDARD,
        useNativeDriver: true,
      }),
    ]).start();
  };

  const handleRequestClose = () => {
    if (hasProgress) {
      setExitPromptOpen(true);
    } else {
      onClose();
    }
  };
  const handleRequestCloseRef = useRef(handleRequestClose);
  handleRequestCloseRef.current = handleRequestClose;

  useEffect(() => {
    if (presentation !== 'screen' || !visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleRequestCloseRef.current();
      return true;
    });
    return () => sub.remove();
  }, [presentation, visible]);

  const handleConfirmExit = async () => {
    setExitPromptOpen(false);
    await stopTripLocationTracking();
    if (activeLocalTripId) {
      await updateLocalTripStatus(activeLocalTripId, 'discarded', {
        endedAtMs: Date.now(),
        lastError: null,
      }).catch(() => {});
    }
    setCaption('');
    setLocationVerified(false);
    setLastCoords(null);
    setGpsStatus('idle');
    setTrackingWarning(null);
    setTripStats(null);
    onResetSession();
    onClose();
  };

  const triggerWebFileFallback = () => {
    if (typeof document === 'undefined') return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : null;
        if (result) {
          onSetSnaps((prev) => [...prev, result].slice(0, MAX_SNAPS));
          showToast({ kind: 'success', title: 'Photo added', description: 'Will be saved to your gallery.' });
          setStep('details');
        }
      };
      reader.readAsDataURL(file);
    };
    input.click();
  };

  const openCameraPicker = async () => {
    if (snaps.length >= MAX_SNAPS) {
      showToast({ kind: 'info', title: 'Photo limit reached', description: `Maximum ${MAX_SNAPS} photos per check-in.` });
      return;
    }

    if (Platform.OS === 'web') {
      // Open live webcam viewfinder directly (never opens File Explorer first).
      setStep('camera');
      return;
    }

    if (!permission?.granted) {
      await requestPermission();
    }
    setStep('camera');
  };

  const toggleRecording = async () => {
    void triggerLightHaptic();
    if (recording) {
      // Stop background/foreground location updates and pause local SQLite trip.
      await stopTripLocationTracking();
      if (activeLocalTripId) {
        await updateLocalTripStatus(activeLocalTripId, 'paused').catch(() => {});
        void syncLocalTrip(activeLocalTripId);
      }
      onSetRecording(false);
      setSaveError(null);
      setStep('details');
      return;
    }

    fireSinglePulse();
    setTrackingWarning(null);
    setSaveError(null);

    try {
      let tripId = activeLocalTripId;
      if (!tripId && profile?.id) {
        tripId = Crypto.randomUUID();
        await createLocalTrip({
          localId: tripId,
          ownerUserId: profile.id,
          title: isFreeWalk ? 'Free Walk / Hike' : (activeQuest?.title ?? 'Waymark Trip'),
        });
        onSetActiveLocalTripId?.(tripId);
      }

      onSetRecording(true);
      setGpsStatus('searching');

      if (tripId) {
        const result = await startTripLocationTracking(tripId);
        if (result.warning) {
          setTrackingWarning(result.warning);
        }
        if (result.mode === 'unavailable') {
          setGpsStatus('unavailable');
        } else {
          setGpsStatus('locked');
          setLocationVerified(true);
        }
      }
    } catch (err) {
      setGpsStatus('unavailable');
      setTrackingWarning(
        err instanceof Error ? err.message : 'Unable to start GPS tracking on this device.',
      );
    }
  };

  const handleDiscardDraft = async () => {
    setDiscardShortPromptOpen(false);
    setExitPromptOpen(false);
    try {
      await stopTripLocationTracking();
      if (activeLocalTripId) {
        await discardLocalTripDraft(activeLocalTripId);
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to discard local trip draft.';
      setSaveError(message);
      showToast({
        kind: 'error',
        title: 'Could not discard draft',
        description: message,
      });
      return;
    }
    setCaption('');
    setSaveError(null);
    setLocationVerified(false);
    setLastCoords(null);
    setGpsStatus('idle');
    setTrackingWarning(null);
    setTripStats(null);
    onResetSession();
    onClose();
  };

  const handleFinishTrip = async () => {
    if (!activeLocalTripId || finishingTrip) return;
    const recordedPointCount = tripStats?.totalPoints ?? routePoints.length;
    if (recordedPointCount < 2) {
      setDiscardShortPromptOpen(true);
      return;
    }
    setFinishingTrip(true);
    setSaveError(null);
    try {
      await stopTripLocationTracking();
      onSetRecording(false);
      const outcome = await finishTripAndSync(activeLocalTripId);
      if (outcome.status === 'completed') {
        showToast({
          kind: 'success',
          title: 'Trip synced & completed',
          description: 'Your GPS track has been uploaded and finalized.',
        });
        const snapshotPoints: Array<[number, number]> = routePoints.map((p) => [p.lat, p.lng]);
        const snapshotDuration = formatDuration(elapsedSeconds);
        const snapshotStops = activeQuest ? `${activeQuest.cleared_spots}` : '0';
        setTrackingWarning(null);
        setTripStats(null);
        onResetSession();
        if (outcome.completeResult) {
          setPostTripResult({
            result: outcome.completeResult,
            fallbackPoints: snapshotPoints,
            durationLabel: snapshotDuration,
            stopsLabel: snapshotStops,
          });
        } else {
          onClose();
        }
      } else if (outcome.status === 'pending_complete') {
        showToast({
          kind: 'info',
          title: 'Trip saved offline',
          description: 'Marked pending finish and will sync automatically when online.',
        });
        setTripStats(await getLocalTripStats(activeLocalTripId));
      } else {
        setSaveError(outcome.error ?? 'Could not finish trip right now.');
      }
    } finally {
      setFinishingTrip(false);
    }
  };

  const handleCapturePhoto = async () => {
    try {
      if (cameraRef.current) {
        const photo = await cameraRef.current.takePictureAsync({ base64: true, quality: 0.45 });
        if (photo?.base64) {
          onSetSnaps((prev) => [...prev, `data:image/jpeg;base64,${photo.base64}`].slice(0, MAX_SNAPS));
          showToast({ kind: 'success', title: 'Photo captured', description: 'Will be saved to your gallery.' });
          setStep('details');
          return;
        }
      }
      showToast({ kind: 'info', title: 'Camera unavailable', description: 'Try again on a physical device.' });
      setStep('record');
    } catch {
      setStep('record');
    }
  };

  const handleSave = async () => {
    if (!activeQuest || !activeSpot || saving) {
      setSaveError('Please select a valid quest checkpoint before saving.');
      return;
    }
    const remainingBefore = activeQuest.spots.filter((s) => !s.cleared && s.id !== activeSpot.id);
    const isFinalSpot = remainingBefore.length === 0;
    const serializedRoute: [number, number][] = routePoints.slice(-200).map((p) => [p.lat, p.lng]);

    setSaveError(null);
    setUploadState('idle');
    setSaving(true);
    try {
      const outcome = await checkInSpot({
        questId: activeQuest.id,
        spotId: activeSpot.id,
        localTripId: activeLocalTripId,
        caption: caption.trim(),
        snapDataUrls: snaps,
        routePoints: isFinalSpot ? serializedRoute : [],
        // Keep mid-quest checkpoint quiet; publish full combined post on trip review
        publishToPulse: isFinalSpot ? publishToPulse : false,
        coords: effectiveCoords ?? undefined,
        capturedAtIso: new Date().toISOString(),
        onUploadStateChange: setUploadState,
      });
      const earnedPts = activeSpot.points + (snaps.length > 0 ? Math.round(activeSpot.points * 0.15) : 0);
      setCaption('');

      if (isFinalSpot) {
        // Final checkpoint saved -> stop GPS tracking and hand off solely to PostTripSheet.
        await stopTripLocationTracking();
        onSetRecording(false);
        const snapshotPoints: Array<[number, number]> = routePoints.map((p) => [p.lat, p.lng]);
        const snapshotDuration = formatDuration(elapsedSeconds);
        const snapshotStops = `${activeQuest.spots.length}`;

        if (activeLocalTripId) {
          const tripOutcome = await finishTripAndSync(activeLocalTripId);
          setLocationVerified(false);
          setLastCoords(null);
          setGpsStatus('idle');
          setTrackingWarning(null);
          if (tripOutcome.status === 'completed' && tripOutcome.completeResult) {
            setTripStats(null);
            onResetSession();
            setPostTripResult({
              result: tripOutcome.completeResult,
              fallbackPoints: snapshotPoints,
              durationLabel: snapshotDuration,
              stopsLabel: snapshotStops,
            });
          } else if (tripOutcome.status === 'pending_complete') {
            showToast({
              kind: 'info',
              title: outcome === 'queued' ? 'Saved offline' : 'Trip queued to finish',
              description: 'Your trip will sync automatically when online and open for review.',
            });
            setTripStats(await getLocalTripStats(activeLocalTripId));
          } else {
            setSaveError(tripOutcome.error ?? 'Could not finalize trip right now.');
          }
        } else {
          setLocationVerified(false);
          setLastCoords(null);
          setGpsStatus('idle');
          onResetSession();
          onClose();
        }
      } else {
        // Mid-quest checkpoint -> keep recording & trail tracking LIVE, auto-advance to next uncleared spot!
        setSpotId(remainingBefore[0].id);
        setStep('record');
        showToast({
          kind: 'success',
          title: outcome === 'queued' ? `Saved ${activeSpot.name} offline` : `Verified ${activeSpot.name}`,
          description: `+${earnedPts} pts · Keep moving to ${remainingBefore[0].name}!`,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Please try again.';
      setSaveError(msg);
      showToast({ kind: 'error', title: 'Could not save check-in', description: msg });
    } finally {
      setSaving(false);
    }
  };

  const topSafeOverlay = Math.max(14, insets.top + 8);
  const bottomSafeSheet = Math.max(20, insets.bottom + 14);

  const content = (
    <View style={styles.root}>
        {/* Keep FullBleedMap permanently mounted beneath overlay sheets so tiles & WebGL context persist mid-trek */}
        <FullBleedMap
          points={routePoints}
          userLocation={userLocation}
          checkpoints={checkpoints}
          recording={recording}
        />

        {step === 'record' ? (
          <>
            {/* Top Floating Bar: Minimize (keep recording), Status Pill, Close (Exit Quest?) */}
            <View style={[styles.topOverlay, { top: topSafeOverlay }]}>
              <View style={styles.topLeftGroup}>
                <Pressable
                  onPress={onClose}
                  style={styles.topCircleBtn}
                  accessibilityLabel="Minimize recorder"
                >
                  <ChevronDown size={20} color={theme.colors.ink900} strokeWidth={2} />
                </Pressable>
                <Pressable
                  onPress={handleRequestClose}
                  style={styles.topCircleBtn}
                  accessibilityLabel="Exit quest"
                >
                  <X size={18} color={theme.colors.ink900} strokeWidth={2} />
                </Pressable>
              </View>

              <View style={styles.statusPill}>
                <View
                  style={[
                    styles.statusDot,
                    {
                      backgroundColor: recording
                        ? autoPauseState.isPaused
                          ? theme.colors.warning
                          : theme.colors.purple500
                        : theme.colors.ink400,
                    },
                  ]}
                />
                <Text style={styles.statusText}>
                  {recording
                    ? autoPauseState.isPaused
                      ? `Auto-paused · ${formatDuration(elapsedSeconds)}`
                      : `Live · ${formatDuration(elapsedSeconds)}`
                    : gpsStatus === 'locked'
                      ? 'GPS ready'
                      : 'Ready'}
                </Text>
              </View>

              <Pressable
                onPress={() => void openCameraPicker()}
                style={styles.topCircleBtn}
                accessibilityLabel="Open camera"
              >
                <Camera size={18} color={theme.colors.ink900} strokeWidth={1.85} />
              </Pressable>
            </View>

            {/* Bottom Sheet */}
            <View style={[styles.bottomSheet, { paddingBottom: bottomSafeSheet }]}>
              <View style={styles.grabber} />

              <View style={styles.sheetHeader}>
                <View style={styles.sheetHeaderRow}>
                  <Text style={styles.eyebrow}>
                    {recording
                      ? isFreeWalk
                        ? 'ACTIVE FREE WALK'
                        : 'ACTIVE SESSION'
                      : isFreeWalk
                        ? 'FREE WALK ANYWHERE'
                        : 'SELECT QUEST & CHECKPOINT'}
                  </Text>
                  {!recording ? (
                    <Pressable
                      onPress={() => setQuestPickerOpen((v) => !v)}
                      hitSlop={6}
                    >
                      <Text style={styles.changeQuestLink}>
                        {questPickerOpen ? 'Done' : isFreeWalk ? 'Pick quest' : 'Change quest'}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
                <Text style={styles.sheetTitle}>
                  {isFreeWalk ? 'Free Walk / Hike' : (activeSpot?.name ?? 'Select checkpoint')}
                </Text>
                <Text style={styles.questSubtitle} numberOfLines={1}>
                  {isFreeWalk
                    ? gpsStatus === 'locked'
                      ? 'GPS ready · Record any route, no quest needed'
                      : gpsStatus === 'searching'
                        ? 'Finding your GPS...'
                        : 'Record any walk or hike anywhere'
                    : `${activeQuest?.title ?? 'No quest selected'} · ${
                        distanceToSpotMeters !== null
                          ? isInRange
                            ? `${distanceToSpotMeters} m away · In range`
                            : `${distanceToSpotMeters} m away · Move within ${activeSpot?.radius_meters ?? 100} m`
                          : gpsStatus === 'searching'
                            ? 'Finding your GPS...'
                            : gpsStatus === 'unavailable'
                              ? 'Allow GPS to track your position'
                              : 'Ready'
                      }`}
                </Text>
              </View>

              {/* Quest Dropdown Popup (stays inside bottom sheet, never covers map) + Locations row */}
              {!recording ? (
                <View style={styles.pickerWrap}>
                  {questPickerOpen ? (
                    <View style={styles.questPopup}>
                      <ScrollView
                        style={styles.questPopupScroll}
                        nestedScrollEnabled
                        showsVerticalScrollIndicator
                      >
                        <Pressable
                          onPress={() => {
                            setIsFreeWalk(true);
                            setQuestPickerOpen(false);
                          }}
                          style={({ pressed }) => [
                            styles.questPopupItem,
                            isFreeWalk && styles.questPopupItemActive,
                            pressed && { opacity: 0.8 },
                          ]}
                        >
                          <View style={{ flex: 1 }}>
                            <Text
                              style={[
                                styles.questPopupTitle,
                                isFreeWalk && styles.questPopupTitleActive,
                              ]}
                              numberOfLines={1}
                            >
                              Free Walk / Hike
                            </Text>
                            <Text style={styles.questPopupMeta}>
                              Record anywhere · No checkpoints required
                            </Text>
                          </View>
                          {isFreeWalk ? (
                            <Check size={16} color={theme.colors.purple500} strokeWidth={2.4} />
                          ) : null}
                        </Pressable>
                        {quests.map((q) => {
                          const active = !isFreeWalk && q.id === activeQuest?.id;
                          return (
                            <Pressable
                              key={q.id}
                              onPress={() => {
                                setIsFreeWalk(false);
                                setQuestId(q.id);
                                const nextSpot = q.spots.find((s) => !s.cleared) ?? q.spots[0];
                                if (nextSpot) setSpotId(nextSpot.id);
                                setQuestPickerOpen(false);
                              }}
                              style={({ pressed }) => [
                                styles.questPopupItem,
                                active && styles.questPopupItemActive,
                                pressed && { opacity: 0.8 },
                              ]}
                            >
                              <View style={{ flex: 1 }}>
                                <Text
                                  style={[
                                    styles.questPopupTitle,
                                    active && styles.questPopupTitleActive,
                                  ]}
                                  numberOfLines={1}
                                >
                                  {q.title}
                                </Text>
                                <Text style={styles.questPopupMeta}>
                                  {q.cleared_spots}/{q.total_spots} checkpoints
                                </Text>
                              </View>
                              {active ? (
                                <Check size={16} color={theme.colors.purple500} strokeWidth={2.4} />
                              ) : null}
                            </Pressable>
                          );
                        })}
                      </ScrollView>
                    </View>
                  ) : null}
                  {activeQuest ? (
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.pickerRow}
                    >
                      {activeQuest.spots.filter((s) => !s.cleared).map((s) => {
                        const active = s.id === activeSpot?.id;
                        return (
                          <Pressable
                            key={s.id}
                            onPress={() => setSpotId(s.id)}
                            style={[styles.spotChip, active && styles.spotChipActive]}
                          >
                            <Text style={[styles.spotChipText, active && styles.spotChipTextActive]}>
                              {s.name}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  ) : null}
                </View>
              ) : null}

              {trackingWarning ? (
                <View style={styles.warningBanner} accessibilityRole="alert">
                  <AppText variant="caption" color="primary" style={styles.warningBannerText}>
                    {trackingWarning}
                  </AppText>
                </View>
              ) : null}

              {pendingReviewTrips.length > 0 ? (
                <View style={styles.warningBanner}>
                  <AppText variant="caption" color="primary" style={styles.warningBannerText}>
                    {pendingReviewTrips.length === 1
                      ? `Offline trip "${pendingReviewTrips[0].title}" finished syncing.`
                      : `${pendingReviewTrips.length} offline trips finished syncing.`}
                  </AppText>
                  <AppButton
                    label="Review synced trip"
                    variant="secondary"
                    size="sm"
                    onPress={() => {
                      void handleOpenPendingReviewTrip();
                    }}
                  />
                </View>
              ) : null}

              {Platform.OS === 'web' && bufferedCount > 0 ? (
                <AppText variant="caption" color="secondary" style={styles.syncLabel}>
                  Unsynced web points and photos are saved locally in IndexedDB until synced.
                </AppText>
              ) : null}

              {syncSnapshot.state === 'error' && syncSnapshot.lastError ? (
                <View style={styles.syncErrorWrap}>
                  <ErrorBanner
                    message={syncStatusLabel}
                    onRetry={
                      syncSnapshot.lastErrorCode === 'insufficient_trip_points'
                        ? undefined
                        : () => {
                            if (activeLocalTripId) {
                              void syncLocalTrip(activeLocalTripId, { force: true });
                            }
                          }
                    }
                  />
                  <AppButton
                    label="Discard draft"
                    variant="secondary"
                    size="sm"
                    onPress={() => void handleDiscardDraft()}
                  />
                </View>
              ) : (
                <View style={styles.syncRow}>
                  <View
                    style={[
                      styles.syncDot,
                      {
                        backgroundColor:
                          syncSnapshot.state === 'synced'
                            ? theme.colors.success
                            : syncSnapshot.state === 'syncing'
                              ? theme.colors.accent
                              : theme.colors.warning,
                      },
                    ]}
                  />
                  <AppText variant="caption" color="secondary" style={styles.syncLabel}>
                    {syncStatusLabel}
                  </AppText>
                </View>
              )}

              <View style={styles.statGrid}>
                <View style={styles.statBox}>
                  <Text style={styles.eyebrow}>DISTANCE</Text>
                  <Text style={styles.statNum}>{distanceKm.toFixed(2)} km</Text>
                </View>
                <View style={styles.statDivider} />
                <View style={styles.statBox}>
                  <Text style={styles.eyebrow}>DURATION</Text>
                  <Text style={styles.statNum} numberOfLines={1} adjustsFontSizeToFit>
                    {formatDuration(
                      recording
                        ? Math.floor(autoPauseState.movingDurationMs / 1000)
                        : elapsedSeconds,
                    )}
                  </Text>
                </View>
                <View style={styles.statDivider} />
                <View style={styles.statBox}>
                  <Text style={styles.eyebrow}>BUFFERED</Text>
                  <Text style={styles.statNum} numberOfLines={1}>
                    {bufferedCount}
                  </Text>
                </View>
                <View style={styles.statDivider} />
                <View style={styles.statBox}>
                  <Text style={styles.eyebrow}>STOPS</Text>
                  <Text style={styles.statNum} numberOfLines={1}>
                    {activeQuest ? `${activeQuest.cleared_spots}/${activeQuest.total_spots}` : '0/0'}
                  </Text>
                </View>
              </View>

              <View style={styles.syncRow}>
                <AppText variant="caption" color="secondary" style={styles.syncLabel}>
                  Auto-pause when stationary (20s)
                </AppText>
                <Switch
                  value={autoPauseEnabled}
                  onValueChange={(next) => {
                    setAutoPauseEnabled(next);
                    if (!next) {
                      setAutoPauseState((prev) => ({ ...prev, isPaused: false, stationarySinceMs: null }));
                    }
                  }}
                  trackColor={{ false: theme.colors.ink200, true: theme.colors.purple500 }}
                  accessibilityLabel="Toggle stationary auto-pause"
                />
              </View>

              {snaps.length > 0 ? (
                <View style={styles.snapRow}>
                  {snaps.map((uri, idx) => (
                    <View key={idx} style={styles.snapItem}>
                      <Image source={{ uri }} style={styles.snapThumbSmall} />
                      <Pressable
                        onPress={() => onSetSnaps((prev) => prev.filter((_, i) => i !== idx))}
                        style={styles.removeSnapBtn}
                      >
                        <Trash2 size={11} color={theme.colors.textOnAccent} strokeWidth={2} />
                      </Pressable>
                    </View>
                  ))}
                </View>
              ) : null}

              <View style={styles.actionRow}>
                <View style={styles.morphWrap}>
                  <Animated.View
                    pointerEvents="none"
                    style={[
                      styles.morphPulse,
                      { opacity: pulseOpacity, transform: [{ scale: pulseScale }] },
                    ]}
                  />
                  <Pressable
                    onPress={() => void toggleRecording()}
                    style={({ pressed }) => [
                      styles.startBtn,
                      pressed && { transform: [{ scale: 0.97 }] },
                    ]}
                    accessibilityLabel={recording ? 'Stop and log' : 'Start recording'}
                  >
                    <View style={[styles.startGlyph, recording && styles.stopGlyph]} />
                    <Text style={styles.startLabel}>
                      {recording ? 'Stop recording' : 'Start recording'}
                    </Text>
                  </Pressable>
                </View>

                <Pressable
                  onPress={() => {
                    // Do NOT stop recording on "Log" — only "Stop recording" or final checkpoint stops it!
                    setSaveError(null);
                    setStep('details');
                  }}
                  style={({ pressed }) => [styles.logQuickBtn, pressed && { opacity: 0.72 }]}
                >
                  <MapPin size={17} color={theme.colors.ink900} strokeWidth={1.85} />
                  <Text style={styles.logQuickText}>Log</Text>
                </Pressable>
              </View>

              {!recording && activeLocalTripId ? (
                <AppButton
                  label="Finish & sync trip"
                  variant="secondary"
                  loading={finishingTrip}
                  onPress={() => void handleFinishTrip()}
                  fullWidth
                />
              ) : null}
            </View>
          </>
        ) : null}

        {step === 'camera' ? (
          <View style={styles.cameraRoot}>
            {Platform.OS === 'web' ? (
              <WebLiveCamera
                onCapture={(dataUrl) => {
                  onSetSnaps((prev) => [...prev, dataUrl].slice(0, MAX_SNAPS));
                  showToast({ kind: 'success', title: 'Photo captured', description: 'Will be saved to your gallery.' });
                  setStep('details');
                }}
                onFallbackUpload={triggerWebFileFallback}
              />
            ) : permission?.granted ? (
              <>
                <CameraView ref={cameraRef} style={StyleSheet.absoluteFill} facing="back" />
                <View style={styles.shutterBar}>
                  <Pressable onPress={() => void handleCapturePhoto()} style={styles.shutterBtn}>
                    <View style={styles.shutterInner} />
                  </Pressable>
                </View>
              </>
            ) : (
              <View style={styles.cameraFallback}>
                <Camera size={32} color={theme.colors.ink400} strokeWidth={1.5} />
                <Text style={styles.fallbackText}>
                  Camera permission is required to capture photos.
                </Text>
              </View>
            )}
            <View style={[styles.topOverlay, { top: topSafeOverlay }]}>
              <Pressable onPress={() => setStep('record')} style={styles.topCircleBtn}>
                <ArrowLeft size={18} color={theme.colors.ink900} strokeWidth={1.9} />
              </Pressable>
            </View>
          </View>
        ) : null}

        {step === 'details' ? (
          <View style={styles.detailsRoot}>
            <View style={[styles.detailsHeader, { paddingTop: Math.max(14, insets.top + 8) }]}>
              <Pressable onPress={() => setStep('record')} style={styles.topCircleBtn}>
                <ArrowLeft size={18} color={theme.colors.ink900} strokeWidth={1.9} />
              </Pressable>
              <Text style={styles.detailsTitle}>
                {isFreeWalk ? 'Save free walk' : 'Log checkpoint'}
              </Text>
              <Pressable onPress={handleRequestClose} style={styles.topCircleBtn}>
                <X size={18} color={theme.colors.ink900} strokeWidth={1.9} />
              </Pressable>
            </View>

            <ScrollView contentContainerStyle={[styles.detailsScroll, { paddingBottom: bottomSafeSheet }]}>
              <View style={styles.summaryCard}>
                <Text style={styles.eyebrow}>
                  {isFreeWalk ? 'FREE WALK / HIKE' : (activeQuest?.title ?? 'QUEST')}
                </Text>
                <Text style={styles.sheetTitle}>
                  {isFreeWalk ? 'Recorded route' : (activeSpot?.name ?? 'Checkpoint')}
                </Text>
                <View style={styles.verifyRow}>
                  {isInRange ? (
                    <Check size={14} color={theme.colors.success} strokeWidth={2.4} />
                  ) : (
                    <AlertTriangle size={14} color={theme.colors.warning} strokeWidth={2.2} />
                  )}
                  <Text
                    style={[
                      styles.verifyText,
                      !isInRange && distanceToSpotMeters !== null && styles.verifyTextWarning,
                    ]}
                  >
                    {isInRange
                      ? 'In range · ready to save'
                      : distanceToSpotMeters !== null
                        ? `${distanceToSpotMeters} m away (move closer)`
                        : 'Checking location...'}{' '}
                    · {formatDuration(elapsedSeconds)}
                  </Text>
                </View>
              </View>

              {snaps.length > 0 ? (
                <View style={styles.snapRow}>
                  {snaps.map((uri, idx) => (
                    <View key={idx} style={styles.snapItem}>
                      <Image source={{ uri }} style={styles.snapThumb} />
                      <Pressable
                        onPress={() => onSetSnaps((prev) => prev.filter((_, i) => i !== idx))}
                        style={styles.removeSnapBtn}
                      >
                        <Trash2 size={12} color={theme.colors.textOnAccent} strokeWidth={2} />
                      </Pressable>
                    </View>
                  ))}
                </View>
              ) : null}

              <Button
                label={snaps.length > 0 ? 'Add another photo' : 'Add photo (+15% pts)'}
                variant="secondary"
                icon={<Camera size={16} color={theme.colors.ink900} strokeWidth={1.85} />}
                onPress={() => void openCameraPicker()}
              />

              <InputField
                label="Field note"
                placeholder="Clear morning air at the ridge..."
                value={caption}
                onChangeText={setCaption}
                multiline
                style={{ height: 90, textAlignVertical: 'top', paddingTop: 12 }}
              />

              <View style={styles.switchRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.switchTitle}>Share to feed & 24h status</Text>
                  <Text style={styles.switchSub}>
                    Your full recorded route is shown on shared trips and cards.
                  </Text>
                </View>
                <Switch
                  value={publishToPulse}
                  onValueChange={setPublishToPulse}
                  trackColor={{ false: theme.colors.ink200, true: theme.colors.purple500 }}
                  thumbColor={theme.colors.canvas}
                />
              </View>

              {uploadState === 'uploading' || uploadState === 'processing' ? (
                <Text style={styles.verifyText}>
                  {uploadState === 'uploading'
                    ? 'Uploading photo directly to secure storage...'
                    : 'Stripping EXIF metadata & generating WebP variants...'}
                </Text>
              ) : null}

              {saveError ? <ErrorBanner message={saveError} /> : null}

              <Button
                label={
                  isFreeWalk
                    ? 'Finish & sync walk'
                    : uploadState === 'uploading'
                      ? 'Uploading photo...'
                      : uploadState === 'processing'
                        ? 'Processing photo...'
                        : 'Save checkpoint'
                }
                loading={isFreeWalk ? finishingTrip : saving}
                onPress={() => void (isFreeWalk ? handleFinishTrip() : handleSave())}
              />
            </ScrollView>
          </View>
        ) : null}

        {/* Discard short recording? Confirmation Overlay */}
        {discardShortPromptOpen ? (
          <View style={styles.promptBackdrop}>
            <View style={styles.promptCard}>
              <Text style={styles.promptTitle}>Discard short recording?</Text>
              <Text style={styles.promptBody}>
                Not enough GPS points were recorded to save this trip. Record a bit longer outdoors or discard this draft.
              </Text>
              <View style={styles.promptActions}>
                <Button
                  label="Keep recording"
                  variant="secondary"
                  onPress={() => setDiscardShortPromptOpen(false)}
                  style={{ flex: 1 }}
                />
                <Button
                  label="Discard draft"
                  variant="danger"
                  onPress={() => void handleDiscardDraft()}
                  style={{ flex: 1 }}
                />
              </View>
            </View>
          </View>
        ) : null}

        {/* Exit Quest? Confirmation Overlay (works identically on Web, iOS, Android) */}
        {exitPromptOpen ? (
          <View style={styles.promptBackdrop}>
            <View style={styles.promptCard}>
              <Text style={styles.promptTitle}>Exit Quest?</Text>
              <Text style={styles.promptBody}>
                Exiting will stop recording and clear all progress from this session.
              </Text>
              <View style={styles.promptActions}>
                <Button
                  label="No"
                  variant="secondary"
                  onPress={() => setExitPromptOpen(false)}
                  style={{ flex: 1 }}
                />
                <Button
                  label="Yes"
                  variant="danger"
                  onPress={handleConfirmExit}
                  style={{ flex: 1 }}
                />
              </View>
            </View>
          </View>
        ) : null}

        <CheckInCelebrationOverlay
          visible={celebration !== null}
          spotName={celebration?.spotName ?? ''}
          badgeName={celebration?.badgeName ?? ''}
          badgeIcon={celebration?.badgeIcon ?? 'compass'}
          pointsEarned={celebration?.pointsEarned ?? 0}
          onDone={() => {
            setCelebration(null);
            onClose();
          }}
        />

        <PostTripSheet
          visible={postTripResult !== null}
          tripResult={postTripResult?.result ?? null}
          fallbackPoints={postTripResult?.fallbackPoints}
          durationLabel={postTripResult?.durationLabel ?? '00:00:00'}
          stopsLabel={postTripResult?.stopsLabel ?? '0'}
          onClose={() => {
            const reviewId = activeReviewTripIdRef.current ?? pendingReviewEvent?.localTripId ?? null;
            activeReviewTripIdRef.current = null;
            if (reviewId) {
              void dismissPendingReview(reviewId);
            }
            setPostTripResult(null);
            onClose();
          }}
        />
    </View>
  );

  if (presentation === 'screen') {
    return content;
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={handleRequestClose}>
      {content}
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.mapLand },
  topOverlay: {
    position: 'absolute',
    top: 48,
    left: 20,
    right: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 10,
  },
  topLeftGroup: { flexDirection: 'row', gap: 8 },
  topCircleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.ink200,
    alignItems: 'center',
    justifyContent: 'center',
    ...theme.shadow.card,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.ink200,
    ...theme.shadow.card,
  },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  statusText: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.ink900,
    fontSize: 12.5,
    fontVariant: ['tabular-nums'],
  },
  bottomSheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: theme.colors.surface,
    borderTopLeftRadius: theme.radius.xxl,
    borderTopRightRadius: theme.radius.xxl,
    borderTopWidth: 1,
    borderColor: theme.colors.ink200,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 32,
    gap: 16,
    ...theme.shadow.float,
  },
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: theme.colors.ink200,
  },
  sheetHeader: { gap: 3 },
  sheetHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  changeQuestLink: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.purple500,
    fontSize: 12,
  },
  questSubtitle: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink400,
    fontSize: 12.5,
  },
  pickerWrap: { gap: 8 },
  pickerRow: { gap: 8 },
  questPopup: {
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.ink200,
    backgroundColor: theme.colors.surface,
    overflow: 'hidden',
    ...theme.shadow.card,
  },
  questPopupScroll: {
    maxHeight: 164,
  },
  questPopupItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.ink200,
  },
  questPopupItemActive: {
    backgroundColor: theme.colors.purple50,
  },
  questPopupTitle: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.ink900,
    fontSize: 13.5,
  },
  questPopupTitleActive: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.purple700,
  },
  questPopupMeta: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink400,
    fontSize: 11.5,
    marginTop: 1,
  },
  pickerChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.ink100,
    borderWidth: 1,
    borderColor: theme.colors.ink200,
  },
  pickerChipActive: {
    backgroundColor: theme.colors.purple500,
    borderColor: theme.colors.purple500,
  },
  pickerChipText: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.ink600,
    fontSize: 12.5,
  },
  pickerChipTextActive: {
    color: theme.colors.textOnAccent,
  },
  spotChip: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.ink200,
  },
  spotChipActive: {
    borderColor: theme.colors.purple500,
    backgroundColor: theme.colors.purple50,
  },
  spotChipText: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink600,
    fontSize: 12,
  },
  spotChipTextActive: {
    color: theme.colors.purple700,
    fontFamily: theme.font.sansMedium,
  },
  eyebrow: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.ink400,
    fontSize: 11,
    letterSpacing: 0.88,
    textTransform: 'uppercase',
  },
  sheetTitle: {
    fontFamily: theme.font.serif,
    color: theme.colors.ink900,
    fontSize: 24,
    fontWeight: '500',
  },
  statGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: theme.colors.ink200,
  },
  statBox: { flex: 1, gap: 4 },
  statDivider: { width: 1, height: 40, backgroundColor: theme.colors.ink200, marginHorizontal: 10 },
  statNum: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 17,
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.4,
  },
  warningBanner: {
    backgroundColor: theme.colors.warningSoft,
    borderWidth: 1,
    borderColor: theme.colors.warning,
    borderRadius: theme.radius.md,
    paddingHorizontal: theme.space.md,
    paddingVertical: theme.space.sm,
  },
  warningBannerText: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.textPrimary,
    fontSize: 12.5,
    lineHeight: 17,
  },
  syncRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.sm,
  },
  syncErrorWrap: {
    gap: theme.space.sm,
  },
  syncDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  syncLabel: {
    fontVariant: ['tabular-nums'],
  },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  morphWrap: { flex: 1, position: 'relative', justifyContent: 'center' },
  morphPulse: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 52,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.purple500,
  },
  startBtn: {
    height: 52,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.purple500,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    ...theme.shadow.glowAccent,
  },
  startGlyph: { width: 14, height: 14, borderRadius: 7, backgroundColor: theme.colors.canvas },
  stopGlyph: { width: 13, height: 13, borderRadius: 3, backgroundColor: theme.colors.canvas },
  startLabel: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.textOnAccent,
    fontSize: 15,
  },
  logQuickBtn: {
    height: 52,
    paddingHorizontal: 18,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.ink200,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  logQuickText: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 14,
  },
  cameraRoot: { flex: 1, backgroundColor: theme.colors.ink100 },
  cameraFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 12,
  },
  fallbackText: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink600,
    fontSize: 14,
    textAlign: 'center',
  },
  shutterBar: { position: 'absolute', bottom: 40, left: 0, right: 0, alignItems: 'center' },
  shutterBtn: {
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: 3,
    borderColor: theme.colors.purple500,
    backgroundColor: theme.colors.canvas,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterInner: { width: 50, height: 50, borderRadius: 25, backgroundColor: theme.colors.purple500 },
  detailsRoot: { flex: 1, backgroundColor: theme.colors.canvas },
  detailsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 52,
    paddingHorizontal: 20,
    paddingBottom: 14,
  },
  detailsTitle: {
    fontFamily: theme.font.serif,
    color: theme.colors.ink900,
    fontSize: 22,
    fontWeight: '500',
  },
  detailsScroll: { padding: 20, gap: 16, paddingBottom: 40 },
  summaryCard: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.ink200,
    padding: 16,
    gap: 6,
    ...theme.shadow.card,
  },
  verifyRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  verifyText: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.purple700,
    fontSize: 12.5,
    fontVariant: ['tabular-nums'],
  },
  verifyTextWarning: {
    color: theme.colors.warning,
  },
  snapRow: { flexDirection: 'row', gap: 10 },
  snapItem: { position: 'relative' },
  snapThumb: { width: 84, height: 84, borderRadius: 12, borderWidth: 1, borderColor: theme.colors.ink200 },
  snapThumbSmall: { width: 56, height: 56, borderRadius: 10, borderWidth: 1, borderColor: theme.colors.ink200 },
  removeSnapBtn: {
    position: 'absolute',
    top: -6,
    right: -6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: theme.colors.ink900,
    alignItems: 'center',
    justifyContent: 'center',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.ink200,
    padding: 16,
  },
  switchTitle: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 14,
  },
  switchSub: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink400,
    fontSize: 12,
  },
  errorBanner: {
    backgroundColor: theme.colors.dangerSoft,
    borderWidth: 1,
    borderColor: 'rgba(198, 54, 61, 0.3)',
    borderRadius: theme.radius.md,
    padding: 12,
  },
  errorBannerText: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.danger,
    fontSize: 13,
  },
  promptBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(20, 18, 26, 0.52)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    zIndex: 50,
  },
  promptCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.xl,
    borderWidth: 1,
    borderColor: theme.colors.ink200,
    padding: 22,
    gap: 12,
    ...theme.shadow.float,
  },
  promptTitle: {
    fontFamily: theme.font.serif,
    color: theme.colors.ink900,
    fontSize: 22,
    fontWeight: '500',
  },
  promptBody: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink600,
    fontSize: 14,
    lineHeight: 20,
  },
  promptActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
});
