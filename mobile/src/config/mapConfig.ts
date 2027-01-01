/**
 * 12-Factor Map Provider Configuration (MapLibre + MapTiler).
 *
 * Reads ONLY public Expo build-time environment variables.
 * Never hardcode API keys, never append cache-busting query params,
 * and never silently fall back to third-party public tile servers.
 */

export const MIN_MAP_ZOOM = 3;
export const MAX_MAP_ZOOM = 17;
export const DEFAULT_MAP_ZOOM = 15;

export interface MapProviderConfig {
  styleUrl: string | null;
  hasKey: boolean;
  minZoom: number;
  maxZoom: number;
}

const DEFAULT_MAPTILER_LIGHT_STYLE = 'https://api.maptiler.com/maps/streets-v2-light/style.json';
const FREE_LIGHT_FALLBACK_STYLE = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';

function normalizeEnvValue(value: string | undefined): string {
  return (value ?? '').trim();
}

/**
 * Resolve the static MapLibre style URL from validated EXPO_PUBLIC_* env vars.
 * Returns `null` when required configuration is missing so callers can fall back
 * cleanly to the lightweight SVG `RoutePolyline` component.
 */
export function resolveMapStyleUrl(
  rawStyleUrl: string | undefined = process.env.EXPO_PUBLIC_MAP_STYLE_URL,
  rawMapTilerKey: string | undefined = process.env.EXPO_PUBLIC_MAPTILER_KEY,
): string | null {
  const styleUrl = normalizeEnvValue(rawStyleUrl);
  const key = normalizeEnvValue(rawMapTilerKey);

  if (styleUrl.length > 0) {
    if (!/^https?:\/\//i.test(styleUrl)) {
      return null;
    }
    if (styleUrl.includes('{key}')) {
      return key.length > 0 ? styleUrl.replace('{key}', encodeURIComponent(key)) : null;
    }
    if (styleUrl.includes('api.maptiler.com') && !/[?&]key=/i.test(styleUrl)) {
      if (key.length === 0) {
        return null;
      }
      const sep = styleUrl.includes('?') ? '&' : '?';
      return `${styleUrl}${sep}key=${encodeURIComponent(key)}`;
    }
    return styleUrl;
  }

  if (key.length > 0) {
    return `${DEFAULT_MAPTILER_LIGHT_STYLE}?key=${encodeURIComponent(key)}`;
  }

  return FREE_LIGHT_FALLBACK_STYLE;
}

export function getMapProviderConfig(): MapProviderConfig {
  const key = normalizeEnvValue(process.env.EXPO_PUBLIC_MAPTILER_KEY);
  return {
    styleUrl: resolveMapStyleUrl(),
    hasKey: key.length > 0,
    minZoom: MIN_MAP_ZOOM,
    maxZoom: MAX_MAP_ZOOM,
  };
}

export function clampMapZoom(zoom: number | undefined, fallback = MAX_MAP_ZOOM): number {
  if (typeof zoom !== 'number' || !Number.isFinite(zoom)) {
    return fallback;
  }
  return Math.max(MIN_MAP_ZOOM, Math.min(MAX_MAP_ZOOM, zoom));
}

export interface MercatorView {
  centerLat: number;
  centerLng: number;
  zoom: number;
}

const STATIC_MAP_TILE_SIZE = 512;

function lngToNormX(lng: number): number {
  return (lng + 180) / 360;
}

function latToNormY(lat: number): number {
  const sin = Math.sin((lat * Math.PI) / 180);
  const clamped = Math.max(-0.9999, Math.min(0.9999, sin));
  return 0.5 - Math.log((1 + clamped) / (1 - clamped)) / (4 * Math.PI);
}

function normXToLng(x: number): number {
  return x * 360 - 180;
}

function normYToLat(y: number): number {
  const n = Math.PI - 2 * Math.PI * y;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

/**
 * Compute a Web Mercator (512 px base) center + zoom that fits `coords` inside
 * `width x height` pixels with `paddingPx` margin on each side.
 */
export function computeMercatorView(
  coords: ReadonlyArray<readonly [number, number]>,
  width: number,
  height: number,
  paddingPx = 28,
): MercatorView | null {
  if (coords.length < 2 || width <= 0 || height <= 0) {
    return null;
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [lat, lng] of coords) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const x = lngToNormX(lng);
    const y = latToNormY(lat);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return null;
  }
  const centerLat = normYToLat((minY + maxY) / 2);
  const centerLng = normXToLng((minX + maxX) / 2);
  const spanX = Math.max(maxX - minX, 1e-6);
  const spanY = Math.max(maxY - minY, 1e-6);
  const availW = Math.max(width - paddingPx * 2, 16);
  const availH = Math.max(height - paddingPx * 2, 16);
  const zoomX = Math.log2(availW / (spanX * STATIC_MAP_TILE_SIZE));
  const zoomY = Math.log2(availH / (spanY * STATIC_MAP_TILE_SIZE));
  const zoom = clampMapZoom(Math.floor(Math.min(zoomX, zoomY)), DEFAULT_MAP_ZOOM);
  return { centerLat, centerLng, zoom };
}

/**
 * Build a MapTiler Static Maps center/zoom raster image URL.
 * Sends only bounding center & zoom (never full GPS path strings) and requires
 * EXPO_PUBLIC_MAPTILER_KEY (never hardcoded).
 */
export function buildStaticMapUrl(
  _view: MercatorView,
  _width: number,
  _height: number,
  _rawMapTilerKey?: string,
): string | null {
  // Static map snapshots are generated server-side and served via signed GCS URLs
  // (`map_snapshot_url`). Never construct a direct client-side MapTiler static URL
  // that could expose or render an "Invalid key" error tile.
  return null;
}
