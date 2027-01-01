import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EASING_EMPHASIS, EASING_STANDARD, useReduceMotion } from '@/components/ui/MotionPrimitives';
import { theme } from '@/theme/tokens';

/**
 * Full-screen Waymark purple (#5B4BD5) welcome celebration shown after OTP verification.
 */
export function WelcomeSuccessScreen({
  onStartExploring,
}: {
  onStartExploring: () => void;
}): React.ReactElement {
  const insets = useSafeAreaInsets();
  const reduced = useReduceMotion();
  const opacity = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(reduced ? 1 : 0.92)).current;

  useEffect(() => {
    if (reduced) {
      scale.setValue(1);
      Animated.timing(opacity, {
        toValue: 1,
        duration: 120,
        easing: EASING_STANDARD,
        useNativeDriver: true,
      }).start();
      return;
    }
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 380,
        easing: EASING_STANDARD,
        useNativeDriver: true,
      }),
      Animated.timing(scale, {
        toValue: 1,
        duration: 420,
        easing: EASING_EMPHASIS,
        useNativeDriver: true,
      }),
    ]).start();
  }, [opacity, reduced, scale]);

  return (
    <View
      style={[
        styles.root,
        {
          paddingTop: Math.max(24, insets.top + 16),
          paddingBottom: Math.max(32, insets.bottom + 20),
        },
      ]}
    >
      <StatusBar style="light" />
      <Animated.View style={[styles.centerBlock, { opacity, transform: [{ scale }] }]}>
        <Text style={styles.title}>Welcome</Text>

        <Pressable
          onPress={onStartExploring}
          style={({ pressed }) => [styles.cta, pressed && { opacity: 0.65 }]}
          accessibilityRole="button"
          accessibilityLabel="Start exploring"
        >
          <Text style={styles.ctaText}>Start exploring</Text>
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.purple500,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  centerBlock: {
    alignItems: 'center',
    gap: 12,
  },
  title: {
    fontFamily: theme.font.serif,
    color: theme.colors.textOnAccent,
    fontSize: 48,
    fontWeight: '500',
    letterSpacing: -0.6,
    textAlign: 'center',
  },
  cta: {
    marginTop: 4,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  ctaText: {
    fontFamily: theme.font.sans,
    color: 'rgba(255, 255, 255, 0.92)',
    fontSize: 16,
  },
});
