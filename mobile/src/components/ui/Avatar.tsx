import React from 'react';
import { StyleSheet, View, ViewStyle } from 'react-native';
import { AppImage } from '@/components/ui/AppImage';
import { AppText } from '@/components/ui/AppText';
import { theme } from '@/theme/tokens';

const AVATAR_PALETTES = [
  [theme.colors.surfaceMuted, theme.colors.ink900],
  [theme.colors.surfaceSubtle, theme.colors.ink900],
  [theme.colors.border, theme.colors.ink600],
  [theme.colors.purple50, theme.colors.purple700],
  [theme.colors.ink100, theme.colors.ink900],
] as const;

function pickPalette(seed: string): readonly [string, string] {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return AVATAR_PALETTES[Math.abs(hash) % AVATAR_PALETTES.length];
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'W';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function Avatar({
  name,
  imageUrl,
  size = 40,
  ring = false,
  ringColor = theme.colors.accent,
  style,
}: {
  name: string;
  imageUrl?: string | null;
  size?: number;
  ring?: boolean;
  ringColor?: string;
  style?: ViewStyle;
}): React.ReactElement {
  const [bg, fg] = pickPalette(name || 'W');
  const fontSize = Math.max(10, Math.round(size * 0.36));

  const inner = (
    <View
      style={[
        styles.circle,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: bg,
        },
        !ring && style,
      ]}
    >
      {imageUrl && imageUrl.length > 200 ? (
        <AppImage
          source={{ uri: imageUrl }}
          style={{ width: size, height: size, borderRadius: size / 2 }}
          resizeMode="cover"
        />
      ) : (
        <AppText style={[styles.initials, { color: fg, fontSize }]}>{getInitials(name)}</AppText>
      )}
    </View>
  );

  if (!ring) return inner;

  return (
    <View
      style={[
        styles.ring,
        {
          width: size + 6,
          height: size + 6,
          borderRadius: (size + 6) / 2,
          borderColor: ringColor,
        },
        style,
      ]}
    >
      {inner}
    </View>
  );
}

const styles = StyleSheet.create({
  circle: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  ring: {
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.canvas,
  },
  initials: {
    fontFamily: theme.font.family,
    fontWeight: '500',
    letterSpacing: -0.2,
  },
});
