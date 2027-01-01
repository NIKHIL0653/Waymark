import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import type { CameraRef } from '@maplibre/maplibre-react-native';
import { RoutePolyline } from '@/components/ui/RoutePolyline';
import {
  clampMapZoom,
  getMapProviderConfig,
  MAX_MAP_ZOOM,
  MIN_MAP_ZOOM,
  resolveMapStyleUrl,
} from '@/config/mapConfig';
import { theme } from '@/theme/tokens';
import type { LiveMapViewProps, MapCheckpoint, MapPoint } from './LiveMapView.types';

export type { LiveMapViewProps, MapCheckpoint, MapPoint } from './LiveMapView.types';

const DEFAULT_CENTER: MapPoint = { lat: 22.527571, lng: 88.388681 };
const FIT_DEBOUNCE_MS = 350;
const EARTH_RADIUS_M = 6371000;

const SRC_CP_RINGS = 'wm-cp-rings';
const SRC_ROUTE = 'wm-route';
const SRC_CP_DOTS = 'wm-cp-dots';
const SRC_ENDPOINTS = 'wm-endpoints';
const SRC_SELECTED = 'wm-selected';

type MapLibreModule = typeof import('@maplibre/maplibre-react-native');
type FeatureCollection = GeoJSON.FeatureCollection<GeoJSON.Geometry>;

interface Bounds {
  ne: [number, number];
  sw: [number, number];
}

function isRunningInExpoGo(): boolean {
  try {
    return (
      Constants.executionEnvironment === ExecutionEnvironment.StoreClient ||
      Constants.appOwnership === 'expo'
    );
  } catch {
    return true;
  }
}

let cachedMapLibre: MapLibreModule | null | undefined;

function getNativeMapLibre(): MapLibreModule | null {
  if (cachedMapLibre !== undefined) {
    return cachedMapLibre;
  }
  if (isRunningInExpoGo()) {
    cachedMapLibre = null;
    return null;
  }
  try {
    // Lazy require avoids TurboModule/NativeModule evaluation crashes inside Expo Go.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@maplibre/maplibre-react-native') as MapLibreModule;
    if (!mod || !mod.MapView || !mod.Camera || !mod.ShapeSource || !mod.LineLayer) {
      cachedMapLibre = null;
      return null;
    }
    cachedMapLibre = mod;
    return cachedMapLibre;
  } catch {
    cachedMapLibre = null;
    return null;
  }
}

function isValidPoint(p: MapPoint | null | undefined): p is MapPoint {
  return Boolean(
    p &&
      Number.isFinite(p.lat) &&
      Number.isFinite(p.lng) &&
      p.lat >= -90 &&
      p.lat <= 90 &&
      p.lng >= -180 &&
      p.lng <= 180 &&
      !(p.lat === 0 && p.lng === 0),
  );
}

function emptyFC(): FeatureCollection {
  return { type: 'FeatureCollection', features: [] };
}

function circlePolygon(lat: number, lng: number, radiusMeters: number, steps = 32): number[][] {
  const safeRadius = Math.max(radiusMeters, 15);
  const latRad = (lat * Math.PI) / 180;
  const dLat = (safeRadius / EARTH_RADIUS_M) * (180 / Math.PI);
  const dLng = dLat / Math.max(Math.cos(latRad), 0.01);
  const ring: number[][] = [];
  for (let i = 0; i <= steps; i += 1) {
    const theta = (i / steps) * Math.PI * 2;
    ring.push([lng + Math.cos(theta) * dLng, lat + Math.sin(theta) * dLat]);
  }
  return ring;
}

function buildRouteFC(points: MapPoint[]): FeatureCollection {
  if (points.length < 2) return emptyFC();
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: points.map((p) => [p.lng, p.lat]),
        },
      },
    ],
  };
}

