import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as Device from 'expo-device';
import Svg, { Path } from 'react-native-svg';
import { AlertCircle, Eye, EyeOff } from 'lucide-react-native';
import { darkTheme, palette } from '@life-os/design-system';
import { AvenOrb } from '../components/aven/AvenOrb';
import { getBaseUrl } from '../utils/api';
import { setSecureSession } from '../utils/secureSession';
import { getOrCreateMobileDeviceId } from '../utils/deviceIdentity';
import { activateAuthenticatedRuntime } from '../services/authenticatedRuntime';

interface LimitDeviceEntry {
  id: string;
  title?: string;
  subtitle?: string;
  deviceName?: string;
  platform?: string;
  os?: string;
  browser?: string;
  networkLabel?: string;
  ipAddress?: string;
  lastActive?: string;
}

interface DeviceLimitChallengeState {
  challengeToken: string;
  maxDevices: number;
  activeCount: number;
  devices: LimitDeviceEntry[];
}

function GoogleMark() {
  return (
    <Svg width={18} height={18} viewBox="0 0 24 24">
      <Path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <Path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <Path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
      />
      <Path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
      />
    </Svg>
  );
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 15000
): Promise<Response> {
  if (typeof AbortController === 'undefined') {
    return fetch(url, init);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export default function LoginScreen() {
  const router = useRouter();
  const passwordInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  const [loading, setLoading] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [focusedField, setFocusedField] = useState<'email' | 'password' | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [deviceLimitState, setDeviceLimitState] = useState<DeviceLimitChallengeState | null>(null);
  const [resolvingKey, setResolvingKey] = useState<string | null>(null);

  const handleCredentialsLogin = async () => {
    const trimmedEmail = email.toLowerCase().trim();
    if (!trimmedEmail || !password) {
      setErrorMsg('Please enter both email and password.');
      return;
    }

    setErrorMsg('');
    setLoading(true);
    let baseUrl = '';

    try {
      baseUrl = getBaseUrl();
      const deviceId = await getOrCreateMobileDeviceId();
      const response = await fetchWithTimeout(`${baseUrl}/mobile-auth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: trimmedEmail,
          password,
          deviceId,
          deviceOs: Device.osName || 'Unknown',
          deviceModel: Device.modelName || 'Unknown',
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (response.status === 409 && data.code === 'DEVICE_LIMIT_REACHED' && data.challengeToken) {
        setDeviceLimitState({
          challengeToken: data.challengeToken,
          maxDevices: typeof data.maxDevices === 'number' ? data.maxDevices : 5,
          activeCount: typeof data.activeCount === 'number' ? data.activeCount : 5,
          devices: Array.isArray(data.devices) ? data.devices : [],
        });
        return;
      }

      const userId = String(data.user?.id || data.user?._id || data.userId || '').trim();
      if (response.ok && data.token && userId) {
        await setSecureSession({
          token: data.token,
          userId,
          sessionId: typeof data.sessionId === 'string' ? data.sessionId : undefined,
          expiresAtMs: Date.now() + 30 * 24 * 60 * 60 * 1000,
          userName: data.user?.name,
          email: data.user?.email,
        });
        activateAuthenticatedRuntime();
        router.replace('/(tabs)/cockpit' as any);
      } else {
        setErrorMsg(data.error || `Sign-in failed (${response.status}).`);
      }
    } catch (error: any) {
      if (error?.name === 'AbortError') {
        setErrorMsg(`Request timed out reaching ${baseUrl}. Check your connection and try again.`);
      } else {
        setErrorMsg(`Could not reach ${baseUrl}. Verify server availability.`);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleNativeGoogleLogin = async () => {
    setErrorMsg('');
    try {
      setLoading(true);
      let GoogleSignin: any;
      try {
        const { NativeModules } = require('react-native');
        if (!NativeModules.RNGoogleSignin) {
          throw new Error('Not available');
        }
        const GM = require('@react-native-google-signin/google-signin');
        GoogleSignin = GM.GoogleSignin;
      } catch {
        setErrorMsg('Google Sign-In requires the installed app; use email & password in Expo Go.');
        setLoading(false);
        return;
      }

      GoogleSignin.configure({
        webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
      });

      await GoogleSignin.hasPlayServices();
      const signInResult = await GoogleSignin.signIn();
      if (signInResult?.type === 'cancelled') {
        setLoading(false);
        return;
      }
      const tokens = await GoogleSignin.getTokens();
      const idToken = tokens?.idToken || (signInResult as any)?.data?.idToken || '';
      if (!idToken) {
        setErrorMsg('Google did not return a verifiable identity token.');
        setLoading(false);
        return;
      }

      await handleBackendLogin(idToken);
    } catch (error: any) {
      if (error?.code && error?.code === 'SIGN_IN_CANCELLED') {
        setLoading(false);
        return;
      }
      setErrorMsg('Google Sign-In failed. Please try again.');
      setLoading(false);
    }
  };

  const handleBackendLogin = async (idToken: string) => {
    const baseUrl = getBaseUrl();
    try {
      setLoading(true);
      const deviceId = await getOrCreateMobileDeviceId();
      const backendResponse = await fetchWithTimeout(`${baseUrl}/mobile-auth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idToken,
          deviceId,
          deviceOs: Device.osName || 'Unknown',
          deviceModel: Device.modelName || 'Unknown',
        }),
      });

      const data = await backendResponse.json().catch(() => ({}));
      if (backendResponse.status === 409 && data.code === 'DEVICE_LIMIT_REACHED' && data.challengeToken) {
        setDeviceLimitState({
          challengeToken: data.challengeToken,
          maxDevices: typeof data.maxDevices === 'number' ? data.maxDevices : 5,
          activeCount: typeof data.activeCount === 'number' ? data.activeCount : 5,
          devices: Array.isArray(data.devices) ? data.devices : [],
        });
        setLoading(false);
        return;
      }

      const userId = String(data.user?.id || data.user?._id || '').trim();
      if (backendResponse.ok && data.token && userId) {
        await setSecureSession({
          token: data.token,
          userId,
          sessionId: typeof data.sessionId === 'string' ? data.sessionId : undefined,
          expiresAtMs: Date.now() + 30 * 24 * 60 * 60 * 1000,
          userName: data.user?.name,
          email: data.user?.email,
        });
        activateAuthenticatedRuntime();
        router.replace('/(tabs)/cockpit' as any);
      } else {
        setErrorMsg(data.error || 'Unable to verify Google account.');
        setLoading(false);
      }
    } catch {
      setErrorMsg(`Could not reach ${baseUrl}. Check your network connection.`);
      setLoading(false);
    }
  };

  const resolveDeviceLimit = async (opts: { replaceSessionIds?: string[]; revokeAllOthers?: boolean }) => {
    if (!deviceLimitState?.challengeToken) return;
    const actionKey = opts.revokeAllOthers ? '__ALL__' : opts.replaceSessionIds?.[0] || '__ONE__';
    setResolvingKey(actionKey);
    const baseUrl = getBaseUrl();
    try {
      const deviceId = await getOrCreateMobileDeviceId();
      const response = await fetchWithTimeout(`${baseUrl}/mobile-auth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeToken: deviceLimitState.challengeToken,
          replaceSessionIds: opts.replaceSessionIds,
          revokeAllOthers: Boolean(opts.revokeAllOthers),
          deviceId,
          deviceOs: Device.osName || 'Unknown',
          deviceModel: Device.modelName || 'Unknown',
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 409 && data.code === 'DEVICE_LIMIT_REACHED') {
        setDeviceLimitState({
          challengeToken: data.challengeToken || deviceLimitState.challengeToken,
          maxDevices: typeof data.maxDevices === 'number' ? data.maxDevices : deviceLimitState.maxDevices,
          activeCount: typeof data.activeCount === 'number' ? data.activeCount : deviceLimitState.activeCount,
          devices: Array.isArray(data.devices) ? data.devices : deviceLimitState.devices,
        });
        return;
      }

      const userId = String(data.user?.id || data.user?._id || '').trim();
      if (response.ok && data.token && userId) {
        setDeviceLimitState(null);
        await setSecureSession({
          token: data.token,
          userId,
          sessionId: typeof data.sessionId === 'string' ? data.sessionId : undefined,
          expiresAtMs: Date.now() + 30 * 24 * 60 * 60 * 1000,
          userName: data.user?.name,
          email: data.user?.email,
        });
        activateAuthenticatedRuntime();
        router.replace('/(tabs)/cockpit' as any);
      } else {
        if (response.status === 401) {
          setDeviceLimitState(null);
        }
        setErrorMsg(data.error || 'Unable to complete sign-in.');
      }
    } catch {
      setErrorMsg('Network error updating active devices.');
    } finally {
      setResolvingKey(null);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.brandBlock}>
            <AvenOrb state="IDLE" size={96} variant="hero" />
            <View style={styles.wordmarkRow}>
              <Text style={styles.wordmarkLight}>Life</Text>
              <Text style={styles.wordmarkWarm}>OS</Text>
            </View>
          </View>

          <View style={styles.card}>
            {errorMsg ? (
              <View style={styles.errorBanner} accessibilityLiveRegion="polite">
                <AlertCircle size={16} color={darkTheme.colors.status.error} />
                <Text style={styles.errorText}>{errorMsg}</Text>
              </View>
            ) : null}

            <Text style={styles.fieldLabel}>EMAIL</Text>
            <TextInput
              placeholder="you@example.com"
              placeholderTextColor={darkTheme.colors.text.muted}
              value={email}
              onChangeText={(text) => {
                setEmail(text);
                if (errorMsg) setErrorMsg('');
              }}
              onFocus={() => setFocusedField('email')}
              onBlur={() => setFocusedField(null)}
              autoCapitalize="none"
              autoComplete="email"
              keyboardType="email-address"
              returnKeyType="next"
              onSubmitEditing={() => passwordInputRef.current?.focus()}
              style={[
                styles.input,
                focusedField === 'email' && styles.inputFocused,
              ]}
            />

            <Text style={[styles.fieldLabel, { marginTop: 14 }]}>PASSWORD</Text>
            <View
              style={[
                styles.passwordWrap,
                focusedField === 'password' && styles.inputFocused,
              ]}
            >
              <TextInput
                ref={passwordInputRef}
                placeholder="••••••••••••"
                placeholderTextColor={darkTheme.colors.text.muted}
                value={password}
                onChangeText={(text) => {
                  setPassword(text);
                  if (errorMsg) setErrorMsg('');
                }}
                onFocus={() => setFocusedField('password')}
                onBlur={() => setFocusedField(null)}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoComplete="password"
                returnKeyType="done"
                onSubmitEditing={() => void handleCredentialsLogin()}
                style={styles.passwordInput}
              />
              <TouchableOpacity
                onPress={() => setShowPassword((prev) => !prev)}
                accessibilityRole="button"
                accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                style={styles.eyeBtn}
              >
                {showPassword ? (
                  <EyeOff size={18} color={darkTheme.colors.text.muted} />
                ) : (
                  <Eye size={18} color={darkTheme.colors.text.muted} />
                )}
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              disabled={loading}
              onPress={() => void handleCredentialsLogin()}
              accessibilityRole="button"
              accessibilityLabel="Sign In"
              activeOpacity={0.85}
              style={[styles.primaryBtn, loading && styles.btnDisabled]}
            >
              {loading ? (
                <ActivityIndicator size="small" color="#111113" />
              ) : (
                <Text style={styles.primaryBtnText}>Sign In</Text>
              )}
            </TouchableOpacity>

            <View style={styles.dividerRow}>
              <View style={styles.dividerLine} />
              <Text style={styles.dividerText}>OR</Text>
              <View style={styles.dividerLine} />
            </View>

            <TouchableOpacity
              disabled={loading}
              onPress={() => void handleNativeGoogleLogin()}
              accessibilityRole="button"
              accessibilityLabel="Continue with Google"
              activeOpacity={0.85}
              style={[styles.googleBtn, loading && styles.btnDisabled]}
            >
              <GoogleMark />
              <Text style={styles.googleBtnText}>Continue with Google</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <Modal
        visible={Boolean(deviceLimitState)}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!resolvingKey) setDeviceLimitState(null);
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalEyebrow}>
              {deviceLimitState
                ? `${deviceLimitState.activeCount} of ${deviceLimitState.maxDevices} Devices Active`
                : 'Device Limit Reached'}
            </Text>
            <Text style={styles.modalTitle}>Sign out a device to continue</Text>
            <Text style={styles.modalSub}>
              LifeOS supports up to {deviceLimitState?.maxDevices || 5} active devices per account.
              Pick one to remove, or clear all other sessions.
            </Text>

            <ScrollView style={styles.deviceList} showsVerticalScrollIndicator={false}>
              {(deviceLimitState?.devices || []).map((d) => {
                const title = d.title || d.deviceName || d.browser || d.platform || 'Signed-in device';
                const subtitle =
                  d.subtitle ||
                  [d.os, d.networkLabel || d.ipAddress].filter(Boolean).join(' · ') ||
                  'Active session';
                const busy = resolvingKey === d.id;
                return (
                  <View key={d.id} style={styles.deviceRow}>
                    <View style={styles.deviceMeta}>
                      <Text style={styles.deviceTitle} numberOfLines={1}>
                        {title}
                      </Text>
                      <Text style={styles.deviceSub} numberOfLines={1}>
                        {subtitle}
                      </Text>
                    </View>
                    <TouchableOpacity
                      disabled={Boolean(resolvingKey)}
                      onPress={() => void resolveDeviceLimit({ replaceSessionIds: [d.id] })}
                      style={styles.removeBtn}
                    >
                      {busy ? (
                        <ActivityIndicator size="small" color={darkTheme.colors.brand.primary} />
                      ) : (
                        <Text style={styles.removeBtnText}>Remove</Text>
                      )}
                    </TouchableOpacity>
                  </View>
                );
              })}
            </ScrollView>

            <TouchableOpacity
              disabled={Boolean(resolvingKey)}
              onPress={() => void resolveDeviceLimit({ revokeAllOthers: true })}
              style={styles.primaryBtn}
            >
              {resolvingKey === '__ALL__' ? (
                <ActivityIndicator size="small" color="#111113" />
              ) : (
                <Text style={styles.primaryBtnText}>Sign out all other devices &amp; continue</Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              disabled={Boolean(resolvingKey)}
              onPress={() => setDeviceLimitState(null)}
              style={styles.cancelBtn}
            >
              <Text style={styles.cancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: darkTheme.colors.background.base,
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 22,
    paddingVertical: 28,
  },
  brandBlock: {
    alignItems: 'center',
    marginBottom: 26,
  },
  wordmarkRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    marginTop: 8,
  },
  wordmarkLight: {
    fontSize: 30,
    fontWeight: '700',
    letterSpacing: -0.6,
    color: darkTheme.colors.text.primary,
  },
  wordmarkWarm: {
    fontSize: 30,
    fontWeight: '700',
    letterSpacing: -0.6,
    color: darkTheme.colors.brand.lighter,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[600],
    borderRadius: 20,
    padding: 20,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(222, 67, 67, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(222, 67, 67, 0.35)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 14,
  },
  errorText: {
    flex: 1,
    color: '#FCA5A5',
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '500',
  },
  fieldLabel: {
    color: darkTheme.colors.text.muted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.4,
    marginBottom: 6,
    marginLeft: 2,
  },
  input: {
    height: 48,
    backgroundColor: darkTheme.colors.background.base,
    borderWidth: 1,
    borderColor: palette.neutral[600],
    borderRadius: 12,
    paddingHorizontal: 14,
    color: darkTheme.colors.text.primary,
    fontSize: 14,
  },
  inputFocused: {
    borderColor: darkTheme.colors.brand.primary,
  },
  passwordWrap: {
    height: 48,
    backgroundColor: darkTheme.colors.background.base,
    borderWidth: 1,
    borderColor: palette.neutral[600],
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 14,
    paddingRight: 8,
  },
  passwordInput: {
    flex: 1,
    height: '100%',
    color: darkTheme.colors.text.primary,
    fontSize: 14,
  },
  eyeBtn: {
    padding: 6,
  },
  primaryBtn: {
    width: '100%',
    height: 48,
    borderRadius: 12,
    backgroundColor: darkTheme.colors.brand.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 18,
  },
  primaryBtnText: {
    color: '#111113',
    fontSize: 14,
    fontWeight: '700',
  },
  btnDisabled: {
    opacity: 0.65,
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 18,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: palette.neutral[600],
  },
  dividerText: {
    color: darkTheme.colors.text.muted,
    fontSize: 11,
    fontWeight: '600',
    paddingHorizontal: 12,
  },
  googleBtn: {
    width: '100%',
    height: 48,
    borderRadius: 12,
    backgroundColor: palette.neutral[700],
    borderWidth: 1,
    borderColor: palette.neutral[500],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  googleBtnText: {
    color: darkTheme.colors.text.primary,
    fontSize: 14,
    fontWeight: '600',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.78)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: darkTheme.colors.background.card,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: palette.neutral[600],
    padding: 20,
    maxHeight: '82%',
  },
  modalEyebrow: {
    color: darkTheme.colors.brand.primary,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.2,
    textTransform: 'uppercase',
    marginBottom: 6,
  },
  modalTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 6,
  },
  modalSub: {
    color: darkTheme.colors.text.muted,
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 16,
  },
  deviceList: {
    maxHeight: 280,
    marginBottom: 6,
  },
  deviceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: darkTheme.colors.background.base,
    borderWidth: 1,
    borderColor: palette.neutral[600],
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 8,
  },
  deviceMeta: {
    flex: 1,
    marginRight: 10,
  },
  deviceTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 14,
    fontWeight: '600',
  },
  deviceSub: {
    color: darkTheme.colors.text.muted,
    fontSize: 12,
    marginTop: 2,
  },
  removeBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: 'rgba(217,139,43,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(217,139,43,0.35)',
  },
  removeBtnText: {
    color: darkTheme.colors.brand.lighter,
    fontSize: 12,
    fontWeight: '700',
  },
  cancelBtn: {
    alignItems: 'center',
    paddingVertical: 10,
    marginTop: 4,
  },
  cancelText: {
    color: darkTheme.colors.text.muted,
    fontSize: 13,
    fontWeight: '600',
  },
});
