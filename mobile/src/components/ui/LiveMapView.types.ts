export interface MapPoint {
  lat: number;
  lng: number;
}

export interface MapCheckpoint {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  cleared?: boolean;
  active?: boolean;
}

export interface LiveMapViewProps {
  points: MapPoint[];
  userLocation?: MapPoint | null;
  /** Optional heading in degrees (0 = north, clockwise) to orient the GPS arrow. */
  userHeading?: number | null;
  checkpoints?: MapCheckpoint[];
  /** Optional explicitly selected quest/location marker (works even with 0 route points). */
  selectedLocation?: MapPoint | null;
  center?: MapPoint;
  strokeColor?: string;
  interactive?: boolean;
  showFinishPin?: boolean;
  maxZoom?: number;
  minZoom?: number;
  padding?: number;
  showAttribution?: boolean;
  height?: number | '100%';
  seed?: string;
  accessibilityLabel?: string;
}
