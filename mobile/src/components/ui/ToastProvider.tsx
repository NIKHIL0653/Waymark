import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { CheckCircle2, CloudOff, Info, ShieldAlert } from 'lucide-react-native';
import { theme } from '@/theme/tokens';

export type ToastKind = 'success' | 'error' | 'warning' | 'info';

interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  kind: ToastKind;
}

interface ToastContextValue {
  showToast: (toast: Omit<ToastMessage, 'id'>) => void;
  toast: ToastMessage | null;
  dismiss: () => void;
  translateY: Animated.Value;
  opacity: Animated.Value;
  iconColor: string;
}

const ToastContext = createContext<ToastContextValue | null>(null);
const EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1);

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}

export function ToastProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const translateY = useRef(new Animated.Value(16)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dismiss = useCallback(() => {
    Animated.parallel([
      Animated.timing(opacity, { toValue: 0, duration: 150, easing: EASE_OUT, useNativeDriver: true }),
      Animated.timing(translateY, { toValue: 12, duration: 150, easing: EASE_OUT, useNativeDriver: true }),
    ]).start(() => setToast(null));
  }, [opacity, translateY]);

  const showToast = useCallback(
    (next: Omit<ToastMessage, 'id'>) => {
      if (timerRef.current) clearTimeout(timerRef.current);
      setToast({ ...next, id: String(Date.now()) });
      translateY.setValue(16);
      opacity.setValue(0);
      Animated.parallel([
        Animated.timing(translateY, { toValue: 0, duration: 220, easing: EASE_OUT, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 1, duration: 200, easing: EASE_OUT, useNativeDriver: true }),
      ]).start();
      timerRef.current = setTimeout(dismiss, next.kind === 'warning' ? 4200 : 3000);
    },
    [dismiss, opacity, translateY],
  );

  const iconColor =
    toast?.kind === 'success'
      ? theme.colors.positive
      : toast?.kind === 'error'
        ? theme.colors.danger
        : toast?.kind === 'warning'
          ? theme.colors.warning
          : theme.colors.accent;

  return (
    <ToastContext.Provider
      value={{ showToast, toast, dismiss, translateY, opacity, iconColor }}
    >
      {children}
    </ToastContext.Provider>
  );
}

export function ToastOutlet(): React.ReactElement | null {
  const context = useContext(ToastContext);
  if (!context) throw new Error('ToastOutlet must be used within ToastProvider');
  const { toast, dismiss, opacity, translateY, iconColor } = context;

  if (!toast) return null;

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[styles.host, { opacity, transform: [{ translateY }] }]}
    >
      <Pressable onPress={dismiss} accessibilityRole="button" accessibilityLabel="Dismiss notification">
        <View style={styles.pill}>
          <View style={styles.iconWrap}>
            {toast.kind === 'success' ? (
              <CheckCircle2 size={18} color={iconColor} strokeWidth={1.75} />
            ) : toast.kind === 'error' ? (
              <ShieldAlert size={18} color={iconColor} strokeWidth={1.75} />
            ) : toast.kind === 'warning' ? (
              <CloudOff size={18} color={iconColor} strokeWidth={1.75} />
            ) : (
              <Info size={18} color={iconColor} strokeWidth={1.75} />
            )}
          </View>
          <View style={styles.copy}>
            <Text style={styles.title}>{toast.title}</Text>
            {toast.description ? <Text style={styles.description}>{toast.description}</Text> : null}
          </View>
        </View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 98,
    alignSelf: 'center',
    maxWidth: 428,
    zIndex: 999,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.glassBorder,
    gap: 12,
    ...theme.shadow.float,
  },
  iconWrap: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  copy: { flex: 1 },
  title: { fontFamily: theme.font.family, color: theme.colors.textPrimary, fontSize: 13, fontWeight: '500' },
  description: { fontFamily: theme.font.family, color: theme.colors.textSecondary, fontSize: 12, marginTop: 2 },
});
