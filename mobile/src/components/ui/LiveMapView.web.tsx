import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { RoutePolyline } from '@/components/ui/RoutePolyline';
import { clampMapZoom, MIN_MAP_ZOOM, MAX_MAP_ZOOM, resolveMapStyleUrl } from '@/config/mapConfig';
import { theme } from '@/theme/tokens';
import type { LiveMapViewProps, MapCheckpoint, MapPoint } from './LiveMapView.types';

export type { LiveMapViewProps, MapCheckpoint, MapPoint } from './LiveMapView.types';

const DEFAULT_CENTER: MapPoint = { lat: 22.527571, lng: 88.388681 };
const FIT_DEBOUNCE_MS = 350;
const EARTH_RADIUS_M = 6371000;

function computeRecordFitPadding(map: maplibregl.Map): maplibregl.PaddingOptions {
  const height = map.getContainer()?.clientHeight ?? 760;
  const width = map.getContainer()?.clientWidth ?? 390;
  return {
    top: Math.max(96, Math.round(height * 0.14)),
    bottom: Math.min(Math.max(290, Math.round(height * 0.48)), Math.round(height * 0.56)),
    left: Math.max(48, Math.round(width * 0.13)),
    right: Math.max(48, Math.round(width * 0.13)),
  };
}

function extendBoundsWithCheckpoint(bounds: maplibregl.LngLatBounds, cp: MapCheckpoint): void {
  const padMeters = Math.max(cp.radiusMeters || 40, 25);
  const latRad = (cp.lat * Math.PI) / 180;
  const dLat = (padMeters / EARTH_RADIUS_M) * (180 / Math.PI);
  const dLng = dLat / Math.max(Math.cos(latRad), 0.01);
  bounds.extend([cp.lng - dLng, cp.lat - dLat]);
  bounds.extend([cp.lng + dLng, cp.lat + dLat]);
}

function fitCheckpointsInView(
  map: maplibregl.Map,
  checkpoints: MapCheckpoint[],
  maxZoom: number,
  animate: boolean,
): void {
  if (checkpoints.length === 0) return;
  if (typeof map.resize === 'function') {
    map.resize();
  }
  const cpBounds = new maplibregl.LngLatBounds();
  for (const cp of checkpoints) {
    extendBoundsWithCheckpoint(cpBounds, cp);
  }
  const fitPadding = computeRecordFitPadding(map);
  const effectiveFitMaxZoom = checkpoints.length > 1 ? Math.min(maxZoom, 16) : Math.min(maxZoom, 15.5);
  if (animate) {
    map.fitBounds(cpBounds, {
      padding: fitPadding,
      maxZoom: effectiveFitMaxZoom,
      duration: 450,
    });
  } else {
    map.fitBounds(cpBounds, {
      padding: fitPadding,
      maxZoom: effectiveFitMaxZoom,
      animate: false,
    });
  }
}

function createUserDiamondElement(): HTMLDivElement {
  const wrap = document.createElement('div');
  wrap.setAttribute('data-marker', 'user-diamond');
  wrap.style.width = '36px';
  wrap.style.height = '36px';
  wrap.style.display = 'flex';
  wrap.style.alignItems = 'center';
  wrap.style.justifyContent = 'center';
  wrap.style.pointerEvents = 'none';
  wrap.innerHTML =
    `<div style="position:absolute;width:34px;height:34px;border-radius:999px;background:rgba(88,72,204,0.16);border:1.5px solid rgba(88,72,204,0.28);"></div>` +
    `<div style="position:relative;width:14px;height:14px;background:${theme.colors.accent};border:2.5px solid ${theme.colors.canvas};border-radius:2px;transform:rotate(45deg);box-shadow:0 1px 4px rgba(17,24,39,0.28);"></div>`;
  return wrap;
}

const SRC_ROUTE = 'wm-route';
const SRC_ENDPOINTS = 'wm-endpoints';
const SRC_CP_RINGS = 'wm-cp-rings';
const SRC_CP_DOTS = 'wm-cp-dots';
const SRC_SELECTED = 'wm-selected';
const SRC_USER = 'wm-user';

type FeatureCollection = GeoJSON.FeatureCollection<GeoJSON.Geometry>;

