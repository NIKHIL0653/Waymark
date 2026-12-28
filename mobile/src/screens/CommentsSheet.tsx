import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Send, Trash2, X } from 'lucide-react-native';
import { useApp } from '@/context/AppContext';
import { useToast } from '@/components/ui/ToastProvider';
import { Avatar } from '@/components/ui/Avatar';
import { apiRequest } from '@/services/api';
import { CommentModel, PulsePostModel } from '@/types/domain';
import { theme } from '@/theme/tokens';

export function CommentsSheet({
  visible,
  post,
  onClose,
}: {
  visible: boolean;
  post: PulsePostModel | null;
  onClose: () => void;
}): React.ReactElement {
  const insets = useSafeAreaInsets();
  const { token, demoMode, profile } = useApp();
  const { showToast } = useToast();
  const [comments, setComments] = useState<CommentModel[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [draft, setDraft] = useState('');

  const loadComments = useCallback(async () => {
    if (!post) return;
    if (demoMode) {
      setComments([]);
      return;
    }
    setLoading(true);
    try {
      const data = await apiRequest<CommentModel[]>(`/v1/pulse/${post.id}/comments`, {
        token,
      });
      setComments(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Please try again.';
      showToast({ kind: 'error', title: 'Could not load comments', description: msg });
    } finally {
      setLoading(false);
    }
  }, [demoMode, post, showToast, token]);

  useEffect(() => {
    if (visible && post) {
      void loadComments();
    } else {
      setDraft('');
    }
  }, [loadComments, post, visible]);

  const handleSubmit = async () => {
    const clean = draft.trim();
    if (!post || clean.length === 0 || submitting) return;
    setSubmitting(true);
    try {
      if (token && !demoMode) {
        const created = await apiRequest<CommentModel>(`/v1/pulse/${post.id}/comments`, {
          method: 'POST',
          token,
          body: { body: clean },
        });
        setComments((prev) => [...prev, created]);
      } else {
        setComments((prev) => [
          ...prev,
          {
            id: `local_${Date.now()}`,
            post_id: post.id,
            author_handle: profile?.handle ?? 'you',
            author_name: profile?.display_name ?? 'You',
            body: clean,
            time_bucket: 'Just now',
          },
        ]);
      }
      setDraft('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign in to post a comment.';
      showToast({ kind: 'error', title: 'Comment failed', description: msg });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (commentId: string) => {
    if (!post) return;
    try {
      if (token && !demoMode) {
        await apiRequest<{ deleted: boolean }>(`/v1/pulse/${post.id}/comments/${commentId}`, {
          method: 'DELETE',
          token,
        });
      }
      setComments((prev) => prev.filter((c) => c.id !== commentId));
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
              <Text style={styles.title}>Comments</Text>
              {post ? (
                <Text style={styles.subtitle} numberOfLines={1}>
                  {post.spot_name} · {post.author_name}
                </Text>
              ) : null}
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
              <X size={16} color={theme.colors.textPrimary} strokeWidth={1.8} />
            </Pressable>
          </View>

          <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
            {loading ? (
              <ActivityIndicator color={theme.colors.accent} style={{ marginVertical: 24 }} />
            ) : comments.length === 0 ? (
              <Text style={styles.empty}>No comments yet. Start the conversation.</Text>
            ) : (
              comments.map((item) => {
                const isMine = item.author_handle === profile?.handle;
                return (
                  <View key={item.id} style={styles.commentRow}>
                    <Avatar name={item.author_name} size={30} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <View style={styles.commentMeta}>
                        <Text style={styles.author}>{item.author_name}</Text>
                        <Text style={styles.time}>· {item.time_bucket}</Text>
                      </View>
                      <Text style={styles.body}>{item.body}</Text>
                    </View>
                    {isMine ? (
                      <Pressable
                        onPress={() => void handleDelete(item.id)}
                        hitSlop={8}
                        style={({ pressed }) => [styles.deleteBtn, pressed && { opacity: 0.6 }]}
                        accessibilityLabel="Delete comment"
                      >
                        <Trash2 size={14} color={theme.colors.textMuted} strokeWidth={1.7} />
                      </Pressable>
                    ) : null}
                  </View>
                );
              })
            )}
          </ScrollView>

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
