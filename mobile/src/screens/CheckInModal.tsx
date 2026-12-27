import React, { useEffect, useRef, useState } from 'react';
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
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  Eye,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react-native';
import { useApp } from '@/context/AppContext';
import { Button, InputField } from '@/components/ui/Primitives';
import { theme } from '@/theme/tokens';

const MAX_SNAPS = 3;

// Tiny demo SVG/PNG swatches so web preview or permission-less devices can still capture 1–3 distinct snaps.
const DEMO_SNAPS = [
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mN89p+hHgAGjgKAh+y7YQAAAABJRU5ErkJggg==',
];

export function CheckInModal({
  visible,
  initialQuestId,
  initialSpotId,
  onClose,
}: {
  visible: boolean;
  initialQuestId: string | null;
  initialSpotId: string | null;
  onClose: () => void;
}): React.ReactElement {
  const { quests, checkInSpot } = useApp();
  const cameraRef = useRef<CameraView | null>(null);
  const [permission, requestPermission] = useCameraPermissions();

  const [step, setStep] = useState<'camera' | 'details'>('camera');
  const [facing, setFacing] = useState<'back' | 'front'>('back');
  const [snaps, setSnaps] = useState<string[]>([]);
  const [capturing, setCapturing] = useState(false);

  const [selectedQuestId, setSelectedQuestId] = useState<string>(quests[0]?.id ?? '');
  const [selectedSpotId, setSelectedSpotId] = useState<string>(quests[0]?.spots[0]?.id ?? '');
  const [caption, setCaption] = useState('');
  const [publishToPulse, setPublishToPulse] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setStep('camera');
    setSnaps([]);
    setCaption('');
    const targetQuest =
      (initialQuestId && quests.find((q) => q.id === initialQuestId)) ||
      quests.find((q) => q.spots.some((s) => !s.cleared)) ||
      quests[0];
    if (targetQuest) {
      setSelectedQuestId(targetQuest.id);
      const targetSpot =
        (initialSpotId && targetQuest.spots.find((s) => s.id === initialSpotId)) ||
        targetQuest.spots.find((s) => !s.cleared) ||
        targetQuest.spots[0];
      if (targetSpot) setSelectedSpotId(targetSpot.id);
    }
  }, [initialQuestId, initialSpotId, quests, visible]);

  const activeQuest = quests.find((q) => q.id === selectedQuestId) ?? quests[0];
  const activeSpot = activeQuest?.spots.find((s) => s.id === selectedSpotId) ?? activeQuest?.spots[0];
  const bonusPts = snaps.length > 0 && activeSpot ? Math.round(activeSpot.points * 0.15) : 0;

  const canUseLiveCamera = Platform.OS !== 'web' && permission?.granted;

  const captureSnap = async () => {
    if (snaps.length >= MAX_SNAPS || capturing) return;
    setCapturing(true);
    try {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      if (canUseLiveCamera && cameraRef.current) {
        const photo = await cameraRef.current.takePictureAsync({
          quality: 0.65,
          base64: true,
        });
        const uri = photo?.base64
          ? `data:image/jpeg;base64,${photo.base64}`
          : photo?.uri ?? DEMO_SNAPS[snaps.length % DEMO_SNAPS.length];
        setSnaps((prev) => [...prev, uri]);
      } else {
        setSnaps((prev) => [...prev, DEMO_SNAPS[prev.length % DEMO_SNAPS.length]]);
      }
    } catch {
      setSnaps((prev) => [...prev, DEMO_SNAPS[prev.length % DEMO_SNAPS.length]]);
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
      await checkInSpot({
        questId: activeQuest.id,
        spotId: activeSpot.id,
        caption,
        snapDataUrls: snaps,
        publishToPulse,
      });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  if (!activeQuest || !activeSpot) return <></>;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      {step === 'camera' ? (
        <View style={styles.cameraRoot}>
          {canUseLiveCamera ? (
            <CameraView ref={cameraRef} style={StyleSheet.absoluteFill} facing={facing} />
          ) : (
            <View style={styles.fallbackFeed}>
              <Camera size={40} color="rgba(255,255,255,0.45)" strokeWidth={1.5} />
              <Text style={styles.fallbackTitle}>
                {Platform.OS === 'web' ? 'Web Camera Preview' : 'Camera Access Needed'}
              </Text>
              <Text style={styles.fallbackSub}>
                {Platform.OS === 'web'
                  ? 'Tap Capture below to snap 1–3 test photos and attach them to a quest.'
                  : 'Allow camera access to capture live trail snaps, or tap Capture to test.'}
              </Text>
              {Platform.OS !== 'web' && !permission?.granted ? (
                <Pressable onPress={() => void requestPermission()} style={styles.permBtn}>
                  <Text style={styles.permBtnText}>Enable Camera</Text>
                </Pressable>
              ) : null}
            </View>
          )}

          {/* Top overlay bar */}
          <View style={styles.camTopBar}>
            <Pressable onPress={onClose} style={styles.camIconBtn} hitSlop={8}>
              <X size={20} color="#FFFFFF" strokeWidth={2.2} />
            </Pressable>
            <View style={styles.countPill}>
              <Text style={styles.countPillText}>
                {snaps.length} / {MAX_SNAPS} snaps
              </Text>
            </View>
            <Pressable
              onPress={() => setFacing((f) => (f === 'back' ? 'front' : 'back'))}
              style={styles.camIconBtn}
              hitSlop={8}
            >
              <RefreshCw size={18} color="#FFFFFF" strokeWidth={2} />
            </Pressable>
          </View>

          {/* Bottom capture controls */}
          <View style={styles.camBottom}>
            {snaps.length > 0 ? (
              <View style={styles.thumbStrip}>
                {snaps.map((uri, idx) => (
                  <View key={`${idx}_${uri.length}`} style={styles.thumbWrap}>
                    <Image source={{ uri }} style={styles.thumbImg} />
                    <Pressable onPress={() => removeSnap(idx)} style={styles.thumbRemove} hitSlop={6}>
                      <Trash2 size={11} color="#FFFFFF" strokeWidth={2} />
                    </Pressable>
                  </View>
                ))}
              </View>
            ) : (
              <Text style={styles.hintText}>Take 1 to 3 photos for your quest check-in</Text>
            )}

            <View style={styles.captureRow}>
              <View style={{ width: 88 }} />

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

              <View style={{ width: 88, alignItems: 'flex-end' }}>
                {snaps.length > 0 ? (
                  <Pressable onPress={() => setStep('details')} style={styles.nextPill}>
                    <Text style={styles.nextPillText}>Next</Text>
                    <ArrowRight size={15} color="#FFFFFF" strokeWidth={2.2} />
                  </Pressable>
                ) : null}
              </View>
            </View>
          </View>
        </View>
      ) : (
        <View style={styles.detailsRoot}>
          <View style={styles.topBar}>
            <Pressable onPress={() => setStep('camera')} hitSlop={10}>
              <ArrowLeft size={22} color={theme.colors.textPrimary} strokeWidth={2} />
            </Pressable>
            <Text style={styles.topTitle}>Save Check-In</Text>
            <Text style={styles.snapCount}>{snaps.length}/3</Text>
          </View>

          <ScrollView contentContainerStyle={styles.scroll}>
            {/* Captured snaps strip */}
            <View style={styles.savedStrip}>
              {snaps.map((uri, idx) => (
                <View key={`${idx}_${uri.length}`} style={styles.detailThumbWrap}>
                  <Image source={{ uri }} style={styles.detailThumb} />
                  <Pressable onPress={() => removeSnap(idx)} style={styles.detailRemove}>
                    <X size={12} color="#FFFFFF" strokeWidth={2.5} />
                  </Pressable>
                </View>
              ))}
              {snaps.length < MAX_SNAPS ? (
                <Pressable onPress={() => setStep('camera')} style={styles.addMoreBox}>
                  <Camera size={20} color={theme.colors.accent} strokeWidth={1.75} />
                  <Text style={styles.addMoreText}>Add</Text>
                </Pressable>
              ) : null}
            </View>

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
                        {q.region} · {q.badge.name}
                      </Text>
                    </View>
                    {selected ? <Check size={18} color={theme.colors.accent} strokeWidth={2.5} /> : null}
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
                    {selected ? <Check size={18} color={theme.colors.accent} strokeWidth={2.5} /> : null}
                  </Pressable>
                );
              })}
            </View>

            <InputField
              label="Private notes"
              placeholder="Add trail notes for this check-in"
              value={caption}
              onChangeText={setCaption}
              multiline
              style={{ height: 76, textAlignVertical: 'top', paddingTop: 10 }}
            />

            <View style={styles.visBox}>
              <Eye size={18} color={theme.colors.textSecondary} strokeWidth={1.75} />
              <View style={{ flex: 1 }}>
                <Text style={styles.visLabel}>Share to Home feed</Text>
                <Text style={styles.visSub}>Exact GPS and timestamps remain hidden</Text>
              </View>
              <Switch
                value={publishToPulse}
                onValueChange={setPublishToPulse}
                trackColor={{ false: '#D4D4D8', true: theme.colors.accent }}
              />
            </View>

            <Button
              label={`Save ${snaps.length} Snap${snaps.length === 1 ? '' : 's'} (+${activeSpot.points + bonusPts} pts)`}
              variant="accent"
              onPress={() => void handleSave()}
              loading={submitting}
            />
          </ScrollView>
        </View>
      )}
    </Modal>
  );
}

