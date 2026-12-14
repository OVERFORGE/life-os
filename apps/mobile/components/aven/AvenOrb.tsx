import React, { useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { darkTheme } from '@life-os/design-system';
import { buildAvenBlobHtml, type AvenBlobVariant } from './avenBlobHtml';

export type OrbVisualState =
  | 'IDLE'
  | 'CHECKING_PERMISSION'
  | 'PERMISSION_DENIED'
  | 'LISTENING'
  | 'TRANSCRIBING'
  | 'THINKING'
  | 'SPEAKING'
  | 'PAUSED'
  | 'ERROR';

export type AvenOrbVariant = AvenBlobVariant;

export interface AvenOrbProps {
  state: OrbVisualState;
  volume?: number;
  size?: number;
  variant?: AvenOrbVariant;
  interactive?: boolean;
  onTap?: () => void;
  onLongPress?: () => void;
  backgroundColor?: string;
}

export function AvenOrb({
  state,
  volume = 0,
  size,
  variant = 'voice',
  interactive = false,
  onTap,
  onLongPress,
  backgroundColor,
}: AvenOrbProps) {
  const webViewRef = useRef<React.ComponentRef<typeof WebView>>(null);
  const bgColor = backgroundColor ?? darkTheme.colors.background.base;

  const frameSize = useMemo(() => {
    if (variant === 'mini') return size ?? 50;
    if (variant === 'hero') return size ?? 196;
    return (size ?? 180) + 36;
  }, [variant, size]);

  const htmlSource = useMemo(
    () => ({
      html: buildAvenBlobHtml({
        variant,
        interactive,
        backgroundColor: bgColor,
      }),
    }),
    [variant, interactive, bgColor]
  );

  useEffect(() => {
    const payload = JSON.stringify({ state, volume });
    webViewRef.current?.injectJavaScript(
      `window.__setAvenState && window.__setAvenState(${payload}); true;`
    );
  }, [state, volume]);

  const handleMessage = (event: WebViewMessageEvent) => {
    try {
      const parsed = JSON.parse(event.nativeEvent.data) as { type?: string };
      if (parsed.type === 'tap') {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onTap?.();
      } else if (parsed.type === 'longPress') {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        onLongPress?.();
      }
    } catch {
      // Ignore malformed messages from WebView
    }
  };

  const webViewElement = (
    <WebView
      ref={webViewRef}
      source={htmlSource}
      originWhitelist={['*']}
      javaScriptEnabled
      scrollEnabled={false}
      bounces={false}
      overScrollMode="never"
      showsHorizontalScrollIndicator={false}
      showsVerticalScrollIndicator={false}
      nestedScrollEnabled={false}
      scalesPageToFit={false}
      automaticallyAdjustContentInsets={false}
      setBuiltInZoomControls={false}
      setDisplayZoomControls={false}
      androidLayerType="hardware"
      onMessage={interactive ? handleMessage : undefined}
      containerStyle={{
        width: frameSize,
        height: frameSize,
        flex: 0,
        backgroundColor: bgColor,
      }}
      style={{
        width: frameSize,
        height: frameSize,
        flex: 0,
        backgroundColor: bgColor,
        opacity: 0.99,
      }}
    />
  );

  return (
    <View
      testID={`aven-orb-${variant}`}
      style={[
        styles.container,
        {
          width: frameSize,
          height: frameSize,
          backgroundColor: bgColor,
        },
        variant === 'mini' && {
          borderRadius: frameSize / 2,
          overflow: 'hidden',
        },
      ]}
    >
      <View
        pointerEvents={interactive ? 'auto' : 'none'}
        style={{ width: frameSize, height: frameSize }}
      >
        {webViewElement}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    overflow: 'hidden',
  },
});
