const SUPABASE_URL = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
const SUPABASE_KEY = (process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '').trim();

export interface SupabaseAuthSession {
  access_token: string;
  refresh_token: string;
  user: {
    id: string;
    email?: string;
    user_metadata?: { full_name?: string; name?: string };
  };
}

export class SupabaseAuthError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'SupabaseAuthError';
    this.status = status;
  }
}

export function isSupabaseAuthConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_KEY);
}

async function authFetch<T>(path: string, body?: Record<string, unknown>, bearer?: string): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(`${SUPABASE_URL}${path}`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        apikey: SUPABASE_KEY,
        'Content-Type': 'application/json',
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    if (!res.ok) {
      const msg = String(data.msg || data.error_description || data.message || `Auth failed (HTTP ${res.status})`);
      throw new SupabaseAuthError(msg, res.status);
    }
    return data as T;
  } finally {
    clearTimeout(timeout);
  }
}

export async function supabaseSignUp(
  email: string,
  password: string,
  displayName: string,
): Promise<{ session: SupabaseAuthSession | null; needsEmailConfirm: boolean }> {
  const data = await authFetch<{
    access_token?: string;
    refresh_token?: string;
    user?: SupabaseAuthSession['user'];
    session?: SupabaseAuthSession | null;
  }>('/auth/v1/signup', {
    email: email.trim().toLowerCase(),
    password,
    data: { full_name: displayName.trim() },
  });
  const session: SupabaseAuthSession | null =
    data.session ??
    (data.access_token && data.refresh_token && data.user
      ? { access_token: data.access_token, refresh_token: data.refresh_token, user: data.user }
      : null);
  return { session, needsEmailConfirm: !session };
}

export function supabaseSignIn(email: string, password: string): Promise<SupabaseAuthSession> {
  return authFetch<SupabaseAuthSession>('/auth/v1/token?grant_type=password', {
    email: email.trim().toLowerCase(),
    password,
  });
}

export function supabaseRefresh(refreshToken: string): Promise<SupabaseAuthSession> {
  return authFetch<SupabaseAuthSession>('/auth/v1/token?grant_type=refresh_token', {
    refresh_token: refreshToken,
  });
}

export async function supabaseSignOut(accessToken: string): Promise<void> {
  try {
    await authFetch('/auth/v1/logout', undefined, accessToken);
  } catch {
    // Best-effort remote logout; local session is always cleared.
  }
}
