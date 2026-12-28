import React, { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, TextStyle, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { EASING_STANDARD } from '@/components/ui/MotionPrimitives';
import { theme } from '@/theme/tokens';

export function NumberTicker({
  value,
  suffix = '',
  style,
}: {
  value: number;
  suffix?: string;
  style?: TextStyle;
}): React.ReactElement {
  const anim = useRef(new Animated.Value(0)).current;
  const [display, setDisplay] = useState(value);

  useEffect(() => {
    const id = anim.addListener(({ value: v }) => setDisplay(Math.round(v)));
    Animated.timing(anim, {
      toValue: value,
      duration: 420,
      easing: EASING_STANDARD,
      useNativeDriver: false,
    }).start();
    return () => anim.removeListener(id);
  }, [anim, value]);

  return (
    <Text style={[{ fontVariant: ['tabular-nums'] }, style]}>
      {display.toLocaleString()}
      {suffix}
    </Text>
  );
}

export function StepProgressBar({
  progress,
  height = 4,
  color = theme.colors.purple500,
}: {
  progress: number;
  height?: number;
  color?: string;
}): React.ReactElement {
  const scaleX = useRef(new Animated.Value(Math.max(0.05, Math.min(1, progress)))).current;

  useEffect(() => {
    Animated.timing(scaleX, {
      toValue: Math.max(0.04, Math.min(1, progress)),
      duration: 240,
      easing: EASING_STANDARD,
      useNativeDriver: true,
    }).start();
  }, [progress, scaleX]);

  return (
    <View style={[styles.progressTrack, { height }]}>
      <Animated.View style={[styles.progressFill, { backgroundColor: color, transform: [{ scaleX }] }]} />
    </View>
  );
}

/**
 * Editorial warm-paper topographic route sketch with crisp purple trail stroke.
 */
export function RouteSketch({
  seed = 'a',
  height = 148,
  compact = false,
}: {
  seed?: string;
  width?: number;
  height?: number;
  compact?: boolean;
}): React.ReactElement {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  const variant = Math.abs(hash) % 3;

  const linePath =
    variant === 0
      ? 'M24 108 C64 96, 86 68, 134 78 C182 88, 212 44, 276 34'
      : variant === 1
        ? 'M24 98 C72 64, 118 96, 166 56 C206 24, 238 66, 276 42'
        : 'M24 104 C66 86, 108 48, 152 62 C196 76, 224 42, 276 32';

  const endY = variant === 0 ? 34 : variant === 1 ? 42 : 32;
  const startY = variant === 0 ? 108 : variant === 1 ? 98 : 104;

  return (
    <View
      style={{
        backgroundColor: theme.colors.mapLand,
        height,
        width: '100%',
        justifyContent: 'center',
        overflow: 'hidden',
      }}
    >
      <Svg
        width="100%"
        height={height}
        viewBox="0 0 300 140"
        preserveAspectRatio={compact ? 'xMidYMid slice' : 'xMidYMid meet'}
      >
        <Rect x={0} y={0} width={300} height={140} fill={theme.colors.mapLand} />

        {/* Subtle topographic contour lines */}
        <Path
          d="M-10 38 Q90 10 180 42 T320 28"
          fill="none"
          stroke={theme.colors.ink200}
          strokeWidth={1}
        />
        <Path
          d="M-10 74 Q110 46 196 80 T320 66"
          fill="none"
          stroke={theme.colors.ink200}
          strokeWidth={1}
        />
        <Path
          d="M-10 112 Q84 92 170 116 T320 104"
          fill="none"
          stroke={theme.colors.ink200}
          strokeWidth={1}
        />

        {/* Crisp route line */}
        <Path
          d={linePath}
          fill="none"
          stroke={theme.colors.purple500}
          strokeWidth={compact ? 5.5 : 3}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Start & end markers */}
        <Circle
          cx={24}
          cy={startY}
          r={compact ? 7 : 4.5}
          fill={theme.colors.surface}
          stroke={theme.colors.ink900}
          strokeWidth={compact ? 2.5 : 2}
        />
        <Circle
          cx={276}
          cy={endY}
          r={compact ? 11 : 8}
          fill={theme.colors.purple500}
          opacity={0.18}
        />
        <Circle
          cx={276}
          cy={endY}
          r={compact ? 6.5 : 4.5}
          fill={theme.colors.purple500}
        />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  progressTrack: {
    width: '100%',
    borderRadius: 4,
    backgroundColor: theme.colors.ink100,
    overflow: 'hidden',
  },
  progressFill: {
    width: '100%',
    height: '100%',
    borderRadius: 4,
    transformOrigin: 'left',
  },
});
