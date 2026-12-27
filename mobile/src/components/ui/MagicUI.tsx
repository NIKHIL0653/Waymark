import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, TextStyle, View } from 'react-native';
import Svg, { Path, Polygon, Rect } from 'react-native-svg';
import { theme } from '@/theme/tokens';

const EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1);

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
      duration: 460,
      easing: EASE_OUT,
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
  color = theme.colors.accent,
}: {
  progress: number;
  height?: number;
  color?: string;
}): React.ReactElement {
  const scaleX = useRef(new Animated.Value(Math.max(0.05, Math.min(1, progress)))).current;

  useEffect(() => {
    Animated.timing(scaleX, {
      toValue: Math.max(0.04, Math.min(1, progress)),
      duration: 280,
      easing: EASE_OUT,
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
 * Strava-inspired light vector map card with park/water shapes and a bold orange route loop.
 */
export function RouteSketch({
  seed = 'a',
  height = 176,
}: {
  seed?: string;
  width?: number;
  height?: number;
}): React.ReactElement {
  const variant = seed.charCodeAt(seed.length - 1) % 3;
  const routePath =
    variant === 0
      ? 'M68 42 C100 22, 198 16, 232 42 C258 62, 250 116, 212 132 C170 150, 96 144, 68 112 C48 90, 44 58, 68 42 Z'
      : variant === 1
        ? 'M52 126 C72 62, 128 24, 184 36 C228 46, 258 84, 240 120 C222 152, 124 148, 52 126 Z'
        : 'M42 128 L88 94 L124 106 L168 58 L212 66 L258 34';

  const isClosed = variant !== 2;

  return (
    <Svg width="100%" height={height} viewBox="0 0 300 160" preserveAspectRatio="xMidYMid slice">
      {/* Base land */}
      <Rect x={0} y={0} width={300} height={160} fill={theme.colors.mapLand} />
      {/* Subtle park green zones */}
      <Polygon points="0,0 130,0 110,70 0,90" fill={theme.colors.mapPark} opacity={0.65} />
      <Polygon points="195,95 300,75 300,160 175,160" fill={theme.colors.mapPark} opacity={0.75} />
      {/* Crisp road grid */}
      <Path
        d="M0 36 L300 14 M0 128 L300 142 M48 0 L76 160 M238 0 L214 160 M138 0 L152 160"
        stroke={theme.colors.mapRoad}
        strokeWidth={6}
      />
      <Path
        d="M0 82 L300 68"
        stroke={theme.colors.mapRoad}
        strokeWidth={4}
      />
      {/* Central lake / pond water polygon */}
      {isClosed ? (
        <Path
          d={routePath}
          fill={theme.colors.mapWater}
          stroke={theme.colors.mapPark}
          strokeWidth={10}
          strokeLinejoin="round"
        />
      ) : null}
      {/* Vivid Strava-style orange route polyline */}
      <Path
        d={routePath}
        fill="none"
        stroke={theme.colors.accent}
        strokeWidth={4.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Subtle double-lap hand-drawn feel */}
      <Path
        d={routePath}
        fill="none"
        stroke="#EA580C"
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
        transform="translate(2, 1.5)"
        opacity={0.7}
      />
    </Svg>
  );
}

const styles = StyleSheet.create({
  progressTrack: {
    width: '100%',
    borderRadius: 4,
    backgroundColor: theme.colors.deep,
    overflow: 'hidden',
  },
  progressFill: {
    width: '100%',
    height: '100%',
    borderRadius: 4,
    transformOrigin: 'left',
  },
});