interface RenderPayload {
  points: MapPoint[];
  userLocation: MapPoint | null;
  checkpoints: MapCheckpoint[];
  selectedLocation: MapPoint | null;
  strokeColor: string;
  showFinishPin: boolean;
  padding: number;
  maxZoom: number;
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

function setGeoJsonSource(map: maplibregl.Map, id: string, data: FeatureCollection): void {
  const source = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
  if (source && typeof source.setData === 'function') {
    source.setData(data);
  }
}

function applyPayloadToMap(map: maplibregl.Map, payload: RenderPayload): void {
  setGeoJsonSource(map, SRC_ROUTE, buildRouteFC(payload.points));
  setGeoJsonSource(map, SRC_ENDPOINTS, buildEndpointsFC(payload.points, payload.showFinishPin));
  setGeoJsonSource(map, SRC_CP_RINGS, buildCheckpointRingsFC(payload.checkpoints));
  setGeoJsonSource(map, SRC_CP_DOTS, buildCheckpointDotsFC(payload.checkpoints));
  setGeoJsonSource(map, SRC_SELECTED, buildSinglePointFC(payload.selectedLocation));
  setGeoJsonSource(map, SRC_USER, buildSinglePointFC(payload.userLocation));

  if (map.getLayer('wm-route-line')) {
    map.setPaintProperty('wm-route-line', 'line-color', payload.strokeColor);
  }
}

function computeBounds(payload: RenderPayload): maplibregl.LngLatBounds | null {
  const bounds = new maplibregl.LngLatBounds();
  let count = 0;
  for (const pt of payload.points) {
    bounds.extend([pt.lng, pt.lat]);
    count += 1;
  }
  for (const cp of payload.checkpoints) {
    bounds.extend([cp.lng, cp.lat]);
    count += 1;
  }
  if (isValidPoint(payload.userLocation)) {
    bounds.extend([payload.userLocation.lng, payload.userLocation.lat]);
    count += 1;
  }
  if (isValidPoint(payload.selectedLocation)) {
    bounds.extend([payload.selectedLocation.lng, payload.selectedLocation.lat]);
    count += 1;
  }
  return count > 0 ? bounds : null;
}

/**
 * Web MapLibre + MapTiler adapter (mounts once, updates GeoJSON sources via setData).
 * - Zero iframe or external CDN script dependencies.
 * - Debounced camera updates & clamped zoom (3–17) to protect free-tier credits.
 * - Strict cleanup (map.remove + listener teardown) on unmount.
 * - Clean fallback to SVG RoutePolyline on missing key, style error, or WebGL context loss.
 */
export function LiveMapView({
  points,
  userLocation = null,
  userHeading = null,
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
  accessibilityLabel = 'Live route map',
}: LiveMapViewProps): React.ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const readyRef = useRef(false);
  const hasFittedRef = useRef(false);
  const fitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSelectedKeyRef = useRef<string>('');
  const lastCheckpointsKeyRef = useRef<string>('');
  const hasCenteredFreeWalkUserRef = useRef<boolean>(false);
  const errorCountRef = useRef(0);

  const [mapFailed, setMapFailed] = useState(false);

  const styleUrl = useMemo(() => resolveMapStyleUrl(), []);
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

  const initialCenterRef = useRef<MapPoint>(
    safeSelected ??
      safeUserLoc ??
      safePoints[safePoints.length - 1] ??
      (safeCheckpoints[0] ? { lat: safeCheckpoints[0].lat, lng: safeCheckpoints[0].lng } : center),
  );

  const latestPayloadRef = useRef<RenderPayload>({
    points: safePoints,
    userLocation: safeUserLoc,
    checkpoints: safeCheckpoints,
    selectedLocation: safeSelected,
    strokeColor,
    showFinishPin,
    padding,
    maxZoom: effectiveMaxZoom,
  });

  latestPayloadRef.current = {
    points: safePoints,
    userLocation: safeUserLoc,
    checkpoints: safeCheckpoints,
    selectedLocation: safeSelected,
    strokeColor,
    showFinishPin,
    padding,
    maxZoom: effectiveMaxZoom,
  };

