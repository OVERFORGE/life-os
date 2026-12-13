import { useEffect } from 'react';
import { View, Text, Image } from 'react-native';
import { useRouter } from 'expo-router';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import * as Linking from 'expo-linking';
import { darkTheme } from '@life-os/design-system';
import { migrateLegacySessionOnBoot } from '../utils/secureSession';

export function resolveBootDeepLink(initialUrl: string | null): string {
  if (!initialUrl) return '/(tabs)/cockpit';

  if (initialUrl.includes('aven-transient')) {
    const isTextMode = /[?&]mode=text\b/i.test(initialUrl);
    return isTextMode ? '/aven-transient?mode=text' : '/aven-transient?mode=voice';
  }

  if (initialUrl.includes('aven-voice')) {
    return '/(modals)/aven-voice';
  }

  if (initialUrl.includes('chat-modal') || initialUrl.includes('/aven')) {
    return '/(modals)/aven';
  }

  if (initialUrl.includes('checkin')) {
    return '/(stack)/checkin';
  }

  return '/(tabs)/cockpit';
}

export default function SplashScreen() {
  const router = useRouter();

  useEffect(() => {
    async function checkAuth() {
      try {
        const boot = await migrateLegacySessionOnBoot();
        if (!boot.authenticated) {
          router.replace('/login');
          return;
        }

        const initialUrl = await Linking.getInitialURL();
        const destination = resolveBootDeepLink(initialUrl);
        router.replace(destination as any);
      } catch (e) {
        console.error('Error reading session or deep link', e);
        router.replace('/login');
      }
    }

    const timer = setTimeout(() => {
      void checkAuth();
    }, 800);

    return () => clearTimeout(timer);
  }, [router]);

  return (
    <View style={{ flex: 1, backgroundColor: darkTheme.colors.background.base, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View entering={FadeIn.duration(800)} exiting={FadeOut.duration(400)} style={{ alignItems: 'center' }}>
        <View
          style={{
            width: 96,
            height: 96,
            borderRadius: 28,
            backgroundColor: 'rgba(217,139,43,0.12)',
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: 28,
            borderWidth: 1,
            borderColor: 'rgba(217,139,43,0.35)',
          }}
        >
          <Image
            source={require('../assets/images/logo.png')}
            style={{ width: 64, height: 64 }}
            resizeMode="contain"
          />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
          <Text style={{ fontSize: 32, fontWeight: '700', letterSpacing: 2, color: darkTheme.colors.text.primary, textTransform: 'uppercase' }}>
            Life
          </Text>
          <Text style={{ fontSize: 32, fontWeight: '700', letterSpacing: 2, color: darkTheme.colors.brand.primary, textTransform: 'uppercase' }}>
            OS
          </Text>
        </View>
        <Text style={{ fontSize: 10, color: darkTheme.colors.text.muted, letterSpacing: 3.5, textTransform: 'uppercase', marginTop: 8 }}>
          Synchronizing Environment
        </Text>
      </Animated.View>
    </View>
  );
}
