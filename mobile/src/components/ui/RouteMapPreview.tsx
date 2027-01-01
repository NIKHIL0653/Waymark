import React, { useMemo, useState } from 'react';
import { Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import { decodePolyline, RoutePolyline } from '@/components/ui/RoutePolyline';
import { buildStaticMapUrl, computeMercatorView } from '@/config/mapConfig';
import { theme } from '@/theme/tokens';

export interface RouteMapPreviewProps {
  /** Google Encoded Polyline string (precision 5). */
  encodedPolyline?: string | null;
  /** Raw [lat, lng] coordinate pairs (exact recorded coordinates; no trimming). */
  points?: ReadonlyArray<readonly [number, number]> | null;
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
 * Lightweight route preview for scrolling feed and profile activity lists.
 * Layers a static MapTiler raster <Image> beneath a Mercator-aligned SVG RoutePolyline
 * — zero WebGL MapLibre instances inside scrolling lists. Reserve LiveMapView strictly
 * for active recording (CheckInModal) and TripDetailModal.
 */
export function RouteMapPreview({
  encodedPolyline,
  points,
  height = 190,
  strokeColor = theme.colors.accent,
  strokeWidth = 3.5,
  padding = 28,
  showBorder = true,
  animated = false,
  accessibilityLabel = 'Route map preview',
}: RouteMapPreviewProps): React.ReactElement | null {
  const { width: windowWidth } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const [mapFailed, setMapFailed] = useState(false);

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

  const renderWidth = Math.max(200, Math.round(measuredWidth > 0 ? measuredWidth : windowWidth));
  const renderHeight = Math.max(120, Math.round(height));

  const mercatorView = useMemo(
    () => (coords.length >= 2 ? computeMercatorView(coords, renderWidth, renderHeight, padding) : null),
    [coords, padding, renderHeight, renderWidth],
  );

  const staticMapUrl = useMemo(
    () => (mercatorView && !mapFailed ? buildStaticMapUrl(mercatorView, renderWidth, renderHeight) : null),
    [mapFailed, mercatorView, renderHeight, renderWidth],
  );

  if (coords.length < 2) {
    return null;
  }

  return (
    <View
      style={[
        styles.container,
        { height },
        !showBorder && styles.noBorder,
      ]}
      onLayout={(e) => {
        const w = Math.round(e.nativeEvent.layout.width);
        if (w > 0 && Math.abs(w - measuredWidth) > 2) {
          setMeasuredWidth(w);
        }
      }}
    >
      {staticMapUrl ? (
        <Image
          source={{ uri: staticMapUrl }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
          onError={() => setMapFailed(true)}
          accessibilityIgnoresInvertColors
        />
      ) : null}
      <RoutePolyline
        encodedPolyline={encodedPolyline}
        points={coords}
        height={height}
        strokeColor={strokeColor}
        strokeWidth={strokeWidth}
        backgroundColor={staticMapUrl ? 'transparent' : theme.colors.surfaceSubtle}
        showBorder={false}
        animated={animated}
        viewWidth={renderWidth}
        viewHeight={renderHeight}
        padding={padding}
        mercatorView={staticMapUrl ? mercatorView : null}
        accessibilityLabel={accessibilityLabel}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    backgroundColor: theme.colors.surfaceSubtle,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    overflow: 'hidden',
  },
  noBorder: {
    borderTopWidth: 0,
    borderBottomWidth: 0,
  },
});
