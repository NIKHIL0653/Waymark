const SUPABASE_URL = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
const SUPABASE_KEY = (process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '').trim();

export interface SupabaseAuthSession {
  access_token: string;
  refresh_token: string;
  user: {
    id: string;
    email?: string;
    identities?: unknown[];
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

async function authFetch<T>(
  path: string,
  body?: Record<string, unknown>,
  bearer?: string,
  method: 'POST' | 'PUT' = 'POST',
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(`${SUPABASE_URL}${path}`, {
      method,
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
      if (res.status === 429) {
        throw new SupabaseAuthError(
          'Too many email requests right now. Please wait a minute and try again.',
          429,
        );
      }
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
  // Supabase returns HTTP 200 with an empty identities array when an email is already registered.
  if (
    data.user &&
    Array.isArray(data.user.identities) &&
    data.user.identities.length === 0
  ) {
    throw new SupabaseAuthError(
      'An account with this email already exists. Please log in instead.',
      409,
    );
  }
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

export async function supabaseRefresh(refreshToken: string): Promise<SupabaseAuthSession> {
  try {
    return await authFetch<SupabaseAuthSession>('/auth/v1/token?grant_type=refresh_token', {
      refresh_token: refreshToken,
    });
  } catch (err) {
    // Supabase returns HTTP 400 when a refresh token is expired, rotated, or not found.
    // Normalize explicit refresh-token revocation to 401 so AuthContext clears the dead session.
    if (err instanceof SupabaseAuthError && err.status === 400) {
      const lower = err.message.toLowerCase();
      if (
        lower.includes('invalid refresh token') ||
        lower.includes('refresh token not found') ||
        lower.includes('refresh token already used')
      ) {
        throw new SupabaseAuthError(err.message, 401);
      }
    }
    throw err;
  }
}

export async function supabaseSignOut(accessToken: string): Promise<void> {
  try {
    await authFetch('/auth/v1/logout', undefined, accessToken);
  } catch {
    // Best-effort remote logout; local session is always cleared.
  }
}

export async function supabaseVerifyOtp(
  email: string,
  token: string,
  type: 'signup' | 'recovery',
): Promise<SupabaseAuthSession> {
  const data = await authFetch<{
    access_token?: string;
    refresh_token?: string;
    user?: SupabaseAuthSession['user'];
    session?: SupabaseAuthSession | null;
  }>('/auth/v1/verify', {
    email: email.trim().toLowerCase(),
    token: token.trim(),
    type,
  });
  const session: SupabaseAuthSession | null =
    data.session ??
    (data.access_token && data.refresh_token && data.user
      ? { access_token: data.access_token, refresh_token: data.refresh_token, user: data.user }
      : null);
  if (!session) {
    throw new SupabaseAuthError('Invalid or expired verification code.', 400);
  }
  return session;
}

export async function supabaseResendSignUpOtp(email: string): Promise<void> {
  await authFetch('/auth/v1/resend', {
    type: 'signup',
    email: email.trim().toLowerCase(),
  });
}

export async function supabaseResetPasswordForEmail(email: string): Promise<void> {
  await authFetch('/auth/v1/recover', {
    email: email.trim().toLowerCase(),
  });
}

export async function supabaseUpdatePassword(
  accessToken: string,
  newPassword: string,
): Promise<void> {
  await authFetch('/auth/v1/user', { password: newPassword }, accessToken, 'PUT');
}

export function getSupabaseOAuthUrl(
  provider: 'apple' | 'google',
  redirectTo: string,
): string | null {
  if (!SUPABASE_URL) return null;
  return `${SUPABASE_URL}/auth/v1/authorize?provider=${encodeURIComponent(provider)}&redirect_to=${encodeURIComponent(redirectTo)}`;
}
