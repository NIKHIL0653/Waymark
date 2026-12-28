import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, TextStyle, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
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
 * Minimal monochrome elevation/trail profile card (honest schematic, zero fake lake blobs).
 * Scales cleanly with `meet` so endpoints never clip on any viewport width.
 */
export function RouteSketch({
  seed = 'a',
  height = 148,
}: {
  seed?: string;
  width?: number;
  height?: number;
}): React.ReactElement {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  const variant = Math.abs(hash) % 3;

  const linePath =
    variant === 0
      ? 'M28 106 L74 88 L118 94 L162 62 L212 52 L272 34'
      : variant === 1
        ? 'M28 102 L68 78 L112 86 L158 58 L206 72 L272 44'
        : 'M28 96 L82 64 L132 76 L184 42 L228 56 L272 36';

  const areaPath = `${linePath} L272 126 L28 126 Z`;
  const endY = variant === 0 ? 34 : variant === 1 ? 44 : 36;
  const startY = variant === 0 ? 106 : variant === 1 ? 102 : 96;

  return (
    <View style={{ backgroundColor: theme.colors.mapLand, height, justifyContent: 'center' }}>
      <Svg width="100%" height={height} viewBox="0 0 300 140" preserveAspectRatio="xMidYMid meet">
        <Rect x={0} y={0} width={300} height={140} fill={theme.colors.mapLand} />

        {/* Subtle horizontal elevation gridlines */}
        <Path
          d="M20 34 H280 M20 64 H280 M20 94 H280 M20 124 H280"
          stroke={theme.colors.mapGrid}
          strokeWidth={1}
          strokeDasharray="3,4"
        />

        {/* Subtle filled area under trail elevation profile */}
        <Path d={areaPath} fill="#FFFFFF" opacity={0.04} />

        {/* Crisp monochrome trail line */}
        <Path
          d={linePath}
          fill="none"
          stroke="#EDEDED"
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Start & destination dots */}
        <Circle cx={28} cy={startY} r={4} fill="#0A0A0A" stroke="#888888" strokeWidth={1.5} />
        <Circle cx={272} cy={endY} r={7} fill="#FFFFFF" opacity={0.14} />
        <Circle cx={272} cy={endY} r={3.5} fill="#FFFFFF" />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  progressTrack: {
    width: '100%',
    borderRadius: 4,
    backgroundColor: theme.colors.surfaceRaised,
    overflow: 'hidden',
  },
  progressFill: {
    width: '100%',
    height: '100%',
    borderRadius: 4,
    transformOrigin: 'left',
  },
});
