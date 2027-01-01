import React, { useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { Flag, MoreHorizontal, ShieldBan, X } from 'lucide-react-native';
import { AppButton } from '@/components/ui/AppButton';
import { AppText } from '@/components/ui/AppText';
import { useToast } from '@/components/ui/ToastProvider';
import { useAuth } from '@/context/AuthContext';
import { apiRequest } from '@/services/api';
import { theme } from '@/theme/tokens';
import type { ReportTargetKind } from '@/types/domain';

const REPORT_REASONS = [
  { key: 'spam', label: 'Spam or misleading' },
  { key: 'harassment', label: 'Harassment or abuse' },
  { key: 'inappropriate', label: 'Inappropriate content' },
  { key: 'unsafe_location', label: 'Unsafe route or location' },
] as const;

export interface ReportBlockMenuProps {
  targetKind: ReportTargetKind;
  targetId: string;
  targetUserIdentifier?: string | null;
  targetLabel?: string;
  iconSize?: number;
  iconColor?: string;
  onBlocked?: () => void;
}

export function ReportBlockMenu({
  targetKind,
  targetId,
  targetUserIdentifier,
  targetLabel = 'this content',
  iconSize = 18,
  iconColor = theme.colors.textSecondary,
  onBlocked,
}: ReportBlockMenuProps): React.ReactElement {
  const { token, demoMode } = useAuth();
  const { showToast } = useToast();
  const [menuOpen, setMenuOpen] = useState(false);
  const [step, setStep] = useState<'actions' | 'reasons'>('actions');
  const [submitting, setSubmitting] = useState(false);

  const close = () => {
    setMenuOpen(false);
    setStep('actions');
  };

  const handleReport = async (reason: string) => {
    if (submitting) return;
    if (!token || demoMode) {
      showToast({ kind: 'info', title: 'Sign in required', description: 'Sign in to submit a report.' });
      close();
      return;
    }
    setSubmitting(true);
    try {
      await apiRequest<{ report_id: string; status: string }>('/v1/reports', {
        method: 'POST',
        token,
        body: {
          target_kind: targetKind,
          target_id: targetId,
          reason,
          details: `Reported ${targetKind} via overflow menu.`,
        },
      });
      showToast({
        kind: 'success',
        title: 'Report submitted',
        description: 'Thanks for helping keep Waymark safe.',
      });
      close();
    } catch (err) {
      showToast({
        kind: 'error',
        title: 'Could not submit report',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleBlock = async () => {
    if (!targetUserIdentifier || submitting) return;
    if (!token || demoMode) {
      showToast({ kind: 'info', title: 'Sign in required', description: 'Sign in to block an explorer.' });
      close();
      return;
    }
    setSubmitting(true);
    try {
      await apiRequest<{ blocked: boolean }>(`/v1/users/${encodeURIComponent(targetUserIdentifier)}/block`, {
        method: 'POST',
        token,
      });
      showToast({
        kind: 'info',
        title: 'Explorer blocked',
        description: 'Their trips and comments are now hidden.',
      });
      close();
      onBlocked?.();
    } catch (err) {
      showToast({
        kind: 'error',
        title: 'Could not block explorer',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <Pressable
        onPress={() => setMenuOpen(true)}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={`More options for ${targetLabel}`}
        style={({ pressed }) => [styles.trigger, pressed && styles.pressed]}
      >
        <MoreHorizontal size={iconSize} color={iconColor} strokeWidth={1.9} />
      </Pressable>

      <Modal visible={menuOpen} transparent animationType="fade" onRequestClose={close}>
        <View style={styles.backdrop}>
          <Pressable style={styles.scrim} onPress={close} />
          <View style={styles.sheet}>
            <View style={styles.header}>
              <AppText variant="h2" color="primary">
                {step === 'actions' ? 'Safety options' : 'Why are you reporting?'}
              </AppText>
              <Pressable onPress={close} hitSlop={8} accessibilityLabel="Close options">
                <X size={18} color={theme.colors.textSecondary} strokeWidth={2} />
              </Pressable>
            </View>

            {step === 'actions' ? (
              <View style={styles.list}>
                <Pressable
                  onPress={() => setStep('reasons')}
                  style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
                >
                  <Flag size={18} color={theme.colors.textPrimary} strokeWidth={1.9} />
                  <AppText variant="body" color="primary">
                    Report {targetKind}
                  </AppText>
                </Pressable>

                {targetUserIdentifier ? (
                  <>
                    <View style={styles.divider} />
                    <Pressable
                      onPress={() => void handleBlock()}
                      disabled={submitting}
                      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
                    >
                      <ShieldBan size={18} color={theme.colors.danger} strokeWidth={1.9} />
                      <AppText variant="body" color="danger">
                        Block explorer
                      </AppText>
                    </Pressable>
                  </>
                ) : null}

                <AppButton
                  label="Cancel"
                  variant="secondary"
                  fullWidth
                  onPress={close}
                  style={styles.cancelBtn}
                />
              </View>
            ) : (
              <View style={styles.list}>
                {REPORT_REASONS.map((reason, idx) => (
                  <React.Fragment key={reason.key}>
                    <Pressable
                      onPress={() => void handleReport(reason.key)}
                      disabled={submitting}
                      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
                    >
                      <AppText variant="body" color="primary">
                        {reason.label}
                      </AppText>
                    </Pressable>
                    {idx < REPORT_REASONS.length - 1 ? <View style={styles.divider} /> : null}
                  </React.Fragment>
                ))}
                <AppButton
                  label="Back"
                  variant="secondary"
                  fullWidth
                  disabled={submitting}
                  onPress={() => setStep('actions')}
                  style={styles.cancelBtn}
                />
              </View>
            )}
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  trigger: {
    padding: theme.space.xs,
    borderRadius: theme.radius.pill,
  },
  pressed: {
    opacity: 0.65,
  },
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: theme.space.xl,
  },
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: theme.colors.surfaceOverlay,
  },
  sheet: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    padding: theme.space.lg,
    gap: theme.space.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  list: {
    gap: theme.space.xs,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.md,
    paddingVertical: theme.space.md,
    paddingHorizontal: theme.space.xs,
  },
  rowPressed: {
    opacity: 0.6,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: theme.colors.border,
  },
  cancelBtn: {
    marginTop: theme.space.sm,
  },
});
