import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Compass, Copy, Trophy, Users } from 'lucide-react-native';
import { useApp } from '@/context/AppContext';
import { useToast } from '@/components/ui/ToastProvider';
import { apiRequest } from '@/services/api';
import { Avatar } from '@/components/ui/Avatar';
import { Button, InputField, ProgressBar } from '@/components/ui/Primitives';
import { theme } from '@/theme/tokens';

interface LeagueEntry {
  handle: string;
  display_name: string;
  region: string;
  points: number;
  is_me: boolean;
}

interface RelicItem {
  id: string;
  name: string;
  description: string;
  current_region: string;
  stamps: Array<{ explorer_handle: string; macro_region: string; note: string; stamped_at_bucket: string }>;
}

export function PartiesScreen(): React.ReactElement {
  const insets = useSafeAreaInsets();
  const { parties, quests, profile, token, demoMode, createParty, refreshFeed } = useApp();
  const { showToast } = useToast();
  const [tab, setTab] = useState<'squads' | 'leagues' | 'relics'>('squads');
  const [title, setTitle] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [joining, setJoining] = useState(false);
  const [mode, setMode] = useState<'async_relay' | 'together'>('async_relay');
  const [relics, setRelics] = useState<RelicItem[]>([]);
  const [relicNote, setRelicNote] = useState('');
  const [leagueRows, setLeagueRows] = useState<LeagueEntry[]>([
    {
      handle: profile?.handle ?? 'you',
      display_name: profile?.display_name ?? 'You',
      region: profile?.macro_region ?? 'Global',
      points: profile?.total_points ?? 0,
      is_me: true,
    },
  ]);

  useEffect(() => {
    if (!token || demoMode) return;
    apiRequest<{ standings: LeagueEntry[] }>('/v1/leagues/me', { token })
      .then((res) => setLeagueRows(res.standings))
      .catch(() => showToast({ kind: 'warning', title: 'Leagues unavailable', description: 'Showing cached standings.' }));
    apiRequest<RelicItem[]>('/v1/relics')
      .then((res) => setRelics(res))
      .catch(() => showToast({ kind: 'warning', title: 'Relics unavailable', description: 'Showing cached relics.' }));
  }, [demoMode, showToast, token]);

  const handleCreate = async () => {
    if (title.trim().length < 2) return;
    await createParty(title, quests[0].id, mode);
    setTitle('');
  };

  const handleJoinByCode = async () => {
    const clean = inviteCode.trim().toUpperCase();
    if (clean.length < 3 || joining) return;
    if (!token || demoMode) {
      showToast({ kind: 'info', title: 'Sign in required', description: 'Sign in to join a live squad.' });
      return;
    }
    setJoining(true);
    try {
      await apiRequest('/v1/parties/join', {
        method: 'POST',
        token,
        body: { invite_code: clean },
      });
      setInviteCode('');
      await refreshFeed();
      showToast({ kind: 'success', title: 'Joined squad', description: `Code ${clean} accepted.` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid invite code.';
      showToast({ kind: 'error', title: 'Could not join squad', description: msg });
    } finally {
      setJoining(false);
    }
  };

  const handleStamp = async (relicId: string) => {
    const clean = relicNote.trim() || 'Passed on from my region.';
    try {
      if (token && !demoMode) {
        const updated = await apiRequest<RelicItem>(`/v1/relics/${relicId}/stamp`, {
          method: 'POST',
          token,
          body: { note: clean },
        });
        setRelics((prev) => prev.map((r) => (r.id === relicId ? updated : r)));
      } else {
        setRelics((prev) =>
          prev.map((r) =>
            r.id === relicId
              ? {
                  ...r,
                  current_region: profile?.macro_region ?? 'Global',
                  stamps: [
                    {
                      explorer_handle: profile?.handle ?? 'you',
                      macro_region: profile?.macro_region ?? 'Global',
                      note: clean,
                      stamped_at_bucket: 'Recently',
                    },
                    ...r.stamps,
                  ],
                }
              : r,
          ),
        );
      }
      setRelicNote('');
      showToast({ kind: 'success', title: 'Relic stamped and passed on' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Please try again.';
      showToast({ kind: 'error', title: 'Could not stamp relic', description: msg });
    }
  };

  const ranked = [...leagueRows].sort((a, b) => b.points - a.points);

  return (
    <View style={styles.root}>
      <View style={[styles.topBar, { paddingTop: Math.max(16, insets.top + 8) }]}>
        <Text style={styles.topTitle}>Squads</Text>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.filterRow}>
          {([
            ['squads', 'Squads'],
            ['leagues', 'Leagues'],
            ['relics', 'Relics'],
          ] as const).map(([key, label]) => {
            const active = tab === key;
            return (
              <Pressable
                key={key}
                onPress={() => setTab(key)}
                style={[styles.filterPill, active && styles.filterPillActive]}
              >
                <Text style={[styles.filterText, active && styles.filterTextActive]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.contentStack}>
          {tab === 'squads' ? (
            <>
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Create a Squad</Text>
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
                      <Text style={[styles.modeText, mode === key && styles.modeTextActive]}>
                        {label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <Button
                  label="Create Squad"
                  variant="accent"
                  onPress={() => void handleCreate()}
                  disabled={title.trim().length < 2}
                />
              </View>

              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Join with invite code</Text>
                <InputField
                  label="Invite code"
                  placeholder="WM-1234"
                  value={inviteCode}
                  onChangeText={setInviteCode}
                  autoCapitalize="characters"
                />
                <Button
                  label={joining ? 'Joining...' : 'Join Squad'}
                  variant="outlineAccent"
                  onPress={() => void handleJoinByCode()}
                  disabled={inviteCode.trim().length < 3 || joining}
                />
              </View>

              {parties.length === 0 ? (
                <View style={styles.card}>
                  <Text style={styles.partyTitle}>No squads yet</Text>
                  <Text style={styles.partyMeta}>
                    Create your first squad above to share quests and invite friends.
                  </Text>
                </View>
              ) : null}

              {parties.map((party) => (
                <View key={party.id} style={styles.card}>
                  <View style={styles.partyTop}>
                    <View style={styles.iconCircle}>
                      <Users size={18} color={theme.colors.accent} strokeWidth={2} />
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
                  <ProgressBar
                    value={party.total_spots > 0 ? party.cleared_spots / party.total_spots : 0}
                  />
                  <View style={styles.footerRow}>
                    <Text style={styles.partyMeta}>
                      {party.members.length} member{party.members.length === 1 ? '' : 's'}
                    </Text>
                    <Pressable
                      onPress={() => showToast({ kind: 'info', title: `Invite code: ${party.invite_code}` })}
                      style={styles.copyPill}
                    >
                      <Copy size={12} color={theme.colors.accent} strokeWidth={2.2} />
                      <Text style={styles.copyText}>{party.invite_code}</Text>
                    </Pressable>
                  </View>
                </View>
              ))}
            </>
          ) : null}

          {tab === 'leagues' ? (
            <View style={styles.card}>
              <View style={styles.partyTop}>
                <View style={[styles.iconCircle, { backgroundColor: theme.colors.goldSoft }]}>
                  <Trophy size={18} color={theme.colors.gold} strokeWidth={2} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.sectionTitle}>Trail Tier · Week 52</Text>
                  <Text style={styles.partyMeta}>Top 3 advance · matched bracket</Text>
                </View>
              </View>
              {ranked.map((entry, idx) => (
                <View key={entry.handle} style={[styles.leagueRow, entry.is_me && styles.leagueMe]}>
                  <Text style={[styles.rank, idx < 3 && { color: theme.colors.gold }]}>
                    {idx + 1}
                  </Text>
                  <Avatar name={entry.display_name} size={34} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.partyTitle}>
                      {entry.display_name} {entry.is_me ? '(You)' : ''}
                    </Text>
                    <Text style={styles.partyMeta}>{entry.region}</Text>
                  </View>
                  <Text style={styles.pts}>{entry.points} pts</Text>
                </View>
              ))}
            </View>
          ) : null}

          {tab === 'relics' ? (
            <>
              <View style={styles.card}>
                <InputField
                  label="Stamp note for the next explorer"
                  placeholder="Clear morning air at the ridge"
                  value={relicNote}
                  onChangeText={setRelicNote}
                />
              </View>
              {relics.length === 0 ? (
                <View style={styles.card}>
                  <Text style={styles.partyTitle}>No active relics yet</Text>
                  <Text style={styles.partyMeta}>
                    Relics appear once explorers begin passing stamps between regions.
                  </Text>
                </View>
              ) : null}
              {relics.map((relic) => (
                <View key={relic.id} style={styles.card}>
                  <View style={styles.partyTop}>
                    <View style={[styles.iconCircle, { backgroundColor: theme.colors.cyanSoft }]}>
                      <Compass size={18} color={theme.colors.cyan} strokeWidth={2} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.partyTitle}>{relic.name}</Text>
                      <Text style={styles.partyMeta}>Now in {relic.current_region}</Text>
                    </View>
                  </View>
                  <Text style={styles.members}>{relic.description}</Text>
                  {relic.stamps.slice(0, 3).map((s, idx) => (
                    <View key={`${s.explorer_handle}_${idx}`} style={styles.stampRow}>
                      <Text style={styles.stampAuthor}>
                        @{s.explorer_handle} · {s.macro_region}
                      </Text>
                      <Text style={styles.partyMeta}>
                        {s.note} ({s.stamped_at_bucket})
                      </Text>
                    </View>
                  ))}
                  <Button
                    label="Stamp & Pass On"
                    variant="outlineAccent"
                    onPress={() => void handleStamp(relic.id)}
                  />
                </View>
              ))}
            </>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.canvas },
  topBar: {
    paddingHorizontal: 18,
    paddingBottom: 12,
  },
  topTitle: { fontFamily: theme.font.display, color: theme.colors.textPrimary, fontSize: 27, fontWeight: '400', letterSpacing: -0.5 },
  scroll: { paddingBottom: 120, gap: 14 },
  filterRow: { flexDirection: 'row', paddingHorizontal: 18, gap: 8 },
  filterPill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
  },
  filterPillActive: {
    backgroundColor: theme.colors.surfaceRaised,
    borderColor: theme.colors.glassHighlight,
  },
  filterText: { fontFamily: theme.font.family, color: theme.colors.textSecondary, fontSize: 13, fontWeight: '400' },
  filterTextActive: { color: theme.colors.textPrimary, fontWeight: '500' },
  contentStack: { paddingHorizontal: 16, gap: 14 },
  card: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.xl,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
    padding: 16,
    gap: 12,
    ...theme.shadow.card,
  },
  sectionTitle: { fontFamily: theme.font.family, color: theme.colors.textPrimary, fontSize: 16, fontWeight: '500' },
  modeRow: { flexDirection: 'row', gap: 10 },
  modeBtn: {
    flex: 1,
    height: 42,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    backgroundColor: theme.colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeBtnActive: { borderColor: theme.colors.accent, backgroundColor: theme.colors.accentSoft },
  modeText: { color: theme.colors.textSecondary, fontSize: 13, fontWeight: '700' },
  modeTextActive: { color: theme.colors.accent },
  partyTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  iconCircle: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: theme.colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  partyTitle: { fontFamily: theme.font.family, color: theme.colors.textPrimary, fontSize: 14, fontWeight: '500' },
  partyMeta: { fontFamily: theme.font.family, color: theme.colors.textMuted, fontSize: 12, fontWeight: '400', marginTop: 2 },
  countText: {
    fontFamily: theme.font.family,
    color: theme.colors.accent,
    fontSize: 14,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  footerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  memberStack: { flexDirection: 'row', alignItems: 'center' },
  members: { color: theme.colors.textSecondary, fontSize: 13, lineHeight: 19 },
  copyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.accentSoft,
    borderWidth: 1,
    borderColor: theme.colors.accentBorder,
  },
  copyText: { color: theme.colors.accent, fontSize: 11, fontWeight: '700' },
  leagueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.glassBorderSubtle,
    backgroundColor: theme.colors.surfaceMuted,
  },
  leagueMe: { borderColor: theme.colors.accentBorder, backgroundColor: theme.colors.accentSoft },
  rank: { fontFamily: theme.font.family, width: 22, textAlign: 'center', color: theme.colors.textPrimary, fontSize: 14, fontWeight: '500' },
  pts: { fontFamily: theme.font.family, color: theme.colors.accent, fontSize: 13, fontWeight: '500', fontVariant: ['tabular-nums'] },
  stampRow: {
    padding: 12,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.surfaceMuted,
    gap: 3,
  },
  stampAuthor: { color: theme.colors.textPrimary, fontSize: 12, fontWeight: '700' },
});
