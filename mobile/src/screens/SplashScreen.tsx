import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, ImageBackground, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { Compass, ShieldCheck, Zap } from 'lucide-react-native';
import { Button } from '@/components/ui/Primitives';
import { theme } from '@/theme/tokens';

const SLIDES = [
  {
    id: 'explore',
    badge: 'REAL-WORLD QUESTS',
    title: 'Turn every walk into a quest.',
    body: 'Discover curated city loops, ridge trails, and hidden coffee stops. Clear checkpoints and earn enamel-style stamps.',
    Icon: Compass,
    accent: theme.colors.accent,
  },
  {
    id: 'energy',
    badge: 'STREAKS & SQUADS',
    title: 'Move together. Keep the streak alive.',
    body: 'Run async relays with friends, climb matched weekly leagues, and unlock seasonal drops anywhere on Earth.',
    Icon: Zap,
    accent: theme.colors.gold,
  },
  {
    id: 'privacy',
    badge: 'PRIVACY BY DESIGN',
    title: 'Share the journey, never your GPS.',
    body: 'Exact coordinates and timestamps are stripped before anything hits the feed. EXIF metadata is removed on every snap.',
    Icon: ShieldCheck,
    accent: theme.colors.cyan,
  },
] as const;

export function BrandSplashMark({ size = 56 }: { size?: number }): React.ReactElement {
  return (
    <Svg width={size} height={size} viewBox="0 0 28 28" fill="none">
      <Path d="M14 2L24 23L14 18L4 23L14 2Z" fill={theme.colors.accent} />
      <Path
        d="M14 8.5L18.5 18L14 15.8L9.5 18L14 8.5Z"
        fill={theme.colors.canvas}
        opacity={0.78}
      />
    </Svg>
  );
}

