const API_BASE = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:8000';
const REQUEST_TIMEOUT_MS = 15000;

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

export async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'DELETE';
    token?: string | null;
    body?: Record<string, unknown>;
  } = {},
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const requestId = `mob_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  try {
    const response = await fetch(`${API_BASE}${path}`, {
      method: options.method ?? 'GET',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'X-Request-ID': requestId,
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });

    let json: ApiEnvelope<T>;
    try {
      json = (await response.json()) as ApiEnvelope<T>;
    } catch {
      throw new ApiError(
        `Unexpected server response (HTTP ${response.status}).`,
        'invalid_response',
        requestId,
        response.status,
      );
    }
    if (!response.ok || !json.ok || json.data === null) {
      throw new ApiError(
        json.error?.message ?? 'Request failed.',
        json.error?.code ?? 'network_error',
        json.request_id || requestId,
        response.status,
      );
    }
    return json.data;
  } finally {
    clearTimeout(timeout);
  }
}

/** Raw readiness probe (unwrapped JSON, unlike /v1/* envelope routes). */
export async function pingBackend(): Promise<boolean> {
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
