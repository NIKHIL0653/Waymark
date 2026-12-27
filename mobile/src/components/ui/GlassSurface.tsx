import React from 'react';
import { StyleSheet, View, ViewProps } from 'react-native';
import { theme } from '@/theme/tokens';

interface GlassSurfaceProps extends ViewProps {
  variant?: 'card' | 'chrome';
  intensity?: number;
  children: React.ReactNode;
}

export function GlassSurface({
  variant = 'card',
  style,
  children,
  ...rest
}: GlassSurfaceProps): React.ReactElement {
  return (
    <View
      style={[
        variant === 'chrome' ? styles.chrome : styles.card,
        style,
      ]}
      {...rest}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.colors.surface,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
  },
  chrome: {
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    borderRadius: theme.radius.lg,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 3,
  },
});
