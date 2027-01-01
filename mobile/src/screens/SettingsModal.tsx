import React, { useState } from 'react';
import {
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronRight, ExternalLink, X } from 'lucide-react-native';
import { AppButton } from '@/components/ui/AppButton';
import { AppText } from '@/components/ui/AppText';
import { SurfaceCard } from '@/components/ui/SurfaceCard';
import { useToast } from '@/components/ui/ToastProvider';
import { useAuth } from '@/context/AuthContext';
import { theme } from '@/theme/tokens';

export const PRIVACY_POLICY_URL =
  process.env.EXPO_PUBLIC_PRIVACY_POLICY_URL || 'https://waymark.app/privacy';
export const TERMS_URL =
  process.env.EXPO_PUBLIC_TERMS_URL || 'https://waymark.app/terms';

export interface SettingsModalProps {
  visible: boolean;
  onClose: () => void;
}

export function SettingsModal({ visible, onClose }: SettingsModalProps): React.ReactElement {
  const insets = useSafeAreaInsets();
  const { exportMyData, signOut, deleteAccount } = useAuth();
  const { showToast } = useToast();
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState(false);

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const payload = await exportMyData();
      if (
        Platform.OS === 'web' &&
        typeof document !== 'undefined' &&
        typeof URL !== 'undefined' &&
        typeof URL.createObjectURL === 'function'
      ) {
        const blob = new Blob([payload], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = 'waymark-export.json';
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast({
          kind: 'success',
          title: 'Export ready',
          description: 'Your data export was downloaded.',
        });
        return;
      }
      const result = await Share.share({ message: payload, title: 'Waymark data export' });
      if (result.action === Share.sharedAction) {
        showToast({
          kind: 'success',
          title: 'Export ready',
          description: 'Your data export was shared.',
        });
      }
    } catch (err) {
      showToast({
        kind: 'error',
        title: 'Could not export data',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setExporting(false);
    }
  };

  const openLegal = async (url: string, label: string) => {
    try {
      await Linking.openURL(url);
    } catch {
      showToast({
        kind: 'error',
        title: `Could not open ${label}`,
        description: url,
      });
    }
  };

  const canConfirmDelete = confirmText.trim() === 'DELETE' && !deleting;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={[styles.root, { paddingTop: Math.max(theme.space.lg, insets.top + theme.space.sm) }]}>
        <View style={styles.header}>
          <AppText variant="h2" color="primary">
            Settings
          </AppText>
          <Pressable
            onPress={onClose}
            style={styles.closeBtn}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Close settings"
          >
            <X size={18} color={theme.colors.textPrimary} strokeWidth={2} />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: Math.max(theme.space.xxl, insets.bottom + theme.space.lg) }]}>
          <AppText variant="caption" color="muted" style={styles.sectionLabel}>
            DATA & ACCOUNT
          </AppText>
          <SurfaceCard variant="outlined" style={styles.card}>
            <Pressable
              onPress={() => void handleExport()}
              disabled={exporting}
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            >
              <AppText variant="body" color="primary">
                Export my data
              </AppText>
              <ChevronRight size={17} color={theme.colors.textMuted} strokeWidth={1.7} />
            </Pressable>

            <View style={styles.divider} />

            <Pressable
              onPress={() => {
                onClose();
                void signOut();
              }}
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            >
              <AppText variant="body" color="primary">
                Sign out
              </AppText>
              <ChevronRight size={17} color={theme.colors.textMuted} strokeWidth={1.7} />
            </Pressable>
          </SurfaceCard>

          <AppText variant="caption" color="muted" style={styles.sectionLabel}>
            LEGAL
          </AppText>
          <SurfaceCard variant="outlined" style={styles.card}>
            <Pressable
              onPress={() => void openLegal(PRIVACY_POLICY_URL, 'Privacy Policy')}
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            >
              <AppText variant="body" color="primary">
                Privacy Policy
              </AppText>
              <ExternalLink size={16} color={theme.colors.textMuted} strokeWidth={1.7} />
            </Pressable>

            <View style={styles.divider} />

            <Pressable
              onPress={() => void openLegal(TERMS_URL, 'Terms of Service')}
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            >
              <AppText variant="body" color="primary">
                Terms of Service
              </AppText>
              <ExternalLink size={16} color={theme.colors.textMuted} strokeWidth={1.7} />
            </Pressable>
          </SurfaceCard>

          <AppText variant="caption" color="muted" style={styles.sectionLabel}>
            DANGER ZONE
          </AppText>
          <SurfaceCard variant="outlined" style={styles.card}>
            <Pressable
              onPress={() => {
                setConfirmText('');
                setConfirmDeleteOpen(true);
              }}
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            >
              <AppText variant="body" color="danger">
                Delete account
              </AppText>
              <ChevronRight size={17} color={theme.colors.danger} strokeWidth={1.7} />
            </Pressable>
          </SurfaceCard>
        </ScrollView>

        <Modal
          visible={confirmDeleteOpen}
          transparent
          animationType="fade"
          onRequestClose={() => setConfirmDeleteOpen(false)}
        >
          <View style={styles.confirmBackdrop}>
            <View style={styles.confirmCard}>
              <AppText variant="h2" color="primary">
                Delete account?
              </AppText>
              <AppText variant="body" color="secondary">
                This permanently deletes your login, profile, trips, comments, likes, badges, and media. Type{' '}
                <AppText variant="body" color="danger">
                  DELETE
                </AppText>{' '}
                to confirm.
              </AppText>
              <TextInput
                value={confirmText}
                onChangeText={setConfirmText}
                placeholder="Type DELETE"
                placeholderTextColor={theme.colors.textMuted}
                autoCapitalize="characters"
                autoCorrect={false}
                style={styles.confirmInput}
                accessibilityLabel="Type DELETE to confirm account deletion"
              />
              <View style={styles.confirmActions}>
                <AppButton
                  label="Cancel"
                  variant="secondary"
                  size="sm"
                  disabled={deleting}
                  onPress={() => setConfirmDeleteOpen(false)}
                />
                <AppButton
                  label="Delete account"
                  variant="danger"
                  size="sm"
                  disabled={!canConfirmDelete}
                  loading={deleting}
                  onPress={() => {
                    if (!canConfirmDelete) return;
                    setDeleting(true);
                    void deleteAccount()
                      .then(() => {
                        setConfirmDeleteOpen(false);
                        onClose();
                      })
                      .catch((err) => {
                        showToast({
                          kind: 'error',
                          title: 'Could not delete account',
                          description: err instanceof Error ? err.message : 'Please try again.',
                        });
                      })
                      .finally(() => setDeleting(false));
                  }}
                />
              </View>
            </View>
          </View>
        </Modal>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.canvas,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.space.lg,
    paddingBottom: theme.space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    paddingHorizontal: theme.space.lg,
    paddingTop: theme.space.lg,
    gap: theme.space.sm,
  },
  sectionLabel: {
    marginTop: theme.space.md,
    marginBottom: theme.space.xs,
    letterSpacing: 0.7,
  },
  card: {
    paddingVertical: 0,
    paddingHorizontal: theme.space.md,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: theme.space.lg,
  },
  rowPressed: {
    opacity: 0.6,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: theme.colors.border,
  },
  confirmBackdrop: {
    flex: 1,
    backgroundColor: theme.colors.surfaceOverlay,
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.space.xxl,
  },
  confirmCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    padding: theme.space.xl,
    gap: theme.space.md,
  },
  confirmInput: {
    height: 44,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceMuted,
    paddingHorizontal: theme.space.md,
    fontFamily: theme.font.sansSemibold,
    fontSize: 15,
    color: theme.colors.textPrimary,
    letterSpacing: 1,
  },
  confirmActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: theme.space.sm,
    marginTop: theme.space.xs,
  },
});