export function SplashScreen({
  mode = 'loading',
  onGetStarted,
  onSignIn,
}: {
  mode?: 'loading' | 'welcome';
  onGetStarted?: () => void;
  onSignIn?: () => void;
}): React.ReactElement {
  const insets = useSafeAreaInsets();
  const [slideIndex, setSlideIndex] = useState(0);
  const pulseAnim = useRef(new Animated.Value(0.85)).current;
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideFade = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    Animated.timing(fadeAnim, {
      toValue: 1,
      duration: 420,
      easing: Easing.bezier(0.22, 1, 0.36, 1),
      useNativeDriver: true,
    }).start();

    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1.06,
          duration: 1100,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 0.92,
          duration: 1100,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [fadeAnim, pulseAnim]);

  const goSlide = (idx: number) => {
    slideFade.setValue(0.2);
    setSlideIndex(idx);
    Animated.timing(slideFade, {
      toValue: 1,
      duration: 240,
      useNativeDriver: true,
    }).start();
  };

  if (mode === 'loading') {
    return (
      <View style={styles.loadingRoot}>
        <Animated.View
          style={[styles.splashHalo, { transform: [{ scale: pulseAnim }], opacity: fadeAnim }]}
        >
          <View style={styles.splashBadge}>
            <BrandSplashMark size={44} />
          </View>
        </Animated.View>
        <Animated.Text style={[styles.splashWordmark, { opacity: fadeAnim }]}>
          Waymark
        </Animated.Text>
        <Animated.Text style={[styles.splashTagline, { opacity: fadeAnim }]}>
          Leave your mark. Keep your privacy.
        </Animated.Text>
      </View>
    );
  }

  const slide = SLIDES[slideIndex];
  const SlideIcon = slide.Icon;

  return (
    <View
      style={[
        styles.welcomeRoot,
        {
          paddingTop: Math.max(24, insets.top + 12),
          paddingBottom: Math.max(24, insets.bottom + 14),
        },
      ]}
    >
      {/* Top Brand Header */}
      <View style={styles.topRow}>
        <View style={styles.brandInline}>
          <View style={styles.miniMark}>
            <BrandSplashMark size={18} />
          </View>
          <Text style={styles.brandInlineText}>Waymark</Text>
        </View>
        <Pressable onPress={onSignIn} hitSlop={8}>
          <Text style={styles.skipText}>Log in</Text>
        </Pressable>
      </View>

      {/* Hero Map Card */}
      <ImageBackground
        source={require('../../assets/triund-trail.png')}
        style={styles.heroCard}
        imageStyle={styles.heroImage}
        resizeMode="cover"
        accessibilityLabel="A hiker following a mountain trail near Triund"
      >
        <View style={styles.heroScrim} pointerEvents="none" />
        <View style={styles.heroOverlayBadge}>
          <SlideIcon size={15} color={theme.colors.accent} strokeWidth={2.2} />
          <Text style={[styles.heroOverlayText, { color: theme.colors.accent }]}>{slide.badge}</Text>
        </View>
        <View style={styles.heroBottomTag}>
          <Text style={styles.heroBottomTagText}>A route worth remembering</Text>
          <Text style={styles.heroBottomMeta}>TRIUND · 2,850 M</Text>
        </View>
      </ImageBackground>

      {/* Slide Content */}
      <Animated.View style={[styles.copyBlock, { opacity: slideFade }]}>
        <Text style={styles.title}>{slide.title}</Text>
        <Text style={styles.body}>{slide.body}</Text>
      </Animated.View>

      {/* Dots */}
      <View style={styles.dotsRow}>
        {SLIDES.map((s, idx) => {
          const active = idx === slideIndex;
          return (
            <Pressable
              key={s.id}
              onPress={() => goSlide(idx)}
              hitSlop={10}
              style={[styles.dot, active && styles.dotActive]}
            />
          );
        })}
      </View>

      {/* CTAs */}
      <View style={styles.actions}>
        {slideIndex < SLIDES.length - 1 ? (
          <Button
            label="Next →"
            variant="accent"
            onPress={() => goSlide(slideIndex + 1)}
          />
        ) : (
          <Button label="Get Started" variant="accent" onPress={() => onGetStarted?.()} />
        )}

        <Button
          label={slideIndex < SLIDES.length - 1 ? 'Skip to sign up' : 'I already have an account'}
          variant="ghost"
          onPress={() => (slideIndex < SLIDES.length - 1 ? onGetStarted?.() : onSignIn?.())}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  loadingRoot: {
    flex: 1,
    backgroundColor: theme.colors.canvas,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
  },
  splashHalo: {
    width: 112,
    height: 112,
    borderRadius: 56,
    backgroundColor: theme.colors.accentSoft,
    borderWidth: 1,
    borderColor: theme.colors.accentBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  splashBadge: {
    width: 78,
    height: 78,
    borderRadius: 26,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.accentBorder,
    alignItems: 'center',
    justifyContent: 'center',
    ...theme.shadow.glowAccent,
  },
  splashWordmark: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 28,
    fontWeight: '500',
    letterSpacing: -0.6,
    marginTop: 6,
  },
  splashTagline: {
    fontFamily: theme.font.family,
    color: theme.colors.textSecondary,
    fontSize: 15,
    fontWeight: '400',
    lineHeight: 22,
  },
  welcomeRoot: {
    flex: 1,
    backgroundColor: theme.colors.canvas,
    paddingHorizontal: 22,
    justifyContent: 'space-between',
    gap: 18,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  miniMark: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: theme.colors.accentSoft,
    borderWidth: 1,
    borderColor: theme.colors.accentBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandInlineText: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 18,
    fontWeight: '500',
    letterSpacing: -0.3,
  },
  skipText: {
    fontFamily: theme.font.family,
    color: theme.colors.textSecondary,
    fontSize: 14,
    fontWeight: '400',
  },
  heroCard: {
    height: 240,
    borderRadius: theme.radius.xl,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.mapLand,
    ...theme.shadow.card,
  },
  heroImage: { borderRadius: theme.radius.xl },
  heroScrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(23, 26, 24, 0.2)' },
  heroOverlayBadge: {
    position: 'absolute',
    left: 14,
    top: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: theme.radius.pill,
    backgroundColor: 'rgba(9, 12, 10, 0.82)',
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
  },
  heroOverlayText: {
    fontFamily: theme.font.family,
    fontSize: 11,
    fontWeight: '500',
    letterSpacing: 0.4,
  },
  heroBottomTag: { position: 'absolute', left: 14, right: 14, bottom: 14, gap: 3 },
  heroBottomTagText: { fontFamily: theme.font.display, color: '#FFFFFF', fontSize: 20 },
  heroBottomMeta: { fontFamily: theme.font.family, color: '#FFFFFF', fontSize: 10, fontWeight: '700', letterSpacing: 1 },
  copyBlock: {
    gap: 10,
  },
  title: {
    fontFamily: theme.font.display,
    color: theme.colors.textPrimary,
    fontSize: 30,
    fontWeight: '400',
    letterSpacing: -0.55,
    lineHeight: 36,
  },
  body: {
    fontFamily: theme.font.family,
    color: theme.colors.textSecondary,
    fontSize: 16,
    fontWeight: '400',
    lineHeight: 24,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: theme.colors.surfaceRaised,
  },
  dotActive: {
    width: 26,
    backgroundColor: theme.colors.accent,
  },
  actions: {
    gap: 10,
  },
});
