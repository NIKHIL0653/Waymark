import React from 'react';
import { Image as ExpoImage, type ImageContentFit, type ImageProps as ExpoImageProps } from 'expo-image';
import type { ImageStyle, StyleProp } from 'react-native';
import { theme } from '@/theme/tokens';

export interface AppImageProps extends Omit<ExpoImageProps, 'placeholder' | 'cachePolicy' | 'transition'> {
  /** Override resize behavior (`cover`, `contain`, `fill`, `scale-down`, `none`). */
  contentFit?: ImageContentFit;
  /** Optional React Native Image resizeMode alias for drop-in migration. */
  resizeMode?: 'cover' | 'contain' | 'stretch' | 'center';
  /** Cache policy; defaults to memory + disk caching for fast repeat views. */
  cachePolicy?: ExpoImageProps['cachePolicy'];
  /** Fade transition duration in ms; defaults to 150ms. */
  transition?: number;
  style?: StyleProp<ImageStyle>;
}

function mapResizeMode(resizeMode?: AppImageProps['resizeMode']): ImageContentFit | undefined {
  if (!resizeMode) return undefined;
  if (resizeMode === 'stretch') return 'fill';
  if (resizeMode === 'center') return 'none';
  return resizeMode;
}

/**
 * Themed cached image wrapper powered by expo-image:
 * - Disk + memory caching
 * - Smooth 150ms fade transition
 * - theme.colors.surfaceMuted placeholder background to prevent layout shift
 */
export const AppImage = React.memo(function AppImage({
  contentFit,
  resizeMode,
  cachePolicy = 'memory-disk',
  transition = 150,
  style,
  ...rest
}: AppImageProps): React.ReactElement {
  const resolvedFit = contentFit ?? mapResizeMode(resizeMode) ?? 'cover';

  return (
    <ExpoImage
      cachePolicy={cachePolicy}
      transition={transition}
      contentFit={resolvedFit}
      style={[{ backgroundColor: theme.colors.surfaceMuted }, style]}
      {...rest}
    />
  );
});
