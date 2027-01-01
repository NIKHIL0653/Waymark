import React, { useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { X } from 'lucide-react-native';
import { AppButton } from '@/components/ui/AppButton';
import { AppText } from '@/components/ui/AppText';
import { InputField } from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import { useAuth } from '@/context/AuthContext';
import { theme } from '@/theme/tokens';

export interface EditProfileModalProps {
  visible: boolean;
  onClose: () => void;
}

export function EditProfileModal({ visible, onClose }: EditProfileModalProps): React.ReactElement {
  const insets = useSafeAreaInsets();
  const { profile, updateProfile } = useAuth();
  const { showToast } = useToast();
  const [displayName, setDisplayName] = useState('');
  const [handle, setHandle] = useState('');
  const [bio, setBio] = useState('');
  const [macroRegion, setMacroRegion] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible || !profile) return;
    setDisplayName(profile.display_name ?? '');
    setHandle(profile.handle ?? '');
    setBio(profile.bio ?? '');
    setMacroRegion(profile.macro_region ?? '');
  }, [profile, visible]);

  const handleSave = async () => {
    const cleanName = displayName.trim();
    const cleanHandle = handle.trim().toLowerCase().replace(/^@/, '');
    if (!cleanName) {
      showToast({ kind: 'warning', title: 'Display name is required' });
      return;
    }
    if (cleanHandle && cleanHandle.length < 3) {
      showToast({ kind: 'warning', title: 'Handle must be at least 3 characters' });
      return;
    }
    setSaving(true);
    try {
      await updateProfile({
        display_name: cleanName,
        handle: cleanHandle || undefined,
        bio: bio.trim(),
        macro_region: macroRegion.trim() || undefined,
      });
      onClose();
    } catch (err) {
      showToast({
        kind: 'error',
        title: 'Could not update profile',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={[styles.root, { paddingTop: Math.max(theme.space.lg, insets.top + theme.space.sm) }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.header}>
          <AppText variant="h2" color="primary">
            Edit profile
          </AppText>
          <Pressable
            onPress={onClose}
            style={styles.closeBtn}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Close edit profile"
          >
            <X size={18} color={theme.colors.textPrimary} strokeWidth={2} />
          </Pressable>
        </View>

        <ScrollView
          contentContainerStyle={[
            styles.scroll,
            { paddingBottom: Math.max(theme.space.xxl, insets.bottom + theme.space.lg) },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <InputField
            label="Display name"
            value={displayName}
            onChangeText={setDisplayName}
            maxLength={40}
            placeholder="Your explorer name"
          />
          <InputField
            label="Handle"
            value={handle}
            onChangeText={(t) => setHandle(t.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
            maxLength={20}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="your_handle"
          />
          <InputField
            label="Bio"
            value={bio}
            onChangeText={setBio}
            maxLength={160}
            multiline
            numberOfLines={3}
            placeholder="Tell fellow explorers what trails you love"
            style={styles.bioInput}
          />
          <InputField
            label="Region"
            value={macroRegion}
            onChangeText={setMacroRegion}
            maxLength={60}
            placeholder="City or region"
          />

          <View style={styles.actions}>
            <AppButton
              label="Save changes"
              variant="primary"
              fullWidth
              loading={saving}
              onPress={() => void handleSave()}
            />
            <AppButton
              label="Cancel"
              variant="secondary"
              fullWidth
              disabled={saving}
              onPress={onClose}
            />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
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
    gap: theme.space.lg,
  },
  bioInput: {
    minHeight: 88,
    textAlignVertical: 'top',
    paddingTop: theme.space.md,
  },
  actions: {
    gap: theme.space.sm,
    marginTop: theme.space.md,
  },
});
