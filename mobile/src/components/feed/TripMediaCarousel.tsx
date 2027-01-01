import React, { useMemo, useState } from 'react';
import {
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { AppImage } from '@/components/ui/AppImage';
import { RouteMapPreview } from '@/components/ui/RouteMapPreview';
import { decodePolyline } from '@/components/ui/RoutePolyline';
import type { LightboxPhoto } from '@/components/feed/PhotoLightboxModal';
import { theme } from '@/theme/tokens';

export interface CarouselMediaAsset {
  media_id: string;
  thumb_url?: string | null;
  feed_url?: string | null;
  full_url?: string | null;
}

export interface TripMediaCarouselProps {
  /** Google Encoded Polyline string (precision 5) for slide 0. */
  encodedPolyline?: string | null;
  /** Raw [lat, lng] coordinates for slide 0. */
  points?: ReadonlyArray<readonly [number, number]> | null;
  /** Server-generated signed static map snapshot URL (private GCS WebP). */
  mapSnapshotUrl?: string | null;
  /** Chronological attached media assets (feed_url 1080px shown in carousel). */
  mediaAssets?: ReadonlyArray<CarouselMediaAsset> | null;
  /** Optional single photo URL fallback for legacy Pulse posts. */
  fallbackPhotoUrl?: string | null;
  height?: number;
  accessibilityLabel?: string;
  onPressPhoto?: (photos: LightboxPhoto[], initialIndex: number) => void;
}

function isUsableImageUrl(url: string | null | undefined): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return true;
  if (trimmed.startsWith('data:image/')) return trimmed.length > 60;
  return false;
}

/**
 * Strava-style horizontal paging carousel for feed cards:
 * - Slide 0 renders the lightweight vector route snapshot when route geometry exists.
 * - Subsequent slides render chronological attached photos (feed_url 1080px variant).
 * - Displays pagination dots whenever slideCount >= 2.
 */
export function TripMediaCarousel({
  encodedPolyline,
  points,
  mapSnapshotUrl = null,
  mediaAssets,
  fallbackPhotoUrl = null,
  height = 250,
  accessibilityLabel = 'Activity media',
  onPressPhoto,
}: TripMediaCarouselProps): React.ReactElement | null {
  const { width: windowWidth } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState<number>(0);
  const [activeIndex, setActiveIndex] = useState(0);

  const decodedCoords = useMemo<Array<[number, number]>>(() => {
    const raw: Array<[number, number]> =
      encodedPolyline && encodedPolyline.length > 0
        ? decodePolyline(encodedPolyline)
        : points
          ? points.map(([lat, lng]) => [lat, lng])
          : [];
    return raw.filter(
      ([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0),
    );
  }, [encodedPolyline, points]);

  const hasSnapshot = typeof mapSnapshotUrl === 'string' && mapSnapshotUrl.trim().length > 0;
  const hasRoute = decodedCoords.length >= 2 || hasSnapshot;

  const photoSlides = useMemo(() => {
    const items: Array<{ id: string; feedUri: string; fullUri: string }> = [];
    for (const asset of mediaAssets ?? []) {
      const feedUri = isUsableImageUrl(asset.feed_url)
        ? asset.feed_url
        : isUsableImageUrl(asset.thumb_url)
          ? asset.thumb_url
          : isUsableImageUrl(asset.full_url)
            ? asset.full_url
            : null;
      const fullUri = isUsableImageUrl(asset.full_url)
        ? asset.full_url
        : isUsableImageUrl(asset.feed_url)
          ? asset.feed_url
          : isUsableImageUrl(asset.thumb_url)
            ? asset.thumb_url
            : null;
      if (feedUri && fullUri) {
        items.push({ id: asset.media_id, feedUri, fullUri });
      }
    }
    if (items.length === 0 && isUsableImageUrl(fallbackPhotoUrl)) {
      items.push({ id: 'fallback-photo', feedUri: fallbackPhotoUrl, fullUri: fallbackPhotoUrl });
    }
    return items;
  }, [fallbackPhotoUrl, mediaAssets]);

  const lightboxPhotos = useMemo<LightboxPhoto[]>(
    () => photoSlides.map((p) => ({ id: p.id, uri: p.fullUri })),
    [photoSlides],
  );

  const slideCount = (hasRoute ? 1 : 0) + photoSlides.length;
  const slideWidth = measuredWidth > 0 ? measuredWidth : windowWidth;

  if (slideCount === 0) {
    return null;
  }

  const handleScrollEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (slideWidth <= 0) return;
    const nextIdx = Math.round(event.nativeEvent.contentOffset.x / slideWidth);
    setActiveIndex(Math.max(0, Math.min(nextIdx, slideCount - 1)));
  };

  return (
    <View
      style={styles.root}
      onLayout={(e) => {
        const w = e.nativeEvent.layout.width;
        if (w > 0 && w !== measuredWidth) {
          setMeasuredWidth(w);
        }
      }}
    >
      {slideCount === 1 ? (
        hasRoute ? (
          <RouteMapPreview
            encodedPolyline={encodedPolyline}
            points={decodedCoords}
            mapSnapshotUrl={mapSnapshotUrl}
            strokeColor={theme.colors.accent}
            height={height}
            showAttribution={false}
            accessibilityLabel={accessibilityLabel}
          />
        ) : (
          <Pressable
            onPress={() => onPressPhoto?.(lightboxPhotos, 0)}
            accessibilityRole="button"
            accessibilityLabel="Open photo fullscreen"
          >
            <AppImage
              source={{ uri: photoSlides[0].feedUri }}
              style={{ width: '100%', height }}
              resizeMode="cover"
            />
          </Pressable>
        )
      ) : (
        <ScrollView
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onMomentumScrollEnd={handleScrollEnd}
          onScroll={handleScrollEnd}
          scrollEventThrottle={32}
        >
          {hasRoute ? (
            <View style={{ width: slideWidth, height }}>
              <RouteMapPreview
                encodedPolyline={encodedPolyline}
                points={decodedCoords}
                mapSnapshotUrl={mapSnapshotUrl}
                strokeColor={theme.colors.accent}
                height={height}
                showAttribution={false}
                showBorder={false}
                accessibilityLabel={accessibilityLabel}
              />
            </View>
          ) : null}

          {photoSlides.map((photo, idx) => (
            <Pressable
              key={photo.id}
              onPress={() => onPressPhoto?.(lightboxPhotos, idx)}
              style={{ width: slideWidth, height }}
              accessibilityRole="button"
              accessibilityLabel={`Open photo ${idx + 1} fullscreen`}
            >
              <AppImage
                source={{ uri: photo.feedUri }}
                style={{ width: slideWidth, height }}
                resizeMode="cover"
              />
            </Pressable>
          ))}
        </ScrollView>
      )}

      {slideCount >= 2 ? (
        <View style={styles.dotsRow} accessibilityLabel={`Slide ${activeIndex + 1} of ${slideCount}`}>
          {Array.from({ length: slideCount }).map((_, idx) => (
            <View
              key={`slide-dot-${idx}`}
              style={[styles.dot, idx === activeIndex && styles.dotActive]}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    width: '100%',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: theme.spacing[2],
    backgroundColor: theme.colors.canvas,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: theme.colors.border,
  },
  dotActive: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: theme.colors.accent,
  },
});
