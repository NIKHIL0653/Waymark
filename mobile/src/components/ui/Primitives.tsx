import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TextInputProps,
  View,
  ViewStyle,
} from 'react-native';
import { theme } from '@/theme/tokens';

export function Button({
  label,
  onPress,
  variant = 'primary',
  loading = false,
  disabled = false,
  icon,
  style,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'accent' | 'outlineAccent' | 'secondary' | 'ghost' | 'danger' | 'social';
  loading?: boolean;
  disabled?: boolean;
  icon?: React.ReactNode;
  style?: ViewStyle;
}): React.ReactElement {
  const bg =
    variant === 'primary' || variant === 'accent'
      ? theme.colors.accent
      : variant === 'danger'
        ? theme.colors.dangerSoft
        : variant === 'secondary'
          ? theme.colors.surfaceRaised
          : variant === 'social'
            ? theme.colors.surfaceMuted
            : 'transparent';

  const color =
    variant === 'primary' || variant === 'accent'
      ? theme.colors.textOnAccent
      : variant === 'outlineAccent'
        ? theme.colors.accent
        : variant === 'danger'
          ? theme.colors.danger
          : theme.colors.textPrimary;

  const borderColor =
    variant === 'primary' || variant === 'accent'
      ? 'transparent'
      : variant === 'outlineAccent'
        ? theme.colors.accentBorder
        : variant === 'danger'
          ? theme.colors.accentBorder
          : variant === 'social'
            ? theme.colors.glassHighlight
            : variant === 'ghost'
              ? 'transparent'
              : theme.colors.glassBorder;

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.button,
        (variant === 'primary' || variant === 'accent') && !disabled && theme.shadow.glowAccent,
        {
          backgroundColor: disabled
            ? theme.colors.surfaceMuted
            : pressed && (variant === 'primary' || variant === 'accent')
              ? theme.colors.accentPressed
              : bg,
          borderColor: disabled ? 'rgba(255,255,255,0.08)' : borderColor,
          opacity: pressed && !disabled ? 0.88 : 1,
          transform: [{ scale: pressed && !disabled ? 0.985 : 1 }],
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={disabled ? theme.colors.textMuted : color} size="small" />
      ) : (
        <View style={styles.innerRow}>
          {icon ? <View style={styles.iconSlot}>{icon}</View> : null}
          <Text style={[styles.buttonText, { color: disabled ? theme.colors.textMuted : color }]}>{label}</Text>
        </View>
      )}
    </Pressable>
  );
}

export function BadgeChip({
  label,
  color = theme.colors.accent,
}: {
  label: string;
  color?: string;
}): React.ReactElement {
  return (
    <View style={[styles.chip, { borderColor: `${color}48`, backgroundColor: `${color}1A` }]}>
      <Text style={[styles.chipText, { color }]}>{label}</Text>
    </View>
  );
}

export function InputField({
  label,
  hint,
  hintTone = 'muted',
  style,
  onFocus,
  onBlur,
  ...props
}: TextInputProps & {
  label: string;
  hint?: string;
  hintTone?: 'muted' | 'positive' | 'danger';
}): React.ReactElement {
  const [focused, setFocused] = useState(false);

  const hintColor =
    hintTone === 'positive'
      ? theme.colors.accent
      : hintTone === 'danger'
        ? theme.colors.accent
        : theme.colors.textMuted;

  return (
    <View style={styles.fieldWrap}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        placeholderTextColor={theme.colors.textMuted}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        style={[
          styles.input,
          focused && styles.inputFocused,
          style,
        ]}
        {...props}
      />
      {hint ? <Text style={[styles.hint, { color: hintColor }]}>{hint}</Text> : null}
    </View>
  );
}

export function ProgressBar({
  value,
  color = theme.colors.accent,
}: {
  value: number;
  color?: string;
}): React.ReactElement {
  const clamped = Math.max(0, Math.min(1, value));
  return (
    <View style={styles.progressTrack}>
      <View style={[styles.progressFill, { width: `${clamped * 100}%`, backgroundColor: color }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    height: 48,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  innerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  iconSlot: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: {
    fontFamily: theme.font.family,
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: -0.1,
  },
  chip: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  chipText: {
    fontFamily: theme.font.family,
    fontSize: 11,
    fontWeight: '500',
    letterSpacing: 0.1,
  },
  fieldWrap: { gap: 6 },
  fieldLabel: {
    fontFamily: theme.font.family,
    color: theme.colors.textSecondary,
    fontSize: 13,
    fontWeight: '400',
  },
  input: {
    fontFamily: theme.font.family,
    height: 42,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceMuted,
    color: theme.colors.textPrimary,
    paddingHorizontal: 12,
    fontSize: 13.5,
    fontWeight: '400',
  },
  inputFocused: {
    borderColor: theme.colors.accent,
    backgroundColor: theme.colors.surfaceRaised,
  },
  hint: { fontSize: 12 },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: theme.colors.surfaceRaised,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
  },
});