  // Mount MapLibre instance ONCE per style/interactivity configuration.
  useEffect(() => {
    if (!styleUrl || mapFailed || !containerRef.current) return;

    let disposed = false;
    let map: maplibregl.Map | null = null;
    let canvas: HTMLCanvasElement | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let contextLostTimer: ReturnType<typeof setTimeout> | null = null;
    errorCountRef.current = 0;
    hasFittedRef.current = false;

    const onContextLost = (event: Event) => {
      event.preventDefault();
      if (contextLostTimer) {
        clearTimeout(contextLostTimer);
      }
      // Give the browser a moment to restore WebGL context before falling back.
      contextLostTimer = setTimeout(() => {
        if (!disposed) {
          setMapFailed(true);
        }
      }, 1500);
    };

    const onContextRestored = () => {
      if (contextLostTimer) {
        clearTimeout(contextLostTimer);
        contextLostTimer = null;
      }
      if (!disposed && map) {
        map.resize();
        applyPayloadToMap(map, latestPayloadRef.current);
      }
    };

    try {
      const start = initialCenterRef.current;
      map = new maplibregl.Map({
        container: containerRef.current,
        style: styleUrl,
        center: [start.lng, start.lat],
        zoom: clampMapZoom(15, effectiveMaxZoom),
        minZoom: effectiveMinZoom,
        maxZoom: effectiveMaxZoom,
        interactive,
        pitch: 0,
        maxPitch: 0,
        bearing: 0,
        dragRotate: false,
        pitchWithRotate: false,
        cancelPendingTileRequestsWhileZooming: true,
        attributionControl: false,
        fadeDuration: 0,
      });

      if (showAttribution) {
        map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
      }

      canvas = map.getCanvas();
      canvas.addEventListener('webglcontextlost', onContextLost, false);
      canvas.addEventListener('webglcontextrestored', onContextRestored, false);

      if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
        resizeObserver = new ResizeObserver(() => {
          if (!disposed && mapRef.current) {
            mapRef.current.resize();
          }
        });
        resizeObserver.observe(containerRef.current);
      }

      map.on('error', () => {
        if (disposed) return;
        errorCountRef.current += 1;
        // Fall back gracefully if style never loads or repeated tile errors occur.
        if (!readyRef.current || errorCountRef.current >= 3) {
          setMapFailed(true);
        }
      });

      map.on('load', () => {
        if (disposed || !map) return;

        map.addSource(SRC_CP_RINGS, { type: 'geojson', data: emptyFC() });
        map.addSource(SRC_ROUTE, { type: 'geojson', data: emptyFC() });
        map.addSource(SRC_CP_DOTS, { type: 'geojson', data: emptyFC() });
        map.addSource(SRC_ENDPOINTS, { type: 'geojson', data: emptyFC() });
        map.addSource(SRC_SELECTED, { type: 'geojson', data: emptyFC() });
        map.addSource(SRC_USER, { type: 'geojson', data: emptyFC() });

        map.addLayer({
          id: 'wm-cp-ring-fill',
          type: 'fill',
          source: SRC_CP_RINGS,
          paint: {
            'fill-color': ['get', 'color'],
            'fill-opacity': ['get', 'fillOpacity'],
          },
        });
        map.addLayer({
          id: 'wm-cp-ring-line',
          type: 'line',
          source: SRC_CP_RINGS,
          paint: {
            'line-color': ['get', 'color'],
            'line-width': ['get', 'lineWidth'],
            'line-dasharray': [2, 2],
          },
        });
        map.addLayer({
          id: 'wm-route-line',
          type: 'line',
          source: SRC_ROUTE,
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
          },
          paint: {
            'line-color': latestPayloadRef.current.strokeColor,
            'line-width': 4.5,
            'line-opacity': 0.96,
          },
        });
        map.addLayer({
          id: 'wm-cp-dot',
          type: 'circle',
          source: SRC_CP_DOTS,
          paint: {
            'circle-radius': ['get', 'radius'],
            'circle-color': ['get', 'color'],
            'circle-stroke-color': theme.colors.canvas,
            'circle-stroke-width': 2,
          },
        });
        map.addLayer({
          id: 'wm-endpoint-dot',
          type: 'circle',
          source: SRC_ENDPOINTS,
          paint: {
            'circle-radius': ['case', ['==', ['get', 'kind'], 'finish'], 6, 5],
            'circle-color': ['case', ['==', ['get', 'kind'], 'finish'], theme.colors.ink900, theme.colors.canvas],
            'circle-stroke-color': ['case', ['==', ['get', 'kind'], 'finish'], theme.colors.canvas, latestPayloadRef.current.strokeColor],
            'circle-stroke-width': 2.5,
          },
        });
        map.addLayer({
          id: 'wm-selected-halo',
          type: 'circle',
          source: SRC_SELECTED,
          paint: {
            'circle-radius': 14,
            'circle-color': theme.colors.purple500,
            'circle-opacity': 0.22,
          },
        });
        map.addLayer({
          id: 'wm-selected-pin',
          type: 'circle',
          source: SRC_SELECTED,
          paint: {
            'circle-radius': 7,
            'circle-color': theme.colors.purple500,
            'circle-stroke-color': theme.colors.canvas,
            'circle-stroke-width': 2.5,
          },
        });
        // User location is rendered as a crisp static 2D diamond marker with translucent halo.
        readyRef.current = true;
        applyPayloadToMap(map, latestPayloadRef.current);

        if (latestPayloadRef.current.userLocation) {
          const diamondEl = createUserDiamondElement();
          const marker = new maplibregl.Marker({
            element: diamondEl,
            anchor: 'center',
          })
            .setLngLat([
              latestPayloadRef.current.userLocation.lng,
              latestPayloadRef.current.userLocation.lat,
            ])
            .addTo(map);
          userMarkerRef.current = marker;
        }

        const cps = latestPayloadRef.current.checkpoints;
        if (interactive && cps.length > 0) {
          fitCheckpointsInView(map, cps, latestPayloadRef.current.maxZoom, false);
          lastCheckpointsKeyRef.current = cps
            .map((cp) => `${cp.id}:${cp.lat.toFixed(4)},${cp.lng.toFixed(4)}`)
            .join('|');
          hasFittedRef.current = true;
        } else {
          const bounds = computeBounds(latestPayloadRef.current);
          if (bounds) {
            const pad = latestPayloadRef.current.padding;
            if (!bounds.isEmpty() && (bounds.getNorth() !== bounds.getSouth() || bounds.getEast() !== bounds.getWest())) {
              map.fitBounds(bounds, {
                padding: interactive ? computeRecordFitPadding(map) : pad,
                maxZoom: latestPayloadRef.current.maxZoom,
                animate: false,
              });
            } else {
              const single = bounds.getCenter();
              map.jumpTo({
                center: [single.lng, single.lat],
                zoom: Math.min(16, latestPayloadRef.current.maxZoom),
              });
            }
            hasFittedRef.current = true;
          }
        }
      });

      mapRef.current = map;
    } catch {
      setMapFailed(true);
    }

