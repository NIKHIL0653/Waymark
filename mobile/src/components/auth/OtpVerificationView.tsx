import React, { useRef, useState } from 'react';
import {
  Linking,
  NativeSyntheticEvent,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TextInputKeyPressEventData,
  View,
} from 'react-native';
import { ArrowLeft } from 'lucide-react-native';
import { Button } from '@/components/ui/Primitives';
import { theme } from '@/theme/tokens';

export interface OtpVerificationViewProps {
  email: string;
  mode: 'signup' | 'recovery';
  code: string;
  onChangeCode: (next: string) => void;
  onSubmit: () => void;
  onResend: () => void;
  onBack: () => void;
  resendCooldown: number;
  loading?: boolean;
  errorMessage?: string | null;
  infoMessage?: string | null;
}

const OTP_LENGTH = 6;

export function OtpVerificationView({
  email,
  mode,
  code,
  onChangeCode,
  onSubmit,
  onResend,
  onBack,
  resendCooldown,
  loading = false,
  errorMessage = null,
  infoMessage = null,
}: OtpVerificationViewProps): React.ReactElement {
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRefs = useRef<Array<TextInput | null>>([]);
  const digits = Array.from({ length: OTP_LENGTH }, (_, i) => code[i] ?? '');

  const focusBox = (index: number) => {
    const clamped = Math.max(0, Math.min(OTP_LENGTH - 1, index));
    setActiveIndex(clamped);
    inputRefs.current[clamped]?.focus();
  };

  const handleDigitChange = (index: number, raw: string) => {
    const clean = raw.replace(/\D/g, '');
    if (clean.length > 1) {
      const merged = clean.length >= OTP_LENGTH
        ? clean.slice(0, OTP_LENGTH)
        : (code.slice(0, index) + clean).slice(0, OTP_LENGTH);
      onChangeCode(merged);
      focusBox(Math.min(OTP_LENGTH - 1, merged.length));
      return;
    }

    const nextDigits = digits.slice();
    nextDigits[index] = clean;
    onChangeCode(nextDigits.join(''));
    if (clean && index < OTP_LENGTH - 1) {
      focusBox(index + 1);
    }
  };

  const handleKeyPress = (
    index: number,
    e: NativeSyntheticEvent<TextInputKeyPressEventData>,
  ) => {
    if (e.nativeEvent.key === 'Backspace' && !digits[index] && index > 0) {
      const nextDigits = digits.slice();
      nextDigits[index - 1] = '';
      onChangeCode(nextDigits.join(''));
      focusBox(index - 1);
    }
  };

  const handleOpenEmailApp = () => {
    void Linking.openURL('mailto:').catch(() => {});
  };

  return (
    <View style={styles.root}>
      <Pressable
        onPress={onBack}
        style={({ pressed }) => [styles.backBtn, pressed && { opacity: 0.72 }]}
        hitSlop={10}
        accessibilityRole="button"
        accessibilityLabel="Back"
      >
        <ArrowLeft size={20} color={theme.colors.textPrimary} strokeWidth={2.2} />
      </Pressable>

      <View style={styles.header}>
        <Text style={styles.title}>We sent you a code</Text>
        <Text style={styles.subtitle}>
          Please enter the 6-digit code we sent to{' '}
          <Text style={styles.emailBold}>{email.trim().toLowerCase()}</Text>
        </Text>
      </View>

      <View style={styles.boxRow}>
        {digits.map((digit, index) => {
          const isActive = activeIndex === index;
          return (
            <TextInput
              key={index}
              ref={(ref) => {
                inputRefs.current[index] = ref;
              }}
              value={digit}
              onChangeText={(text) => handleDigitChange(index, text)}
              onKeyPress={(e) => handleKeyPress(index, e)}
              onFocus={() => setActiveIndex(index)}
              keyboardType="number-pad"
              textContentType={index === 0 ? 'oneTimeCode' : 'none'}
              autoComplete={index === 0 ? 'one-time-code' : 'off'}
              maxLength={OTP_LENGTH}
              selectTextOnFocus
              accessibilityLabel={`Digit ${index + 1} of 6`}
              style={[
                styles.digitBox,
                isActive && styles.digitBoxActive,
                errorMessage ? styles.digitBoxError : null,
              ]}
            />
          );
        })}
      </View>

      {errorMessage ? (
        <Text style={styles.errorText} accessibilityRole="alert">
          {errorMessage}
        </Text>
      ) : null}

      {infoMessage && !errorMessage ? (
        <Text style={styles.infoText}>{infoMessage}</Text>
      ) : null}

      <Button
        label={mode === 'recovery' ? 'Verify code' : 'Verify & Continue'}
        variant="accent"
        onPress={onSubmit}
        loading={loading}
        disabled={code.replace(/\D/g, '').length !== OTP_LENGTH}
      />

      <Pressable
        onPress={onResend}
        disabled={resendCooldown > 0 || loading}
        style={({ pressed }) => [
          styles.resendPill,
          (resendCooldown > 0 || loading) && styles.resendPillDisabled,
          pressed && resendCooldown <= 0 && { opacity: 0.78 },
        ]}
        accessibilityRole="button"
        accessibilityLabel="Get a new code"
      >
        <Text style={styles.resendText}>
          {resendCooldown > 0 ? `Get a new code (${resendCooldown}s)` : 'Get a new code'}
        </Text>
      </Pressable>

      <Pressable
        onPress={handleOpenEmailApp}
        hitSlop={10}
        style={styles.openMailBtn}
        accessibilityRole="link"
        accessibilityLabel="Open email app"
      >
        <Text style={styles.openMailText}>Open email app</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 20,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  header: {
    gap: 8,
    marginTop: 4,
  },
  title: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 28,
    fontWeight: '700',
    letterSpacing: -0.6,
    lineHeight: 34,
  },
  subtitle: {
    fontFamily: theme.font.family,
    color: theme.colors.textSecondary,
    fontSize: 15,
    lineHeight: 22,
  },
  emailBold: {
    color: theme.colors.textPrimary,
    fontWeight: '700',
  },
  boxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    width: '100%',
    maxWidth: 360,
  },
  digitBox: {
    flex: 1,
    flexBasis: 0,
    minWidth: 0,
    maxWidth: 52,
    height: 56,
    paddingHorizontal: 0,
    paddingVertical: 0,
    borderRadius: theme.radius.md,
    borderWidth: 1.5,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    textAlign: 'center',
    fontFamily: theme.font.family,
    fontSize: 22,
    fontWeight: '700',
    color: theme.colors.textPrimary,
  },
  digitBoxActive: {
    borderColor: theme.colors.accent,
    backgroundColor: theme.colors.surface,
  },
  digitBoxError: {
    borderColor: theme.colors.danger,
  },
  errorText: {
    fontFamily: theme.font.family,
    color: theme.colors.danger,
    fontSize: 13,
    lineHeight: 18,
    marginTop: -8,
  },
  infoText: {
    fontFamily: theme.font.family,
    color: theme.colors.textSecondary,
    fontSize: 13,
    lineHeight: 18,
    marginTop: -8,
  },
  resendPill: {
    alignSelf: 'center',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  resendPillDisabled: {
    opacity: 0.5,
  },
  resendText: {
    fontFamily: theme.font.family,
    color: theme.colors.textPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  openMailBtn: {
    alignSelf: 'center',
    paddingVertical: 6,
  },
  openMailText: {
    fontFamily: theme.font.family,
    color: theme.colors.accent,
    fontSize: 14,
    fontWeight: '600',
  },
});
