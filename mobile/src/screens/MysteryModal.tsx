import React, { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, Check, Lock, RefreshCw, Send } from 'lucide-react-native';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/components/ui/ToastProvider';
import { ApiError, apiRequest } from '@/services/api';
import { Button, InputField, ProgressBar } from '@/components/ui/Primitives';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '@/components/ui/StateViews';
import { theme } from '@/theme/tokens';

interface MysteryNote {
  id: string;
  from_label: string;
  body: string;
  sent_at_bucket: string;
}

interface MysteryState {
  stage: number;
  reveal_percent: number;
  buddy_alias: string;
  macro_region: string;
  timezone_band: string;
  terrain_vibe: string;
  whisper: string;
  note_tokens: number;
  voice_tokens: number;
  notes: MysteryNote[];
  mutual_revealed: boolean;
}

const STAGES = [
  'Shadow Signal · Timezone & vibe',
  'First Echo · Macro-region unlocked',
  'Postcard · Highlight preview',
  'Short Notes · 1 note per quest',
  'Voice Notes · 30s trail echo',
  'Mutual Reveal · Party invite',
] as const;

const DEFAULT_MYSTERY: MysteryState = {
  stage: 1,
  reveal_percent: 20,
  buddy_alias: 'Horizon #04',
  macro_region: 'Kyoto, JP',
  timezone_band: 'UTC+9',
  terrain_vibe: 'Dawn ridges & quiet temples',
  whisper: 'Your buddy just completed a morning mini quest.',
  note_tokens: 1,
  voice_tokens: 0,
  notes: [
    {
      id: 'mn_seed_1',
      from_label: 'Horizon #04',
      body: 'Cleared a foggy temple stair walk before sunrise.',
      sent_at_bucket: '1d ago',
    },
  ],
  mutual_revealed: false,
};

