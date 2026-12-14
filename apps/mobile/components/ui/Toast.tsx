// CACHE BUST 
import React, { createContext, useContext, useRef, useState, useCallback, useMemo } from 'react';
import { Animated, View, Text, TouchableOpacity, Dimensions } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { CheckCircle, XCircle, AlertCircle, Info, X } from 'lucide-react-native';

type ToastType = 'success' | 'error' | 'warning' | 'info';

interface ToastConfig {
  message?: string;
  title?: string;
  type?: ToastType;
  duration?: number;
  action?: { label: string; onPress: () => void };
}

interface ToastContextValue {
  show: (config: ToastConfig) => void;
  success: (title: string, message?: string, action?: ToastConfig['action']) => void;
  error: (title: string, message?: string) => void;
  warning: (title: string, message?: string) => void;
  info: (title: string, message?: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const TOAST_COLORS: Record<ToastType, { border: string; icon: string; bg: string }> = {
  success: { border: '#6B8E7B', icon: '#6B8E7B', bg: 'rgba(107,142,123,0.12)' },
  error:   { border: '#E05A5A', icon: '#E05A5A', bg: 'rgba(224,90,90,0.12)' },
  warning: { border: '#D98B2B', icon: '#D98B2B', bg: 'rgba(217,139,43,0.12)' },
  info:    { border: '#F5E6C8', icon: '#F5E6C8', bg: 'rgba(245,230,200,0.10)' },
};

const ICONS: Record<ToastType, React.ComponentType<any>> = {
  success: CheckCircle,
  error: XCircle,
  warning: AlertCircle,
  info: Info,
};

interface ToastItem extends ToastConfig {
  id: number;
  type: ToastType;
}

const { width: SCREEN_W } = Dimensions.get('window');

function ToastCard({ item, onDismiss }: { item: ToastItem; onDismiss: () => void }) {
  const slideY = useRef(new Animated.Value(-120)).current;
  const opacity = useRef(new Animated.Value(0)).current;

  React.useEffect(() => {
    Animated.parallel([
      Animated.spring(slideY, { toValue: 0, useNativeDriver: true, tension: 80, friction: 10 }),
      Animated.timing(opacity, { toValue: 1, duration: 200, useNativeDriver: true }),
    ]).start();

    const timer = setTimeout(() => dismiss(), item.duration ?? 3500);
    return () => clearTimeout(timer);
  }, []);

  const dismiss = () => {
    Animated.parallel([
      Animated.timing(slideY, { toValue: -120, duration: 280, useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 0, duration: 200, useNativeDriver: true }),
    ]).start(() => onDismiss());
  };

  const colors = TOAST_COLORS[item.type];
  const Icon = ICONS[item.type];

  return (
    <Animated.View
      style={{
        transform: [{ translateY: slideY }],
        opacity,
        marginHorizontal: 16,
        marginBottom: 8,
        backgroundColor: '#17171A',
        borderRadius: 16,
        borderWidth: 1,
        borderColor: '#23242A',
        borderLeftWidth: 3,
        borderLeftColor: colors.border,
        padding: 16,
        flexDirection: 'row',
        alignItems: 'flex-start',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.4,
        shadowRadius: 20,
        elevation: 16,
      }}
    >
      <View style={{ marginRight: 12, marginTop: 1 }}>
        <Icon color={colors.icon} size={20} />
      </View>
      <View style={{ flex: 1 }}>
        {item.title && (
          <Text style={{ color: '#F5E6C8', fontWeight: '700', fontSize: 14, marginBottom: item.message ? 3 : 0 }}>
            {item.title}
          </Text>
        )}
        {item.message ? (
          <Text style={{ color: '#9ca3af', fontSize: 13, lineHeight: 18 }}>{item.message}</Text>
        ) : null}
        {item.action && (
          <TouchableOpacity onPress={() => { item.action!.onPress(); dismiss(); }} style={{ marginTop: 8 }}>
            <Text style={{ color: colors.icon, fontWeight: '700', fontSize: 12 }}>{item.action.label}</Text>
          </TouchableOpacity>
        )}
      </View>
      <TouchableOpacity
        onPress={dismiss}
        accessibilityRole="button"
        accessibilityLabel="Dismiss notification"
        style={{ padding: 2, marginLeft: 8 }}
      >
        <X color="#4b5563" size={16} />
      </TouchableOpacity>
    </Animated.View>
  );
}

let toastCounter = 0;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const insets = useContext(SafeAreaInsetsContext);
  const topOffset = (insets?.top ?? 48) + 8;

  const show = useCallback((config: ToastConfig) => {
    const id = ++toastCounter;
    const item: ToastItem = { ...config, id, type: config.type ?? 'info' };
    setToasts(prev => [item, ...prev].slice(0, 3)); // max 3 visible
  }, []);

  const success = useCallback((title: string, message?: string, action?: ToastConfig['action']) =>
    show({ title, message, type: 'success', action }), [show]);
  const error = useCallback((title: string, message?: string) =>
    show({ title, message, type: 'error', duration: 5000 }), [show]);
  const warning = useCallback((title: string, message?: string) =>
    show({ title, message, type: 'warning' }), [show]);
  const info = useCallback((title: string, message?: string) =>
    show({ title, message, type: 'info' }), [show]);

  const dismiss = useCallback((id: number) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  const value = useMemo(
    () => ({ show, success, error, warning, info }),
    [show, success, error, warning, info]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <View style={{ position: 'absolute', top: topOffset, left: 0, right: 0, zIndex: 9999, pointerEvents: 'box-none' }}>
        {toasts.map(t => (
          <ToastCard key={t.id} item={t} onDismiss={() => dismiss(t.id)} />
        ))}
      </View>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
