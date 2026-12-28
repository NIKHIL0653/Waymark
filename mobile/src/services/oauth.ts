export type OAuthProvider = 'google' | 'apple';

/**
 * Check whether client OAuth credentials are present in Expo env config.
 */
export function isOAuthConfigured(provider: OAuthProvider): boolean {
  if (provider === 'google') {
    return Boolean(process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID?.trim());
  }
  return Boolean(process.env.EXPO_PUBLIC_APPLE_CLIENT_ID?.trim());
}
