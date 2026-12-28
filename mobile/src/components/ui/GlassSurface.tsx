import React from 'react';
import { Platform, StyleSheet, View, ViewStyle } from 'react-native';
import { BlurView } from 'expo-blur';
import { theme } from '@/theme/tokens';

/**
 * Light warm-paper glass surface.
 */
export function GlassSurface({
  children,
  variant = 'card',
  intensity = 32,
  style,
}: {
  children: React.ReactNode;
  variant?: 'card' | 'pill' | 'header' | 'sheet';
  intensity?: number;
  style?: ViewStyle;
}): React.ReactElement {
  const radius =
    variant === 'pill'
      ? theme.radius.pill
      : variant === 'sheet'
        ? theme.radius.xxl
        : theme.radius.lg;

  if (Platform.OS === 'web') {
    return (
      <View
        style={[
          styles.webBase,
          { borderRadius: radius },
          variant === 'header' && styles.headerRadius,
          variant === 'sheet' && styles.sheetRadius,
          style,
        ]}
      >
        {children}
      </View>
    );
  }

  return (
    <View
      style={[
        styles.nativeBase,
        { borderRadius: radius },
        variant === 'header' && styles.headerRadius,
        variant === 'sheet' && styles.sheetRadius,
        style,
      ]}
    >
      <BlurView intensity={intensity} tint="light" style={StyleSheet.absoluteFill} />
      <View style={styles.nativeTint} pointerEvents="none" />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  webBase: {
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    borderWidth: 1,
    borderColor: theme.colors.ink200,
    overflow: 'hidden',
    // @ts-expect-error web backdrop filter
    backdropFilter: 'blur(18px) saturate(140%)',
    WebkitBackdropFilter: 'blur(18px) saturate(140%)',
    ...theme.shadow.card,
  },
  nativeBase: {
    borderWidth: 1,
    borderColor: theme.colors.ink200,
    overflow: 'hidden',
    ...theme.shadow.card,
  },
  nativeTint: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(255, 255, 255, 0.78)',
  },
  headerRadius: {
    borderRadius: 0,
    borderTopWidth: 0,
    borderLeftWidth: 0,
    borderRightWidth: 0,
  },
  sheetRadius: {
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    borderBottomWidth: 0,
  },
});