function buildEndpointsFC(points: MapPoint[], showFinishPin: boolean): FeatureCollection {
  if (points.length < 2) return emptyFC();
  const start = points[0];
  const features: GeoJSON.Feature<GeoJSON.Geometry>[] = [
    {
      type: 'Feature',
      properties: { kind: 'start' },
      geometry: { type: 'Point', coordinates: [start.lng, start.lat] },
    },
  ];
  if (showFinishPin) {
    const end = points[points.length - 1];
    features.push({
      type: 'Feature',
      properties: { kind: 'finish' },
      geometry: { type: 'Point', coordinates: [end.lng, end.lat] },
    });
  }
  return { type: 'FeatureCollection', features };
}

function buildCheckpointRingsFC(checkpoints: MapCheckpoint[]): FeatureCollection {
  if (checkpoints.length === 0) return emptyFC();
  return {
    type: 'FeatureCollection',
    features: checkpoints.map((cp) => {
      const color = cp.cleared
        ? theme.colors.success
        : cp.active
          ? theme.colors.purple500
          : theme.colors.ink400;
      return {
        type: 'Feature',
        properties: {
          color,
          fillOpacity: cp.active ? 0.14 : 0.06,
          lineWidth: cp.active ? 2 : 1.5,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [circlePolygon(cp.lat, cp.lng, cp.radiusMeters || 100)],
        },
      };
    }),
  };
}

function buildCheckpointDotsFC(checkpoints: MapCheckpoint[]): FeatureCollection {
  if (checkpoints.length === 0) return emptyFC();
  return {
    type: 'FeatureCollection',
    features: checkpoints.map((cp) => ({
      type: 'Feature',
      properties: {
        id: cp.id,
        name: cp.name,
        color: cp.cleared
          ? theme.colors.success
          : cp.active
            ? theme.colors.purple500
            : theme.colors.ink400,
        radius: cp.active ? 7 : 5,
        active: Boolean(cp.active),
      },
      geometry: { type: 'Point', coordinates: [cp.lng, cp.lat] },
    })),
  };
}

function buildSinglePointFC(point: MapPoint | null): FeatureCollection {
  if (!isValidPoint(point)) return emptyFC();
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry: { type: 'Point', coordinates: [point.lng, point.lat] },
      },
    ],
  };
}

function computeCheckpointBounds(checkpoints: MapCheckpoint[]): Bounds | null {
  if (checkpoints.length === 0) return null;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const cp of checkpoints) {
    const padMeters = Math.max(cp.radiusMeters || 40, 25);
    const latRad = (cp.lat * Math.PI) / 180;
    const dLat = (padMeters / EARTH_RADIUS_M) * (180 / Math.PI);
    const dLng = dLat / Math.max(Math.cos(latRad), 0.01);
    minLat = Math.min(minLat, cp.lat - dLat);
    maxLat = Math.max(maxLat, cp.lat + dLat);
    minLng = Math.min(minLng, cp.lng - dLng);
    maxLng = Math.max(maxLng, cp.lng + dLng);
  }
  return { ne: [maxLng, maxLat], sw: [minLng, minLat] };
}

function computeAllBounds(
  points: MapPoint[],
  checkpoints: MapCheckpoint[],
  userLocation: MapPoint | null,
  selectedLocation: MapPoint | null,
): Bounds | null {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  let count = 0;

  const extend = (lat: number, lng: number) => {
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
    minLng = Math.min(minLng, lng);
    maxLng = Math.max(maxLng, lng);
    count += 1;
  };

  for (const pt of points) extend(pt.lat, pt.lng);
  for (const cp of checkpoints) extend(cp.lat, cp.lng);
  if (userLocation) extend(userLocation.lat, userLocation.lng);
  if (selectedLocation) extend(selectedLocation.lat, selectedLocation.lng);

  if (count === 0) return null;
  return { ne: [maxLng, maxLat], sw: [minLng, minLat] };
}

function UserDiamondMarker(): React.ReactElement {
  return (
    <View style={styles.userMarkerWrap} pointerEvents="none">
      <View style={styles.userHalo} />
      <View style={styles.userDiamond} />
    </View>
  );
}

