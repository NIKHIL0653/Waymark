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

  return null;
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
