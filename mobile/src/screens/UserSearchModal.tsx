import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Flag, Search, ShieldBan, X } from 'lucide-react-native';
import { useApp } from '@/context/AppContext';
import { useToast } from '@/components/ui/ToastProvider';
import { Avatar } from '@/components/ui/Avatar';
import { ErrorBanner } from '@/components/ui/StateViews';
import { ExplorerProfileModal } from '@/screens/ExplorerProfileModal';
import { apiRequest } from '@/services/api';
import { ProfilePublic } from '@/types/domain';
import { theme } from '@/theme/tokens';

export function UserSearchModal({
  visible,
  followedHandles,
  onToggleFollow,
  onClose,
}: {
  visible: boolean;
  followedHandles: string[];
  onToggleFollow: (handle: string) => void | Promise<void>;
  onClose: () => void;
}): React.ReactElement {
  const insets = useSafeAreaInsets();
  const { token, demoMode, profile } = useApp();
  const { showToast } = useToast();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ProfilePublic[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [selectedUserIdentifier, setSelectedUserIdentifier] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) {
      setQuery('');
      setResults([]);
      setSearchError(null);
      return;
    }
    const clean = query.trim();
    if (clean.length === 0) {
      setResults([]);
      setSearchError(null);
      return;
    }
    if (demoMode) {
      setResults([]);
      setSearchError(null);
      return;
    }
    const timer = setTimeout(() => {
      setLoading(true);
      setSearchError(null);
      apiRequest<ProfilePublic[]>(`/v1/users/search?q=${encodeURIComponent(clean)}`, { token })
        .then((data) => setResults(data))
        .catch((err) => {
          setResults([]);
          setSearchError(err instanceof Error ? err.message : 'Could not search explorers.');
        })
        .finally(() => setLoading(false));
    }, 250);
    return () => clearTimeout(timer);
  }, [demoMode, query, retryTick, token, visible]);

  const handleBlock = async (handle: string) => {
    if (!token || demoMode) return;
    try {
      await apiRequest<{ blocked: boolean }>(`/v1/users/${handle}/block`, {
        method: 'POST',
        token,
      });
      setResults((prev) => prev.filter((u) => u.handle !== handle));
      showToast({ kind: 'info', title: `Blocked @${handle}` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Please try again.';
      showToast({ kind: 'error', title: 'Could not block user', description: msg });
    }
  };

  const handleReport = async (handle: string) => {
    if (!token || demoMode) return;
    try {
      await apiRequest<{ report_id: string }>('/v1/reports', {
        method: 'POST',
        token,
        body: {
          target_kind: 'user',
          target_id: handle,
          reason: 'spam',
          details: 'Reported from explorer search.',
        },
      });
      showToast({ kind: 'success', title: 'Report submitted', description: 'Thanks for keeping Waymark safe.' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Please try again.';
      showToast({ kind: 'error', title: 'Report failed', description: msg });
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.scrim} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: Math.max(20, insets.bottom + 12) }]}>
          <View style={styles.grabber} />
          <View style={styles.header}>
            <Text style={styles.title}>Find explorers</Text>
            <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
              <X size={16} color={theme.colors.textPrimary} strokeWidth={1.8} />
            </Pressable>
          </View>

          <View style={styles.searchBar}>
            <Search size={15} color={theme.colors.textMuted} strokeWidth={1.8} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search by name or @handle"
              placeholderTextColor={theme.colors.textMuted}
              style={styles.input}
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
            />
          </View>

          <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
            {loading ? (
              <ActivityIndicator color={theme.colors.accent} style={{ marginVertical: 24 }} />
            ) : searchError ? (
              <ErrorBanner message={searchError} onRetry={() => setRetryTick((t) => t + 1)} />
            ) : query.trim().length === 0 ? (
              <Text style={styles.empty}>Type a name or handle to discover explorers.</Text>
            ) : results.length === 0 ? (
              <Text style={styles.empty}>No explorers found for “{query.trim()}”.</Text>
            ) : (
              results.map((user) => {
                const handle = user.handle ?? '';
                const isMe = handle === profile?.handle;
                const isFollowing = followedHandles.includes(handle);
                return (
                  <View key={user.id} style={styles.row}>
                    <Pressable
                      onPress={() => {
                        const target = handle || user.id;
                        if (target) setSelectedUserIdentifier(target);
                      }}
                      style={({ pressed }) => [styles.userInfoPress, pressed && { opacity: 0.72 }]}
                      accessibilityRole="button"
                      accessibilityLabel={`Open ${user.display_name}'s profile`}
                    >
                      <Avatar name={user.display_name} size={36} />
                      <View style={{ flex: 1, gap: 1 }}>
                        <Text style={styles.name}>{user.display_name}</Text>
                        <Text style={styles.meta}>
                          @{handle} · Lv.{user.explorer_level}
                        </Text>
                      </View>
                    </Pressable>
                    {!isMe && handle ? (
                      <View style={styles.actions}>
                        <Pressable
                          onPress={() => void onToggleFollow(handle)}
                          style={[styles.followBtn, isFollowing && styles.followingBtn]}
                        >
                          <Text style={[styles.followText, isFollowing && styles.followingText]}>
                            {isFollowing ? 'Following' : 'Follow'}
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() => void handleReport(handle)}
                          hitSlop={6}
                          accessibilityLabel="Report user"
                          style={styles.subtleIcon}
                        >
                          <Flag size={13} color={theme.colors.textMuted} strokeWidth={1.7} />
                        </Pressable>
                        <Pressable
                          onPress={() => void handleBlock(handle)}
                          hitSlop={6}
                          accessibilityLabel="Block user"
                          style={styles.subtleIcon}
                        >
                          <ShieldBan size={13} color={theme.colors.textMuted} strokeWidth={1.7} />
                        </Pressable>
                      </View>
                    ) : null}
                  </View>
                );
              })
            )}
          </ScrollView>
        </View>
      </View>
      <ExplorerProfileModal
        visible={selectedUserIdentifier !== null}
        identifier={selectedUserIdentifier}
        onClose={() => setSelectedUserIdentifier(null)}
        onBlocked={() => {
          const blocked = selectedUserIdentifier;
          setSelectedUserIdentifier(null);
          if (blocked) {
            setResults((prev) => prev.filter((u) => u.handle !== blocked && u.id !== blocked));
          }
        }}
      />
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
    maxHeight: '80%',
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
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 40,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    paddingHorizontal: 14,
  },
  input: {
    flex: 1,
    color: theme.colors.textPrimary,
    fontFamily: theme.font.family,
    fontSize: 13,
  },
  list: { minHeight: 160, maxHeight: 400 },
  listContent: { gap: 8, paddingBottom: 8 },
  empty: {
    fontFamily: theme.font.family,
    color: theme.colors.textMuted,
    fontSize: 13,
    textAlign: 'center',
    paddingVertical: 28,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
  },
  userInfoPress: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  name: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 13,
    fontWeight: '500',
  },
  meta: {
    fontFamily: theme.font.family,
    color: theme.colors.textMuted,
    fontSize: 11,
  },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  followBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.accent,
  },
  followingBtn: {
    backgroundColor: theme.colors.surfaceRaised,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
  },
  followText: {
    fontFamily: theme.font.family,
    color: theme.colors.textOnAccent,
    fontSize: 11,
    fontWeight: '500',
  },
  followingText: { color: theme.colors.textSecondary },
  subtleIcon: { padding: 4 },
});
