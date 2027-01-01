import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowLeft,
  Bike,
  Camera,
  Check,
  Coffee,
  Compass,
  Footprints,
  Mountain,
  Sunrise,
  Waves,
} from 'lucide-react-native';
import * as Location from 'expo-location';
import { useAuth } from '@/context/AuthContext';
import { apiRequest } from '@/services/api';
import { StepProgressBar } from '@/components/ui/MagicUI';
import { Button, InputField } from '@/components/ui/Primitives';
import { theme } from '@/theme/tokens';
import { TerrainPref } from '@/types/domain';

type StepIndex = 0 | 1 | 2;
const EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1);

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

const ACTIVITY_INTERESTS: ReadonlyArray<{
  key: string;
  label: string;
  Icon: typeof Mountain;
}> = [
  { key: 'hike', label: 'Hike', Icon: Mountain },
  { key: 'walk', label: 'Walk', Icon: Footprints },
  { key: 'city_loop', label: 'City Loop', Icon: Compass },
  { key: 'cafe_hop', label: 'Cafe Hop', Icon: Coffee },
  { key: 'sunrise', label: 'Sunrise', Icon: Sunrise },
  { key: 'coast', label: 'Coast', Icon: Waves },
  { key: 'ride', label: 'Ride', Icon: Bike },
  { key: 'photo_walk', label: 'Photo Walk', Icon: Camera },
];

const EXPLORER_TYPES: ReadonlyArray<{
  key: string;
  title: string;
  detail: string;
  terrain: TerrainPref;
  Icon: typeof Mountain;
}> = [
  {
    key: 'trail_chaser',
    title: 'Trail Chaser',
    detail: 'Peaks, ridges, sunrise hikes, and scenic elevation',
    terrain: 'expedition',
    Icon: Mountain,
  },
  {
    key: 'urban_explorer',
    title: 'Urban Explorer',
    detail: 'City loops, hidden cafes, landmarks, and street walks',
    terrain: 'city',
    Icon: Compass,
  },
  {
    key: 'all_terrain',
    title: 'All-Terrain Strider',
    detail: 'A mix of weekend trails and daily neighborhood routes',
    terrain: 'both',
    Icon: Footprints,
  },
  {
    key: 'photo_chronicler',
    title: 'Photo Chronicler',
    detail: 'Slow walks focused on capturing stops, views, and stories',
    terrain: 'city',
    Icon: Camera,
  },
];

const DEFAULT_AVATAR_PRESET_ID = 'pine_compass';