export function MysteryModal({
  visible,
  onClose,
  onSummaryChange,
}: {
  visible: boolean;
  onClose: () => void;
  onSummaryChange?: (summary: { stage: number; macro_region: string; note_tokens: number }) => void;
}): React.ReactElement {
  const insets = useSafeAreaInsets();
  const { token, demoMode } = useAuth();
  const { showToast } = useToast();
  const [state, setState] = useState<MysteryState | null>(demoMode ? DEFAULT_MYSTERY : null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible || !state) return;
    onSummaryChange?.({ stage: state.stage, macro_region: state.macro_region, note_tokens: state.note_tokens });
  }, [onSummaryChange, state, visible]);

  const refreshMystery = async () => {
    if (!token || demoMode) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<MysteryState>('/v1/mystery', { token });
      setState(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not refresh Mystery Buddy.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!visible || !token || demoMode) return;
    void refreshMystery();
  }, [demoMode, token, visible]);

  const sendNote = async () => {
    const clean = draft.trim();
    if (!clean || !state) return;
    if (state.note_tokens <= 0) {
      showToast({ kind: 'warning', title: 'No note tokens left', description: 'Complete a quest to unlock one.' });
      return;
    }
    setBusy(true);
    try {
      if (token && !demoMode) {
        const updated = await apiRequest<MysteryState>('/v1/mystery/notes', {
          method: 'POST',
          token,
          body: { body: clean },
        });
        setState(updated);
      } else {
        setState((prev) =>
          prev
            ? {
                ...prev,
                note_tokens: Math.max(0, prev.note_tokens - 1),
                notes: [
                  { id: `mn_${Date.now()}`, from_label: 'You', body: clean, sent_at_bucket: 'Recently' },
                  ...prev.notes,
                ],
              }
            : prev,
        );
      }
      setDraft('');
      showToast({ kind: 'success', title: 'Note sent' });
    } catch (err) {
      if (err instanceof ApiError) showToast({ kind: 'error', title: err.message });
    } finally {
      setBusy(false);
    }
  };

  const advance = async () => {
    try {
      if (token && !demoMode) {
        const updated = await apiRequest<MysteryState>('/v1/mystery/advance', { method: 'POST', token });
        setState(updated);
      } else {
        setState((prev) => {
          if (!prev) return prev;
          const nextStage = Math.min(5, prev.stage + 1);
          return {
            ...prev,
            stage: nextStage,
            reveal_percent: nextStage * 20,
            note_tokens: prev.note_tokens + (nextStage >= 3 ? 1 : 0),
            mutual_revealed: nextStage === 5,
          };
        });
      }
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not advance Mystery Buddy.';
      showToast({ kind: 'error', title: msg });
    }
  };

  const repair = async () => {
    try {
      if (token && !demoMode) {
        const fresh = await apiRequest<MysteryState>('/v1/mystery/repair', { method: 'POST', token });
        setState(fresh);
      } else {
        setState({ ...DEFAULT_MYSTERY, stage: 0, reveal_percent: 0, buddy_alias: 'Drifter #12', macro_region: 'Alps, CH', notes: [] });
      }
      showToast({ kind: 'info', title: 'Re-paired with a new Mystery Buddy' });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not re-pair right now.';
      showToast({ kind: 'error', title: msg });
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={[styles.root, { paddingTop: insets.top, paddingBottom: Math.max(12, insets.bottom) }]}>
        <View style={styles.topBar}>
          <Pressable onPress={onClose} hitSlop={10}>
            <ArrowLeft size={22} color={theme.colors.textPrimary} strokeWidth={2} />
          </Pressable>
          <Text style={styles.topTitle}>Mystery Buddy</Text>
          <Pressable onPress={() => void repair()} hitSlop={8}>
            <RefreshCw size={18} color={theme.colors.textSecondary} strokeWidth={1.75} />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: Math.max(24, insets.bottom + 16) }]}>
          {error ? <ErrorBanner message={error} onRetry={() => void refreshMystery()} /> : null}
          {loading ? <LoadingSkeleton lines={3} height={22} /> : null}
          {!state && !loading && !error ? (
            <EmptyState
              title="Sign in to view Mystery Buddy"
              description="Mystery Buddy progress and notes require an active explorer session."
            />
          ) : null}
          {state ? (
            <>
              <View style={styles.heroCard}>
                <View style={styles.heroRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.alias}>{state.buddy_alias}</Text>
                    <Text style={styles.meta}>
                      {state.macro_region} · {state.timezone_band}
                    </Text>
                  </View>
                  <Text style={styles.pct}>{state.reveal_percent}%</Text>
                </View>
                <ProgressBar value={state.reveal_percent / 100} />
                <Text style={styles.whisper}>{state.whisper}</Text>
              </View>

              <Text style={styles.sectionTitle}>Reveal Ladder (Stage {state.stage} of 5)</Text>
              <View style={styles.ladder}>
                {STAGES.map((label, idx) => {
                  const done = idx <= state.stage;
                  return (
                    <View key={label} style={[styles.stageRow, idx > 0 && styles.borderTop]}>
                      {done ? (
                        <Check size={15} color={theme.colors.positive} strokeWidth={2.5} />
                      ) : (
                        <Lock size={14} color={theme.colors.textMuted} strokeWidth={1.75} />
                      )}
                      <Text style={[styles.stageText, !done && { color: theme.colors.textMuted }]}>
                        {idx} · {label}
                      </Text>
                    </View>
                  );
                })}
              </View>

              <Text style={styles.sectionTitle}>
                Short Notes ({state.note_tokens} token{state.note_tokens === 1 ? '' : 's'} left)
              </Text>
              <InputField
                label="Send a note (max 140 chars)"
                placeholder="Morning ridge hike today"
                value={draft}
                onChangeText={setDraft}
                maxLength={140}
              />
              <Button
                label={state.note_tokens > 0 ? 'Send Note' : 'Earn a Token to Send'}
                variant="accent"
                onPress={() => void sendNote()}
                loading={busy}
                disabled={draft.trim().length === 0 || state.note_tokens <= 0}
              />

              <View style={styles.notesList}>
                {state.notes.map((n) => (
                  <View key={n.id} style={styles.noteCard}>
                    <View style={styles.noteHeader}>
                      <Send size={12} color={theme.colors.accent} />
                      <Text style={styles.noteFrom}>{n.from_label}</Text>
                      <Text style={styles.noteTime}>{n.sent_at_bucket}</Text>
                    </View>
                    <Text style={styles.noteBody}>{n.body}</Text>
                  </View>
                ))}
              </View>
            </>
          ) : null}

          {__DEV__ && state ? (
            <Button label="Advance Stage (Demo)" variant="secondary" onPress={() => void advance()} />
          ) : null}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.surface },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.glassBorder,
  },
  topTitle: { color: theme.colors.textPrimary, fontSize: 17, fontWeight: '600' },
  scroll: { padding: 16, gap: 14, paddingBottom: 40 },
  heroCard: {
    padding: 16,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    gap: 10,
  },
  heroRow: { flexDirection: 'row', alignItems: 'center' },
  alias: { color: theme.colors.textPrimary, fontSize: 18, fontWeight: '600' },
  meta: { color: theme.colors.textMuted, fontSize: 12, marginTop: 2 },
  pct: { color: theme.colors.accent, fontSize: 20, fontWeight: '700', fontVariant: ['tabular-nums'] },
  whisper: { color: theme.colors.textSecondary, fontSize: 13, lineHeight: 19 },
  sectionTitle: { color: theme.colors.textPrimary, fontSize: 15, fontWeight: '600', marginTop: 4 },
  ladder: {
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    overflow: 'hidden',
  },
  stageRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 11 },
  borderTop: { borderTopWidth: 1, borderTopColor: theme.colors.glassBorderSubtle },
  stageText: { color: theme.colors.textPrimary, fontSize: 13, fontWeight: '500' },
  notesList: { gap: 8 },
  noteCard: {
    padding: 12,
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
    gap: 4,
  },
  noteHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  noteFrom: { color: theme.colors.textPrimary, fontSize: 12, fontWeight: '600', flex: 1 },
  noteTime: { color: theme.colors.textMuted, fontSize: 11 },
  noteBody: { color: theme.colors.textSecondary, fontSize: 13 },
});
