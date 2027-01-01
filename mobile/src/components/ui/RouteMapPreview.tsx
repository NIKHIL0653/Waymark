import React, { useMemo } from 'react';
import { decodePolyline, RoutePolyline } from '@/components/ui/RoutePolyline';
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
 * Lightweight vector route preview for scrolling feed and profile activity lists.
 * Always renders SVG RoutePolyline on all platforms — never mounts live WebGL
 * MapLibre instances inside scrolling lists. Reserve LiveMapView strictly for
 * active recording (CheckInModal) and TripDetailModal.
 */
export function RouteMapPreview({
  encodedPolyline,
  points,
  height = 190,
  strokeColor = theme.colors.accent,
  strokeWidth = 3.5,
  showBorder = true,
  animated = false,
  accessibilityLabel = 'Route map preview',
}: RouteMapPreviewProps): React.ReactElement | null {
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

  if (coords.length < 2) {
    return null;
  }

  return (
    <RoutePolyline
      encodedPolyline={encodedPolyline}
      points={coords}
      height={height}
      strokeColor={strokeColor}
      strokeWidth={strokeWidth}
      showBorder={showBorder}
      animated={animated}
      accessibilityLabel={accessibilityLabel}
    />
  );
}
