import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Send, Trash2, X } from 'lucide-react-native';
import { useAuth } from '@/context/AuthContext';
import {
  useAddCommentMutation,
  useDeleteCommentMutation,
  usePulseCommentsQuery,
  useTripCommentsQuery,
} from '@/hooks/queries';
import { AppText } from '@/components/ui/AppText';
import { useToast } from '@/components/ui/ToastProvider';
import { Avatar } from '@/components/ui/Avatar';
import { ReportBlockMenu } from '@/components/ui/ReportBlockMenu';
import { ExplorerProfileModal } from '@/screens/ExplorerProfileModal';
import { CommentModel, PulsePostModel } from '@/types/domain';
import { theme } from '@/theme/tokens';

export function CommentsSheet({
  visible,
  post,
  tripId,
  tripTitle,
  tripOwnerHandle,
  onClose,
}: {
  visible: boolean;
  post: PulsePostModel | null;
  tripId?: string | null;
  tripTitle?: string;
  tripOwnerHandle?: string | null;
  onClose: () => void;
}): React.ReactElement {
  const insets = useSafeAreaInsets();
  const { token, demoMode, profile } = useAuth();
  const { showToast } = useToast();
  const [demoComments, setDemoComments] = useState<CommentModel[]>([]);
  const [blockedHandles, setBlockedHandles] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const [selectedAuthorHandle, setSelectedAuthorHandle] = useState<string | null>(null);
  const isTripMode = Boolean(tripId);
  const targetId = tripId ?? post?.id ?? null;

  const pulseQuery = usePulseCommentsQuery(targetId, visible && !isTripMode);
  const tripQuery = useTripCommentsQuery(tripId ?? null, visible && isTripMode);
  const addCommentMutation = useAddCommentMutation();
  const deleteCommentMutation = useDeleteCommentMutation();

  const loading = isTripMode ? tripQuery.isLoading : pulseQuery.isLoading;
  const submitting = addCommentMutation.isPending;

  const comments = useMemo(() => {
    const raw = demoMode
      ? demoComments
      : isTripMode
        ? (tripQuery.data?.pages.flatMap((p) => p.items) ?? [])
        : (pulseQuery.data ?? []);
    if (blockedHandles.length === 0) return raw;
    return raw.filter((c) => !blockedHandles.includes(c.author_handle));
  }, [blockedHandles, demoComments, demoMode, isTripMode, pulseQuery.data, tripQuery.data]);

  const hasNextPage = isTripMode && Boolean(tripQuery.hasNextPage);

  useEffect(() => {
    if (!visible) {
      setDraft('');
      setBlockedHandles([]);
    }
  }, [visible]);

  const handleSubmit = async () => {
    const clean = draft.trim();
    if (!targetId || clean.length === 0 || submitting) return;
    if (demoMode) {
      setDemoComments((prev) => [
        ...prev,
        {
          id: `local_${Date.now()}`,
          post_id: targetId,
          author_handle: profile?.handle ?? 'you',
          author_name: profile?.display_name ?? 'You',
          body: clean,
          time_bucket: 'Just now',
        },
      ]);
      setDraft('');
      return;
    }
    if (!token) {
      showToast({
        kind: 'error',
        title: 'Sign in to comment',
        description: 'Please sign in to post a comment.',
      });
      return;
    }
    try {
      await addCommentMutation.mutateAsync({ isTripMode, targetId, body: clean });
      setDraft('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign in to post a comment.';
      showToast({ kind: 'error', title: 'Comment failed', description: msg });
    }
  };

  const handleDelete = async (commentId: string) => {
    if (!targetId) return;
    if (demoMode) {
      setDemoComments((prev) => prev.filter((c) => c.id !== commentId));
      return;
    }
    try {
      await deleteCommentMutation.mutateAsync({ isTripMode, targetId, commentId });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not delete comment.';
      showToast({ kind: 'error', title: 'Delete failed', description: msg });
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.scrim} onPress={onClose} />
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.sheet, { paddingBottom: Math.max(16, insets.bottom + 10) }]}
        >
          <View style={styles.grabber} />
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <AppText style={styles.title}>Comments</AppText>
              {isTripMode && tripTitle ? (
                <AppText style={styles.subtitle} numberOfLines={1}>
                  {tripTitle}
                </AppText>
              ) : post ? (
                <AppText style={styles.subtitle} numberOfLines={1}>
                  {post.spot_name} · {post.author_name}
                </AppText>
              ) : null}
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
              <X size={16} color={theme.colors.textPrimary} strokeWidth={1.8} />
            </Pressable>
          </View>

          <FlatList
            data={loading && comments.length === 0 ? [] : comments}
            keyExtractor={(item) => item.id}
            style={styles.list}
            contentContainerStyle={styles.listContent}
            initialNumToRender={5}
            windowSize={5}
            removeClippedSubviews={Platform.OS !== 'web'}
            ListEmptyComponent={
              loading ? (
                <ActivityIndicator color={theme.colors.accent} style={{ marginVertical: 24 }} />
              ) : (
                <AppText style={styles.empty}>No comments yet. Start the conversation.</AppText>
              )
            }
            ListFooterComponent={
              hasNextPage ? (
                <Pressable
                  onPress={() => void tripQuery.fetchNextPage()}
                  style={styles.loadMoreBtn}
                  disabled={tripQuery.isFetchingNextPage}
                >
                  <AppText style={styles.loadMoreText}>Load older comments</AppText>
                </Pressable>
              ) : null
            }
            renderItem={({ item }) => {
              const canDelete =
                item.author_handle === profile?.handle ||
                (isTripMode && Boolean(tripOwnerHandle) && tripOwnerHandle === profile?.handle);
              return (
                <View style={styles.commentRow}>
                  <Pressable
                    disabled={!item.author_handle}
                    onPress={() => {
                      if (item.author_handle) setSelectedAuthorHandle(item.author_handle);
                    }}
                    hitSlop={4}
                    accessibilityRole="button"
                    accessibilityLabel={`Open ${item.author_name}'s profile`}
                  >
                    <Avatar name={item.author_name} size={30} />
                  </Pressable>
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={styles.commentMeta}>
                      <Pressable
                        disabled={!item.author_handle}
                        onPress={() => {
                          if (item.author_handle) setSelectedAuthorHandle(item.author_handle);
                        }}
                        hitSlop={4}
                      >
                        <AppText style={styles.author}>{item.author_name}</AppText>
                      </Pressable>
                      <AppText style={styles.time}>· {item.time_bucket}</AppText>
                    </View>
                    <AppText style={styles.body}>{item.body}</AppText>
                  </View>
                  {canDelete ? (
                    <Pressable
                      onPress={() => void handleDelete(item.id)}
                      hitSlop={8}
                      style={({ pressed }) => [styles.deleteBtn, pressed && { opacity: 0.6 }]}
                      accessibilityLabel="Delete comment"
                    >
                      <Trash2 size={14} color={theme.colors.textMuted} strokeWidth={1.7} />
                    </Pressable>
                  ) : (
                    <ReportBlockMenu
                      targetKind="comment"
                      targetId={item.id}
                      targetUserIdentifier={item.author_handle || null}
                      targetLabel="comment"
                      iconSize={16}
                      onBlocked={() =>
                        setBlockedHandles((prev) =>
                          prev.includes(item.author_handle)
                            ? prev
                            : [...prev, item.author_handle],
                        )
                      }
                    />
                  )}
                </View>
              );
            }}
          />

          <View style={styles.composer}>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder="Write a comment..."
              placeholderTextColor={theme.colors.textMuted}
              style={styles.input}
              maxLength={400}
              onSubmitEditing={() => void handleSubmit()}
            />
            <Pressable
              onPress={() => void handleSubmit()}
              disabled={draft.trim().length === 0 || submitting}
              style={[
                styles.sendBtn,
                (draft.trim().length === 0 || submitting) && styles.sendBtnDisabled,
              ]}
              accessibilityLabel="Send comment"
            >
              <Send size={15} color={theme.colors.textOnAccent} strokeWidth={2} />
            </Pressable>
          </View>
        </KeyboardAvoidingView>
      </View>
      <ExplorerProfileModal
        visible={selectedAuthorHandle !== null}
        identifier={selectedAuthorHandle}
        onClose={() => setSelectedAuthorHandle(null)}
        onBlocked={() => {
          const blocked = selectedAuthorHandle;
          setSelectedAuthorHandle(null);
          if (blocked) {
            setBlockedHandles((prev) => (prev.includes(blocked) ? prev : [...prev, blocked]));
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
    maxHeight: '78%',
    paddingHorizontal: 16,
    paddingTop: 10,
    gap: 10,
  },
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: theme.colors.glassHighlight,
    marginBottom: 2,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 16,
    fontWeight: '500',
  },
  subtitle: {
    fontFamily: theme.font.family,
    color: theme.colors.textMuted,
    fontSize: 12,
    fontWeight: '400',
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
  list: { minHeight: 140, maxHeight: 360 },
  listContent: { gap: 12, paddingVertical: 8 },
  empty: {
    fontFamily: theme.font.family,
    color: theme.colors.textMuted,
    fontSize: 13,
    textAlign: 'center',
    paddingVertical: 28,
  },
  commentRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  commentMeta: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  author: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 13,
    fontWeight: '500',
  },
  time: {
    fontFamily: theme.font.family,
    color: theme.colors.textMuted,
    fontSize: 11,
  },
  body: {
    fontFamily: theme.font.family,
    color: theme.colors.textSecondary,
    fontSize: 13,
    lineHeight: 18,
  },
  deleteBtn: { padding: 4 },
  loadMoreBtn: {
    alignItems: 'center',
    paddingVertical: 10,
  },
  loadMoreText: {
    fontFamily: theme.font.family,
    color: theme.colors.accent,
    fontSize: 12,
    fontWeight: '500',
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: theme.colors.glassBorderSubtle,
  },
  input: {
    flex: 1,
    height: 40,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    paddingHorizontal: 14,
    color: theme.colors.textPrimary,
    fontFamily: theme.font.family,
    fontSize: 13,
  },
  sendBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: theme.colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDisabled: { opacity: 0.35 },
});
