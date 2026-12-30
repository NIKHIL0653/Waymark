import { TextStyle } from 'react-native';

/**
 * Waymark — Strava-Style Clean Light-Mode Design System
 *
 * Palette: Crisp white canvas (#FFFFFF), subtle section fills (#F8F9FA / #F3F4F6),
 * hairline borders (#E5E7EB), and Waymark Indigo Purple (#5848CC) strictly for
 * primary actions, active navigation, progress, and route polylines.
 */
export const colors = {
  // Primary accent — Waymark Indigo Purple
  purple50: '#F5F3FF', // chart fill
  purple100: '#EDE9FE', // soft tint
  purple200: '#DDD6FE',
  purple300: '#C4B5FD',
  purple400: '#8B7AE8',
  purple500: '#5848CC', // primary accent
  purple600: '#4E3FB8',
  purple700: '#4335A7', // hover / dark / pressed

  // Neutrals (crisp slate-gray scale)
  ink900: '#111827', // primary text
  ink600: '#4B5563', // secondary text
  ink400: '#6B7280', // muted text
  ink200: '#E5E7EB', // hairline borders & dividers
  ink100: '#F3F4F6', // muted surface

  // Surfaces
  canvas: '#FFFFFF',
  deep: '#F3F4F6',
  surface: '#FFFFFF',
  surfaceSubtle: '#F8F9FA',
  surfaceMuted: '#F3F4F6',
  surfaceRaised: '#FFFFFF',
  surfaceOverlay: 'rgba(17, 24, 39, 0.48)',

  // Borders & dividers
  border: '#E5E7EB',
  divider: '#E5E7EB',

  // Translucent light glass chrome
  glassFill: 'rgba(255, 255, 255, 0.92)',
  glassFillElevated: 'rgba(255, 255, 255, 0.96)',
  topBarFade: 'rgba(241, 245, 252, 0.84)',
  glassBorder: '#E5E7EB',
  glassBorderSubtle: '#E5E7EB',
  glassHighlight: '#D1D5DB',

  // Typography hierarchy
  textPrimary: '#111827',
  textSecondary: '#4B5563',
  textMuted: '#6B7280',
  textOnAccent: '#FFFFFF',

  // Primary accent aliases
  accent: '#5848CC',
  accentDark: '#4335A7',
  accentPressed: '#4335A7',
  accentSoft: '#EDE9FE',
  accentChartFill: '#F5F3FF',
  accentBorder: '#DDD6FE',
  accentGlow: 'rgba(88, 72, 204, 0.28)',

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
  difficultyTier: {
    easy: '#2563EB',
    moderate: '#059669',
    hard: '#DC2626',
    extreme: '#7C3AED',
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
  accentForest: '#5848CC',
  accentForestSoft: '#F5F3FF',
  accentAmber: '#D97706',
  accentAmberSoft: '#FFFBEB',
  accentCoral: '#4B5563',
  accentCoralSoft: '#F3F4F6',
  accentSky: '#4B5563',
  accentViolet: '#5848CC',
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
    fontFamily: 'Geist_600SemiBold',
    fontSize: 32,
    fontWeight: '600' as const,
    lineHeight: 38,
    letterSpacing: -0.7,
  },
  h1: {
    fontFamily: 'Geist_600SemiBold',
    fontSize: 24,
    fontWeight: '600' as const,
    lineHeight: 30,
    letterSpacing: -0.45,
  },
  h2: {
    fontFamily: 'Geist_600SemiBold',
    fontSize: 19,
    fontWeight: '600' as const,
    lineHeight: 24,
    letterSpacing: -0.25,
  },
  body: {
    fontFamily: 'Geist_400Regular',
    fontSize: 15,
    fontWeight: '400' as const,
    lineHeight: 22,
  },
  caption: {
    fontFamily: 'Geist_400Regular',
    fontSize: 12,
    fontWeight: '400' as const,
    lineHeight: 16,
  },
  stat: {
    fontFamily: 'Geist_600SemiBold',
    fontSize: 28,
    fontWeight: '600' as const,
    lineHeight: 32,
    letterSpacing: -0.6,
    fontVariant: ['tabular-nums'],
  },
} satisfies Record<string, TextStyle>;

export const theme = {
  font: {
    serif: 'Geist_600SemiBold',
    sans: 'Geist_400Regular',
    sansMedium: 'Geist_500Medium',
    sansSemibold: 'Geist_600SemiBold',
    // Legacy alias mapped to GeistSans across the entire app
    family: 'Geist_400Regular',
    display: typography.display,
    h1: typography.h1,
    h2: typography.h2,
    body: typography.body,
    caption: typography.caption,
    heading: {
      fontFamily: 'Geist_600SemiBold',
      fontWeight: '600' as const,
    },
    eyebrow: {
      fontFamily: 'Geist_500Medium',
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
      shadowColor: '#111827',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.04,
      shadowRadius: 4,
      elevation: 1,
    },
    cardHover: {
      shadowColor: '#0F172A',
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: 0.07,
      shadowRadius: 18,
      elevation: 4,
    },
    float: {
      shadowColor: '#111827',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.08,
      shadowRadius: 20,
      elevation: 6,
    },
    glowAccent: {
      shadowColor: '#5848CC',
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: 0.28,
      shadowRadius: 16,
      elevation: 8,
    },
  },
} as const;

export type AppTheme = typeof theme;
export type BadgeTierColorKey = keyof typeof colors.badge;
export type TypographyVariant = keyof typeof typography;
