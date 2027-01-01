const RAW_API_URL = (process.env.EXPO_PUBLIC_API_URL ?? '').trim().replace(/\/+$/, '');
const IS_DEV = typeof __DEV__ !== 'undefined' && __DEV__;

export const API_CONFIG_ERROR: string | null =
  !RAW_API_URL && !IS_DEV
    ? 'Missing EXPO_PUBLIC_API_URL in release build configuration.'
    : null;

const API_BASE = RAW_API_URL || (IS_DEV ? 'http://localhost:8000' : '');

export function getApiBaseUrl(): string {
  if (!API_BASE) {
    throw new ApiError(
      API_CONFIG_ERROR ?? 'Missing EXPO_PUBLIC_API_URL configuration.',
      'api_url_missing',
      'config',
      0,
    );
  }
  return API_BASE;
}

const REQUEST_TIMEOUT_MS = 15000;
const TRANSIENT_RETRY_DELAY_MS = 400;

type RefreshHandler = () => Promise<string | null>;
let tokenRefreshHandler: RefreshHandler | null = null;
let refreshInFlight: Promise<string | null> | null = null;

export function setTokenRefreshHandler(handler: RefreshHandler | null): void {
  tokenRefreshHandler = handler;
}

export class TransientRefreshError extends Error {
  constructor(message = 'Session refresh temporarily unavailable.') {
    super(message);
    this.name = 'TransientRefreshError';
  }
}

export function isExplicitAuthRevocationError(err: unknown): boolean {
  if (err instanceof ApiError) {
    return err.status === 401 || err.status === 403;
  }
  const status = (err as { status?: unknown } | null)?.status;
  return status === 401 || status === 403;
}

async function runSerializedTokenRefresh(): Promise<string | null> {
  if (!tokenRefreshHandler) return null;
  if (!refreshInFlight) {
    const handler = tokenRefreshHandler;
    refreshInFlight = handler().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

interface ApiEnvelope<T> {
  ok: boolean;
  data: T | null;
  error: { code: string; message: string } | null;
  request_id: string;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly requestId: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

export async function apiRequestWithStatus<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    token?: string | null;
    body?: Record<string, unknown>;
    _retried?: boolean;
    _refreshed?: boolean;
  } = {},
): Promise<{ data: T; status: number }> {
  const apiBase = getApiBaseUrl();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const method = options.method ?? 'GET';
  const requestId = `mob_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  try {
    const response = await fetch(`${apiBase}${path}`, {
      method,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'X-Request-ID': requestId,
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });

    if (
      response.status === 401 &&
      options.token &&
      !options._refreshed &&
      !path.startsWith('/v1/auth/') &&
      tokenRefreshHandler
    ) {
      const nextToken = await runSerializedTokenRefresh();
      if (nextToken) {
        return apiRequestWithStatus<T>(path, { ...options, token: nextToken, _refreshed: true });
      }
    }

    if (
      (response.status === 502 || response.status === 503) &&
      method === 'GET' &&
      !options._retried
    ) {
      await new Promise((resolve) => setTimeout(resolve, TRANSIENT_RETRY_DELAY_MS));
      return apiRequestWithStatus<T>(path, { ...options, _retried: true });
    }

    let json: ApiEnvelope<T> & { detail?: string };
    try {
      json = (await response.json()) as ApiEnvelope<T> & { detail?: string };
    } catch {
      throw new ApiError(
        `Unexpected server response (HTTP ${response.status}).`,
        'invalid_response',
        requestId,
        response.status,
      );
    }
    if (!response.ok || !json.ok || json.data === null) {
      const serverMessage =
        json.error?.message ||
        (typeof json.detail === 'string' && json.detail.trim() ? json.detail.trim() : null);
      throw new ApiError(
        serverMessage ?? `Request failed (HTTP ${response.status}).`,
        json.error?.code ?? `http_${response.status}`,
        json.request_id || requestId,
        response.status,
      );
    }
    return { data: json.data, status: response.status };
  } finally {
    clearTimeout(timeout);
  }
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    token?: string | null;
    body?: Record<string, unknown>;
    _retried?: boolean;
    _refreshed?: boolean;
  } = {},
): Promise<T> {
  const { data } = await apiRequestWithStatus<T>(path, options);
  return data;
}

/** Raw readiness probe (unwrapped JSON, unlike /v1/* envelope routes). */
export async function pingBackend(): Promise<boolean> {
  if (!API_BASE) return false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${API_BASE}/readyz`, { signal: controller.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}
