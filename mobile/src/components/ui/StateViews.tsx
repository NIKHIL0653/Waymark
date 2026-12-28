import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { AlertCircle, RefreshCw } from 'lucide-react-native';
import { AppButton } from '@/components/ui/AppButton';
import { AppText } from '@/components/ui/AppText';
import { SkeletonShimmer } from '@/components/ui/MotionPrimitives';
import { theme } from '@/theme/tokens';

export interface LoadingSkeletonProps {
  lines?: number;
  height?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * Clean light-mode loading placeholder reusing the app's reduced-motion-aware shimmer.
 */
export function LoadingSkeleton({
  lines = 3,
  height = 16,
  style,
}: LoadingSkeletonProps): React.ReactElement {
  return (
    <View style={[styles.skeletonWrap, style]} accessibilityLabel="Loading content">
      {Array.from({ length: lines }).map((_, idx) => (
        <SkeletonShimmer
          key={idx}
          height={height}
          width={idx === lines - 1 && lines > 1 ? '65%' : '100%'}
          borderRadius={theme.radius.sm}
        />
      ))}
    </View>
  );
}

export interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: React.ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  style?: StyleProp<ViewStyle>;
}

/**
 * Consistent empty state block for lists, tabs, and galleries.
 */
export function EmptyState({
  title,
  description,
  icon,
  actionLabel,
  onAction,
  style,
}: EmptyStateProps): React.ReactElement {
  return (
    <View style={[styles.emptyWrap, style]}>
      {icon ? <View style={styles.emptyIcon}>{icon}</View> : null}
      <AppText variant="h2" color="primary" align="center" style={styles.emptyTitle}>
        {title}
      </AppText>
      {description ? (
        <AppText variant="body" color="muted" align="center" style={styles.emptyDescription}>
          {description}
        </AppText>
      ) : null}
      {actionLabel && onAction ? (
        <View style={styles.emptyAction}>
          <AppButton label={actionLabel} onPress={onAction} variant="secondary" size="sm" />
        </View>
      ) : null}
    </View>
  );
}

export interface ErrorBannerProps {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * Inline error banner with explicit Retry action so API errors never fail silently.
 */
export function ErrorBanner({
  message,
  onRetry,
  retryLabel = 'Retry',
  style,
}: ErrorBannerProps): React.ReactElement {
  return (
    <View style={[styles.errorBanner, style]} accessibilityRole="alert">
      <View style={styles.errorContent}>
        <AlertCircle size={18} color={theme.colors.danger} strokeWidth={2} />
        <AppText variant="caption" color="danger" style={styles.errorText}>
          {message}
        </AppText>
      </View>
      {onRetry ? (
        <AppButton
          label={retryLabel}
          onPress={onRetry}
          variant="ghost"
          size="sm"
          icon={<RefreshCw size={14} color={theme.colors.accent} strokeWidth={2} />}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  skeletonWrap: {
    gap: theme.space.md,
    paddingVertical: theme.space.sm,
  },
  emptyWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: theme.space.xxl,
    paddingVertical: theme.space.xxxl,
    gap: theme.space.sm,
  },
  emptyIcon: {
    marginBottom: theme.space.xs,
  },
  emptyTitle: {
    fontSize: 16,
    lineHeight: 22,
  },
  emptyDescription: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  emptyAction: {
    marginTop: theme.space.md,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.space.md,
    backgroundColor: theme.colors.dangerSoft,
    borderWidth: 1,
    borderColor: theme.colors.danger,
    borderRadius: theme.radius.md,
    paddingHorizontal: theme.space.md,
    paddingVertical: theme.space.sm,
  },
  errorContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.sm,
  },
  errorText: {
    flex: 1,
    fontFamily: theme.font.sansMedium,
    fontSize: 12.5,
    lineHeight: 17,
  },
});
