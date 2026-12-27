import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ArrowLeft, Check, ChevronDown, Eye, EyeOff, Lock, MapPin, ShieldCheck } from 'lucide-react-native';
import { useApp } from '@/context/AppContext';
import { AVATAR_PRESETS, MACRO_REGIONS } from '@/data/seed';
import { apiRequest } from '@/services/api';
import { BadgeIcon } from '@/components/BadgeIcon';
import { StepProgressBar } from '@/components/ui/MagicUI';
import { Button, InputField } from '@/components/ui/Primitives';
import { theme } from '@/theme/tokens';
import { PulseVisibility, TerrainPref } from '@/types/domain';

type StepIndex = 0 | 1 | 2;
const EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1);

const TERRAIN_OPTIONS: ReadonlyArray<{ key: TerrainPref; title: string; detail: string }> = [
  { key: 'both', title: 'Both tracks', detail: 'Weekend hikes and city walks' },
  { key: 'expedition', title: 'Mountain and trail', detail: 'Longer climbs and elevation pins' },
  { key: 'city', title: 'City walks', detail: 'Short 20 to 60 minute loops' },
];

const VISIBILITY_OPTIONS: ReadonlyArray<{
  key: PulseVisibility;
  title: string;
  detail: string;
  icon: 'eye' | 'shield' | 'lock';
}> = [
  { key: 'public_buffered', title: 'Everyone (region only)', detail: 'Exact GPS and timestamp stay hidden', icon: 'eye' },
  { key: 'friends_only', title: 'Followers only', detail: 'Shared only with your circle', icon: 'shield' },
  { key: 'private', title: 'Only you', detail: 'Keep activities private on your board', icon: 'lock' },
];

