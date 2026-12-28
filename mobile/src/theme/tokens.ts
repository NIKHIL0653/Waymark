/**
 * Waymark — Quiet Vercel Minimal Black & White Design System.
 * Pure monochrome surfaces, crisp 1px hairlines, light Saans typography (400/500),
 * zero neon or loud color accents.
 */
export const theme = {
  font: {
    family: 'saans, "saans Fallback", sans-serif',
    body: {
      fontFamily: 'saans, "saans Fallback", sans-serif',
      fontSize: 14.5,
      fontWeight: '400' as const,
      lineHeight: 21.5,
    },
    weights: {
      regular: '400' as const,
      medium: '500' as const,
      semibold: '600' as const,
    },
  },
  colors: {
    // Pure Vercel black & white surfaces
    canvas: '#000000',
    deep: '#000000',
    surface: '#0A0A0A',
    surfaceMuted: '#111111',
    surfaceRaised: '#1A1A1A',
    surfaceOverlay: 'rgba(10, 10, 10, 0.88)',

    // Quiet glass chrome tokens
    glassFill: 'rgba(10, 10, 10, 0.78)',
    glassFillElevated: 'rgba(18, 18, 18, 0.86)',
    glassBorder: 'rgba(255, 255, 255, 0.12)',
    glassBorderSubtle: 'rgba(255, 255, 255, 0.08)',
    glassHighlight: 'rgba(255, 255, 255, 0.18)',

    // Monochrome typography hierarchy
    textPrimary: '#EDEDED',
    textSecondary: '#888888',
    textMuted: '#666666',
    textOnAccent: '#000000',

    // Monochrome primary accent (crisp white on black)
    accent: '#FFFFFF',
    accentPressed: '#E5E5E5',
    accentSoft: 'rgba(255, 255, 255, 0.08)',
    accentBorder: 'rgba(255, 255, 255, 0.22)',
    accentGlow: 'rgba(255, 255, 255, 0.06)',

    // Quiet supporting monochrome tones
    cyan: '#A1A1A1',
    cyanSoft: 'rgba(255, 255, 255, 0.06)',
    gold: '#D4D4D4',
    goldSoft: 'rgba(255, 255, 255, 0.06)',
    coral: '#A1A1A1',
    coralSoft: 'rgba(255, 255, 255, 0.06)',

    // Monochrome dark topographic map
    mapLand: '#0A0A0A',
    mapPark: '#121212',
    mapWater: '#141414',
    mapRoad: '#1F1F1F',
    mapGrid: 'rgba(255, 255, 255, 0.04)',

    // Minimal semantic status
    positive: '#EDEDED',
    positiveSoft: 'rgba(255, 255, 255, 0.08)',
    warning: '#A1A1A1',
    warningSoft: 'rgba(255, 255, 255, 0.06)',
    danger: '#E5484D',
    dangerSoft: 'rgba(229, 72, 77, 0.10)',

    // Legacy aliases mapped strictly to monochrome
    accentForest: '#FFFFFF',
    accentForestSoft: 'rgba(255, 255, 255, 0.08)',
    accentAmber: '#D4D4D4',
    accentAmberSoft: 'rgba(255, 255, 255, 0.06)',
    accentCoral: '#A1A1A1',
    accentCoralSoft: 'rgba(255, 255, 255, 0.06)',
    accentSky: '#A1A1A1',
    accentViolet: '#888888',
  },
  radius: {
    xs: 6,
    sm: 8,
    md: 12,
    lg: 16,
    xl: 18,
    xxl: 22,
    pill: 9999,
  },
  space: {
    xs: 4,
    sm: 8,
    md: 12,
    lg: 16,
    xl: 20,
    xxl: 24,
    section: 32,
  },
  shadow: {
    card: {
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.18,
      shadowRadius: 8,
      elevation: 2,
    },
    float: {
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.32,
      shadowRadius: 20,
      elevation: 8,
    },
    glowAccent: {
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.24,
      shadowRadius: 8,
      elevation: 4,
    },
  },
} as const;
