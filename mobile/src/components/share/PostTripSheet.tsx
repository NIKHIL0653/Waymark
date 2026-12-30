import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Globe, Lock, Users, X } from 'lucide-react-native';
import { AppButton } from '@/components/ui/AppButton';
import { AppText } from '@/components/ui/AppText';
import { theme } from '@/theme/tokens';

type TripVisibility = 'private' | 'followers' | 'public';

interface VisibilityOption {
  value: TripVisibility;
  label: string;
  icon: typeof Lock | typeof Users | typeof Globe;
  helper: string;
}

const VISIBILITY_OPTIONS: ReadonlyArray<VisibilityOption> = [
  {
    value: 'private',
    label: 'Only me',
    icon: Lock,
    helper: 'Visible only to you. Perfect for personal records.',
  },
  {
    value: 'followers',
    label: 'Followers',
    icon: Users,
    helper: 'Visible to your followers. Hidden from public feeds.',
  },
  {
    value: 'public',
    label: 'Everyone',
    icon: Globe,
    helper: 'Visible to everyone on Feed and Stories.',
  },
];

export interface PostTripSheetProps {
  visible: boolean;
  tripTitle: string;
  defaultVisibility?: TripVisibility;
  saving?: boolean;
  onSave: (visibility: TripVisibility) => void;
  onClose: () => void;
}

export function PostTripSheet({
  visible,
  tripTitle,
  defaultVisibility = 'private',
  saving = false,
  onSave,
  onClose,
}: PostTripSheetProps): React.ReactElement {
  const [selectedVisibility, setSelectedVisibility] = useState<TripVisibility>(defaultVisibility);

  const selectedOption = VISIBILITY_OPTIONS.find((opt) => opt.value === selectedVisibility);
  const ctaLabel =
    selectedVisibility === 'private'
      ? 'Save privately'
      : selectedVisibility === 'followers'
        ? 'Share with Followers'
        : 'Post to Feed';

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={styles.grabber} />
            <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
              <X size={20} color={theme.colors.ink600} strokeWidth={2} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
            <AppText variant="h2" style={styles.title}>
              Trip completed!
            </AppText>
            <AppText variant="body" color="secondary" style={styles.subtitle}>
              {tripTitle}
            </AppText>

            <View style={styles.divider} />

            <AppText variant="caption" color="muted" style={styles.sectionLabel}>
              WHO CAN SEE THIS?
            </AppText>

            {VISIBILITY_OPTIONS.map((option) => {
              const Icon = option.icon;
              const isSelected = option.value === selectedVisibility;
              return (
                <Pressable
                  key={option.value}
                  onPress={() => setSelectedVisibility(option.value)}
                  style={({ pressed }) => [
                    styles.optionRow,
                    isSelected && styles.optionRowActive,
                    pressed && { opacity: 0.7 },
                  ]}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: isSelected }}
                  accessibilityLabel={`${option.label}: ${option.helper}`}
                >
                  <View
                    style={[
                      styles.iconCircle,
                      isSelected && { backgroundColor: theme.colors.purple100 },
                    ]}
                  >
                    <Icon
                      size={20}
                      color={isSelected ? theme.colors.purple500 : theme.colors.ink400}
                      strokeWidth={2}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[
                        styles.optionLabel,
                        isSelected && { color: theme.colors.purple500 },
                      ]}
                    >
                      {option.label}
                    </Text>
                    <Text style={styles.optionHelper}>{option.helper}</Text>
                  </View>
                  <View
                    style={[
                      styles.radio,
                      isSelected && {
                        borderColor: theme.colors.purple500,
                        backgroundColor: theme.colors.purple500,
                      },
                    ]}
                  >
                    {isSelected ? (
                      <View style={styles.radioInner} />
                    ) : null}
                  </View>
                </Pressable>
              );
            })}

            {selectedOption ? (
              <View style={styles.helperCard}>
                <AppText variant="caption" color="secondary">
                  {selectedOption.helper}
                </AppText>
              </View>
            ) : null}
          </ScrollView>

          <View style={styles.footer}>
            <AppButton
              label={ctaLabel}
              onPress={() => onSave(selectedVisibility)}
              loading={saving}
              fullWidth
              variant="primary"
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: theme.colors.canvas,
    borderTopLeftRadius: theme.radius.lg,
    borderTopRightRadius: theme.radius.lg,
    maxHeight: '85%',
    paddingBottom: 20,
  },
  header: {
    alignItems: 'center',
    paddingTop: 8,
    paddingHorizontal: 20,
    paddingBottom: 12,
    position: 'relative',
  },
  grabber: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: theme.colors.border,
  },
  closeBtn: {
    position: 'absolute',
    top: 8,
    right: 20,
    padding: 8,
  },
  scroll: {
    paddingHorizontal: 20,
    paddingTop: 8,
  },
  title: {
    marginBottom: 6,
  },
  subtitle: {
    marginBottom: 20,
  },
  divider: {
    height: 1,
    backgroundColor: theme.colors.border,
    marginVertical: 20,
  },
  sectionLabel: {
    fontFamily: theme.font.sansSemibold,
    letterSpacing: 0.5,
    marginBottom: 12,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 14,
    borderRadius: theme.radius.md,
    borderWidth: 1.5,
    borderColor: theme.colors.border,
    marginBottom: 10,
  },
  optionRowActive: {
    borderColor: theme.colors.purple500,
    backgroundColor: theme.colors.purple50,
  },
  iconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionLabel: {
    fontFamily: theme.font.sansSemibold,
    fontSize: 16,
    color: theme.colors.ink900,
    marginBottom: 2,
  },
  optionHelper: {
    fontFamily: theme.font.sans,
    fontSize: 13,
    lineHeight: 18,
    color: theme.colors.ink600,
  },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: theme.colors.canvas,
  },
  helperCard: {
    padding: 14,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.md,
    marginTop: 4,
    marginBottom: 20,
  },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 16,
  },
});
