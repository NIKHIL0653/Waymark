import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { EASING_STANDARD } from '@/components/ui/MotionPrimitives';
import { theme } from '@/theme/tokens';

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
