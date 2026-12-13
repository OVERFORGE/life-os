// CACHE BUST 
import { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, TextInput, Image, Alert, Modal, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import Animated, { FadeInDown } from 'react-native-reanimated';
import * as Device from 'expo-device';
import { API_URL } from '../utils/api';
import { setSecureSession } from '../utils/secureSession';
import { getOrCreateMobileDeviceId } from '../utils/deviceIdentity';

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

export default function LoginScreen() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  
  // Standard credentials
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [deviceLimitState, setDeviceLimitState] = useState<DeviceLimitChallengeState | null>(null);
  const [resolvingKey, setResolvingKey] = useState<string | null>(null);

  const handleCredentialsLogin = async () => {
    if (!email || !password) {
      Alert.alert("Sign In", "Please enter both email and password.");
      return;
    }
    
    setLoading(true);
    try {
      const deviceId = await getOrCreateMobileDeviceId();
      const response = await fetch(`${API_URL}/mobile-auth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.toLowerCase().trim(),
          password: password,
          deviceId,
          deviceOs: Device.osName || "Unknown",
          deviceModel: Device.modelName || "Unknown",
        }),
      });

      const data = await response.json();
      if (response.status === 409 && data.code === "DEVICE_LIMIT_REACHED" && data.challengeToken) {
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
        router.replace('/(tabs)/cockpit' as any);
      } else {
        Alert.alert("Sign In", data.error || "Invalid credentials.");
      }
    } catch (error) {
      Alert.alert("Sign In", "Network error connecting to the server.");
    } finally {
      setLoading(false);
    }
  };

  const handleNativeGoogleLogin = async () => {
    try {
      setLoading(true);
      let GoogleSignin, statusCodes;
      try {
        const { NativeModules } = require('react-native');
        if (!NativeModules.RNGoogleSignin) {
          throw new Error('Not available');
        }
        const GM = require('@react-native-google-signin/google-signin');
        GoogleSignin = GM.GoogleSignin;
        statusCodes = GM.statusCodes;
      } catch (e) {
        Alert.alert("Google Sign-In", "Native Google Sign-In requires a native Android/iOS build.");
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
        Alert.alert("Google Sign-In", "Google did not return a verifiable identity token.");
        setLoading(false);
        return;
      }
      
      await handleBackendLogin(idToken);
    } catch (error: any) {
      if (error?.code && error?.code === 'SIGN_IN_CANCELLED') {
        setLoading(false);
        return;
      }
      if (error?.code) {
        console.warn("Google Sign-In failed with code:", error.code);
      }
      Alert.alert("Google Sign-In", "Google Sign-In failed.");
      setLoading(false);
    }
  };

  const handleBackendLogin = async (idToken: string) => {
    try {
      setLoading(true);
      const deviceId = await getOrCreateMobileDeviceId();
      const backendResponse = await fetch(`${API_URL}/mobile-auth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idToken,
          deviceId,
          deviceOs: Device.osName || "Unknown",
          deviceModel: Device.modelName || "Unknown",
        }),
      });

      const data = await backendResponse.json();
      if (backendResponse.status === 409 && data.code === "DEVICE_LIMIT_REACHED" && data.challengeToken) {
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
        router.replace('/(tabs)/cockpit' as any);
      } else {
        Alert.alert("Google Sign-In", data.error || "Unable to verify Google account.");
        setLoading(false);
      }
    } catch (error) {
      console.error("Error during backend login:", error);
      Alert.alert("Google Sign-In", "Network error during sign-in.");
      setLoading(false);
    }
  };

  const resolveDeviceLimit = async (opts: { replaceSessionIds?: string[]; revokeAllOthers?: boolean }) => {
    if (!deviceLimitState?.challengeToken) return;
    const actionKey = opts.revokeAllOthers ? "__ALL__" : (opts.replaceSessionIds?.[0] || "__ONE__");
    setResolvingKey(actionKey);
    try {
      const deviceId = await getOrCreateMobileDeviceId();
      const response = await fetch(`${API_URL}/mobile-auth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeToken: deviceLimitState.challengeToken,
          replaceSessionIds: opts.replaceSessionIds,
          revokeAllOthers: Boolean(opts.revokeAllOthers),
          deviceId,
          deviceOs: Device.osName || "Unknown",
          deviceModel: Device.modelName || "Unknown",
        }),
      });
      const data = await response.json();
      if (response.status === 409 && data.code === "DEVICE_LIMIT_REACHED") {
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
        router.replace('/(tabs)/cockpit' as any);
      } else {
        if (response.status === 401) {
          setDeviceLimitState(null);
        }
        Alert.alert("Sign In", data.error || "Unable to complete sign-in.");
      }
    } catch {
      Alert.alert("Sign In", "Network error updating active devices.");
    } finally {
      setResolvingKey(null);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: '#161618', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 }}>
      <Animated.View entering={FadeInDown.duration(800)} style={{ width: '100%', maxWidth: 400, alignItems: 'center' }}>
        <View style={{ width: 80, height: 80, borderRadius: 20, backgroundColor: 'rgba(232,65,74,0.1)', alignItems: 'center', justifyContent: 'center', marginBottom: 24, borderWidth: 1, borderColor: 'rgba(232,65,74,0.3)' }}>
          <Image 
            source={require('../assets/images/logo.png')} 
            style={{ width: 56, height: 56 }} 
            resizeMode="contain"
          />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', marginBottom: 8 }}>
          <Text style={{ fontSize: 36, fontWeight: 'bold', letterSpacing: 1, color: '#FFFDFC', textTransform: 'uppercase' }}>Life</Text>
          <Text style={{ fontSize: 36, fontWeight: 'bold', letterSpacing: 1, color: 'rgba(236,231,227,0.5)', textTransform: 'uppercase' }}>OS</Text>
        </View>
        <Text style={{ fontSize: 12, color: 'rgba(236,231,227,0.5)', textAlign: 'center', marginBottom: 40, letterSpacing: 2, textTransform: 'uppercase', fontWeight: '600' }}>
          Personal Analytics Engine
        </Text>

        {/* Traditional Credentials Login */}
        <View style={{ width: '100%', marginBottom: 24 }}>
          <TextInput 
            placeholder="Email Address"
            placeholderTextColor="rgba(236, 231, 227, 0.5)"
            value={email}
            onChangeText={setEmail}
            style={{ width: '100%', backgroundColor: '#1F2023', borderWidth: 1, borderColor: '#2A2B2F', borderRadius: 12, paddingHorizontal: 16, paddingVertical: 14, color: '#FFFDFC', fontSize: 14, marginBottom: 12 }}
            autoCapitalize="none"
            keyboardType="email-address"
          />
          <TextInput 
            placeholder="Password"
            placeholderTextColor="rgba(236, 231, 227, 0.5)"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            style={{ width: '100%', backgroundColor: '#1F2023', borderWidth: 1, borderColor: '#2A2B2F', borderRadius: 12, paddingHorizontal: 16, paddingVertical: 14, color: '#FFFDFC', fontSize: 14, marginBottom: 16 }}
            autoCapitalize="none"
          />
          <TouchableOpacity 
            disabled={loading}
            onPress={handleCredentialsLogin}
            style={{ width: '100%', height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: '#E8414A', borderWidth: 1, borderColor: '#D62C35', marginBottom: 16 }}
          >
            {loading ? <ActivityIndicator size="small" color="#FFFDFC" /> : <Text style={{ color: '#FFFDFC', fontWeight: 'bold', fontSize: 14 }}>Sign In</Text>}
          </TouchableOpacity>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', width: '100%', marginBottom: 24 }}>
          <View style={{ flex: 1, height: 1, backgroundColor: '#2A2B2F' }} />
          <Text style={{ color: 'rgba(236,231,227,0.5)', fontSize: 12, paddingHorizontal: 16 }}>OR</Text>
          <View style={{ flex: 1, height: 1, backgroundColor: '#2A2B2F' }} />
        </View>

        <TouchableOpacity 
          disabled={loading}
          onPress={handleNativeGoogleLogin}
          style={{ width: '100%', height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: '#FFFDFC', flexDirection: 'row', marginBottom: 24 }}
        >
          <Text style={{ color: '#161618', fontWeight: '600', fontSize: 14 }}>
            Sign In with Google
          </Text>
        </TouchableOpacity>
      </Animated.View>

      <Modal
        visible={Boolean(deviceLimitState)}
        transparent
        animationType="fade"
        onRequestClose={() => !resolvingKey && setDeviceLimitState(null)}
      >
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.78)', justifyContent: 'center', padding: 20 }}>
          <View style={{ backgroundColor: '#17171A', borderRadius: 20, borderWidth: 1, borderColor: '#26272C', padding: 20, maxHeight: '82%' }}>
            <Text style={{ color: '#D98B2B', fontSize: 11, fontWeight: '800', letterSpacing: 1.2, textTransform: 'uppercase', marginBottom: 6 }}>
              {deviceLimitState ? `${deviceLimitState.activeCount} of ${deviceLimitState.maxDevices} Devices Active` : 'Device Limit Reached'}
            </Text>
            <Text style={{ color: '#FFFDFC', fontSize: 18, fontWeight: '700', marginBottom: 6 }}>
              Sign out a device to continue
            </Text>
            <Text style={{ color: 'rgba(236,231,227,0.65)', fontSize: 13, lineHeight: 19, marginBottom: 16 }}>
              LifeOS supports up to {deviceLimitState?.maxDevices || 5} active devices per account. Pick one to remove, or clear all other sessions.
            </Text>

            <ScrollView style={{ maxHeight: 280, marginBottom: 16 }} showsVerticalScrollIndicator={false}>
              {(deviceLimitState?.devices || []).map((d) => {
                const title = d.title || d.deviceName || d.browser || d.platform || 'Signed-in device';
                const subtitle = d.subtitle || [d.os, d.networkLabel || d.ipAddress].filter(Boolean).join(' · ') || 'Active session';
                const busy = resolvingKey === d.id;
                return (
                  <View
                    key={d.id}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      backgroundColor: '#111113',
                      borderWidth: 1,
                      borderColor: '#23242A',
                      borderRadius: 14,
                      paddingHorizontal: 14,
                      paddingVertical: 12,
                      marginBottom: 8,
                    }}
                  >
                    <View style={{ flex: 1, marginRight: 10 }}>
                      <Text style={{ color: '#FFFDFC', fontSize: 14, fontWeight: '600' }} numberOfLines={1}>
                        {title}
                      </Text>
                      <Text style={{ color: 'rgba(236,231,227,0.55)', fontSize: 12, marginTop: 2 }} numberOfLines={1}>
                        {subtitle}
                      </Text>
                    </View>
                    <TouchableOpacity
                      disabled={Boolean(resolvingKey)}
                      onPress={() => resolveDeviceLimit({ replaceSessionIds: [d.id] })}
                      style={{
                        paddingHorizontal: 12,
                        paddingVertical: 7,
                        borderRadius: 10,
                        backgroundColor: 'rgba(217,139,43,0.14)',
                        borderWidth: 1,
                        borderColor: 'rgba(217,139,43,0.35)',
                      }}
                    >
                      {busy ? (
                        <ActivityIndicator size="small" color="#D98B2B" />
                      ) : (
                        <Text style={{ color: '#F5E6C8', fontSize: 12, fontWeight: '700' }}>Remove</Text>
                      )}
                    </TouchableOpacity>
                  </View>
                );
              })}
            </ScrollView>

            <TouchableOpacity
              disabled={Boolean(resolvingKey)}
              onPress={() => resolveDeviceLimit({ revokeAllOthers: true })}
              style={{
                width: '100%',
                height: 46,
                borderRadius: 12,
                backgroundColor: '#D98B2B',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: 10,
              }}
            >
              {resolvingKey === '__ALL__' ? (
                <ActivityIndicator size="small" color="#111113" />
              ) : (
                <Text style={{ color: '#111113', fontSize: 13, fontWeight: '800' }}>
                  Sign out all other devices &amp; continue
                </Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              disabled={Boolean(resolvingKey)}
              onPress={() => setDeviceLimitState(null)}
              style={{ alignItems: 'center', paddingVertical: 8 }}
            >
              <Text style={{ color: 'rgba(236,231,227,0.55)', fontSize: 13, fontWeight: '600' }}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}
