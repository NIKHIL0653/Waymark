import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Pressable,
  PressableProps,
  StyleProp,
  StyleSheet,
  View,
  ViewStyle,
} from 'react-native';
import { theme } from '@/theme/tokens';

/**
 * Shared Waymark Motion Primitives
 * Easing: [0.2, 0, 0, 1] standard, [0.3, 0, 0, 1.15] emphasis.
 * Durations: 150ms tap, 240ms sheets/tabs, 400ms shared-element, 120ms reduced-motion fade.
 * Animates ONLY transform and opacity.
 */
export const EASING_STANDARD = Easing.bezier(0.2, 0, 0, 1);
export const EASING_EMPHASIS = Easing.bezier(0.3, 0, 0, 1.15);

export const MOTION_DURATION = {
  tap: 150,
  sheet: 240,
  tab: 240,
  shared: 400,
  reduced: 120,
} as const;

export function useReduceMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active) setReduced(enabled);
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      active = false;
      sub.remove();
    };
  }, []);

  return reduced;
}

/**
 * Screen push-in: slides 24px with opacity fade (120ms opacity-only when reduced motion is on).
 */
export function ScreenTransition({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}): React.ReactElement {
  const reduced = useReduceMotion();
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(reduced ? 0 : 24)).current;

  useEffect(() => {
    if (reduced) {
      translateY.setValue(0);
      Animated.timing(opacity, {
        toValue: 1,
        duration: MOTION_DURATION.reduced,
        easing: EASING_STANDARD,
        useNativeDriver: true,
      }).start();
      return;
    }
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: MOTION_DURATION.sheet,
        easing: EASING_STANDARD,
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: MOTION_DURATION.sheet,
        easing: EASING_STANDARD,
        useNativeDriver: true,
      }),
    ]).start();
  }, [opacity, reduced, translateY]);

  return (
    <Animated.View style={[styles.flex, { opacity, transform: [{ translateY }] }, style]}>
      {children}
    </Animated.View>
  );
}

/**
 * List item stagger: 30ms per item, capped at 6 items (max 150ms delay).
 */
export function StaggerItem({
  index,
  children,
  style,
}: {
  index: number;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}): React.ReactElement {
  const reduced = useReduceMotion();
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(reduced ? 0 : 12)).current;
  const delay = Math.min(index, 5) * 30;

  useEffect(() => {
    if (reduced) {
      translateY.setValue(0);
      Animated.timing(opacity, {
        toValue: 1,
        duration: MOTION_DURATION.reduced,
        easing: EASING_STANDARD,
        useNativeDriver: true,
      }).start();
      return;
    }
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: MOTION_DURATION.sheet,
        delay,
        easing: EASING_STANDARD,
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: MOTION_DURATION.sheet,
        delay,
        easing: EASING_STANDARD,
        useNativeDriver: true,
      }),
    ]).start();
  }, [delay, opacity, reduced, translateY]);

  return (
    <Animated.View style={[{ opacity, transform: [{ translateY }] }, style]}>
      {children}
    </Animated.View>
  );
}

/**
 * PressScaleButton: scales to 0.97 on press (150ms, standard bezier).
 */
export function PressScaleButton({
  children,
  style,
  onPressIn,
  onPressOut,
  disabled,
  ...rest
}: PressableProps & {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}): React.ReactElement {
  const reduced = useReduceMotion();
  const scale = useRef(new Animated.Value(1)).current;

  const animate = (toValue: number) => {
    if (reduced || disabled) return;
    Animated.timing(scale, {
      toValue,
      duration: MOTION_DURATION.tap,
      easing: EASING_STANDARD,
      useNativeDriver: true,
    }).start();
  };

  return (
    <Animated.View style={{ transform: [{ scale }] }}>
      <Pressable
        disabled={disabled}
        onPressIn={(e) => {
          animate(0.97);
          onPressIn?.(e);
        }}
        onPressOut={(e) => {
          animate(1);
          onPressOut?.(e);
        }}
        style={style}
        {...rest}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
}

/**
 * SkeletonShimmer: subtle ink-100 animated sheen (transform + opacity only).
 */
export function SkeletonShimmer({
  height = 16,
  width = '100%',
  borderRadius = theme.radius.sm,
  style,
}: {
  height?: number;
  width?: number | `${number}%`;
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
}): React.ReactElement {
  const reduced = useReduceMotion();
  const shimmerOpacity = useRef(new Animated.Value(0.45)).current;

  useEffect(() => {
    if (reduced) {
      shimmerOpacity.setValue(0.7);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(shimmerOpacity, {
          toValue: 1,
          duration: 700,
          easing: EASING_STANDARD,
          useNativeDriver: true,
        }),
        Animated.timing(shimmerOpacity, {
          toValue: 0.45,
          duration: 700,
          easing: EASING_STANDARD,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [reduced, shimmerOpacity]);

  return (
    <Animated.View
      style={[
        {
          height,
          width,
          borderRadius,
          backgroundColor: theme.colors.ink100,
          opacity: shimmerOpacity,
        },
        style,
      ]}
    />
  );
}

/**
 * BadgeUnlockGlow: scales 0.6 -> 1 with emphasis easing and a single purple pulse.
 */
export function BadgeUnlockGlow({
  active,
  children,
  style,
}: {
  active: boolean;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}): React.ReactElement {
  const reduced = useReduceMotion();
  const scale = useRef(new Animated.Value(1)).current;
  const glowOpacity = useRef(new Animated.Value(0)).current;
  const hasPlayedRef = useRef(false);

  useEffect(() => {
    if (!active || hasPlayedRef.current) return;
    hasPlayedRef.current = true;
    if (reduced) {
      scale.setValue(1);
      glowOpacity.setValue(0);
      return;
    }
    scale.setValue(0.6);
    glowOpacity.setValue(0.45);
    Animated.parallel([
      Animated.timing(scale, {
        toValue: 1,
        duration: MOTION_DURATION.shared,
        easing: EASING_EMPHASIS,
        useNativeDriver: true,
      }),
      Animated.timing(glowOpacity, {
        toValue: 0,
        duration: 520,
        easing: EASING_STANDARD,
        useNativeDriver: true,
      }),
    ]).start();
  }, [active, glowOpacity, reduced, scale]);

  return (
    <View style={[styles.badgeWrap, style]}>
      <Animated.View
        pointerEvents="none"
        style={[
          styles.glowRing,
          { opacity: glowOpacity, transform: [{ scale: 1.08 }] },
        ]}
      />
      <Animated.View style={{ transform: [{ scale }] }}>{children}</Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  badgeWrap: { position: 'relative' },
  glowRing: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: theme.radius.lg,
    borderWidth: 2,
    borderColor: theme.colors.purple500,
    backgroundColor: theme.colors.purple50,
  },
});