const styles = StyleSheet.create({
  cameraRoot: {
    flex: 1,
    backgroundColor: '#0B0B0D',
    justifyContent: 'space-between',
  },
  fallbackFeed: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#141518',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 10,
  },
  fallbackTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '700' },
  fallbackSub: { color: 'rgba(255,255,255,0.68)', fontSize: 13, textAlign: 'center', lineHeight: 19 },
  permBtn: {
    marginTop: 8,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.accent,
  },
  permBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  camTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 52,
  },
  camIconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.48)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  countPill: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: theme.radius.pill,
    backgroundColor: 'rgba(0,0,0,0.52)',
  },
  countPillText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  camBottom: {
    paddingHorizontal: 16,
    paddingBottom: 38,
    paddingTop: 16,
    gap: 16,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  hintText: { color: 'rgba(255,255,255,0.78)', fontSize: 13, textAlign: 'center', fontWeight: '500' },
  thumbStrip: { flexDirection: 'row', justifyContent: 'center', gap: 10 },
  thumbWrap: {
    width: 58,
    height: 58,
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    backgroundColor: '#27272A',
  },
  thumbImg: { width: '100%', height: '100%' },
  thumbRemove: {
    position: 'absolute',
    top: 3,
    right: 3,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: 'rgba(0,0,0,0.72)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  captureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  capturePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 52,
    paddingHorizontal: 26,
    borderRadius: theme.radius.pill,
    backgroundColor: '#FFFFFF',
  },
  capturePillDone: { opacity: 0.55 },
  captureDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: theme.colors.accent,
  },
  capturePillText: { color: '#111113', fontSize: 15, fontWeight: '700' },
  nextPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 40,
    paddingHorizontal: 14,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.accent,
  },
  nextPillText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  detailsRoot: { flex: 1, backgroundColor: theme.colors.surface },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 50,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.glassBorder,
  },
  topTitle: { color: theme.colors.textPrimary, fontSize: 17, fontWeight: '700' },
  snapCount: { color: theme.colors.accent, fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  scroll: { padding: 16, gap: 14, paddingBottom: 40 },
  savedStrip: { flexDirection: 'row', gap: 10 },
  detailThumbWrap: {
    width: 82,
    height: 82,
    borderRadius: theme.radius.sm,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.mapWater,
  },
  detailThumb: { width: '100%', height: '100%' },
  detailRemove: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.68)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addMoreBox: {
    width: 82,
    height: 82,
    borderRadius: theme.radius.sm,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: theme.colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  addMoreText: { color: theme.colors.accent, fontSize: 11, fontWeight: '700' },
  sectionTitle: { color: theme.colors.textPrimary, fontSize: 15, fontWeight: '700', marginTop: 4 },
  selectList: { gap: 8 },
  selectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    borderColor: '#D4D4D8',
    backgroundColor: theme.colors.surface,
  },
  selectRowActive: { borderColor: theme.colors.accent, backgroundColor: theme.colors.accentSoft },
  selectTitle: { color: theme.colors.textPrimary, fontSize: 14, fontWeight: '600' },
  selectSub: { color: theme.colors.textMuted, fontSize: 12, marginTop: 1 },
  visBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    borderColor: '#D4D4D8',
  },
  visLabel: { color: theme.colors.textPrimary, fontSize: 14, fontWeight: '600' },
  visSub: { color: theme.colors.textMuted, fontSize: 12 },
});
