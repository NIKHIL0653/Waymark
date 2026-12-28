import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { theme } from '@/theme/tokens';

export type SurfaceCardVariant = 'outlined' | 'subtle' | 'section';

export interface SurfaceCardProps {
  children: React.ReactNode;
  variant?: SurfaceCardVariant;
  padded?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Clean flat white card with #E5E7EB hairline border or subtle section divider,
 * matching Strava's crisp layout.
 */
export function SurfaceCard({
  children,
  variant = 'outlined',
  padded = true,
  style,
}: SurfaceCardProps): React.ReactElement {
  return (
    <View
      style={[
        styles.base,
        variant === 'outlined' && styles.outlined,
        variant === 'subtle' && styles.subtle,
        variant === 'section' && styles.section,
        padded && styles.padded,
        style,
      ]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    width: '100%',
  },
  outlined: {
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.md,
  },
  subtle: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.md,
  },
  section: {
    backgroundColor: theme.colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
  },
  padded: {
    padding: theme.space.lg,
  },
});