/**
 * Native LiveMapView adapter with @maplibre/maplibre-react-native parity.
 *
 * Falls back cleanly to the lightweight SVG RoutePolyline ONLY when:
 * - Running inside Expo Go (where custom native modules are absent),
 * - `EXPO_PUBLIC_MAPTILER_KEY` is unset, or
 * - Map style loading fails at runtime.
 */
export function LiveMapView({
  points,
  userLocation = null,
  checkpoints = [],
  selectedLocation = null,
  center = DEFAULT_CENTER,
  strokeColor = theme.colors.purple500,
  interactive = true,
  showFinishPin = false,
  maxZoom = MAX_MAP_ZOOM,
  minZoom = MIN_MAP_ZOOM,
  padding = 28,
  showAttribution = true,
  height = '100%',
  accessibilityLabel = 'Live route map preview',
}: LiveMapViewProps): React.ReactElement {
  const cameraRef = useRef<CameraRef | null>(null);
  const fitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasFittedRef = useRef(false);
  const lastSelectedKeyRef = useRef('');
  const lastCheckpointsKeyRef = useRef('');
  const hasCenteredFreeWalkUserRef = useRef(false);

  const [mapFailed, setMapFailed] = useState(false);

  const hasMapTilerKey = useMemo(() => getMapProviderConfig().hasKey, []);
  const styleUrl = useMemo(() => (hasMapTilerKey ? resolveMapStyleUrl() : null), [hasMapTilerKey]);
  const mapLibre = useMemo(
    () => (hasMapTilerKey && styleUrl ? getNativeMapLibre() : null),
    [hasMapTilerKey, styleUrl],
  );

  const effectiveMinZoom = Math.max(MIN_MAP_ZOOM, Math.min(minZoom, MAX_MAP_ZOOM));
  const effectiveMaxZoom = clampMapZoom(maxZoom, MAX_MAP_ZOOM);

  const safePoints = useMemo(() => points.filter(isValidPoint), [points]);
  const safeCheckpoints = useMemo(
    () => checkpoints.filter((c) => isValidPoint({ lat: c.lat, lng: c.lng })),
    [checkpoints],
  );
  const safeUserLoc = useMemo(() => (isValidPoint(userLocation) ? userLocation : null), [userLocation]);
  const safeSelected = useMemo(
    () => (isValidPoint(selectedLocation) ? selectedLocation : null),
    [selectedLocation],
  );

  const routeFC = useMemo(() => buildRouteFC(safePoints), [safePoints]);
  const endpointsFC = useMemo(
    () => buildEndpointsFC(safePoints, showFinishPin),
    [safePoints, showFinishPin],
  );
  const cpRingsFC = useMemo(() => buildCheckpointRingsFC(safeCheckpoints), [safeCheckpoints]);
  const cpDotsFC = useMemo(() => buildCheckpointDotsFC(safeCheckpoints), [safeCheckpoints]);
  const selectedFC = useMemo(() => buildSinglePointFC(safeSelected), [safeSelected]);

  const initialCenter = useMemo<[number, number]>(() => {
    const start =
      safeSelected ??
      safeUserLoc ??
      safePoints[safePoints.length - 1] ??
      (safeCheckpoints[0] ? { lat: safeCheckpoints[0].lat, lng: safeCheckpoints[0].lng } : center);
    return [start.lng, start.lat];
    // Mount-time center only; subsequent updates use cameraRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!mapLibre || !cameraRef.current || mapFailed) return;

    if (fitTimerRef.current) {
      clearTimeout(fitTimerRef.current);
    }

    const selectedKey = safeSelected
      ? `${safeSelected.lat.toFixed(5)},${safeSelected.lng.toFixed(5)}`
      : '';
    const checkpointsKey = safeCheckpoints
      .map((cp) => `${cp.id}:${cp.lat.toFixed(4)},${cp.lng.toFixed(4)}`)
      .join('|');

    fitTimerRef.current = setTimeout(() => {
      const cam = cameraRef.current;
      if (!cam) return;

      if (selectedKey && selectedKey !== lastSelectedKeyRef.current && safeSelected) {
        lastSelectedKeyRef.current = selectedKey;
        cam.setCamera({
          centerCoordinate: [safeSelected.lng, safeSelected.lat],
          zoomLevel: Math.min(16, effectiveMaxZoom),
          animationDuration: 350,
        });
        hasFittedRef.current = true;
        return;
      }

      if (interactive && checkpointsKey && checkpointsKey !== lastCheckpointsKeyRef.current) {
        lastCheckpointsKeyRef.current = checkpointsKey;
        hasCenteredFreeWalkUserRef.current = false;
        const cpBounds = computeCheckpointBounds(safeCheckpoints);
        if (cpBounds) {
          cam.fitBounds(cpBounds.ne, cpBounds.sw, [96, 48, 290, 48], 450);
        }
        hasFittedRef.current = true;
        return;
      }

      if (interactive && !checkpointsKey && safeUserLoc) {
        const switchedFromQuest = lastCheckpointsKeyRef.current !== '';
        if (switchedFromQuest || !hasCenteredFreeWalkUserRef.current) {
          lastCheckpointsKeyRef.current = '';
          hasCenteredFreeWalkUserRef.current = true;
          cam.setCamera({
            centerCoordinate: [safeUserLoc.lng, safeUserLoc.lat],
            zoomLevel: Math.min(16, effectiveMaxZoom),
            padding: { paddingTop: 96, paddingBottom: 290, paddingLeft: 48, paddingRight: 48 },
            animationDuration: 450,
          });
          hasFittedRef.current = true;
          return;
        }
      }

      if (!hasFittedRef.current) {
        const bounds = computeAllBounds(safePoints, safeCheckpoints, safeUserLoc, safeSelected);
        if (bounds) {
          if (bounds.ne[0] !== bounds.sw[0] || bounds.ne[1] !== bounds.sw[1]) {
            const pad = interactive ? [96, 48, 290, 48] : padding;
            cam.fitBounds(bounds.ne, bounds.sw, pad, 0);
          } else {
            cam.setCamera({
              centerCoordinate: [bounds.ne[0], bounds.ne[1]],
              zoomLevel: Math.min(16, effectiveMaxZoom),
              animationDuration: 0,
            });
          }
          hasFittedRef.current = true;
        }
      }
    }, FIT_DEBOUNCE_MS);

    return () => {
      if (fitTimerRef.current) {
        clearTimeout(fitTimerRef.current);
        fitTimerRef.current = null;
      }
    };
  }, [
    effectiveMaxZoom,
    interactive,
    mapFailed,
    mapLibre,
    padding,
    safeCheckpoints,
    safePoints,
    safeSelected,
    safeUserLoc,
  ]);

  const containerStyle = [styles.wrap, height === '100%' ? StyleSheet.absoluteFill : { height }];

  if (!mapLibre || !styleUrl || !hasMapTilerKey || mapFailed) {
    const rawPts: ReadonlyArray<readonly [number, number]> = safePoints.map((p) => [p.lat, p.lng]);
    const cpPts: ReadonlyArray<readonly [number, number]> = safeCheckpoints.map((c) => [c.lat, c.lng]);
    const userPt: readonly [number, number] | null = safeUserLoc
      ? [safeUserLoc.lat, safeUserLoc.lng]
      : null;

    return (
      <View style={containerStyle}>
        <RoutePolyline
          points={rawPts}
          waypoints={cpPts}
          userLocation={userPt}
          strokeColor={strokeColor}
          height={typeof height === 'number' ? height : 360}
          showBorder={false}
          animated={false}
          accessibilityLabel={accessibilityLabel}
        />
      </View>
    );
  }

  const { MapView, Camera, ShapeSource, FillLayer, LineLayer, CircleLayer, MarkerView } = mapLibre;

  return (
    <View
      style={containerStyle}
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
    >
      <MapView
        style={StyleSheet.absoluteFill}
        mapStyle={styleUrl}
        pitchEnabled={false}
        rotateEnabled={false}
        scrollEnabled={interactive}
        zoomEnabled={interactive}
        attributionEnabled={showAttribution}
        compassEnabled={false}
        logoEnabled={false}
        onDidFailLoadingMap={() => setMapFailed(true)}
      >
        <Camera
          ref={cameraRef}
          defaultSettings={{
            centerCoordinate: initialCenter,
            zoomLevel: clampMapZoom(15, effectiveMaxZoom),
          }}
          minZoomLevel={effectiveMinZoom}
          maxZoomLevel={effectiveMaxZoom}
        />

        <ShapeSource id={SRC_CP_RINGS} shape={cpRingsFC}>
          <FillLayer
            id="wm-cp-ring-fill"
            style={{
              fillColor: ['get', 'color'],
              fillOpacity: ['get', 'fillOpacity'],
            }}
          />
          <LineLayer
            id="wm-cp-ring-line"
            style={{
              lineColor: ['get', 'color'],
              lineWidth: ['get', 'lineWidth'],
              lineDasharray: [2, 2],
            }}
          />
        </ShapeSource>

        <ShapeSource id={SRC_ROUTE} shape={routeFC}>
          <LineLayer
            id="wm-route-line"
            style={{
              lineCap: 'round',
              lineJoin: 'round',
              lineColor: strokeColor,
              lineWidth: 4.5,
              lineOpacity: 0.96,
            }}
          />
        </ShapeSource>

        <ShapeSource id={SRC_CP_DOTS} shape={cpDotsFC}>
          <CircleLayer
            id="wm-cp-dot"
            style={{
              circleRadius: ['get', 'radius'],
              circleColor: ['get', 'color'],
              circleStrokeColor: theme.colors.canvas,
              circleStrokeWidth: 2,
            }}
          />
        </ShapeSource>

        <ShapeSource id={SRC_ENDPOINTS} shape={endpointsFC}>
          <CircleLayer
            id="wm-endpoint-dot"
            style={{
              circleRadius: ['case', ['==', ['get', 'kind'], 'finish'], 6, 5],
              circleColor: [
                'case',
                ['==', ['get', 'kind'], 'finish'],
                theme.colors.ink900,
                theme.colors.canvas,
              ],
              circleStrokeColor: [
                'case',
                ['==', ['get', 'kind'], 'finish'],
                theme.colors.canvas,
                strokeColor,
              ],
              circleStrokeWidth: 2.5,
            }}
          />
        </ShapeSource>

        <ShapeSource id={SRC_SELECTED} shape={selectedFC}>
          <CircleLayer
            id="wm-selected-halo"
            style={{
              circleRadius: 14,
              circleColor: theme.colors.purple500,
              circleOpacity: 0.22,
            }}
          />
          <CircleLayer
            id="wm-selected-pin"
            style={{
              circleRadius: 7,
              circleColor: theme.colors.purple500,
              circleStrokeColor: theme.colors.canvas,
              circleStrokeWidth: 2.5,
            }}
          />
        </ShapeSource>

        {safeUserLoc ? (
          <MarkerView
            id="wm-user-diamond"
            coordinate={[safeUserLoc.lng, safeUserLoc.lat]}
            anchor={{ x: 0.5, y: 0.5 }}
            allowOverlap
          >
            <UserDiamondMarker />
          </MarkerView>
        ) : null}
      </MapView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: '100%',
    backgroundColor: theme.colors.ink100,
    overflow: 'hidden',
  },
  userMarkerWrap: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  userHalo: {
    position: 'absolute',
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(88,72,204,0.16)',
    borderWidth: 1.5,
    borderColor: 'rgba(88,72,204,0.28)',
  },
  userDiamond: {
    width: 14,
    height: 14,
    backgroundColor: theme.colors.accent,
    borderWidth: 2.5,
    borderColor: theme.colors.canvas,
    borderRadius: 2,
    transform: [{ rotate: '45deg' }],
    shadowColor: theme.colors.ink900,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.28,
    shadowRadius: 4,
    elevation: 3,
  },
});
