import React, { useEffect, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Compass, Copy, Trophy, Users } from 'lucide-react-native';
import { useAuth } from '@/context/AuthContext';
import {
  useCreatePartyMutation,
  usePartiesQuery,
  useQuestsQuery,
  useRefreshFeed,
} from '@/hooks/queries';
import { useToast } from '@/components/ui/ToastProvider';
import { apiRequest } from '@/services/api';
import { Avatar } from '@/components/ui/Avatar';
import { StaggerItem } from '@/components/ui/MotionPrimitives';
import { Button, InputField, ProgressBar, SegmentedControl } from '@/components/ui/Primitives';
import { ErrorBanner } from '@/components/ui/StateViews';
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

// Hidden behind v1.2 feature flag until M11 hardening.
const ENABLE_V1_2_FEATURES = false;

export function PartiesScreen({
  initialInviteCode,
}: {
  initialInviteCode?: string;
} = {}): React.ReactElement {
  const insets = useSafeAreaInsets();
  const { profile, token, demoMode } = useAuth();
  const { data: parties = [] } = usePartiesQuery();
  const { data: quests = [] } = useQuestsQuery();
  const { mutateAsync: createPartyMutation } = useCreatePartyMutation();
  const refreshFeed = useRefreshFeed();
  const createParty = (partyTitle: string, questId: string, partyMode: 'async_relay' | 'together') =>
    createPartyMutation({ title: partyTitle, questId, mode: partyMode }).then(() => undefined);
  const { showToast } = useToast();
  const coopQuests = quests.filter((q) => (q as { allow_coop?: boolean }).allow_coop !== false);
  const [selectedQuestId, setSelectedQuestId] = useState<string>('');
  const [tab, setTab] = useState<'squads' | 'leagues' | 'relics'>('squads');
  const [title, setTitle] = useState('');
  const [inviteCode, setInviteCode] = useState(
    () => initialInviteCode?.trim().toUpperCase() ?? '',
  );
  useEffect(() => {
    const clean = initialInviteCode?.trim().toUpperCase();
    if (clean) {
      setTab('squads');
      setInviteCode(clean);
    }
  }, [initialInviteCode]);
  const [joining, setJoining] = useState(false);
  const [mode, setMode] = useState<'async_relay' | 'together'>('async_relay');
  const [relics, setRelics] = useState<RelicItem[]>([]);
  const [relicNote, setRelicNote] = useState('');
  const [leagueError, setLeagueError] = useState<string | null>(null);
  const [relicsError, setRelicsError] = useState<string | null>(null);
  const [leagueRows, setLeagueRows] = useState<LeagueEntry[]>([
    {
      handle: profile?.handle ?? 'you',
      display_name: profile?.display_name ?? 'You',
      region: profile?.macro_region ?? 'Global',
      points: profile?.total_points ?? 0,
      is_me: true,
    },
  ]);

  const loadLeagues = () => {
    if (!token || demoMode) return;
    setLeagueError(null);
    apiRequest<{ standings: LeagueEntry[] }>('/v1/leagues/me', { token })
      .then((res) => setLeagueRows(res.standings))
      .catch((err) => {
        setLeagueError(err instanceof Error ? err.message : 'Could not load league standings.');
      });
  };

  const loadRelics = () => {
    if (!token || demoMode) return;
    setRelicsError(null);
    apiRequest<RelicItem[]>('/v1/relics', { token })
      .then((res) => setRelics(res))
      .catch((err) => {
        setRelicsError(err instanceof Error ? err.message : 'Could not load traveling relics.');
      });
  };

  useEffect(() => {
    if (!ENABLE_V1_2_FEATURES) return;
    loadLeagues();
    loadRelics();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demoMode, token]);

  const activeCoopQuestId =
    coopQuests.find((q) => q.id === selectedQuestId)?.id ?? coopQuests[0]?.id ?? '';

  const handleCreate = async () => {
    if (title.trim().length < 2 || !activeCoopQuestId) return;
    await createParty(title, activeCoopQuestId, mode);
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
      }
      setRelicNote('');
      showToast({ kind: 'success', title: 'Relic stamped' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Please try again.';
      showToast({ kind: 'error', title: 'Could not stamp relic', description: msg });
    }
  };

  const ranked = [...leagueRows].sort((a, b) => b.points - a.points);

  return (
    <View style={styles.root}>
      {/* Editorial Header */}
      <View style={[styles.topBar, { paddingTop: Math.max(14, insets.top + 8) }]}>
        <Text style={styles.eyebrow}>COMMUNITY</Text>
        <Text style={styles.screenTitle}>Squads</Text>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* Sliding white pill segmented control */}
        {ENABLE_V1_2_FEATURES ? (
          <View style={styles.segWrap}>
            <SegmentedControl
              options={[
                ['squads', 'Squads'],
                ['leagues', 'Leagues'],
                ['relics', 'Relics'],
              ] as const}
              value={tab}
              onChange={setTab}
            />
          </View>
        ) : null}

        <View style={styles.contentStack}>
          {tab === 'squads' ? (
            <>
              <StaggerItem index={0}>
                <View style={styles.card}>
                  <Text style={styles.cardTitle}>Start a squad</Text>
                  <InputField
                    label="Squad name"
                    placeholder="Saturday ridge crew"
                    value={title}
                    onChangeText={setTitle}
                  />
                  {coopQuests.length > 0 ? (
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.modeRow}
                    >
                      {coopQuests.map((q) => {
                        const active = q.id === activeCoopQuestId;
                        return (
                          <Pressable
                            key={q.id}
                            onPress={() => setSelectedQuestId(q.id)}
                            style={[styles.modeBtn, active && styles.modeBtnActive]}
                          >
                            <Text
                              style={[styles.modeText, active && styles.modeTextActive]}
                              numberOfLines={1}
                            >
                              {q.title}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  ) : null}
                  <View style={styles.modeRow}>
                    {([
                      ['async_relay', 'Async relay'],
                      ['together', 'Same day'],
                    ] as const).map(([key, label]) => {
                      const active = mode === key;
                      return (
                        <Pressable
                          key={key}
                          onPress={() => setMode(key)}
                          style={[styles.modeBtn, active && styles.modeBtnActive]}
                        >
                          <Text style={[styles.modeText, active && styles.modeTextActive]}>
                            {label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <Button
                    label="Create squad"
                    onPress={() => void handleCreate()}
                    disabled={title.trim().length < 2 || !activeCoopQuestId}
                  />
                </View>
              </StaggerItem>

              <StaggerItem index={1}>
                <View style={styles.card}>
                  <Text style={styles.cardTitle}>Join with invite code</Text>
                  <InputField
                    label="Invite code"
                    placeholder="WM-1234"
                    value={inviteCode}
                    onChangeText={setInviteCode}
                    autoCapitalize="characters"
                  />
                  <Button
                    label={joining ? 'Joining...' : 'Join squad'}
                    variant="outlineAccent"
                    onPress={() => void handleJoinByCode()}
                    disabled={inviteCode.trim().length < 3 || joining}
                  />
                </View>
              </StaggerItem>

              {parties.map((party, idx) => (
                <StaggerItem key={party.id} index={idx + 2}>
                  <View style={styles.card}>
                    <View style={styles.partyTop}>
                      <View style={styles.iconCircle}>
                        <Users size={18} color={theme.colors.ink900} strokeWidth={1.85} />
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
                        onPress={() => {
                          if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
                            navigator.clipboard
                              .writeText(party.invite_code)
                              .then(() =>
                                showToast({
                                  kind: 'success',
                                  title: 'Invite code copied',
                                  description: party.invite_code,
                                }),
                              )
                              .catch(() =>
                                showToast({ kind: 'info', title: `Invite code: ${party.invite_code}` }),
                              );
                          } else {
                            showToast({ kind: 'info', title: `Invite code: ${party.invite_code}` });
                          }
                        }}
                        style={styles.copyPill}
                      >
                        <Copy size={12} color={theme.colors.purple700} strokeWidth={2} />
                        <Text style={styles.copyText}>{party.invite_code}</Text>
                      </Pressable>
                    </View>
                  </View>
                </StaggerItem>
              ))}
            </>
          ) : null}

          {tab === 'leagues' ? (
            <View style={styles.card}>
              <View style={styles.partyTop}>
                <View style={styles.iconCircle}>
                  <Trophy size={18} color={theme.colors.ink900} strokeWidth={1.85} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>Trail tier</Text>
                  <Text style={styles.partyMeta}>Top 3 advance each week</Text>
                </View>
              </View>
              {leagueError ? (
                <ErrorBanner message={leagueError} onRetry={loadLeagues} />
              ) : null}
              {ranked.map((entry, idx) => (
                <View key={entry.handle} style={[styles.leagueRow, entry.is_me && styles.leagueMe]}>
                  <Text style={[styles.rank, entry.is_me && { color: theme.colors.purple700 }]}>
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
              {relicsError ? (
                <ErrorBanner message={relicsError} onRetry={loadRelics} />
              ) : null}
              {!relicsError && relics.length === 0 ? (
                <View style={styles.card}>
                  <Text style={styles.cardTitle}>No active relics yet</Text>
                  <Text style={styles.partyMeta}>
                    Relics appear once explorers pass stamps between regions.
                  </Text>
                </View>
              ) : null}
              {relics.map((relic) => (
                <View key={relic.id} style={styles.card}>
                  <View style={styles.partyTop}>
                    <View style={styles.iconCircle}>
                      <Compass size={18} color={theme.colors.ink900} strokeWidth={1.85} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.partyTitle}>{relic.name}</Text>
                      <Text style={styles.partyMeta}>Now in {relic.current_region}</Text>
                    </View>
                  </View>
                  <Text style={styles.desc}>{relic.description}</Text>
                  <Button
                    label="Stamp and pass on"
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
    paddingHorizontal: theme.layout.screenPadding,
    paddingBottom: 14,
  },
  eyebrow: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.ink400,
    fontSize: 11,
    letterSpacing: 0.88,
    textTransform: 'uppercase',
  },
  screenTitle: {
    fontFamily: theme.font.serif,
    color: theme.colors.ink900,
    fontSize: 30,
    fontWeight: '500',
    lineHeight: 34,
    letterSpacing: -0.4,
  },
  scroll: { paddingBottom: theme.layout.navReserve, gap: 20 },
  segWrap: { paddingHorizontal: theme.layout.screenPadding },
  contentStack: { paddingHorizontal: theme.layout.screenPadding, gap: 16 },
  card: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.ink200,
    padding: theme.layout.cardPadding,
    gap: 14,
    ...theme.shadow.card,
  },
  cardTitle: {
    fontFamily: theme.font.serif,
    color: theme.colors.ink900,
    fontSize: 20,
    fontWeight: '500',
  },
  modeRow: { flexDirection: 'row', gap: 10 },
  modeBtn: {
    flex: 1,
    height: 40,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.ink200,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeBtnActive: {
    borderColor: theme.colors.purple500,
    backgroundColor: theme.colors.purple50,
  },
  modeText: {
    fontFamily: theme.font.sansMedium,
    color: theme.colors.ink600,
    fontSize: 13,
  },
  modeTextActive: {
    color: theme.colors.purple700,
    fontFamily: theme.font.sansSemibold,
  },
  partyTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  iconCircle: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: theme.colors.ink100,
    alignItems: 'center',
    justifyContent: 'center',
  },
  partyTitle: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 14.5,
  },
  partyMeta: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink400,
    fontSize: 12,
    marginTop: 1,
  },
  countText: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.purple700,
    fontSize: 14,
    fontVariant: ['tabular-nums'],
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  copyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.purple50,
    borderWidth: 1,
    borderColor: theme.colors.purple200,
  },
  copyText: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.purple700,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  leagueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.ink200,
    backgroundColor: theme.colors.canvas,
  },
  leagueMe: {
    borderColor: theme.colors.purple200,
    backgroundColor: theme.colors.purple50,
  },
  rank: {
    fontFamily: theme.font.sansSemibold,
    width: 22,
    textAlign: 'center',
    color: theme.colors.ink600,
    fontSize: 14,
    fontVariant: ['tabular-nums'],
  },
  pts: {
    fontFamily: theme.font.sansSemibold,
    color: theme.colors.ink900,
    fontSize: 13.5,
    fontVariant: ['tabular-nums'],
  },
  desc: {
    fontFamily: theme.font.sans,
    color: theme.colors.ink600,
    fontSize: 13.5,
    lineHeight: 20,
  },
});
