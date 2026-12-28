/**
 * Waymark — Editorial Purple Design System
 * Strava's bold, data-forward energy + Substack's editorial calm.
 *
 * Rule: Use purple (#5B4BD5) ONLY for primary actions, active navigation,
 * progress bars/rings, and the Record button. Everything else is neutral.
 */
export const theme = {
  font: {
    serif: 'Newsreader_500Medium',
    sans: 'Inter_400Regular',
    sansMedium: 'Inter_500Medium',
    sansSemibold: 'Inter_600SemiBold',
    // Legacy alias kept for gradual references (maps to Inter)
    family: 'Inter_400Regular',
    body: {
      fontFamily: 'Inter_400Regular',
      fontSize: 15,
      fontWeight: '400' as const,
      lineHeight: 22,
    },
    heading: {
      fontFamily: 'Newsreader_500Medium',
      fontWeight: '500' as const,
    },
    eyebrow: {
      fontFamily: 'Inter_500Medium',
      fontSize: 11,
      fontWeight: '500' as const,
      letterSpacing: 0.88,
      textTransform: 'uppercase' as const,
    },
    stat: {
      fontFamily: 'Inter_600SemiBold',
      fontSize: 28,
      fontWeight: '600' as const,
      fontVariant: ['tabular-nums' as const],
      letterSpacing: -0.6,
    },
    weights: {
      regular: '400' as const,
      medium: '500' as const,
      semibold: '600' as const,
    },
  },
  colors: {
    // Purple accent scale (primary actions, active nav, progress, Record button)
    purple50: '#F5F3FF',
    purple100: '#EDE9FE',
    purple200: '#DDD6FE',
    purple300: '#C4B5FD',
    purple400: '#8B7AE8',
    purple500: '#5B4BD5',
    purple600: '#5141C7',
    purple700: '#4A3CB8',

    // Neutrals (warm paper + crisp ink)
    ink900: '#14121A',
    ink600: '#4B4758',
    ink400: '#8A8696',
    ink200: '#E4E2EA',
    ink100: '#F2F1F5',

    // Surfaces
    canvas: '#FBFAF8', // warm paper background
    deep: '#F2F1F5',
    surface: '#FFFFFF', // white card surface
    surfaceMuted: '#F2F1F5',
    surfaceRaised: '#FFFFFF',
    surfaceOverlay: 'rgba(20, 18, 26, 0.42)',

    // Translucent light glass chrome
    glassFill: 'rgba(255, 255, 255, 0.92)',
    glassFillElevated: 'rgba(255, 255, 255, 0.96)',
    glassBorder: '#E4E2EA',
    glassBorderSubtle: '#E4E2EA',
    glassHighlight: '#D6D3DF',

    // Typography hierarchy
    textPrimary: '#14121A',
    textSecondary: '#4B4758',
    textMuted: '#8A8696',
    textOnAccent: '#FFFFFF',

    // Primary accent aliases (strictly purple)
    accent: '#5B4BD5',
    accentPressed: '#4A3CB8',
    accentSoft: '#F5F3FF',
    accentBorder: '#DDD6FE',
    accentGlow: 'rgba(91, 75, 213, 0.28)',

    // Neutral supporting roles (avoid decorative pastel tints)
    cyan: '#4B4758',
    cyanSoft: '#F2F1F5',
    gold: '#4B4758',
    goldSoft: '#F2F1F5',
    coral: '#4B4758',
    coralSoft: '#F2F1F5',

    // Warm-paper minimalist map tones
    mapLand: '#F5F3EE',
    mapPark: '#ECEAE3',
    mapWater: '#E7E6EE',
    mapRoad: '#E4E2EA',
    mapGrid: 'rgba(20, 18, 26, 0.06)',

    // Semantic status
    positive: '#14121A',
    positiveSoft: '#F5F3FF',
    warning: '#4B4758',
    warningSoft: '#F2F1F5',
    danger: '#C6363D',
    dangerSoft: '#FDEEEE',

    // Legacy aliases mapped cleanly to editorial purple / neutral
    accentForest: '#5B4BD5',
    accentForestSoft: '#F5F3FF',
    accentAmber: '#4B4758',
    accentAmberSoft: '#F2F1F5',
    accentCoral: '#4B4758',
    accentCoralSoft: '#F2F1F5',
    accentSky: '#4B4758',
    accentViolet: '#5B4BD5',
  },
  layout: {
    screenPadding: 20,
    sectionGap: 32,
    cardPadding: 16,
    navReserve: 112,
  },
  radius: {
    xs: 6,
    sm: 10,
    md: 12,
    lg: 16,
    xl: 16,
    xxl: 24,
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
      shadowColor: '#14121A',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.04,
      shadowRadius: 8,
      elevation: 1,
    },
    float: {
      shadowColor: '#14121A',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.08,
      shadowRadius: 20,
      elevation: 6,
    },
    glowAccent: {
      shadowColor: '#5B4BD5',
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: 0.32,
      shadowRadius: 16,
      elevation: 8,
    },
  },
} as const;
