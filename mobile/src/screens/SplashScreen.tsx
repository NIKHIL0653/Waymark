import React, { useEffect, useRef } from 'react';
import { Animated, Easing, ImageBackground, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { Button } from '@/components/ui/Primitives';
import { theme } from '@/theme/tokens';

export function BrandSplashMark({ size = 56 }: { size?: number }): React.ReactElement {
  return (
    <Svg width={size} height={size} viewBox="0 0 28 28" fill="none" accessibilityLabel="Waymark">
      <Path d="M14 2L24 23L14 18L4 23L14 2Z" fill={theme.colors.accent} />
      <Path
        d="M14 8.5L18.5 18L14 15.8L9.5 18L14 8.5Z"
        fill={theme.colors.surface}
        opacity={0.92}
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
  const fade = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(fade, {
      toValue: 1,
      duration: 520,
      easing: Easing.bezier(0.22, 1, 0.36, 1),
      useNativeDriver: true,
    }).start();
  }, [fade]);

  if (mode === 'loading') {
    return (
      <View style={styles.loadingRoot}>
        <StatusBar style="light" />
        <Animated.Text style={[styles.splashWordmark, { opacity: fade, transform: [{ scale: fade.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }] }]}>
          Waymark
        </Animated.Text>
      </View>
    );
  }

  return (
    <ImageBackground
      source={require('../../assets/group-trail.png')}
      style={styles.welcomeRoot}
      imageStyle={styles.welcomeImage}
      resizeMode="cover"
      accessibilityLabel="Friends together after a mountain hike"
    >
      <StatusBar style="light" />
      <View style={styles.welcomeScrim} pointerEvents="none" />
      <View
        style={[
          styles.welcomeContent,
          {
            paddingTop: Math.max(18, insets.top + 10),
            paddingBottom: Math.max(20, insets.bottom + 12),
          },
        ]}
      >
        <View style={styles.topRow}>
          <View style={styles.brandRow}>
            <View style={styles.brandMark}><BrandSplashMark size={18} /></View>
            <Text style={styles.brandName}>Waymark</Text>
          </View>
          <Pressable onPress={onSignIn} hitSlop={12} accessibilityRole="button" accessibilityLabel="Log in">
            <Text style={styles.loginLink}>Log in</Text>
          </Pressable>
        </View>

        <Animated.View style={[styles.welcomeCopy, { opacity: fade }]}>
          <Text style={styles.eyebrow}>QUESTS, OUTSIDE</Text>
          <Text style={styles.welcomeTitle}>You&apos;re in good company.</Text>
          <Text style={styles.welcomeBody}>
            Find a new way through your city, earn a mark, and share the moment with your crew.
          </Text>
          <Button
            label="Let’s go"
            variant="accent"
            onPress={() => onGetStarted?.()}
            style={styles.primaryAction}
          />
        </Animated.View>
      </View>
    </ImageBackground>
  );
}

const styles = StyleSheet.create({
  loadingRoot: {
    flex: 1,
    backgroundColor: theme.colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  splashWordmark: {
    fontFamily: theme.font.family,
    color: theme.colors.surface,
    fontSize: 38,
    fontWeight: '800',
    letterSpacing: -1.3,
  },
  welcomeRoot: { flex: 1, backgroundColor: theme.colors.deep },
  welcomeImage: { width: '100%', height: '100%' },
  welcomeScrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.46)' },
  welcomeContent: {
    flex: 1,
    justifyContent: 'space-between',
    paddingHorizontal: 22,
  },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  brandMark: {
    width: 34,
    height: 34,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandName: { fontFamily: theme.font.family, color: theme.colors.surface, fontSize: 17, fontWeight: '700' },
  loginLink: { fontFamily: theme.font.family, color: theme.colors.surface, fontSize: 15, fontWeight: '600' },
  welcomeCopy: { gap: 15, paddingBottom: 10 },
  eyebrow: { color: theme.colors.surface, fontFamily: theme.font.family, fontSize: 11, fontWeight: '700', letterSpacing: 1.3 },
  welcomeTitle: { color: theme.colors.surface, fontFamily: theme.font.family, fontSize: 36, lineHeight: 40, fontWeight: '800', letterSpacing: -1 },
  welcomeBody: { color: 'rgba(255,255,255,0.9)', fontFamily: theme.font.family, fontSize: 16, lineHeight: 23, maxWidth: 330 },
  primaryAction: { marginTop: 10, height: 54 },
});
