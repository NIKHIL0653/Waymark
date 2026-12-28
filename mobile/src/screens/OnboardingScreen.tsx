import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Location from 'expo-location';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowLeft,
  Bike,
  Camera,
  Check,
  Coffee,
  Compass,
  Eye,
  EyeOff,
  Footprints,
  Lock,
  MapPin,
  Mountain,
  ShieldCheck,
  Sunrise,
  Waves,
} from 'lucide-react-native';
import { useApp } from '@/context/AppContext';
import { AVATAR_PRESETS, MACRO_REGIONS } from '@/data/seed';
import { apiRequest } from '@/services/api';
import { StepProgressBar } from '@/components/ui/MagicUI';
import { Button, InputField } from '@/components/ui/Primitives';
import { theme } from '@/theme/tokens';
import { PulseVisibility, TerrainPref } from '@/types/domain';

type StepIndex = 0 | 1 | 2 | 3;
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

const VISIBILITY_OPTIONS: ReadonlyArray<{
  key: PulseVisibility;
  title: string;
  detail: string;
  Icon: typeof Eye;
}> = [
  {
    key: 'public_buffered',
    title: 'Everyone (region only)',
    detail: 'Exact GPS and timestamps stay hidden',
    Icon: Eye,
  },
  {
    key: 'friends_only',
    title: 'Followers only',
    detail: 'Shared only with your circle',
    Icon: ShieldCheck,
  },
  {
    key: 'private',
    title: 'Only you',
    detail: 'Keep activities private on your board',
    Icon: EyeOff,
  },
];

const CITY_SEARCH_CACHE = new Map<string, Array<{ label: string; lat: number; lng: number }>>();
// shortcut: direct browser calls to public Nominatim (1 req/s policy); proxy/cache via backend or Geoapify before scaling past 5-10 testers.