    return () => {
      disposed = true;
      readyRef.current = false;
      if (fitTimerRef.current) {
        clearTimeout(fitTimerRef.current);
        fitTimerRef.current = null;
      }
      if (contextLostTimer) {
        clearTimeout(contextLostTimer);
        contextLostTimer = null;
      }
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      if (canvas) {
        canvas.removeEventListener('webglcontextlost', onContextLost, false);
        canvas.removeEventListener('webglcontextrestored', onContextRestored, false);
      }
      if (userMarkerRef.current) {
        userMarkerRef.current.remove();
        userMarkerRef.current = null;
      }
      if (map) {
        map.remove();
      }
      mapRef.current = null;
    };
  }, [effectiveMaxZoom, effectiveMinZoom, interactive, mapFailed, showAttribution, styleUrl]);

  // Update GeoJSON data in place without remounting the map instance.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;

    const payload = latestPayloadRef.current;
    applyPayloadToMap(map, payload);

    // Sync static 2D diamond user-location marker position.
    if (safeUserLoc) {
      if (!userMarkerRef.current) {
        const diamondEl = createUserDiamondElement();
        userMarkerRef.current = new maplibregl.Marker({
          element: diamondEl,
          anchor: 'center',
        })
          .setLngLat([safeUserLoc.lng, safeUserLoc.lat])
          .addTo(map);
      } else {
        userMarkerRef.current.setLngLat([safeUserLoc.lng, safeUserLoc.lat]);
      }
    } else if (userMarkerRef.current) {
      userMarkerRef.current.remove();
      userMarkerRef.current = null;
    }

    // Pause camera transitions when tab/window is backgrounded to avoid wasted tile fetches.
    if (typeof document !== 'undefined' && document.hidden) return;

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
      const activeMap = mapRef.current;
      if (!activeMap || !readyRef.current) return;

      if (selectedKey && selectedKey !== lastSelectedKeyRef.current && safeSelected) {
        lastSelectedKeyRef.current = selectedKey;
        activeMap.easeTo({
          center: [safeSelected.lng, safeSelected.lat],
          zoom: Math.min(16, payload.maxZoom),
          duration: 350,
        });
        hasFittedRef.current = true;
        return;
      }

      if (interactive && checkpointsKey && checkpointsKey !== lastCheckpointsKeyRef.current) {
        lastCheckpointsKeyRef.current = checkpointsKey;
        hasCenteredFreeWalkUserRef.current = false;
        activeMap.stop();
        // Always frame ALL quest checkpoints (including geofence radius) centered above the sheet.
        fitCheckpointsInView(activeMap, safeCheckpoints, payload.maxZoom, true);
        hasFittedRef.current = true;
        return;
      }

      if (interactive && !checkpointsKey) {
        const switchedFromQuest = lastCheckpointsKeyRef.current !== '';
        lastCheckpointsKeyRef.current = '';
        if (safeUserLoc && (switchedFromQuest || !hasCenteredFreeWalkUserRef.current)) {
          hasCenteredFreeWalkUserRef.current = true;
          activeMap.stop();
          const fitPadding = computeRecordFitPadding(activeMap);
          activeMap.easeTo({
            center: [safeUserLoc.lng, safeUserLoc.lat],
            zoom: Math.min(16, payload.maxZoom),
            padding: fitPadding,
            duration: 450,
          });
          hasFittedRef.current = true;
          return;
        }
      }

      if (!hasFittedRef.current) {
        const bounds = computeBounds(payload);
        if (bounds) {
          if (bounds.getNorth() !== bounds.getSouth() || bounds.getEast() !== bounds.getWest()) {
            activeMap.fitBounds(bounds, {
              padding: interactive ? computeRecordFitPadding(activeMap) : payload.padding,
              maxZoom: payload.maxZoom,
              animate: false,
            });
          } else {
            const single = bounds.getCenter();
            activeMap.jumpTo({
              center: [single.lng, single.lat],
              zoom: Math.min(16, payload.maxZoom),
            });
          }
          hasFittedRef.current = true;
        }
      }
    }, FIT_DEBOUNCE_MS);
  }, [
    effectiveMaxZoom,
    interactive,
    padding,
    safeCheckpoints,
    safePoints,
    safeSelected,
    safeUserLoc,
    showFinishPin,
    strokeColor,
    userHeading,
  ]);

  // Always mount MapLibre when a style URL is available (even on Free Walk before
  // the first GPS fix) so containerRef exists and centers immediately when GPS locks.
  if (!styleUrl || mapFailed) {
    const rawPts: ReadonlyArray<readonly [number, number]> = safePoints.map((p) => [p.lat, p.lng]);
    const cpPts: ReadonlyArray<readonly [number, number]> = safeCheckpoints.map((c) => [c.lat, c.lng]);
    return (
      <View style={[styles.wrap, height === '100%' ? StyleSheet.absoluteFill : { height }]}>
        <RoutePolyline
          points={rawPts}
          waypoints={cpPts}
          strokeColor={strokeColor}
          height={typeof height === 'number' ? height : 360}
          showBorder={false}
          animated={false}
          accessibilityLabel={accessibilityLabel}
        />
      </View>
    );
  }

  return (
    <View
      style={[styles.wrap, height === '100%' ? StyleSheet.absoluteFill : { height }]}
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
    >
      <div
        ref={containerRef}
        style={{
          width: '100%',
          height: '100%',
          position: 'relative',
          pointerEvents: interactive ? 'auto' : 'none',
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: '100%',
    backgroundColor: theme.colors.ink100,
    overflow: 'hidden',
  },
});
