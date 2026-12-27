import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ShieldCheck } from 'lucide-react-native';
import { useApp } from '@/context/AppContext';
import { RouteSketch } from '@/components/ui/MagicUI';
import { Button, InputField } from '@/components/ui/Primitives';
import { theme } from '@/theme/tokens';

export function AuthScreen(): React.ReactElement {
  const { signup, login, continueWithDemo, backendOnline } = useApp();
  const [mode, setMode] = useState<'signup' | 'login'>('signup');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async () => {
    setLoading(true);
    try {
      if (mode === 'signup') {
        await signup(email, password, displayName || 'Explorer');
      } else {
        await login(email, password);
      }
    } catch {
      // Surfaced via toast
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.brandRow}>
          <View style={styles.brandMark} />
          <Text style={styles.wordmark}>Waymark</Text>
          <View style={styles.statusDotWrap}>
            <View
              style={[
                styles.statusDot,
                { backgroundColor: backendOnline ? theme.colors.positive : theme.colors.warning },
              ]}
            />
            <Text style={styles.statusText}>{backendOnline ? 'Live' : 'Local demo'}</Text>
          </View>
        </View>

        <View style={styles.mapPreview}>
          <RouteSketch seed="auth" height={150} />
        </View>

        <View style={styles.hero}>
          <Text style={styles.headline}>Track hikes and city walks</Text>
          <Text style={styles.subhead}>
            Earn verified stamps, track streaks, and share clean route cards without exposing exact GPS.
          </Text>
        </View>

        <View style={styles.tabs}>
          {(['signup', 'login'] as const).map((item) => {
            const active = mode === item;
            return (
              <Pressable
                key={item}
                onPress={() => setMode(item)}
                style={[styles.tab, active && styles.tabActive]}
              >
                <Text style={[styles.tabText, active && styles.tabTextActive]}>
                  {item === 'signup' ? 'Create account' : 'Log in'}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.form}>
          {mode === 'signup' ? (
            <InputField
              label="Full name"
              placeholder="Gaurav Sharma"
              value={displayName}
              onChangeText={setDisplayName}
              autoCapitalize="words"
            />
          ) : null}
          <InputField
            label="Email"
            placeholder="name@example.com"
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
          />
          <InputField
            label="Password"
            placeholder="At least 8 characters"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
          />
          <Button
            label={mode === 'signup' ? 'Continue' : 'Log in'}
            variant="accent"
            onPress={handleSubmit}
            loading={loading}
            style={{ marginTop: 4 }}
          />
          <Button
            label="Try local demo"
            variant="outlineAccent"
            onPress={() => void continueWithDemo(displayName || 'Gaurav')}
          />
        </View>

        <View style={styles.footnote}>
          <ShieldCheck size={14} color={theme.colors.textMuted} strokeWidth={1.75} />
          <Text style={styles.footnoteText}>
            Exact coordinates stay hidden on public profiles and feeds
          </Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.surface },
  scroll: { flexGrow: 1, paddingHorizontal: 20, paddingTop: 52, paddingBottom: 32, gap: 20 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  brandMark: { width: 12, height: 12, borderRadius: 3, backgroundColor: theme.colors.accent },
  wordmark: { color: theme.colors.textPrimary, fontSize: 18, fontWeight: '700', flex: 1 },
  statusDotWrap: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  statusText: { color: theme.colors.textMuted, fontSize: 12, fontWeight: '500' },
  mapPreview: {
    borderRadius: theme.radius.md,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
  },
  hero: { gap: 6 },
  headline: { color: theme.colors.textPrimary, fontSize: 26, fontWeight: '700', letterSpacing: -0.4 },
  subhead: { color: theme.colors.textSecondary, fontSize: 14, lineHeight: 20 },
  tabs: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.glassBorder,
    gap: 24,
  },
  tab: { paddingBottom: 10, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabActive: { borderBottomColor: theme.colors.accent },
  tabText: { color: theme.colors.textMuted, fontSize: 15, fontWeight: '600' },
  tabTextActive: { color: theme.colors.accent },
  form: { gap: 14 },
  footnote: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 4 },
  footnoteText: { color: theme.colors.textMuted, fontSize: 12 },
});
