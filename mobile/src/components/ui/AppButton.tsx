import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { theme } from '@/theme/tokens';

export type AppButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type AppButtonSize = 'md' | 'sm';

export interface AppButtonProps {
  label: string;
  onPress: () => void;
  variant?: AppButtonVariant;
  size?: AppButtonSize;
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  haptic?: boolean;
  icon?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

/**
 * Strava-style button primitive with Waymark Indigo Purple primary,
 * outlined pill secondary, ghost, and danger variants plus haptics.
 */
export function AppButton({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  fullWidth = false,
  haptic = true,
  icon,
  style,
  accessibilityLabel,
}: AppButtonProps): React.ReactElement {
  const isDisabled = disabled || loading;

  const handlePress = () => {
    if (isDisabled) return;
    if (haptic) {
      const styleFeedback =
        variant === 'primary' || variant === 'danger'
          ? Haptics.ImpactFeedbackStyle.Light
          : Haptics.ImpactFeedbackStyle.Soft;
      void Haptics.impactAsync(styleFeedback).catch(() => {});
    }
    onPress();
  };

  const getPalette = (pressed: boolean) => {
    if (isDisabled) {
      return {
        bg: theme.colors.surfaceMuted,
        fg: theme.colors.textMuted,
        border: theme.colors.border,
      };
    }
    switch (variant) {
      case 'primary':
        return {
          bg: pressed ? theme.colors.accentDark : theme.colors.accent,
          fg: theme.colors.textOnAccent,
          border: 'transparent',
        };
      case 'secondary':
        return {
          bg: pressed ? theme.colors.surfaceSubtle : theme.colors.canvas,
          fg: theme.colors.textPrimary,
          border: theme.colors.border,
        };
      case 'ghost':
        return {
          bg: pressed ? theme.colors.surfaceMuted : 'transparent',
          fg: theme.colors.accent,
          border: 'transparent',
        };
      case 'danger':
        return {
          bg: pressed ? theme.colors.dangerSoft : theme.colors.danger,
          fg: pressed ? theme.colors.danger : theme.colors.textOnAccent,
          border: pressed ? theme.colors.danger : 'transparent',
        };
    }
  };

  return (
    <Pressable
      onPress={handlePress}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      style={({ pressed }) => {
        const palette = getPalette(pressed);
        return [
          styles.base,
          size === 'sm' ? styles.sm : styles.md,
          variant === 'secondary' ? styles.pill : styles.rounded,
          fullWidth && styles.fullWidth,
          {
            backgroundColor: palette.bg,
            borderColor: palette.border,
            borderWidth: palette.border === 'transparent' ? 0 : 1,
          },
          pressed && !isDisabled && styles.pressed,
          style,
        ];
      }}
    >
      {({ pressed }) => {
        const palette = getPalette(pressed);
        if (loading) {
          return <ActivityIndicator color={palette.fg} size="small" />;
        }
        return (
          <View style={styles.innerRow}>
            {icon ? <View style={styles.iconSlot}>{icon}</View> : null}
            <Text style={[styles.label, size === 'sm' && styles.labelSm, { color: palette.fg }]}>
              {label}
            </Text>
          </View>
        );
      }}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
  },
  md: {
    height: 46,
    paddingHorizontal: theme.space.xl,
  },
  sm: {
    height: 36,
    paddingHorizontal: theme.space.lg,
  },
  rounded: {
    borderRadius: theme.radius.md,
  },
  pill: {
    borderRadius: theme.radius.pill,
  },
  fullWidth: {
    width: '100%',
  },
  pressed: {
    transform: [{ scale: 0.985 }],
  },
  innerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.space.sm,
  },
  iconSlot: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontFamily: theme.font.sansSemibold,
    fontSize: 14.5,
    letterSpacing: -0.1,
  },
  labelSm: {
    fontSize: 13,
  },
});
