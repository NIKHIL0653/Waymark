import React from 'react';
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
  style,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'accent' | 'outlineAccent' | 'secondary' | 'ghost' | 'danger';
  loading?: boolean;
  disabled?: boolean;
  style?: ViewStyle;
}): React.ReactElement {
  const bg =
    variant === 'primary' || variant === 'accent'
      ? theme.colors.accent
      : variant === 'danger'
        ? theme.colors.dangerSoft
        : variant === 'secondary'
          ? theme.colors.surfaceMuted
          : 'transparent';

  const color =
    variant === 'primary' || variant === 'accent'
      ? '#FFFFFF'
      : variant === 'outlineAccent'
        ? theme.colors.accent
        : variant === 'danger'
          ? theme.colors.danger
          : theme.colors.textPrimary;

  const borderColor =
    variant === 'primary' || variant === 'accent'
      ? 'transparent'
      : variant === 'outlineAccent'
        ? theme.colors.accent
        : variant === 'danger'
          ? '#FCA5A5'
          : theme.colors.glassBorder;

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: bg,
          borderColor,
          opacity: disabled ? 0.45 : pressed ? 0.88 : 1,
          transform: [{ scale: pressed && !disabled ? 0.99 : 1 }],
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={color} size="small" />
      ) : (
        <Text style={[styles.buttonText, { color }]}>{label}</Text>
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
    <View style={[styles.chip, { borderColor: `${color}55`, backgroundColor: `${color}14` }]}>
      <Text style={[styles.chipText, { color }]}>{label}</Text>
    </View>
  );
}

export function InputField({
  label,
  hint,
  hintTone = 'muted',
  style,
  ...props
}: TextInputProps & {
  label: string;
  hint?: string;
  hintTone?: 'muted' | 'positive' | 'danger';
}): React.ReactElement {
  const hintColor =
    hintTone === 'positive'
      ? theme.colors.positive
      : hintTone === 'danger'
        ? theme.colors.danger
        : theme.colors.textMuted;

  return (
    <View style={styles.fieldWrap}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        placeholderTextColor={theme.colors.textMuted}
        style={[styles.input, style]}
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
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  buttonText: {
    fontSize: 15,
    fontWeight: '700',
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  chipText: {
    fontSize: 11,
    fontWeight: '600',
  },
  fieldWrap: { gap: 6 },
  fieldLabel: {
    color: theme.colors.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  input: {
    height: 48,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    borderColor: '#D4D4D8',
    backgroundColor: theme.colors.surface,
    color: theme.colors.textPrimary,
    paddingHorizontal: 12,
    fontSize: 15,
  },
  hint: { fontSize: 12 },
  progressTrack: {
    height: 5,
    borderRadius: 3,
    backgroundColor: theme.colors.deep,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
  },
});