export function OnboardingScreen(): React.ReactElement {
  const insets = useSafeAreaInsets();
  const { profile, token, demoMode, backendOnline, completeOnboarding } = useAuth();
  const [step, setStep] = useState<StepIndex>(0);

  const initialParts = (profile?.display_name ?? '').trim().split(/\s+/);
  const [firstName, setFirstName] = useState(initialParts[0] ?? '');
  const [lastName, setLastName] = useState(initialParts.slice(1).join(' '));
  const [handle, setHandle] = useState(profile?.handle ?? '');

  const [birthDay, setBirthDay] = useState(18);
  const [birthMonth, setBirthMonth] = useState(1);
  const [birthYear, setBirthYear] = useState(1998);

  const [selectedInterests, setSelectedInterests] = useState<string[]>(['hike', 'walk', 'cafe_hop']);
  const [explorerTypeKey, setExplorerTypeKey] = useState<string>('all_terrain');
  const [defaultAvatarId, setDefaultAvatarId] = useState<string>(DEFAULT_AVATAR_PRESET_ID);
  const [saving, setSaving] = useState(false);
  const [locationStatus, setLocationStatus] = useState<'idle' | 'granted' | 'denied' | 'skipped'>('idle');
  const [handleState, setHandleState] = useState<'idle' | 'checking' | 'available' | 'taken' | 'error'>('idle');

  const slideAnim = useRef(new Animated.Value(0)).current;
  const fadeAnim = useRef(new Animated.Value(1)).current;

  const displayName = `${firstName.trim()} ${lastName.trim()}`.trim();
  const normalizedHandle = handle.trim().toLowerCase().replace(/^@/, '');
  const handleValid = /^[a-z0-9_]{3,20}$/.test(normalizedHandle);

  useEffect(() => {
    if (!backendOnline) return;
    let active = true;
    apiRequest<{ avatar_presets?: Array<{ id: string }> }>('/v1/meta/options')
      .then((res) => {
        if (!active) return;
        if (res.avatar_presets && res.avatar_presets.length > 0) {
          setDefaultAvatarId(res.avatar_presets[0].id);
        }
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
        .catch(() => setHandleState('error'));
    }, 300);
    return () => clearTimeout(timer);
  }, [demoMode, handleValid, normalizedHandle, token]);

  const goTo = (next: StepIndex) => {
    const dir = next > step ? 16 : -16;
    setStep(next);
    fadeAnim.setValue(0);
    slideAnim.setValue(dir);
    Animated.parallel([
      Animated.timing(fadeAnim, { toValue: 1, duration: 240, easing: EASE_OUT, useNativeDriver: true }),
      Animated.timing(slideAnim, { toValue: 0, duration: 240, easing: EASE_OUT, useNativeDriver: true }),
    ]).start();
  };

  const toggleInterest = (key: string) => {
    setSelectedInterests((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const deriveTerrain = (): TerrainPref => {
    return EXPLORER_TYPES.find((t) => t.key === explorerTypeKey)?.terrain ?? 'both';
  };

  const dobDate = new Date(birthYear, birthMonth, birthDay);
  const isDobValid = !Number.isNaN(dobDate.getTime()) && dobDate <= new Date();

  const canAdvanceStep0 =
    firstName.trim().length >= 1 &&
    lastName.trim().length >= 1 &&
    isDobValid &&
    handleValid &&
    handleState !== 'taken' &&
    handleState !== 'checking';

  const requestOptionalLocation = async () => {
    try {
      const result = await Location.requestForegroundPermissionsAsync();
      setLocationStatus(result.granted ? 'granted' : 'denied');
    } catch {
      setLocationStatus('denied');
    }
  };

  const submit = async () => {
    if (!canAdvanceStep0) return;
    setSaving(true);
    try {
      await completeOnboarding({
        handle: normalizedHandle,
        display_name: displayName || firstName.trim(),
        avatar_preset_id: profile?.avatar_preset_id ?? defaultAvatarId,
        macro_region: profile?.macro_region ?? 'Global / Traveling',
        birth_year: birthYear,
        activity_interests: selectedInterests,
        terrain_pref: deriveTerrain(),
        bio: '',
        pulse_visibility: 'private',
      });
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === 409) {
        setHandleState('taken');
        goTo(0);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={[styles.root, { paddingTop: Math.max(18, insets.top + 8) }]}>
      <View style={styles.topBar}>
        <Pressable
          onPress={() => (step > 0 ? goTo((step - 1) as StepIndex) : undefined)}
          disabled={step === 0}
          style={[styles.backBtn, step === 0 && { opacity: 0 }]}
          hitSlop={8}
        >
          <ArrowLeft size={20} color={theme.colors.textPrimary} strokeWidth={2.2} />
        </Pressable>
        <Text style={styles.stepPill}>{step + 1} of 3</Text>
        <View style={{ width: 38 }} />
      </View>

      <View style={styles.progressWrap}>
        <StepProgressBar progress={(step + 1) / 3} height={4} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <Animated.View style={{ opacity: fadeAnim, transform: [{ translateX: slideAnim }], gap: 18 }}>
          {step === 0 ? (
            <>
              <View style={styles.headingBlock}>
                <Text style={styles.title}>What's your name?</Text>
                <Text style={styles.subtitle}>
                  This is how your crew can find you on Waymark.
                </Text>
              </View>
              <InputField
                label="First name"
                placeholder="Sam"
                value={firstName}
                onChangeText={setFirstName}
                autoCapitalize="words"
              />
              <InputField
                label="Last name"
                placeholder="Lee"
                value={lastName}
                onChangeText={setLastName}
                autoCapitalize="words"
              />
              <InputField
                label="Username handle"
                placeholder="sam_trails"
                value={handle}
                onChangeText={setHandle}
                autoCapitalize="none"
                hintTone={
                  handleState === 'taken' || handleState === 'error'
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
                      : handleState === 'error'
                        ? 'Could not check handle availability. Try again.'
                        : handleState === 'taken'
                          ? 'username already exists'
                          : `@${normalizedHandle} is available`
                }
              />

              <View style={styles.dateCard}>
                <Text style={styles.colLabel}>DATE OF BIRTH</Text>
                <Text style={styles.datePreview}>
                  {birthDay} {MONTHS[birthMonth]} {birthYear}
                </Text>
                <View style={styles.pickerCols}>
                  <View style={styles.pickerCol}>
                    <Text style={styles.colLabel}>DAY</Text>
                    <Pressable
                      onPress={() => setBirthDay((d) => (d >= 28 ? 1 : d + 1))}
                      style={styles.stepperBtn}
                    >
                      <Text style={styles.stepperSymbol}>+</Text>
                    </Pressable>
                    <Text style={styles.pickerVal}>{String(birthDay).padStart(2, '0')}</Text>
                    <Pressable
                      onPress={() => setBirthDay((d) => (d <= 1 ? 28 : d - 1))}
                      style={styles.stepperBtn}
                    >
                      <Text style={styles.stepperSymbol}>−</Text>
                    </Pressable>
                  </View>

                  <View style={[styles.pickerCol, { flex: 1.4 }]}>
                    <Text style={styles.colLabel}>MONTH</Text>
                    <Pressable
                      onPress={() => setBirthMonth((m) => (m + 1) % 12)}
                      style={styles.stepperBtn}
                    >
                      <Text style={styles.stepperSymbol}>+</Text>
                    </Pressable>
                    <Text style={styles.pickerVal}>{MONTHS[birthMonth].slice(0, 3)}</Text>
                    <Pressable
                      onPress={() => setBirthMonth((m) => (m + 11) % 12)}
                      style={styles.stepperBtn}
                    >
                      <Text style={styles.stepperSymbol}>−</Text>
                    </Pressable>
                  </View>

                  <View style={styles.pickerCol}>
                    <Text style={styles.colLabel}>YEAR</Text>
                    <Pressable
                      onPress={() => setBirthYear((y) => Math.min(2013, y + 1))}
                      style={styles.stepperBtn}
                    >
                      <Text style={styles.stepperSymbol}>+</Text>
                    </Pressable>
                    <Text style={styles.pickerVal}>{birthYear}</Text>
                    <Pressable
                      onPress={() => setBirthYear((y) => Math.max(1940, y - 1))}
                      style={styles.stepperBtn}
                    >
                      <Text style={styles.stepperSymbol}>−</Text>
                    </Pressable>
                  </View>
                </View>
              </View>
              <Text style={styles.microNote}>
                Your birthday is kept private. Location permission is only requested when you open the map to record.
              </Text>
            </>
          ) : null}

          {step === 1 ? (
            <>
              <View style={styles.headingBlock}>
                <Text style={styles.title}>What types of activities do you like?</Text>
                <Text style={styles.subtitle}>
                  Pick a few so we can tailor your first quests and loops.
                </Text>
              </View>
              <View style={styles.interestGrid}>
                {ACTIVITY_INTERESTS.map(({ key, label, Icon }) => {
                  const active = selectedInterests.includes(key);
                  return (
                    <Pressable
                      key={key}
                      onPress={() => toggleInterest(key)}
                      style={({ pressed }) => [
                        styles.interestTile,
                        active && styles.interestTileActive,
                        pressed && { opacity: 0.85 },
                      ]}
                    >
                      <View style={styles.interestTop}>
                        <Icon
                          size={22}
                          color={active ? theme.colors.accent : theme.colors.textSecondary}
                          strokeWidth={2}
                        />
                        {active ? (
                          <View style={styles.checkDot}>
                            <Check size={11} color={theme.colors.textOnAccent} strokeWidth={3} />
                          </View>
                        ) : null}
                      </View>
                      <Text style={[styles.interestLabel, active && { color: theme.colors.accent }]}>
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : null}

          {step === 2 ? (
            <>
              <View style={styles.headingBlock}>
                <Text style={styles.title}>What type of explorer are you?</Text>
                <Text style={styles.subtitle}>
                  Choose the style that fits you best. You can change this anytime.
                </Text>
              </View>
              <View style={styles.listGroup}>
                {EXPLORER_TYPES.map(({ key, title, detail, Icon }) => {
                  const active = explorerTypeKey === key;
                  return (
                    <Pressable
                      key={key}
                      onPress={() => setExplorerTypeKey(key)}
                      style={[styles.selectRow, active && styles.selectRowActive]}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: active }}
                    >
                      <Icon
                        size={20}
                        color={active ? theme.colors.accent : theme.colors.textMuted}
                        strokeWidth={2}
                      />
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.selectTitle, active && { color: theme.colors.accent }]}>
                          {title}
                        </Text>
                        <Text style={styles.selectDetail}>{detail}</Text>
                      </View>
                      {active ? <Check size={18} color={theme.colors.accent} strokeWidth={2.5} /> : null}
                    </Pressable>
                  );
                })}
              </View>
              <View style={styles.noteBox}>
                <View style={{ flex: 1, gap: 8 }}>
                  <Text style={styles.selectTitle}>Location access (optional)</Text>
                  <Text style={styles.noteText}>
                    Allow location to record walks and verify nearby quests. You can skip this and enable it anytime later.
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <Button
                      label={locationStatus === 'granted' ? 'Location enabled' : 'Allow location'}
                      variant="secondary"
                      onPress={() => void requestOptionalLocation()}
                      disabled={locationStatus === 'granted'}
                      style={{ flex: 1 }}
                    />
                    <Button
                      label={locationStatus === 'skipped' ? 'Skipped' : 'Not now'}
                      variant="ghost"
                      onPress={() => setLocationStatus('skipped')}
                      style={{ flex: 1 }}
                    />
                  </View>
                </View>
              </View>
            </>
          ) : null}
        </Animated.View>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: Math.max(20, insets.bottom + 12) }]}>
        {step < 2 ? (
          <Button
            label="Continue"
            variant="accent"
            onPress={() => goTo((step + 1) as StepIndex)}
            disabled={
              (step === 0 && !canAdvanceStep0) ||
              (step === 1 && selectedInterests.length === 0)
            }
          />
        ) : (
          <Button
            label="Launch Waymark"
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
  root: {
    flex: 1,
    backgroundColor: theme.colors.canvas,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingBottom: 12,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepPill: {
    fontFamily: theme.font.family,
    color: theme.colors.textSecondary,
    fontSize: 13,
    fontWeight: '400',
  },
  progressWrap: {
    paddingHorizontal: 22,
    marginBottom: 8,
  },
  scroll: {
    paddingHorizontal: 22,
    paddingTop: 14,
    paddingBottom: 32,
  },
  headingBlock: {
    gap: 8,
    marginBottom: 4,
  },
  title: {
    fontFamily: theme.font.serif,
    color: theme.colors.textPrimary,
    fontSize: 26,
    fontWeight: '500',
    letterSpacing: -0.5,
    lineHeight: 32,
  },
  subtitle: {
    fontFamily: theme.font.family,
    color: theme.colors.textSecondary,
    fontSize: 16,
    fontWeight: '400',
    lineHeight: 24,
  },
  microNote: {
    color: theme.colors.textMuted,
    fontSize: 12,
  },
  locationHint: { color: theme.colors.textMuted, fontFamily: theme.font.family, fontSize: 12, lineHeight: 17, marginTop: -4 },
  dateCard: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.xl,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    padding: 20,
    gap: 20,
    ...theme.shadow.card,
  },
  datePreview: {
    fontFamily: theme.font.family,
    color: theme.colors.accent,
    fontSize: 22,
    fontWeight: '500',
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  pickerCols: {
    flexDirection: 'row',
    gap: 12,
  },
  pickerCol: {
    flex: 1,
    alignItems: 'center',
    gap: 10,
  },
  colLabel: {
    color: theme.colors.textMuted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  stepperBtn: {
    width: '100%',
    height: 40,
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.surfaceRaised,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperSymbol: {
    color: theme.colors.textPrimary,
    fontSize: 20,
    fontWeight: '700',
  },
  pickerVal: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 18,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  interestGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  interestTile: {
    flexBasis: '47%',
    flexGrow: 1,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
    padding: 16,
    gap: 14,
  },
  interestTileActive: {
    borderColor: theme.colors.accent,
    backgroundColor: theme.colors.accentSoft,
  },
  interestTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  checkDot: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: theme.colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  interestLabel: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 15,
    fontWeight: '400',
  },
  sectionLabel: {
    color: theme.colors.textMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginTop: 4,
  },
  listGroup: {
    gap: 8,
  },
  selectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
    backgroundColor: theme.colors.surface,
  },
  selectRowActive: {
    borderColor: theme.colors.accent,
    backgroundColor: theme.colors.accentSoft,
  },
  selectTitle: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 14,
    fontWeight: '500',
  },
  selectDetail: {
    color: theme.colors.textMuted,
    fontSize: 12,
    marginTop: 1,
  },
  noteBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.cyanSoft,
    borderWidth: 1,
    borderColor: 'rgba(52, 217, 247, 0.25)',
  },
  noteText: {
    flex: 1,
    color: theme.colors.textSecondary,
    fontSize: 12,
    lineHeight: 18,
  },
  footer: {
    paddingHorizontal: 22,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: theme.colors.glassBorderSubtle,
    backgroundColor: theme.colors.canvas,
  },
});
