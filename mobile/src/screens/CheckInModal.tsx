import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import {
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
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import Svg, { Circle, Path } from 'react-native-svg';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  Eye,
  MapPin,
  Pause,
  Play,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react-native';
import { useApp } from '@/context/AppContext';
import { useToast } from '@/components/ui/ToastProvider';
import { Button, InputField } from '@/components/ui/Primitives';
import { CheckInCelebrationOverlay } from '@/components/ui/StravaMotion';
import { theme } from '@/theme/tokens';

const MAX_SNAPS = 3;
const DEMO_SNAPS: readonly string[] = [''];

interface RoutePoint {
  lat: number;
  lng: number;
}

function haversineKm(a: RoutePoint, b: RoutePoint): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLng / 2);
  const q = s1 * s1 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * s2 * s2;
  return R * 2 * Math.atan2(Math.sqrt(q), Math.sqrt(Math.max(0, 1 - q)));
}

function formatDuration(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
}

function LivePathCanvas({ points }: { points: RoutePoint[] }): React.ReactElement {
  const pathData = useMemo(() => {
    if (points.length < 2) return null;
    const lats = points.map((p) => p.lat);
    const lngs = points.map((p) => p.lng);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const spanLat = Math.max(0.0005, maxLat - minLat);
    const spanLng = Math.max(0.0005, maxLng - minLng);

    const coords = points.map((p) => ({
      x: 24 + ((p.lng - minLng) / spanLng) * 252,
      y: 112 - ((p.lat - minLat) / spanLat) * 84,
    }));
    const d = coords.map((c, idx) => `${idx === 0 ? 'M' : 'L'}${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
    return { d, start: coords[0], end: coords[coords.length - 1] };
  }, [points]);

  return (
    <View style={styles.liveMapCard}>
      <Svg width="100%" height={136} viewBox="0 0 300 136" preserveAspectRatio="xMidYMid meet">
        <Path
          d="M16 34 H284 M16 68 H284 M16 102 H284"
          stroke="rgba(255,255,255,0.05)"
          strokeWidth={1}
          strokeDasharray="3,4"
        />
        {pathData ? (
          <>
            <Path
              d={pathData.d}
              fill="none"
              stroke="rgba(243,74,13,0.22)"
              strokeWidth={6}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <Path
              d={pathData.d}
              fill="none"
              stroke={theme.colors.accent}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <Circle cx={pathData.start.x} cy={pathData.start.y} r={4} fill="#0A0A0A" stroke="#888888" strokeWidth={1.5} />
            <Circle cx={pathData.end.x} cy={pathData.end.y} r={7} fill={theme.colors.accent} opacity={0.25} />
            <Circle cx={pathData.end.x} cy={pathData.end.y} r={3.5} fill={theme.colors.accent} />
          </>
        ) : null}
      </Svg>
      {!pathData ? (
        <View style={styles.mapEmptyOverlay} pointerEvents="none">
          <MapPin size={18} color={theme.colors.textMuted} strokeWidth={1.6} />
          <Text style={styles.mapEmptyText}>Tap Start Recording to trace your quest path</Text>
        </View>
      ) : null}
    </View>
  );
}

export function CheckInModal({
  visible,
  initialQuestId,
  initialSpotId,
  onRecordingChange,
  onClose,
}: {
  visible: boolean;
  initialQuestId: string | null;
  initialSpotId: string | null;
  onRecordingChange?: (recording: boolean) => void;
  onClose: () => void;
}): React.ReactElement {
  const { quests, checkInSpot } = useApp();
  const { showToast } = useToast();
  const cameraRef = useRef<CameraView | null>(null);
  const [permission, requestPermission] = useCameraPermissions();

  const [step, setStep] = useState<'record' | 'camera' | 'details'>('record');
  const [facing, setFacing] = useState<'back' | 'front'>('back');
  const [snaps, setSnaps] = useState<string[]>([]);
  const [capturing, setCapturing] = useState(false);

  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [routePoints, setRoutePoints] = useState<RoutePoint[]>([]);
  const watchRef = useRef<Location.LocationSubscription | null>(null);
  const wasVisibleRef = useRef(false);
  const questsRef = useRef(quests);
  const recordingRef = useRef(isRecording);
  questsRef.current = quests;
  recordingRef.current = isRecording;

  const [selectedQuestId, setSelectedQuestId] = useState<string>(quests[0]?.id ?? '');
  const [selectedSpotId, setSelectedSpotId] = useState<string>(quests[0]?.spots[0]?.id ?? '');
  const [caption, setCaption] = useState('');
  const [publishToPulse, setPublishToPulse] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [celebration, setCelebration] = useState<{
    spotName: string;
    badgeName: string;
    badgeIcon: string;
    pointsEarned: number;
  } | null>(null);

  useEffect(() => {
    onRecordingChange?.(isRecording);
  }, [isRecording, onRecordingChange]);

  useEffect(() => {
    if (!visible) {
      wasVisibleRef.current = false;
      return;
    }
    if (wasVisibleRef.current) return;
    wasVisibleRef.current = true;
    if (recordingRef.current) return;

    setStep('record');
    setSnaps([]);
    setCaption('');
    setElapsedSec(0);
    setRoutePoints([]);
    setCelebration(null);

    const currentQuests = questsRef.current;
    const targetQuest =
      (initialQuestId && currentQuests.find((q) => q.id === initialQuestId)) ||
      currentQuests.find((q) => q.spots.some((s) => !s.cleared)) ||
      currentQuests[0];
    if (targetQuest) {
      setSelectedQuestId(targetQuest.id);
      const targetSpot =
        (initialSpotId && targetQuest.spots.find((s) => s.id === initialSpotId)) ||
        targetQuest.spots.find((s) => !s.cleared) ||
        targetQuest.spots[0];
      if (targetSpot) setSelectedSpotId(targetSpot.id);
    }
  }, [initialQuestId, initialSpotId, visible]);

  // Live timer + GPS path tracking while recording
  useEffect(() => {
    if (!isRecording) {
      if (watchRef.current) {
        watchRef.current.remove();
        watchRef.current = null;
      }
      return;
    }

    const tick = setInterval(() => {
      setElapsedSec((s) => s + 1);
      if (Platform.OS === 'web' || __DEV__) {
        setRoutePoints((prev) => {
          const last = prev[prev.length - 1] ?? { lat: 12.9716, lng: 77.5946 };
          const stepIdx = prev.length;
          return [
            ...prev,
            {
              lat: last.lat + 0.00035 + Math.sin(stepIdx * 0.7) * 0.00018,
              lng: last.lng + 0.00042 + Math.cos(stepIdx * 0.5) * 0.00015,
            },
          ];
        });
      }
    }, 1000);

    if (Platform.OS !== 'web') {
      void (async () => {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted') return;
        watchRef.current = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.Balanced, distanceInterval: 5 },
          (loc) => {
            setRoutePoints((prev) => [
              ...prev,
              { lat: loc.coords.latitude, lng: loc.coords.longitude },
            ]);
          },
        );
      })();
    }

    return () => {
      clearInterval(tick);
      if (watchRef.current) {
        watchRef.current.remove();
        watchRef.current = null;
      }
    };
  }, [isRecording]);

  const distanceKm = useMemo(() => {
    let total = 0;
    for (let i = 1; i < routePoints.length; i += 1) {
      total += haversineKm(routePoints[i - 1], routePoints[i]);
    }
    return total;
  }, [routePoints]);

  const activeQuest = quests.find((q) => q.id === selectedQuestId) ?? quests[0];
  const activeSpot = activeQuest?.spots.find((s) => s.id === selectedSpotId) ?? activeQuest?.spots[0];
  const bonusPts = snaps.length > 0 && activeSpot ? Math.round(activeSpot.points * 0.15) : 0;
  const canUseLiveCamera = Platform.OS !== 'web' && permission?.granted;
  const allowDemoSnap = Platform.OS === 'web' || __DEV__;

  const toggleRecording = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    setIsRecording((prev) => !prev);
  };

  const captureSnap = async () => {
    if (snaps.length >= MAX_SNAPS || capturing) return;
    setCapturing(true);
    try {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      if (canUseLiveCamera && cameraRef.current) {
        const photo = await cameraRef.current.takePictureAsync({ quality: 0.65, base64: true });
        if (!photo?.base64 && !photo?.uri) {
          showToast({ kind: 'error', title: 'Could not capture photo' });
          return;
        }
        const uri = photo.base64 ? `data:image/jpeg;base64,${photo.base64}` : photo.uri;
        setSnaps((prev) => [...prev, uri]);
      } else if (allowDemoSnap) {
        setSnaps((prev) => [...prev, DEMO_SNAPS[prev.length % DEMO_SNAPS.length]]);
      } else {
        showToast({ kind: 'warning', title: 'Camera permission required' });
      }
    } catch {
      showToast({ kind: 'error', title: 'Camera capture failed' });
    } finally {
      setCapturing(false);
    }
  };

  const removeSnap = (index: number) => {
    setSnaps((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleSave = async () => {
    if (!activeQuest || !activeSpot) return;
    setSubmitting(true);
    try {
      let coords: { lat: number; lng: number; accuracyMeters: number; isMockLocation: boolean } | undefined;
      if (Platform.OS !== 'web') {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted') {
          if (!__DEV__) {
            showToast({ kind: 'error', title: 'Location permission required to verify arrival' });
            return;
          }
        } else {
          const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
          coords = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracyMeters: pos.coords.accuracy ?? 20,
            isMockLocation: Boolean(pos.mocked),
          };
        }
      }
      const routeNote =
        elapsedSec > 0
          ? `Recorded ${distanceKm.toFixed(2)} km in ${formatDuration(elapsedSec)}`
          : '';
      const combinedCaption = [caption.trim(), routeNote].filter(Boolean).join(' · ');

      const outcome = await checkInSpot({
        questId: activeQuest.id,
        spotId: activeSpot.id,
        caption: combinedCaption,
        snapDataUrls: snaps,
        publishToPulse,
        coords,
      });
      setIsRecording(false);
      if (outcome === 'queued') {
        onClose();
        return;
      }
      setCelebration({
        spotName: activeSpot.name,
        badgeName: activeSpot.badge.name,
        badgeIcon: activeSpot.badge.icon,
        pointsEarned: activeSpot.points + bonusPts,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Please try again.';
      showToast({ kind: 'error', title: 'Could not save check-in', description: msg });
    } finally {
      setSubmitting(false);
    }
  };

  if (!activeQuest || !activeSpot) return <></>;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <StatusBar style={step === 'camera' || celebration !== null ? 'light' : 'dark'} />
      {step === 'record' ? (
        <View style={styles.recordRoot}>
          <View style={styles.topBar}>
            <Pressable onPress={onClose} hitSlop={10}>
              <X size={20} color={theme.colors.textPrimary} strokeWidth={2} />
            </Pressable>
            <View style={styles.liveStatusPill}>
              <View style={[styles.liveDot, isRecording && styles.liveDotOn]} />
              <Text style={styles.liveStatusText}>
                {isRecording ? 'Recording Path' : 'Quest Recorder'}
              </Text>
            </View>
            <View style={{ width: 20 }} />
          </View>

          <ScrollView contentContainerStyle={styles.recordScroll}>
            {/* Live GPS Route Canvas */}
            <LivePathCanvas points={routePoints} />

            {/* Live Metrics Row */}
            <View style={styles.metricsRow}>
              <View style={styles.metricBox}>
                <Text style={styles.metricLbl}>TIME</Text>
                <Text style={styles.metricVal}>{formatDuration(elapsedSec)}</Text>
              </View>
              <View style={styles.metricDivider} />
              <View style={styles.metricBox}>
                <Text style={styles.metricLbl}>DISTANCE</Text>
                <Text style={styles.metricVal}>{distanceKm.toFixed(2)} km</Text>
              </View>
              <View style={styles.metricDivider} />
              <View style={styles.metricBox}>
                <Text style={styles.metricLbl}>PTS</Text>
                <Text style={styles.metricVal}>{routePoints.length}</Text>
              </View>
            </View>

            {/* Target Quest & Spot */}
            <View style={styles.targetCard}>
              <Text style={styles.targetEyebrow}>TARGET QUEST SPOT</Text>
              <Text style={styles.targetTitle}>{activeSpot.name}</Text>
              <Text style={styles.targetSub}>
                {activeQuest.title} · {activeQuest.difficulty} · +{activeSpot.points} pts
              </Text>
            </View>

            {/* Primary Recorder Controls */}
            <View style={styles.recordControls}>
              <Button
                label={isRecording ? 'Pause Recording' : elapsedSec > 0 ? 'Resume Recording' : 'Start Recording'}
                variant={isRecording ? 'secondary' : 'accent'}
                icon={
                  isRecording ? (
                    <Pause size={16} color={theme.colors.textPrimary} strokeWidth={2} />
                  ) : (
                    <Play size={16} color={theme.colors.textOnAccent} strokeWidth={2} />
                  )
                }
                onPress={toggleRecording}
              />

              <Button
                label={
                  snaps.length > 0
                    ? `Photos attached (${snaps.length}/3) · Edit`
                    : 'Add Optional Photo (+15% pts)'
                }
                variant="outlineAccent"
                icon={<Camera size={16} color={theme.colors.accent} strokeWidth={1.8} />}
                onPress={() => setStep('camera')}
              />

              <Button
                label="Verify Location & Complete"
                variant="secondary"
                icon={<Check size={16} color={theme.colors.textPrimary} strokeWidth={2} />}
                onPress={() => setStep('details')}
              />
            </View>

            <Text style={styles.hintFooter}>
              Location verification is required to unlock your badge. Photo capture is optional.
            </Text>
          </ScrollView>
        </View>
      ) : null}

      {step === 'camera' ? (
        <View style={styles.cameraRoot}>
          {canUseLiveCamera ? (
            <CameraView ref={cameraRef} style={StyleSheet.absoluteFill} facing={facing} />
          ) : (
            <View style={styles.fallbackFeed}>
              <Camera size={36} color="rgba(255,255,255,0.45)" strokeWidth={1.5} />
              <Text style={styles.fallbackTitle}>
                {Platform.OS === 'web' ? 'Optional Photo Capture' : 'Camera Access Needed'}
              </Text>
              <Text style={styles.fallbackSub}>
                {Platform.OS === 'web'
                  ? 'Tap Capture to attach a test snap, or tap Skip to complete with location only.'
                  : 'Allow camera access to attach live trail snaps.'}
              </Text>
              {Platform.OS !== 'web' && !permission?.granted ? (
                <Pressable onPress={() => void requestPermission()} style={styles.permBtn}>
                  <Text style={styles.permBtnText}>Enable Camera</Text>
                </Pressable>
              ) : null}
            </View>
          )}

          <View style={styles.camTopBar}>
            <Pressable onPress={() => setStep('record')} style={styles.camIconBtn} hitSlop={8}>
              <ArrowLeft size={19} color="#FFFFFF" strokeWidth={2} />
            </Pressable>
            <View style={styles.countPill}>
              <Text style={styles.countPillText}>
                {snaps.length} / {MAX_SNAPS} optional
              </Text>
            </View>
            <Pressable
              onPress={() => setFacing((f) => (f === 'back' ? 'front' : 'back'))}
              style={styles.camIconBtn}
              hitSlop={8}
            >
              <RefreshCw size={17} color="#FFFFFF" strokeWidth={2} />
            </Pressable>
          </View>

          <View style={styles.camBottom}>
            {snaps.length > 0 ? (
              <View style={styles.thumbStrip}>
                {snaps.map((uri, idx) => (
                  <View key={`${idx}_${uri.length}`} style={styles.thumbWrap}>
                    {uri.length > 20 ? (
                      <Image source={{ uri }} style={styles.thumbImg} />
                    ) : (
                      <View style={[styles.thumbImg, { alignItems: 'center', justifyContent: 'center' }]}>
                        <Camera size={16} color="#888888" />
                      </View>
                    )}
                    <Pressable onPress={() => removeSnap(idx)} style={styles.thumbRemove} hitSlop={6}>
                      <Trash2 size={10} color="#FFFFFF" strokeWidth={2} />
                    </Pressable>
                  </View>
                ))}
              </View>
            ) : (
              <Text style={styles.hintText}>Photos are optional — +15% bonus points if added</Text>
            )}

            <View style={styles.captureRow}>
              <Pressable onPress={() => setStep('details')} style={styles.skipPill}>
                <Text style={styles.skipPillText}>Skip</Text>
              </Pressable>

              <Pressable
                onPress={() => void captureSnap()}
                disabled={snaps.length >= MAX_SNAPS || capturing}
                style={({ pressed }) => [
                  styles.capturePill,
                  snaps.length >= MAX_SNAPS && styles.capturePillDone,
                  pressed && { opacity: 0.85, transform: [{ scale: 0.97 }] },
                ]}
              >
                <View style={styles.captureDot} />
                <Text style={styles.capturePillText}>
                  {snaps.length >= MAX_SNAPS ? 'Max 3' : 'Capture'}
                </Text>
              </Pressable>

              <Pressable onPress={() => setStep('details')} style={styles.nextPill}>
                <Text style={styles.nextPillText}>Done</Text>
                <ArrowRight size={14} color={theme.colors.textOnAccent} strokeWidth={2} />
              </Pressable>
            </View>
          </View>
        </View>
      ) : null}

      {step === 'details' ? (
        <View style={styles.detailsRoot}>
          <View style={styles.topBar}>
            <Pressable onPress={() => setStep('record')} hitSlop={10}>
              <ArrowLeft size={20} color={theme.colors.textPrimary} strokeWidth={2} />
            </Pressable>
            <Text style={styles.topTitle}>Save Activity</Text>
            <Text style={styles.snapCount}>{snaps.length}/3</Text>
          </View>

          <ScrollView style={styles.detailsScroll} contentContainerStyle={styles.scroll}>
            {elapsedSec > 0 ? (
              <View style={styles.summaryStrip}>
                <Text style={styles.summaryText}>
                  Path recorded: {distanceKm.toFixed(2)} km · {formatDuration(elapsedSec)} · {routePoints.length} pts
                </Text>
              </View>
            ) : null}

            <Text style={styles.sectionTitle}>Select Quest</Text>
            <View style={styles.selectList}>
              {quests.map((q) => {
                const selected = q.id === activeQuest.id;
                return (
                  <Pressable
                    key={q.id}
                    onPress={() => {
                      setSelectedQuestId(q.id);
                      const nextSpot = q.spots.find((s) => !s.cleared) ?? q.spots[0];
                      if (nextSpot) setSelectedSpotId(nextSpot.id);
                    }}
                    style={[styles.selectRow, selected && styles.selectRowActive]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.selectTitle}>{q.title}</Text>
                      <Text style={styles.selectSub}>
                        {q.region} · {q.difficulty} · {q.badge.name}
                      </Text>
                    </View>
                    {selected ? <Check size={16} color={theme.colors.accent} strokeWidth={2.2} /> : null}
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.sectionTitle}>Select Spot</Text>
            <View style={styles.selectList}>
              {activeQuest.spots.map((s) => {
                const selected = s.id === activeSpot.id;
                return (
                  <Pressable
                    key={s.id}
                    onPress={() => setSelectedSpotId(s.id)}
                    style={[styles.selectRow, selected && styles.selectRowActive]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.selectTitle}>{s.name}</Text>
                      <Text style={styles.selectSub}>
                        +{s.points} pts · {s.recommended_hours}
                      </Text>
                    </View>
                    {selected ? <Check size={16} color={theme.colors.accent} strokeWidth={2.2} /> : null}
                  </Pressable>
                );
              })}
            </View>

            <InputField
              label="Notes (optional)"
              placeholder="Share a quick note about this spot"
              value={caption}
              onChangeText={setCaption}
              multiline
              style={{ height: 70, textAlignVertical: 'top', paddingTop: 10 }}
            />

            <View style={styles.visBox}>
              <Eye size={17} color={theme.colors.textSecondary} strokeWidth={1.7} />
              <View style={{ flex: 1 }}>
                <Text style={styles.visLabel}>Share to Home feed & 24h status</Text>
                <Text style={styles.visSub}>Exact GPS and timestamps remain hidden</Text>
              </View>
              <Switch
                value={publishToPulse}
                onValueChange={setPublishToPulse}
                trackColor={{ false: '#262626', true: '#FFFFFF' }}
              />
            </View>

          </ScrollView>
          <View style={styles.detailsFooter}>
            <Button
              label={`Save Activity · +${activeSpot.points + bonusPts} pts`}
              variant="accent"
              onPress={() => void handleSave()}
              loading={submitting}
              style={styles.saveActivityButton}
            />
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
    </Modal>
  );
}

const styles = StyleSheet.create({
  recordRoot: { flex: 1, backgroundColor: theme.colors.canvas },
  recordScroll: { padding: 14, gap: 14, paddingBottom: 40 },
  liveStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
  },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: theme.colors.textMuted },
  liveDotOn: { backgroundColor: theme.colors.accent },
  liveStatusText: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 12,
    fontWeight: '500',
  },
  liveMapCard: {
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surface,
    overflow: 'hidden',
    height: 136,
    justifyContent: 'center',
  },
  mapEmptyOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  mapEmptyText: {
    fontFamily: theme.font.family,
    color: theme.colors.textMuted,
    fontSize: 12,
  },
  metricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
    paddingVertical: 12,
  },
  metricBox: { flex: 1, alignItems: 'center', gap: 2 },
  metricDivider: { width: 1, height: 24, backgroundColor: theme.colors.glassBorderSubtle },
  metricLbl: { fontFamily: theme.font.family, color: theme.colors.textMuted, fontSize: 9.5, letterSpacing: 0.4 },
  metricVal: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 16,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  targetCard: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
    padding: 13,
    gap: 3,
  },
  targetEyebrow: { fontFamily: theme.font.family, color: theme.colors.textMuted, fontSize: 9.5, letterSpacing: 0.5 },
  targetTitle: { fontFamily: theme.font.family, color: theme.colors.textPrimary, fontSize: 15, fontWeight: '500' },
  targetSub: { fontFamily: theme.font.family, color: theme.colors.textSecondary, fontSize: 12 },
  recordControls: { gap: 9 },
  hintFooter: {
    fontFamily: theme.font.family,
    color: theme.colors.textMuted,
    fontSize: 11,
    textAlign: 'center',
    lineHeight: 16,
  },
  cameraRoot: { flex: 1, backgroundColor: '#000000', justifyContent: 'space-between' },
  fallbackFeed: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#0A0A0A',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    gap: 8,
  },
  fallbackTitle: { fontFamily: theme.font.family, color: '#FFFFFF', fontSize: 16, fontWeight: '500' },
  fallbackSub: {
    fontFamily: theme.font.family,
    color: 'rgba(255,255,255,0.6)',
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
  },
  permBtn: {
    marginTop: 8,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.accent,
  },
  permBtnText: { color: theme.colors.textOnAccent, fontSize: 13, fontWeight: '500' },
  camTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 46,
  },
  camIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  countPill: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: theme.radius.pill,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  countPillText: { color: '#FFFFFF', fontSize: 12, fontWeight: '500' },
  camBottom: { paddingHorizontal: 14, paddingBottom: 32, paddingTop: 14, gap: 14, backgroundColor: 'rgba(0,0,0,0.4)' },
  hintText: { color: 'rgba(255,255,255,0.72)', fontSize: 12, textAlign: 'center' },
  thumbStrip: { flexDirection: 'row', justifyContent: 'center', gap: 10 },
  thumbWrap: {
    width: 52,
    height: 52,
    borderRadius: 8,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#FFFFFF',
    backgroundColor: '#1A1A1A',
  },
  thumbImg: { width: '100%', height: '100%' },
  thumbRemove: {
    position: 'absolute',
    top: 2,
    right: 2,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: 'rgba(0,0,0,0.75)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  captureRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  skipPill: { paddingHorizontal: 12, height: 38, justifyContent: 'center' },
  skipPillText: { color: '#A1A1A1', fontSize: 13, fontWeight: '500' },
  capturePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    height: 46,
    paddingHorizontal: 22,
    borderRadius: theme.radius.pill,
    backgroundColor: '#FFFFFF',
  },
  capturePillDone: { opacity: 0.55 },
  captureDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#000000' },
  capturePillText: { color: '#000000', fontSize: 14, fontWeight: '500' },
  nextPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 36,
    paddingHorizontal: 13,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.accent,
  },
  nextPillText: { color: theme.colors.textOnAccent, fontSize: 12, fontWeight: '500' },
  detailsRoot: { flex: 1, backgroundColor: theme.colors.canvas },
  detailsScroll: { flex: 1 },
  detailsFooter: { paddingHorizontal: 14, paddingTop: 10, paddingBottom: 20, backgroundColor: theme.colors.canvas, borderTopWidth: 1, borderTopColor: theme.colors.glassBorder },
  saveActivityButton: { height: 54 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 46,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.glassBorderSubtle,
  },
  topTitle: { fontFamily: theme.font.family, color: theme.colors.textPrimary, fontSize: 15, fontWeight: '500' },
  snapCount: { color: theme.colors.textSecondary, fontSize: 12, fontVariant: ['tabular-nums'] },
  scroll: { padding: 14, gap: 12, paddingBottom: 36 },
  summaryStrip: {
    padding: 10,
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
  },
  summaryText: { fontFamily: theme.font.family, color: theme.colors.textPrimary, fontSize: 12, textAlign: 'center' },
  sectionTitle: { fontFamily: theme.font.family, color: theme.colors.textSecondary, fontSize: 12, fontWeight: '500', marginTop: 2 },
  selectList: { gap: 7 },
  selectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
    backgroundColor: theme.colors.surface,
  },
  selectRowActive: { borderColor: theme.colors.accentBorder, backgroundColor: theme.colors.surfaceMuted },
  selectTitle: { fontFamily: theme.font.family, color: theme.colors.textPrimary, fontSize: 13, fontWeight: '500' },
  selectSub: { fontFamily: theme.font.family, color: theme.colors.textMuted, fontSize: 11, marginTop: 1 },
  visBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
    backgroundColor: theme.colors.surface,
  },
  visLabel: { fontFamily: theme.font.family, color: theme.colors.textPrimary, fontSize: 13, fontWeight: '500' },
  visSub: { fontFamily: theme.font.family, color: theme.colors.textMuted, fontSize: 11 },
});
