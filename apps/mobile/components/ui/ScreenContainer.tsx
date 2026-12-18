import React, { useContext } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  View,
  type ViewStyle,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { darkTheme } from '@life-os/design-system';

export interface ScreenContainerProps {
  children: React.ReactNode;
  scrollable?: boolean;
  hasBottomDock?: boolean;
  keyboardAvoiding?: boolean;
  disableTopInset?: boolean;
  style?: ViewStyle;
  contentContainerStyle?: ViewStyle;
}

export function ScreenContainer({
  children,
  scrollable = false,
  hasBottomDock = false,
  keyboardAvoiding = false,
  disableTopInset = false,
  style,
  contentContainerStyle,
}: ScreenContainerProps) {
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, bottom: 0, left: 0, right: 0 };
  const bottomPadding = (hasBottomDock ? 96 : 20) + Math.max(insets.bottom, 8);

  const inner = scrollable ? (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={[
        { paddingHorizontal: 16, paddingBottom: bottomPadding },
        contentContainerStyle,
      ]}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[{ flex: 1, paddingBottom: hasBottomDock ? 88 : 0 }, contentContainerStyle]}>
      {children}
    </View>
  );

  const container = (
    <View
      style={[
        {
          flex: 1,
          backgroundColor: darkTheme.colors.background.base,
          paddingTop: disableTopInset ? 0 : insets.top,
        },
        style,
      ]}
    >
      {inner}
    </View>
  );

  if (!keyboardAvoiding) return container;

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: darkTheme.colors.background.base }}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      {container}
    </KeyboardAvoidingView>
  );
}
