import React, { useCallback, useEffect, useState } from 'react';
import {
  FlatList,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Bell, CheckCheck, Heart, MessageSquare, UserPlus, X } from 'lucide-react-native';
import { useApp } from '@/context/AppContext';
import { AppText } from '@/components/ui/AppText';
import { useToast } from '@/components/ui/ToastProvider';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '@/components/ui/StateViews';
import { apiRequest } from '@/services/api';
import { NotificationModel } from '@/types/domain';
import { theme } from '@/theme/tokens';

function renderKindIcon(kind: NotificationModel['kind']) {
  const color = theme.colors.textPrimary;
  if (kind === 'follow') return <UserPlus size={15} color={color} strokeWidth={1.7} />;
  if (kind === 'comment') return <MessageSquare size={15} color={color} strokeWidth={1.7} />;
  if (kind === 'kudos') return <Heart size={15} color={color} strokeWidth={1.7} />;
  return <Bell size={15} color={color} strokeWidth={1.7} />;
}

const NotificationRow = React.memo(function NotificationRow({
  item,
}: {
  item: NotificationModel;
}): React.ReactElement {
  return (
    <View style={[styles.row, !item.read && styles.rowUnread]}>
      <View style={styles.iconCircle}>{renderKindIcon(item.kind)}</View>
      <View style={{ flex: 1, gap: 2 }}>
        <AppText style={styles.rowTitle}>{item.title}</AppText>
        <AppText style={styles.rowTime}>{item.time_bucket}</AppText>
      </View>
      {!item.read ? <View style={styles.unreadDot} /> : null}
    </View>
  );
});

export function NotificationsScreen({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}): React.ReactElement {
  const insets = useSafeAreaInsets();
  const { token, demoMode } = useApp();
  const { showToast } = useToast();
  const [items, setItems] = useState<NotificationModel[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadNotifications = useCallback(async () => {
    if (!token || demoMode) {
      setItems([]);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<NotificationModel[]>('/v1/notifications', { token });
      setItems(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Please try again.';
      setError(msg);
      showToast({ kind: 'error', title: 'Could not load alerts', description: msg });
    } finally {
      setLoading(false);
    }
  }, [demoMode, showToast, token]);

  useEffect(() => {
    if (visible) {
      void loadNotifications();
    }
  }, [loadNotifications, visible]);

  const handleMarkAllRead = async () => {
    if (!token || demoMode) return;
    try {
      await apiRequest<{ unread_count: number }>('/v1/notifications/read-all', {
        method: 'POST',
        token,
      });
      setItems((prev) => prev.map((n) => ({ ...n, read: true })));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Please try again.';
      showToast({ kind: 'error', title: 'Update failed', description: msg });
    }
  };

  const hasUnread = items.some((n) => !n.read);

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.scrim} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: Math.max(20, insets.bottom + 12) }]}>
          <View style={styles.grabber} />
          <View style={styles.header}>
            <AppText style={styles.title}>Notifications</AppText>
            <View style={styles.headerActions}>
              {hasUnread ? (
                <Pressable
                  onPress={() => void handleMarkAllRead()}
                  style={({ pressed }) => [styles.markBtn, pressed && { opacity: 0.7 }]}
                  hitSlop={6}
                >
                  <CheckCheck size={14} color={theme.colors.textPrimary} strokeWidth={1.8} />
                  <AppText style={styles.markText}>Mark read</AppText>
                </Pressable>
              ) : null}
              <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
                <X size={16} color={theme.colors.textPrimary} strokeWidth={1.8} />
              </Pressable>
            </View>
          </View>

          <FlatList
            data={loading ? [] : items}
            keyExtractor={(item) => item.id}
            style={styles.list}
            contentContainerStyle={styles.listContent}
            initialNumToRender={5}
            windowSize={5}
            removeClippedSubviews={Platform.OS !== 'web'}
            ListHeaderComponent={
              <>
                {error ? <ErrorBanner message={error} onRetry={() => void loadNotifications()} /> : null}
                {loading ? <LoadingSkeleton lines={4} height={44} /> : null}
              </>
            }
            ListEmptyComponent={
              loading ? null : (
                <EmptyState
                  title="All caught up"
                  description="Follows, likes, comments, and earned badges will show up here."
                  icon={<Bell size={22} color={theme.colors.textMuted} strokeWidth={1.5} />}
                />
              )
            }
            renderItem={({ item }) => <NotificationRow item={item} />}
          />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: theme.colors.surfaceOverlay },
  sheet: {
    backgroundColor: theme.colors.surface,
    borderTopLeftRadius: theme.radius.xxl,
    borderTopRightRadius: theme.radius.xxl,
    borderTopWidth: 1,
    borderColor: theme.colors.glassBorder,
    maxHeight: '78%',
    paddingHorizontal: 16,
    paddingTop: 10,
    gap: 12,
  },
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: theme.colors.glassHighlight,
    marginBottom: 2,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 16,
    fontWeight: '500',
  },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  markBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
  },
  markText: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 11,
    fontWeight: '500',
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  list: { minHeight: 160, maxHeight: 420 },
  listContent: { gap: 8, paddingBottom: 8 },
  emptyWrap: { alignItems: 'center', paddingVertical: 32, gap: 6 },
  emptyTitle: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 14,
    fontWeight: '500',
  },
  emptySub: {
    fontFamily: theme.font.family,
    color: theme.colors.textMuted,
    fontSize: 12,
    textAlign: 'center',
    maxWidth: 240,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
  },
  rowUnread: {
    borderColor: theme.colors.accentBorder,
    backgroundColor: theme.colors.surfaceRaised,
  },
  iconCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: theme.colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTitle: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 13,
    fontWeight: '400',
  },
  rowTime: {
    fontFamily: theme.font.family,
    color: theme.colors.textMuted,
    fontSize: 11,
  },
  unreadDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: theme.colors.accent,
  },
});
