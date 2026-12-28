import React from 'react';
import { Platform, StyleSheet, View, ViewProps } from 'react-native';
import { BlurView } from 'expo-blur';
import { theme } from '@/theme/tokens';

interface GlassSurfaceProps extends ViewProps {
  variant?: 'card' | 'chrome' | 'pill';
  intensity?: number;
  children: React.ReactNode;
}

/**
 * Native + Web Liquid Glass surface inspired by bilalgursen/liquid-glass.
 * Combines frosted backdrop blur, subtle translucent refraction, and a crisp
 * top-edge specular hairline highlight — keeping zero extra dependencies.
 */
export function GlassSurface({
  variant = 'card',
  intensity = 42,
  style,
  children,
  ...rest
}: GlassSurfaceProps): React.ReactElement {
  if (variant === 'card') {
    return (
      <View style={[styles.card, style]} {...rest}>
        <View style={styles.specularEdge} pointerEvents="none" />
        {children}
      </View>
    );
  }

  const containerStyle = variant === 'pill' ? styles.pill : styles.chrome;

  if (Platform.OS === 'web') {
    return (
      <View style={[containerStyle, styles.webBlur, style]} {...rest}>
        <View style={styles.specularEdgePill} pointerEvents="none" />
        {children}
      </View>
    );
  }

  return (
    <View style={[containerStyle, styles.nativeClip, style]} {...rest}>
      <BlurView intensity={intensity} tint="light" style={StyleSheet.absoluteFill} />
      <View style={styles.blurOverlay} pointerEvents="none" />
      <View style={styles.specularEdgePill} pointerEvents="none" />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  nativeClip: {
    overflow: 'hidden',
  },
  card: {
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
    borderRadius: theme.radius.lg,
    overflow: 'hidden',
    ...theme.shadow.card,
  },
  chrome: {
    backgroundColor: theme.colors.glassFillElevated,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    borderRadius: theme.radius.lg,
    overflow: 'hidden',
    ...theme.shadow.float,
  },
  pill: {
    backgroundColor: theme.colors.glassFill,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    borderRadius: theme.radius.pill,
    overflow: 'hidden',
    ...theme.shadow.float,
  },
  webBlur: {
    // @ts-expect-error backdropFilter and boxShadow are supported on react-native-web
    backdropFilter: 'blur(24px) saturate(140%)',
    boxShadow: '0 12px 30px rgba(23,26,24,0.12)',
  },
  blurOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(255, 255, 255, 0.44)',
  },
  specularEdge: {
    position: 'absolute',
    top: 0,
    left: 16,
    right: 16,
    height: 1,
    backgroundColor: theme.colors.glassHighlight,
  },
  specularEdgePill: {
    position: 'absolute',
    top: 0,
    left: 20,
    right: 20,
    height: 1,
    backgroundColor: theme.colors.glassHighlight,
  },
});
