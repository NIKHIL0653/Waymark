import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { AppText } from '@/components/ui/AppText';
import { theme } from '@/theme/tokens';

export interface StatBlockProps {
  label: string;
  value: string | number;
  unit?: string;
  size?: 'lg' | 'md';
  align?: 'left' | 'center';
  style?: StyleProp<ViewStyle>;
}

/**
 * Metric display with large tabular-nums value and uppercase muted label
 * for points, distance, elevation, and stops.
 */
export function StatBlock({
  label,
  value,
  unit,
  size = 'lg',
  align = 'left',
  style,
}: StatBlockProps): React.ReactElement {
  return (
    <View style={[styles.root, align === 'center' && styles.center, style]}>
      <AppText variant="caption" color="muted" style={styles.label}>
        {label}
      </AppText>
      <View style={[styles.valueRow, align === 'center' && styles.center]}>
        <AppText
          variant="stat"
          color="primary"
          style={size === 'md' ? styles.valueMd : undefined}
        >
          {value}
        </AppText>
        {unit ? (
          <AppText variant="caption" color="secondary" style={styles.unit}>
            {unit}
          </AppText>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: theme.space.xs,
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontFamily: theme.font.sansMedium,
    fontSize: 10.5,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
  valueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: theme.space.xs,
  },
  valueMd: {
    fontSize: 22,
    lineHeight: 26,
    letterSpacing: -0.4,
  },
  unit: {
    fontFamily: theme.font.sansMedium,
    fontSize: 13,
  },
});
