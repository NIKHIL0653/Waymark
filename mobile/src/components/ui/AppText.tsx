import React from 'react';
import { StyleProp, Text, TextProps, TextStyle } from 'react-native';
import { theme, TypographyVariant } from '@/theme/tokens';

export type AppTextColor =
  | 'primary'
  | 'secondary'
  | 'muted'
  | 'accent'
  | 'success'
  | 'warning'
  | 'danger'
  | 'onAccent';

const COLOR_MAP: Record<AppTextColor, string> = {
  primary: theme.colors.textPrimary,
  secondary: theme.colors.textSecondary,
  muted: theme.colors.textMuted,
  accent: theme.colors.accent,
  success: theme.colors.success,
  warning: theme.colors.warning,
  danger: theme.colors.danger,
  onAccent: theme.colors.textOnAccent,
};

export interface AppTextProps extends TextProps {
  variant?: TypographyVariant;
  color?: AppTextColor;
  align?: TextStyle['textAlign'];
  style?: StyleProp<TextStyle>;
  children: React.ReactNode;
}

/**
 * Typography primitive enforcing Waymark's typography scale and color tokens.
 */
export function AppText({
  variant = 'body',
  color = 'primary',
  align,
  style,
  children,
  ...rest
}: AppTextProps): React.ReactElement {
  return (
    <Text
      style={[
        theme.typography[variant],
        { color: COLOR_MAP[color] },
        align ? { textAlign: align } : undefined,
        style,
      ]}
      {...rest}
    >
      {children}
    </Text>
  );
}
