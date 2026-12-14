import React, { useContext, useEffect, useState } from 'react';
import { Keyboard, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { Calendar, Compass, LayoutGrid } from 'lucide-react-native';
import { darkTheme } from '@life-os/design-system';
import { AvenOrb } from '../aven/AvenOrb';

export interface SplitLuminousDockProps {
  state: {
    index: number;
    routes: Array<{ key: string; name: string }>;
  };
  descriptors: Record<string, { options?: unknown }>;
  navigation?: {
    emit: (event: { type: 'tabPress'; target: string; canPreventDefault: true }) => {
      defaultPrevented: boolean;
    };
    navigate: (name: string) => void;
  };
  emitter?: {
    emit: (options: {
      type: 'tabPress';
      target: string;
      canPreventDefault: true;
    }) => {
      defaultPrevented: boolean;
    };
  };
  navigateToTab?: (routeKey: string) => void;
}

interface TabMeta {
  label: string;
  renderIcon: (color: string) => React.ReactNode;
}

const TAB_CONFIG: Record<string, TabMeta> = {
  cockpit: {
    label: 'Cockpit',
    renderIcon: (color) => <Compass size={18} color={color} />,
  },
  day: {
    label: 'Day',
    renderIcon: (color) => <Calendar size={18} color={color} />,
  },
  explore: {
    label: 'Explore',
    renderIcon: (color) => <LayoutGrid size={18} color={color} />,
  },
};

export function SplitLuminousDock({
  state,
  descriptors,
  navigation,
  emitter,
  navigateToTab,
}: SplitLuminousDockProps) {
  const router = useRouter();
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, bottom: 0, left: 0, right: 0 };
  const [keyboardVisible, setKeyboardVisible] = useState(false);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, () => setKeyboardVisible(true));
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  if (keyboardVisible) return null;

  const primaryRoutes = state.routes.filter((route) => {
    const opts = descriptors[route.key]?.options as Record<string, unknown> | undefined;
    return Object.prototype.hasOwnProperty.call(TAB_CONFIG, route.name) && opts?.href !== null;
  });

  const handleOpenAvenText = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    router.push('/(modals)/aven' as any);
  };

  const handleOpenAvenVoice = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    router.push('/(modals)/aven-voice' as any);
  };

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.wrapper,
        { bottom: Math.max(insets.bottom, 12) + 8 },
      ]}
    >
      <View style={styles.dockRow}>
        {/* Left: Smoked-Glass Navigation Capsule (3 spatial tabs) */}
        <View style={styles.capsule}>
          {primaryRoutes.map((route) => {
            const index = state.routes.indexOf(route);
            const isFocused = state.index === index;
            const meta = TAB_CONFIG[route.name];
            if (!meta) return null;

            const onPress = () => {
              const event = emitter
                ? emitter.emit({
                    type: 'tabPress',
                    target: route.key,
                    canPreventDefault: true,
                  })
                : navigation?.emit({
                    type: 'tabPress',
                    target: route.key,
                    canPreventDefault: true,
                  });
              if (!isFocused && !event?.defaultPrevented) {
                void Haptics.selectionAsync();
                if (navigateToTab) {
                  navigateToTab(route.key);
                } else {
                  navigation?.navigate(route.name);
                }
              }
            };

            return (
              <TouchableOpacity
                key={route.key}
                accessibilityRole="tab"
                accessibilityState={isFocused ? { selected: true } : {}}
                accessibilityLabel={meta.label}
                hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                onPress={onPress}
                activeOpacity={0.8}
                style={[styles.tabItem, isFocused ? styles.tabItemActive : styles.tabItemInactive]}
              >
                {meta.renderIcon(
                  isFocused ? darkTheme.colors.brand.lighter : darkTheme.colors.text.muted
                )}
                {isFocused ? (
                  <Text style={styles.activeLabel} numberOfLines={1}>
                    {meta.label}
                  </Text>
                ) : null}
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Right: Detached Sovereign Aven Medallion (Tap = Text, Long-Press = Voice) */}
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Aven"
          accessibilityHint="Tap for Aven workspace, press and hold for Aven Voice"
          onPress={handleOpenAvenText}
          onLongPress={handleOpenAvenVoice}
          delayLongPress={320}
          activeOpacity={0.85}
          style={styles.avenMedallion}
        >
          <AvenOrb state="IDLE" size={50} variant="mini" />
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: 16,
    right: 16,
    alignItems: 'center',
  },
  dockRow: {
    width: '100%',
    maxWidth: 358,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  capsule: {
    flex: 1,
    height: 54,
    borderRadius: 27,
    backgroundColor: 'rgba(17, 17, 19, 0.92)',
    borderWidth: 1,
    borderColor: 'rgba(245, 230, 200, 0.14)',
    paddingHorizontal: 7,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.45,
    shadowRadius: 18,
    elevation: 14,
  },
  tabItem: {
    height: 40,
    borderRadius: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabItemActive: {
    paddingHorizontal: 15,
    gap: 7,
    backgroundColor: 'rgba(217, 139, 43, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(217, 139, 43, 0.36)',
  },
  tabItemInactive: {
    width: 44,
  },
  activeLabel: {
    color: darkTheme.colors.text.primary,
    fontSize: 13,
    fontWeight: '600',
  },
  avenMedallion: {
    width: 54,
    height: 54,
    borderRadius: 27,
    overflow: 'hidden',
    backgroundColor: '#111113',
    borderWidth: 1,
    borderColor: 'rgba(217, 139, 43, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: darkTheme.colors.brand.primary,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.25,
    shadowRadius: 12,
    elevation: 14,
  },
});
