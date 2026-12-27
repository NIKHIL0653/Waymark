import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Copy, Users } from 'lucide-react-native';
import { useApp } from '@/context/AppContext';
import { useToast } from '@/components/ui/ToastProvider';
import { Button, InputField, ProgressBar } from '@/components/ui/Primitives';
import { theme } from '@/theme/tokens';

export function PartiesScreen(): React.ReactElement {
  const { parties, quests, createParty } = useApp();
  const { showToast } = useToast();
  const [title, setTitle] = useState('');
  const [mode, setMode] = useState<'async_relay' | 'together'>('async_relay');

  const handleCreate = async () => {
    if (title.trim().length < 2) return;
    await createParty(title, quests[0].id, mode);
    setTitle('');
  };

  return (
    <View style={styles.root}>
      <View style={styles.topBar}>
        <Text style={styles.topTitle}>Groups</Text>
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Start a Party Quest</Text>
          <InputField
            label="Squad name"
            placeholder="Saturday ridge crew"
            value={title}
            onChangeText={setTitle}
          />
          <View style={styles.modeRow}>
            {([
              ['async_relay', 'Async relay'],
              ['together', 'Same day'],
            ] as const).map(([key, label]) => (
              <Pressable
                key={key}
                onPress={() => setMode(key)}
                style={[styles.modeBtn, mode === key && styles.modeBtnActive]}
              >
                <Text style={[styles.modeText, mode === key && styles.modeTextActive]}>{label}</Text>
              </Pressable>
            ))}
          </View>
          <Button
            label="Create Party"
            variant="accent"
            onPress={() => void handleCreate()}
            disabled={title.trim().length < 2}
          />
        </View>

        {parties.map((party) => {
          const pct = party.total_spots > 0 ? party.cleared_spots / party.total_spots : 0;
          return (
            <View key={party.id} style={styles.card}>
              <View style={styles.partyTop}>
                <View style={styles.iconCircle}>
                  <Users size={18} color={theme.colors.accent} strokeWidth={1.75} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.partyTitle}>{party.title}</Text>
                  <Text style={styles.partyMeta}>
                    {party.region} · {party.mode === 'async_relay' ? 'Async relay' : 'Same day'}
                  </Text>
                </View>
                <Text style={styles.countText}>
                  {party.cleared_spots}/{party.total_spots}
                </Text>
              </View>
              <ProgressBar value={pct} />
              <View style={styles.footerRow}>
                <Text style={styles.members} numberOfLines={1}>
                  @{party.members.join(', @')}
                </Text>
                <Pressable
                  onPress={() => showToast({ kind: 'info', title: `Invite code: ${party.invite_code}` })}
                  style={styles.copyPill}
                >
                  <Copy size={12} color={theme.colors.accent} strokeWidth={2} />
                  <Text style={styles.copyText}>{party.invite_code}</Text>
                </Pressable>
              </View>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.canvas },
  topBar: {
    paddingHorizontal: 16,
    paddingTop: 48,
    paddingBottom: 12,
    backgroundColor: theme.colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.glassBorder,
  },
  topTitle: { color: theme.colors.textPrimary, fontSize: 22, fontWeight: '700' },
  scroll: { paddingBottom: 92, gap: 8 },
  card: {
    backgroundColor: theme.colors.surface,
    padding: 16,
    gap: 12,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
  },
  sectionTitle: { color: theme.colors.textPrimary, fontSize: 16, fontWeight: '700' },
  modeRow: { flexDirection: 'row', gap: 10 },
  modeBtn: {
    flex: 1,
    height: 40,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    borderColor: '#D4D4D8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeBtnActive: { borderColor: theme.colors.accent, backgroundColor: theme.colors.accentSoft },
  modeText: { color: theme.colors.textSecondary, fontSize: 13, fontWeight: '600' },
  modeTextActive: { color: theme.colors.accent },
  partyTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  iconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: theme.colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  partyTitle: { color: theme.colors.textPrimary, fontSize: 16, fontWeight: '700' },
  partyMeta: { color: theme.colors.textMuted, fontSize: 12, marginTop: 1 },
  countText: { color: theme.colors.textPrimary, fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  footerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  members: { flex: 1, color: theme.colors.textMuted, fontSize: 12 },
  copyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.accentSoft,
    borderWidth: 1,
    borderColor: theme.colors.accentBorder,
  },
  copyText: { color: theme.colors.accent, fontSize: 11, fontWeight: '700' },
});
