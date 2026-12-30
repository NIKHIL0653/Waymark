import { TextStyle } from 'react-native';

/**
 * Waymark — Strava-Style Clean Light-Mode Design System
 *
 * Palette: Crisp white canvas (#FFFFFF), subtle section fills (#F8F9FA / #F3F4F6),
 * hairline borders (#E5E7EB), and Waymark Indigo Purple (#5848CC) strictly for
 * primary actions, active navigation, progress, and route polylines.
 */
export const colors = {
  // Primary accent — Waymark Terracotta (#D97757) on #262624 dark mode
  purple50: '#332520', // chart fill
  purple100: '#3E2B24', // soft tint
  purple200: '#5A3A2F',
  purple300: '#8F5542',
  purple400: '#E0886B',
  purple500: '#D97757', // primary accent
  purple600: '#C56444',
  purple700: '#E69276', // readable highlight on dark surface

  // Dark surface token
  darkSurface: '#262624',

  // Neutrals (warm charcoal dark-mode scale anchored at #262624)
  ink900: '#F5F4F0', // primary text
  ink600: '#C2C0B8', // secondary text
  ink400: '#94928A', // muted text
  ink200: '#3E3E3A', // hairline borders & dividers
  ink100: '#30302D', // muted surface

  // Surfaces
  canvas: '#262624',
  deep: '#1F1F1D',
  surface: '#2E2E2B',
  surfaceSubtle: '#21211F',
  surfaceMuted: '#343431',
  surfaceRaised: '#343431',
  surfaceOverlay: 'rgba(12, 12, 11, 0.68)',

  // Borders & dividers
  border: '#3E3E3A',
  divider: '#3E3E3A',

  // Translucent dark glass chrome
  glassFill: 'rgba(38, 38, 36, 0.88)',
  glassFillElevated: 'rgba(46, 46, 43, 0.94)',
  topBarFade: 'rgba(38, 38, 36, 0.82)',
  glassBorder: '#3E3E3A',
  glassBorderSubtle: '#383834',
  glassHighlight: '#4E4E49',

  // Typography hierarchy
  textPrimary: '#F5F4F0',
  textSecondary: '#C2C0B8',
  textMuted: '#94928A',
  textOnAccent: '#FFFFFF',

  // Primary accent aliases
  accent: '#D97757',
  accentDark: '#E69276',
  accentPressed: '#B85D40',
  accentSoft: '#3E2B24',
  accentChartFill: '#332520',
  accentBorder: '#5A3A2F',
  accentGlow: 'rgba(217, 119, 87, 0.34)',

  // Semantic colors
  success: '#059669',
  successSoft: '#ECFDF5',
  positive: '#059669',
  positiveSoft: '#ECFDF5',
  warning: '#D97706',
  warningSoft: '#FFFBEB',
  danger: '#DC2626',
  dangerSoft: '#FEF2F2',

  // Badge tier colors
  badge: {
    bronze: '#B45309',
    silver: '#64748B',
    gold: '#D97706',
    obsidian: '#1E293B',
  },

  // Minimalist light map tones
  mapLand: '#F8F9FA',
  mapPark: '#EEF2EE',
  mapWater: '#E5EEF5',
  mapRoad: '#E5E7EB',
  mapGrid: 'rgba(17, 24, 39, 0.06)',

  // Legacy neutral aliases kept for compatibility with existing screens
  cyan: '#4B5563',
  cyanSoft: '#F3F4F6',
  gold: '#D97706',
  goldSoft: '#FFFBEB',
  coral: '#4B5563',
  coralSoft: '#F3F4F6',
  accentForest: '#D97757',
  accentForestSoft: '#FDF3EF',
  accentAmber: '#D97706',
  accentAmberSoft: '#FFFBEB',
  accentCoral: '#4B5563',
  accentCoralSoft: '#F3F4F6',
  accentSky: '#4B5563',
  accentViolet: '#D97757',
} as const;

export const spacing = {
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
} as const;

export const radius = {
  xs: 6,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 16,
  xxl: 24,
  pill: 9999,
} as const;

export const typography = {
  display: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 32,
    fontWeight: '600' as const,
    lineHeight: 38,
    letterSpacing: -0.7,
  },
  h1: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 24,
    fontWeight: '600' as const,
    lineHeight: 30,
    letterSpacing: -0.45,
  },
  h2: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 19,
    fontWeight: '600' as const,
    lineHeight: 24,
    letterSpacing: -0.25,
  },
  body: {
    fontFamily: 'Inter_400Regular',
    fontSize: 15,
    fontWeight: '400' as const,
    lineHeight: 22,
  },
  caption: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    fontWeight: '400' as const,
    lineHeight: 16,
  },
  stat: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 28,
    fontWeight: '600',
    lineHeight: 32,
    letterSpacing: -0.6,
    fontVariant: ['tabular-nums'],
  },
} satisfies Record<string, TextStyle>;

export const theme = {
  font: {
    serif: 'Newsreader_500Medium',
    sans: 'Inter_400Regular',
    sansMedium: 'Inter_500Medium',
    sansSemibold: 'Inter_600SemiBold',
    // Legacy alias kept for gradual references (maps to Inter)
    family: 'Inter_400Regular',
    display: typography.display,
    h1: typography.h1,
    h2: typography.h2,
    body: typography.body,
    caption: typography.caption,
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
    stat: typography.stat,
    weights: {
      regular: '400' as const,
      medium: '500' as const,
      semibold: '600' as const,
    },
  },
  colors,
  badgeTiers: colors.badge,
  layout: {
    screenPadding: 16,
    sectionGap: 32,
    cardPadding: 16,
    navReserve: 112,
  },
  radius,
  radii: {
    sm: radius.sm,
    md: radius.md,
    lg: radius.lg,
    pill: radius.pill,
  },
  space: {
    xs: spacing[1],
    sm: spacing[2],
    md: spacing[3],
    lg: spacing[4],
    xl: spacing[5],
    xxl: spacing[6],
    section: spacing[8],
    xxxl: spacing[10],
  },
  spacing,
  typography,
  shadow: {
    card: {
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.24,
      shadowRadius: 6,
      elevation: 2,
    },
    cardHover: {
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.34,
      shadowRadius: 18,
      elevation: 5,
    },
    float: {
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 10 },
      shadowOpacity: 0.42,
      shadowRadius: 22,
      elevation: 8,
    },
    glowAccent: {
      shadowColor: '#D97757',
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: 0.30,
      shadowRadius: 16,
      elevation: 8,
    },
  },
} as const;

export type AppTheme = typeof theme;
export type BadgeTierColorKey = keyof typeof colors.badge;
export type TypographyVariant = keyof typeof typography;