export function OnboardingScreen(): React.ReactElement {
  const insets = useSafeAreaInsets();
  const { profile, token, demoMode, backendOnline, completeOnboarding } = useApp();
  const [step, setStep] = useState<StepIndex>(0);

  const initialParts = (profile?.display_name ?? '').trim().split(/\s+/);
  const [firstName, setFirstName] = useState(initialParts[0] ?? '');
  const [lastName, setLastName] = useState(initialParts.slice(1).join(' '));
  const [handle, setHandle] = useState(profile?.handle ?? '');

  const [birthDay, setBirthDay] = useState(18);
  const [birthMonth, setBirthMonth] = useState(1);
  const [birthYear, setBirthYear] = useState(1998);

  const [selectedInterests, setSelectedInterests] = useState<string[]>(['hike', 'walk', 'cafe_hop']);
  const [macroRegions, setMacroRegions] = useState<readonly string[]>(MACRO_REGIONS);
  const [macroRegion, setMacroRegion] = useState<string>(profile?.macro_region ?? MACRO_REGIONS[0]);
  const [locationSearch, setLocationSearch] = useState(profile?.macro_region ?? MACRO_REGIONS[0]);
  const [homeCoords, setHomeCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [cityResults, setCityResults] = useState<Array<{ label: string; lat: number; lng: number }>>([]);
  const [locating, setLocating] = useState(false);
  const [searchingCities, setSearchingCities] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [visibility, setVisibility] = useState<PulseVisibility>('public_buffered');
  const [saving, setSaving] = useState(false);
  const [handleState, setHandleState] = useState<'idle' | 'checking' | 'available' | 'taken' | 'error'>('idle');

  const slideAnim = useRef(new Animated.Value(0)).current;
  const fadeAnim = useRef(new Animated.Value(1)).current;

  const displayName = `${firstName.trim()} ${lastName.trim()}`.trim();
  const normalizedHandle = handle.trim().toLowerCase().replace(/^@/, '');
  const handleValid = /^[a-z0-9_]{3,20}$/.test(normalizedHandle);
  const filteredMacroRegions = macroRegions
    .filter((region) => !locationSearch.trim() || region.toLowerCase().includes(locationSearch.trim().toLowerCase()))
    .slice(0, 5);
  const canUseCustomLocation = locationSearch.trim().length > 0 && !macroRegions.some((region) => region.toLowerCase() === locationSearch.trim().toLowerCase());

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
    const hasExp = selectedInterests.some((k) => k === 'hike' || k === 'sunrise' || k === 'coast');
    const hasCity = selectedInterests.some(
      (k) => k === 'walk' || k === 'city_loop' || k === 'cafe_hop' || k === 'photo_walk',
    );
    if (hasExp && hasCity) return 'both';
    if (hasExp) return 'expedition';
    return 'city';
  };

  const canAdvanceStep0 =
    firstName.trim().length >= 1 &&
    handleValid &&
    handleState !== 'taken' &&
    handleState !== 'checking';

  useEffect(() => {
    if (step !== 3) return;
    const query = locationSearch.trim();
    if (query.length < 3) {
      setCityResults([]);
      return;
    }
    const cacheKey = query.toLowerCase();
    const cached = CITY_SEARCH_CACHE.get(cacheKey);
    if (cached) {
      setCityResults(cached);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setSearchingCities(true);
      fetch(
        `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=5&q=${encodeURIComponent(query)}`,
        { signal: controller.signal, headers: { Accept: 'application/json' } },
      )
        .then((r) => (r.ok ? r.json() : []))
        .then((items: Array<{ display_name?: string; lat?: string; lon?: string; address?: Record<string, string> }>) => {
          const mapped = (Array.isArray(items) ? items : [])
            .map((item) => {
              const addr = item.address ?? {};
              const city = addr.city || addr.town || addr.village || addr.suburb || addr.county || '';
              const region = addr.state || addr.country || '';
              const label = [city, region].filter(Boolean).join(', ') || (item.display_name ?? '').split(',').slice(0, 2).join(',').trim();
              const lat = Number(item.lat);
              const lng = Number(item.lon);
              return label && Number.isFinite(lat) && Number.isFinite(lng) ? { label, lat, lng } : null;
            })
            .filter((x): x is { label: string; lat: number; lng: number } => x !== null);
          CITY_SEARCH_CACHE.set(cacheKey, mapped);
          setCityResults(mapped);
        })
        .catch(() => {})
        .finally(() => setSearchingCities(false));
    }, 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [locationSearch, step]);

  const handleUseCurrentLocation = async () => {
    setLocating(true);
    setLocationError(null);
    try {
      let lat: number;
      let lng: number;
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.geolocation) {
        const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: false,
            timeout: 10000,
            maximumAge: 60000,
          });
        });
        lat = pos.coords.latitude;
        lng = pos.coords.longitude;
      } else {
        const perm = await Location.requestForegroundPermissionsAsync();
        if (perm.status !== 'granted') {
          setLocationError('Location permission denied. Search for your city below.');
          return;
        }
        const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        lat = loc.coords.latitude;
        lng = loc.coords.longitude;
      }
      const coarseLat = Math.round(lat * 100) / 100;
      const coarseLng = Math.round(lng * 100) / 100;
      setHomeCoords({ lat: coarseLat, lng: coarseLng });

      // Reverse-geocode coarse city center only (keeps exact home GPS private).
      const resp = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=json&zoom=10&lat=${coarseLat}&lon=${coarseLng}`,
        { headers: { Accept: 'application/json' } },
      );
      if (resp.ok) {
        const data = (await resp.json()) as { address?: Record<string, string>; display_name?: string };
        const addr = data.address ?? {};
        const city = addr.city || addr.town || addr.village || addr.suburb || addr.county || '';
        const region = addr.state || addr.country || '';
        const label = [city, region].filter(Boolean).join(', ') || (data.display_name ?? '').split(',').slice(0, 2).join(',').trim();
        if (label) {
          setMacroRegion(label);
          setLocationSearch(label);
        }
      }
    } catch {
      setLocationError('Could not detect location. Try searching your city below.');
    } finally {
      setLocating(false);
    }
  };

  const submit = async () => {
    if (!canAdvanceStep0) return;
    setSaving(true);
    try {
      await completeOnboarding({
        handle: normalizedHandle,
        display_name: displayName || firstName.trim(),
        avatar_preset_id: profile?.avatar_preset_id ?? AVATAR_PRESETS[0].id,
        macro_region: macroRegion,
        home_lat: homeCoords?.lat,
        home_lng: homeCoords?.lng,
        birth_year: birthYear,
        activity_interests: selectedInterests,
        terrain_pref: deriveTerrain(),
        bio: '',
        pulse_visibility: visibility,
      });
    } catch {
      // Toast surfaced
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
        <Text style={styles.stepPill}>{step + 1} of 4</Text>
        <View style={{ width: 38 }} />
      </View>

      <View style={styles.progressWrap}>
        <StepProgressBar progress={(step + 1) / 4} height={4} />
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
                          ? 'Handle is taken or reserved'
                          : `@${normalizedHandle} is available`
                }
              />
              <Text style={styles.microNote}>
                Your profile shows your region only — never exact GPS.
              </Text>
            </>
          ) : null}

          {step === 1 ? (
            <>
              <View style={styles.headingBlock}>
                <Text style={styles.title}>
                  Welcome, {firstName.trim() || 'Explorer'}! When's your birthday?
                </Text>
                <Text style={styles.subtitle}>
                  Used only for age-bracketed leaderboards and keeping younger explorers safe. Never displayed publicly.
                </Text>
              </View>

              <View style={styles.dateCard}>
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
            </>
          ) : null}

          {step === 2 ? (
            <>
              <View style={styles.headingBlock}>
                <Text style={styles.title}>What types of exploration do you like?</Text>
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

          {step === 3 ? (
            <>
              <View style={styles.headingBlock}>
                <Text style={styles.title}>Location</Text>
                <Text style={styles.subtitle}>
                  Search for any city, park, trail, or place on the map.
                </Text>
              </View>

              <Text style={styles.sectionLabel}>LOCATION</Text>
              <Pressable
                onPress={() => void handleUseCurrentLocation()}
                disabled={locating}
                style={({ pressed }) => [styles.selectRow, styles.selectRowActive, pressed && { opacity: 0.85 }]}
                accessibilityRole="button"
                accessibilityLabel="Use my current location"
              >
                {locating ? (
                  <ActivityIndicator size="small" color={theme.colors.accent} />
                ) : (
                  <Compass size={16} color={theme.colors.accent} strokeWidth={2} />
                )}
                <View style={{ flex: 1 }}>
                  <Text style={styles.selectTitle}>
                    {locating ? 'Detecting your city...' : 'Use my current location'}
                  </Text>
                  <Text style={styles.selectDetail}>
                    {homeCoords
                      ? `Using ${macroRegion} (~1 km city radius)`
                      : 'Show quests near your city (exact GPS stays private)'}
                  </Text>
                </View>
                {homeCoords ? <Check size={18} color={theme.colors.accent} strokeWidth={2.5} /> : null}
              </Pressable>
              {locationError ? <Text style={styles.locationHint}>{locationError}</Text> : null}
              <InputField
                label="Search by city or region"
                placeholder="e.g. Kolkata, Bengaluru, Lisbon"
                value={locationSearch}
                onChangeText={(value) => {
                  setLocationSearch(value);
                  if (value.trim()) setMacroRegion(value.trim());
                  setHomeCoords(null);
                }}
                autoCapitalize="words"
                maxLength={80}
              />
              {searchingCities ? <ActivityIndicator size="small" color={theme.colors.accent} /> : null}
              <Text style={styles.locationHint}>Only your approximate city center (~1.1 km) is stored to find nearby quests.</Text>
              <View style={styles.listGroup}>
                {cityResults.map((city, idx) => {
                  const active = macroRegion === city.label && homeCoords?.lat === Math.round(city.lat * 100) / 100;
                  return (
                    <Pressable
                      key={`${city.label}_${idx}`}
                      onPress={() => {
                        setMacroRegion(city.label);
                        setLocationSearch(city.label);
                        setHomeCoords({
                          lat: Math.round(city.lat * 100) / 100,
                          lng: Math.round(city.lng * 100) / 100,
                        });
                      }}
                      style={[styles.selectRow, active && styles.selectRowActive]}
                    >
                      <MapPin size={16} color={active ? theme.colors.accent : theme.colors.textMuted} strokeWidth={2} />
                      <Text style={[styles.selectTitle, { flex: 1 }]}>{city.label}</Text>
                      {active ? <Check size={18} color={theme.colors.accent} strokeWidth={2.5} /> : null}
                    </Pressable>
                  );
                })}
                {canUseCustomLocation && cityResults.length === 0 ? (
                  <Pressable
                    onPress={() => setMacroRegion(locationSearch.trim())}
                    style={[styles.selectRow, styles.selectRowActive]}
                    accessibilityRole="button"
                    accessibilityLabel={`Use location ${locationSearch.trim()}`}
                  >
                    <MapPin size={16} color={theme.colors.accent} strokeWidth={2} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.selectTitle}>Use this location</Text>
                      <Text style={styles.selectDetail}>{locationSearch.trim()}</Text>
                    </View>
                    <Check size={18} color={theme.colors.accent} strokeWidth={2.5} />
                  </Pressable>
                ) : null}
                {filteredMacroRegions.map((region) => {
                    const active = macroRegion === region;
                    return (
                      <Pressable
                        key={region}
                        onPress={() => {
                          setMacroRegion(region);
                          setLocationSearch(region);
                        }}
                        style={[styles.selectRow, active && styles.selectRowActive]}
                      >
                        <MapPin size={16} color={active ? theme.colors.accent : theme.colors.textMuted} strokeWidth={2} />
                        <Text style={[styles.selectTitle, { flex: 1 }]}>{region}</Text>
                        {active ? <Check size={18} color={theme.colors.accent} strokeWidth={2.5} /> : null}
                      </Pressable>
                    );
                  })}
              </View>

              <Text style={styles.sectionLabel}>PRIVACY</Text>
              <View style={styles.listGroup}>
                {VISIBILITY_OPTIONS.map(({ key, title, detail, Icon }) => {
                  const active = visibility === key;
                  return (
                    <Pressable
                      key={key}
                      onPress={() => setVisibility(key)}
                      style={[styles.selectRow, active && styles.selectRowActive]}
                    >
                      <Icon
                        size={18}
                        color={active ? theme.colors.accent : theme.colors.textMuted}
                        strokeWidth={2}
                      />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.selectTitle}>{title}</Text>
                        <Text style={styles.selectDetail}>{detail}</Text>
                      </View>
                      {active ? <Check size={18} color={theme.colors.accent} strokeWidth={2.5} /> : null}
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.noteBox}>
                <Lock size={15} color={theme.colors.cyan} strokeWidth={2} />
                <Text style={styles.noteText}>
                  Exact GPS coordinates and timestamps are always stripped from public feeds and profiles.
                </Text>
              </View>
            </>
          ) : null}
        </Animated.View>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: Math.max(20, insets.bottom + 12) }]}>
        {step < 3 ? (
          <Button
            label="Continue"
            variant="accent"
            onPress={() => goTo((step + 1) as StepIndex)}
            disabled={
              (step === 0 && !canAdvanceStep0) ||
              (step === 2 && selectedInterests.length === 0)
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