export function OnboardingScreen(): React.ReactElement {
  const { profile, token, demoMode, backendOnline, completeOnboarding } = useApp();
  const [step, setStep] = useState<StepIndex>(0);
  const [handle, setHandle] = useState(profile?.handle ?? '');
  const [displayName, setDisplayName] = useState(profile?.display_name ?? '');
  const [bio, setBio] = useState('');
  const [avatarPresetId, setAvatarPresetId] = useState<string>(profile?.avatar_preset_id ?? 'pine_compass');
  const [macroRegions, setMacroRegions] = useState<readonly string[]>(MACRO_REGIONS);
  const [macroRegion, setMacroRegion] = useState<string>(MACRO_REGIONS[0]);
  const [terrainPref, setTerrainPref] = useState<TerrainPref>('both');
  const [visibility, setVisibility] = useState<PulseVisibility>('public_buffered');
  const [saving, setSaving] = useState(false);
  const [handleState, setHandleState] = useState<'idle' | 'checking' | 'available' | 'taken'>('idle');

  const slideAnim = useRef(new Animated.Value(0)).current;
  const fadeAnim = useRef(new Animated.Value(1)).current;

  const normalizedHandle = handle.trim().toLowerCase().replace(/^@/, '');
  const handleValid = /^[a-z0-9_]{3,20}$/.test(normalizedHandle);
  const selectedPreset = AVATAR_PRESETS.find((p) => p.id === avatarPresetId) ?? AVATAR_PRESETS[0];

  useEffect(() => {
    if (!backendOnline) return;
    let active = true;
    apiRequest<{ macro_regions: string[] }>('/v1/meta/options')
      .then((res) => {
        if (active && res.macro_regions.length > 0) setMacroRegions(res.macro_regions);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [backendOnline]);

  useEffect(() => {
    if (!handleValid) {
      setHandleState('idle');
      return;
    }
    if (!token || demoMode) {
      setHandleState('available');
      return;
    }
    setHandleState('checking');
    const timer = setTimeout(() => {
      apiRequest<{ available: boolean }>(
        `/v1/profiles/check-handle?handle=${encodeURIComponent(normalizedHandle)}`,
        { token },
      )
        .then((res) => setHandleState(res.available ? 'available' : 'taken'))
        .catch(() => setHandleState('taken'));
    }, 300);
    return () => clearTimeout(timer);
  }, [demoMode, handleValid, normalizedHandle, token]);

  const goTo = (next: StepIndex) => {
    setStep(next);
    fadeAnim.setValue(0);
    slideAnim.setValue(next > step ? 12 : -12);
    Animated.parallel([
      Animated.timing(fadeAnim, { toValue: 1, duration: 220, easing: EASE_OUT, useNativeDriver: true }),
      Animated.timing(slideAnim, { toValue: 0, duration: 220, easing: EASE_OUT, useNativeDriver: true }),
    ]).start();
  };

  const canAdvanceStep0 =
    handleValid &&
    displayName.trim().length >= 1 &&
    handleState !== 'taken' &&
    handleState !== 'checking';

  const submit = async () => {
    if (!canAdvanceStep0) return;
    setSaving(true);
    try {
      await completeOnboarding({
        handle: normalizedHandle,
        display_name: displayName.trim(),
        avatar_preset_id: avatarPresetId,
        macro_region: macroRegion,
        terrain_pref: terrainPref,
        bio,
        pulse_visibility: visibility,
      });
    } catch {
      // Toast surfaced
    } finally {
      setSaving(false);
    }
  };

  const titles = ['Create Profile', 'Terrain & Region', 'Visibility'];

  return (
    <View style={styles.root}>
      {/* Phone 3 style top bar */}
      <View style={styles.topBar}>
        <Pressable
          onPress={() => (step > 0 ? goTo((step - 1) as StepIndex) : undefined)}
          disabled={step === 0}
          style={[styles.backBtn, step === 0 && { opacity: 0 }]}
          hitSlop={8}
        >
          <ArrowLeft size={20} color={theme.colors.textPrimary} strokeWidth={2} />
        </Pressable>
        <Text style={styles.topTitle}>{titles[step]}</Text>
        <Text style={styles.stepNum}>{step + 1}/3</Text>
      </View>

      <StepProgressBar progress={(step + 1) / 3} height={3} />

      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {/* Live compact athlete header preview */}
        <View style={styles.previewRow}>
          <View style={styles.avatar}>
            <BadgeIcon name={selectedPreset.icon} size={22} color={theme.colors.accent} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.previewName}>{displayName.trim() || 'Explorer'}</Text>
            <Text style={styles.previewMeta}>
              @{normalizedHandle || 'handle'} · {macroRegion}
            </Text>
          </View>
        </View>

        <Animated.View style={{ opacity: fadeAnim, transform: [{ translateX: slideAnim }], gap: 16 }}>
          {step === 0 ? (
            <>
              <Text style={styles.sectionHeading}>Details</Text>
              <InputField
                label="Display name"
                placeholder="Gaurav Sharma"
                value={displayName}
                onChangeText={setDisplayName}
                autoCapitalize="words"
              />
              <InputField
                label="Handle"
                placeholder="gaurav_trails"
                value={handle}
                onChangeText={setHandle}
                autoCapitalize="none"
                hintTone={
                  handleState === 'taken'
                    ? 'danger'
                    : handleState === 'available'
                      ? 'positive'
                      : 'muted'
                }
                hint={
                  !handleValid
                    ? '3–20 lowercase letters, numbers, or _'
                    : handleState === 'checking'
                      ? 'Checking availability...'
                      : handleState === 'taken'
                        ? 'Handle is taken or reserved'
                        : 'Available'
                }
              />
              <InputField
                label="Private bio (optional)"
                placeholder="Weekend ridges and city walks"
                value={bio}
                onChangeText={setBio}
              />
              <Text style={styles.sectionHeading}>Choose badge mark</Text>
              <View style={styles.markRow}>
                {AVATAR_PRESETS.map((preset) => {
                  const active = preset.id === avatarPresetId;
                  return (
                    <Pressable
                      key={preset.id}
                      onPress={() => setAvatarPresetId(preset.id)}
                      style={[styles.markBox, active && styles.markBoxActive]}
                    >
                      <BadgeIcon
                        name={preset.icon}
                        size={20}
                        color={active ? theme.colors.accent : theme.colors.textSecondary}
                      />
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : null}

          {step === 1 ? (
            <>
              <Text style={styles.sectionHeading}>Activity Focus</Text>
              <View style={styles.fieldGroup}>
                {TERRAIN_OPTIONS.map((opt) => {
                  const active = terrainPref === opt.key;
                  return (
                    <Pressable
                      key={opt.key}
                      onPress={() => setTerrainPref(opt.key)}
                      style={[styles.selectRow, active && styles.selectRowActive]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.selectTitle}>{opt.title}</Text>
                        <Text style={styles.selectDetail}>{opt.detail}</Text>
                      </View>
                      {active ? (
                        <Check size={18} color={theme.colors.accent} strokeWidth={2.5} />
                      ) : (
                        <ChevronDown size={16} color={theme.colors.textMuted} />
                      )}
                    </Pressable>
                  );
                })}
              </View>

              <Text style={styles.sectionHeading}>Home Region</Text>
              <View style={styles.fieldGroup}>
                {macroRegions.map((region) => {
                  const active = macroRegion === region;
                  return (
                    <Pressable
                      key={region}
                      onPress={() => setMacroRegion(region)}
                      style={[styles.selectRow, active && styles.selectRowActive]}
                    >
                      <MapPin
                        size={16}
                        color={active ? theme.colors.accent : theme.colors.textMuted}
                        strokeWidth={1.75}
                      />
                      <Text style={[styles.selectTitle, { flex: 1 }]}>{region}</Text>
                      {active ? <Check size={18} color={theme.colors.accent} strokeWidth={2.5} /> : null}
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : null}

          {step === 2 ? (
            <>
              <Text style={styles.sectionHeading}>Who can see</Text>
              <View style={styles.fieldGroup}>
                {VISIBILITY_OPTIONS.map((opt) => {
                  const active = visibility === opt.key;
                  return (
                    <Pressable
                      key={opt.key}
                      onPress={() => setVisibility(opt.key)}
                      style={[styles.selectRow, active && styles.selectRowActive]}
                    >
                      {opt.icon === 'eye' ? (
                        <Eye size={18} color={active ? theme.colors.accent : theme.colors.textMuted} strokeWidth={1.75} />
                      ) : opt.icon === 'shield' ? (
                        <ShieldCheck size={18} color={active ? theme.colors.accent : theme.colors.textMuted} strokeWidth={1.75} />
                      ) : (
                        <EyeOff size={18} color={active ? theme.colors.accent : theme.colors.textMuted} strokeWidth={1.75} />
                      )}
                      <View style={{ flex: 1 }}>
                        <Text style={styles.selectTitle}>{opt.title}</Text>
                        <Text style={styles.selectDetail}>{opt.detail}</Text>
                      </View>
                      {active ? <Check size={18} color={theme.colors.accent} strokeWidth={2.5} /> : null}
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.noteBox}>
                <Lock size={16} color={theme.colors.textSecondary} strokeWidth={1.75} />
                <Text style={styles.noteText}>
                  Exact GPS coordinates and timestamps are always stripped from public views and feeds.
                </Text>
              </View>
            </>
          ) : null}
        </Animated.View>
      </ScrollView>

      <View style={styles.footer}>
        {step < 2 ? (
          <Button
            label="Continue"
            variant="accent"
            onPress={() => goTo((step + 1) as StepIndex)}
            disabled={step === 0 && !canAdvanceStep0}
          />
        ) : (
          <Button
            label="Save Profile"
            variant="accent"
            onPress={() => void submit()}
            loading={saving}
            disabled={!canAdvanceStep0}
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.surface },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 48,
    paddingBottom: 12,
  },
  backBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  topTitle: { color: theme.colors.textPrimary, fontSize: 17, fontWeight: '700' },
  stepNum: { color: theme.colors.textMuted, fontSize: 13, fontWeight: '600', width: 32, textAlign: 'right' },
  scroll: { padding: 20, gap: 16 },
  previewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: theme.colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewName: { color: theme.colors.textPrimary, fontSize: 15, fontWeight: '700' },
  previewMeta: { color: theme.colors.textMuted, fontSize: 12, marginTop: 1 },
  sectionHeading: { color: theme.colors.textPrimary, fontSize: 16, fontWeight: '700', marginTop: 4 },
  markRow: { flexDirection: 'row', gap: 8 },
  markBox: {
    flex: 1,
    height: 46,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    borderColor: '#D4D4D8',
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markBoxActive: { borderColor: theme.colors.accent, backgroundColor: theme.colors.accentSoft },
  fieldGroup: { gap: 10 },
  selectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    borderColor: '#D4D4D8',
    backgroundColor: theme.colors.surface,
  },
  selectRowActive: { borderColor: theme.colors.accent, backgroundColor: theme.colors.accentSoft },
  selectTitle: { color: theme.colors.textPrimary, fontSize: 14, fontWeight: '600' },
  selectDetail: { color: theme.colors.textMuted, fontSize: 12, marginTop: 1 },
  noteBox: {
    flexDirection: 'row',
    gap: 10,
    padding: 14,
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
  },
  noteText: { flex: 1, color: theme.colors.textSecondary, fontSize: 13, lineHeight: 19 },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 28,
    borderTopWidth: 1,
    borderTopColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surface,
  },
});
