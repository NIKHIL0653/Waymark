import React, { useEffect, useMemo, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { AppText } from '@/components/ui/AppText';
import { decodePolyline, RoutePolyline } from '@/components/ui/RoutePolyline';
import { theme } from '@/theme/tokens';

export interface RouteMapPreviewProps {
  /** Google Encoded Polyline string (precision 5). */
  encodedPolyline?: string | null;
  /** Raw [lat, lng] coordinate pairs (exact recorded coordinates; no trimming). */
  points?: ReadonlyArray<readonly [number, number]> | null;
  /** Server-generated signed static map snapshot URL (private GCS WebP). */
  mapSnapshotUrl?: string | null;
  height?: number;
  strokeColor?: string;
  strokeWidth?: number;
  maxZoom?: number;
  padding?: number;
  showAttribution?: boolean;
  showBorder?: boolean;
  animated?: boolean;
  accessibilityLabel?: string;
}

/**
 * Strava-style two-layer route preview for scrolling feed and profile activity lists:
 * - Layer 1 (always mounted underneath immediately): neutral background + vector RoutePolyline.
 * - Layer 2 (overlaid when mapSnapshotUrl is present and has not errored): opaque Image
 *   that reveals cleanly on onLoad to completely cover Layer 1 with zero double/misaligned line.
 * Zero WebGL MapLibre instances and zero client-side MapTiler static URLs.
 */
export function RouteMapPreview({
  encodedPolyline,
  points,
  mapSnapshotUrl = null,
  height = 240,
  strokeColor = theme.colors.accent,
  strokeWidth = 3.5,
  showBorder = true,
  animated = false,
  accessibilityLabel = 'Route map preview',
}: RouteMapPreviewProps): React.ReactElement | null {
  const [snapshotLoaded, setSnapshotLoaded] = useState(false);
  const [snapshotFailed, setSnapshotFailed] = useState(false);

  useEffect(() => {
    setSnapshotLoaded(false);
    setSnapshotFailed(false);
  }, [mapSnapshotUrl]);

  const coords = useMemo<Array<[number, number]>>(() => {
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

  const usableSnapshotUrl =
    typeof mapSnapshotUrl === 'string' && mapSnapshotUrl.trim().length > 0 && !snapshotFailed
      ? mapSnapshotUrl.trim()
      : null;

  if (!usableSnapshotUrl && coords.length < 2) {
    return null;
  }

  return (
    <View
      style={[
        styles.container,
        { height },
        !showBorder && styles.noBorder,
      ]}
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
    >
      {coords.length >= 2 ? (
        <RoutePolyline
          encodedPolyline={encodedPolyline}
          points={coords}
          height={height}
          strokeColor={strokeColor}
          strokeWidth={strokeWidth}
          backgroundColor={theme.colors.surfaceMuted}
          showBorder={false}
          animated={animated}
          accessibilityLabel={accessibilityLabel}
        />
      ) : null}

      {usableSnapshotUrl ? (
        <Image
          source={{ uri: usableSnapshotUrl }}
          style={[styles.snapshotOverlay, { opacity: snapshotLoaded ? 1 : 0 }]}
          resizeMode="cover"
          onLoad={() => setSnapshotLoaded(true)}
          onError={() => {
            setSnapshotLoaded(false);
            setSnapshotFailed(true);
          }}
          accessibilityIgnoresInvertColors
        />
      ) : null}

      {usableSnapshotUrl && snapshotLoaded ? (
        <View style={styles.attributionBadge} pointerEvents="none">
          <AppText variant="caption" style={styles.attributionText}>
            {'\u00A9 OpenStreetMap \u00B7 \u00A9 OpenMapTiles \u00B7 Geoapify'}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    backgroundColor: theme.colors.surfaceMuted,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    overflow: 'hidden',
  },
  noBorder: {
    borderTopWidth: 0,
    borderBottomWidth: 0,
  },
  snapshotOverlay: {
    ...StyleSheet.absoluteFillObject,
    width: '100%',
    height: '100%',
    backgroundColor: theme.colors.surfaceMuted,
  },
  attributionBadge: {
    position: 'absolute',
    right: theme.spacing[1],
    bottom: theme.spacing[1],
    backgroundColor: 'rgba(255, 255, 255, 0.85)',
    borderRadius: theme.radius.sm,
    paddingHorizontal: theme.spacing[1],
    paddingVertical: 1,
  },
  attributionText: {
    fontSize: 9,
    lineHeight: 12,
    color: theme.colors.textSecondary,
  },
});
