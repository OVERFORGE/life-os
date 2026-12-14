import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ArrowLeft, Camera, Eye, EyeOff, Lock, User } from 'lucide-react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';
import { darkTheme, palette } from '@life-os/design-system';
import { fetchWithAuth } from '../../utils/api';
import { QUERY_KEYS } from '../../utils/queryClient';

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

const C = {
  bg: darkTheme.colors.background.base,
  card: darkTheme.colors.background.card,
  border: '#23242A',
  text: '#F7F5F0',
  subtext: '#B5B1A8',
  muted: '#85827A',
  amber: darkTheme.colors.brand.primary,
  amberBg: 'rgba(217,139,43,0.12)',
  amberBorder: 'rgba(217,139,43,0.34)',
  sage: '#6B8E7B',
};

export default function ProfileScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingPass, setSavingPass] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  const [profile, setProfile] = useState({
    name: '',
    email: '',
    avatar: '',
    gender: '',
    age: '',
    weight: '',
    height: '',
    heightUnit: 'cm',
  });

  const [hasPassword, setHasPassword] = useState(false);
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showOld, setShowOld] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const loadProfile = async () => {
    setLoading(true);
    try {
      const res = await fetchWithAuth('/user');
      if (res.ok) {
        const data = await res.json();
        setProfile({
          name: data.name || '',
          email: data.email || '',
          avatar: data.avatar || '',
          gender: data.gender || '',
          age: data.age?.toString() || '',
          weight: data.weight?.toString() || '',
          height: data.height?.toString() || '',
          heightUnit: data.heightUnit || 'cm',
        });
        setHasPassword(Boolean(data.hasPassword));
      }
    } catch {
      Alert.alert('Error', 'Failed to load profile');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    queueMicrotask(() => {
      void loadProfile();
    });
  }, []);

  const pickImage = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.5,
      base64: true,
    });

    if (!result.canceled && result.assets[0]?.base64) {
      setUploadingAvatar(true);
      try {
        const res = await fetchWithAuth('/user/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ base64Image: result.assets[0].base64 }),
        });
        const data = await res.json();
        if (data.success && data.url) {
          setProfile((p) => ({ ...p, avatar: data.url }));
          void qc.invalidateQueries({ queryKey: QUERY_KEYS.userProfile() });
          Alert.alert('Updated', 'Profile photo saved.');
        } else {
          Alert.alert('Upload Failed', data.error || 'Could not upload photo.');
        }
      } catch {
        Alert.alert('Error', 'Network request failed during upload.');
      } finally {
        setUploadingAvatar(false);
      }
    }
  };

  const handleSaveProfile = async () => {
    setSaving(true);
    try {
      const payload: Record<string, any> = {
        name: profile.name.trim(),
        gender: profile.gender,
        heightUnit: profile.heightUnit || 'cm',
      };
      if (profile.avatar) payload.avatar = profile.avatar;

      const ageNum = Number(profile.age);
      if (profile.age.trim() && Number.isFinite(ageNum) && ageNum > 0) {
        payload.age = ageNum;
      }
      const weightNum = Number(profile.weight);
      if (profile.weight.trim() && Number.isFinite(weightNum) && weightNum > 0) {
        payload.weight = weightNum;
      }
      const heightNum = Number(profile.height);
      if (profile.height.trim() && Number.isFinite(heightNum) && heightNum > 0) {
        payload.height = heightNum;
      }

      const res = await fetchWithAuth('/user', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        await Promise.all([
          qc.invalidateQueries({ queryKey: QUERY_KEYS.userProfile() }),
          qc.invalidateQueries({ queryKey: ['health'] }),
        ]);
        Alert.alert('Saved', 'Your profile and biometrics are updated.');
      } else {
        const err = await res.json().catch(() => ({}));
        Alert.alert('Error', err.error || 'Failed to save changes.');
      }
    } catch {
      Alert.alert('Error', 'Network request failed.');
    } finally {
      setSaving(false);
    }
  };

  const handleSavePassword = async () => {
    if (!newPassword || newPassword.length < 6) {
      Alert.alert('Invalid Password', 'Password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      Alert.alert('Mismatch', 'New passwords do not match.');
      return;
    }
    if (hasPassword && !oldPassword) {
      Alert.alert('Current Password Required', 'Enter your current password to continue.');
      return;
    }

    setSavingPass(true);
    try {
      const res = await fetchWithAuth('/user', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          password: newPassword,
          ...(hasPassword && { oldPassword }),
        }),
      });

      if (res.ok) {
        Alert.alert('Updated', hasPassword ? 'Password changed.' : 'Password created.');
        setOldPassword('');
        setNewPassword('');
        setConfirmPassword('');
        setHasPassword(true);
      } else {
        const data = await res.json().catch(() => ({}));
        Alert.alert('Error', data.error || 'Could not update password.');
      }
    } catch {
      Alert.alert('Error', 'Network connection failed.');
    } finally {
      setSavingPass(false);
    }
  };

  const setParam = (key: keyof typeof profile, val: string) => {
    setProfile((prev) => ({ ...prev, [key]: val }));
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.loadingWrap} edges={['top']}>
        <ActivityIndicator color={C.amber} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        <View style={styles.header}>
          <TouchableOpacity
            onPress={() =>
              router.canGoBack() ? router.back() : router.replace('/(stack)/settings' as any)
            }
            accessibilityRole="button"
            accessibilityLabel="Back"
            style={styles.backBtn}
          >
            <ArrowLeft size={20} color={C.text} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Profile &amp; Biometrics</Text>
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {/* Centered Avatar + Identity */}
          <View style={styles.avatarBlock}>
            <TouchableOpacity
              onPress={() => void pickImage()}
              disabled={uploadingAvatar}
              style={styles.avatarWrap}
            >
              {profile.avatar ? (
                <Image source={{ uri: profile.avatar }} style={styles.avatarImg} />
              ) : (
                <View style={styles.avatarPlaceholder}>
                  <User size={32} color={C.muted} />
                </View>
              )}
              <View style={styles.cameraBadge}>
                {uploadingAvatar ? (
                  <ActivityIndicator size="small" color={C.amber} />
                ) : (
                  <Camera size={13} color={C.amber} />
                )}
              </View>
            </TouchableOpacity>

            <Text style={styles.profileName}>{profile.name || 'LifeOS Account'}</Text>
            <Text style={styles.profileEmail}>{profile.email || 'Signed in'}</Text>
          </View>

          {/* Unified Personal Details Surface */}
          <Text style={styles.sectionEyebrow}>PERSONAL DETAILS</Text>
          <View style={styles.card}>
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Display Name</Text>
              <TextInput
                value={profile.name}
                onChangeText={(v) => setParam('name', v)}
                placeholder="Your name"
                placeholderTextColor={C.muted}
                style={styles.input}
              />
            </View>

            <View style={styles.hairline} />

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Gender</Text>
              <View style={styles.segmentTrack}>
                {['Male', 'Female', 'Other'].map((g) => {
                  const active = profile.gender === g;
                  return (
                    <TouchableOpacity
                      key={g}
                      onPress={() => setParam('gender', g)}
                      style={[styles.segmentBtn, active && styles.segmentBtnActive]}
                    >
                      <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                        {g}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            <View style={styles.hairline} />

            <View style={styles.metricsRow}>
              <View style={{ flex: 1 }}>
                <View style={styles.unitHeader}>
                  <Text style={styles.fieldLabel}>Height</Text>
                  <TouchableOpacity
                    onPress={() => setParam('heightUnit', profile.heightUnit === 'cm' ? 'ft' : 'cm')}
                    style={styles.unitPill}
                  >
                    <Text style={styles.unitPillText}>{profile.heightUnit}</Text>
                  </TouchableOpacity>
                </View>
                <TextInput
                  value={profile.height}
                  onChangeText={(v) => setParam('height', v)}
                  keyboardType="decimal-pad"
                  placeholder={profile.heightUnit === 'cm' ? '178' : '5.10'}
                  placeholderTextColor={C.muted}
                  style={styles.inputMono}
                />
              </View>

              <View style={{ flex: 1 }}>
                <View style={styles.unitHeader}>
                  <Text style={styles.fieldLabel}>Weight</Text>
                  <View style={styles.unitPill}>
                    <Text style={styles.unitPillText}>kg</Text>
                  </View>
                </View>
                <TextInput
                  value={profile.weight}
                  onChangeText={(v) => setParam('weight', v)}
                  keyboardType="decimal-pad"
                  placeholder="74"
                  placeholderTextColor={C.muted}
                  style={styles.inputMono}
                />
              </View>

              <View style={{ flex: 1 }}>
                <View style={styles.unitHeader}>
                  <Text style={styles.fieldLabel}>Age</Text>
                  <View style={styles.unitPill}>
                    <Text style={styles.unitPillText}>yrs</Text>
                  </View>
                </View>
                <TextInput
                  value={profile.age}
                  onChangeText={(v) => setParam('age', v)}
                  keyboardType="number-pad"
                  placeholder="25"
                  placeholderTextColor={C.muted}
                  style={styles.inputMono}
                />
              </View>
            </View>

            <TouchableOpacity
              onPress={() => void handleSaveProfile()}
              disabled={saving}
              style={styles.primaryBtn}
            >
              {saving ? (
                <ActivityIndicator size="small" color={palette.neutral[950]} />
              ) : (
                <Text style={styles.primaryBtnText}>Save Changes</Text>
              )}
            </TouchableOpacity>
          </View>

          {/* Security */}
          <Text style={styles.sectionEyebrow}>SECURITY</Text>
          <View style={styles.card}>
            <View style={styles.securityTop}>
              <View style={styles.securityIconBox}>
                <Lock size={15} color={C.amber} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.securityTitle}>
                  {hasPassword ? 'Change Password' : 'Set Account Password'}
                </Text>
                <Text style={styles.securitySub}>
                  {hasPassword
                    ? 'Update the password used for email sign-in.'
                    : 'Add a password so you can also sign in without Google.'}
                </Text>
              </View>
            </View>

            {hasPassword ? (
              <View style={styles.passwordGroup}>
                <Text style={styles.fieldLabel}>Current Password</Text>
                <View style={styles.passwordWrap}>
                  <TextInput
                    value={oldPassword}
                    onChangeText={setOldPassword}
                    secureTextEntry={!showOld}
                    placeholder="Enter current password"
                    placeholderTextColor={C.muted}
                    style={styles.passwordInput}
                  />
                  <TouchableOpacity onPress={() => setShowOld((v) => !v)} style={styles.eyeBtn}>
                    {showOld ? <EyeOff size={17} color={C.muted} /> : <Eye size={17} color={C.muted} />}
                  </TouchableOpacity>
                </View>
              </View>
            ) : null}

            <View style={styles.passwordGroup}>
              <Text style={styles.fieldLabel}>
                {hasPassword ? 'New Password' : 'Password (6+ characters)'}
              </Text>
              <View style={styles.passwordWrap}>
                <TextInput
                  value={newPassword}
                  onChangeText={setNewPassword}
                  secureTextEntry={!showNew}
                  placeholder="At least 6 characters"
                  placeholderTextColor={C.muted}
                  style={styles.passwordInput}
                />
                <TouchableOpacity onPress={() => setShowNew((v) => !v)} style={styles.eyeBtn}>
                  {showNew ? <EyeOff size={17} color={C.muted} /> : <Eye size={17} color={C.muted} />}
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.passwordGroup}>
              <Text style={styles.fieldLabel}>Confirm Password</Text>
              <View style={styles.passwordWrap}>
                <TextInput
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  secureTextEntry={!showConfirm}
                  placeholder="Re-enter password"
                  placeholderTextColor={C.muted}
                  style={styles.passwordInput}
                />
                <TouchableOpacity onPress={() => setShowConfirm((v) => !v)} style={styles.eyeBtn}>
                  {showConfirm ? <EyeOff size={17} color={C.muted} /> : <Eye size={17} color={C.muted} />}
                </TouchableOpacity>
              </View>
            </View>

            <TouchableOpacity
              onPress={() => void handleSavePassword()}
              disabled={savingPass}
              style={styles.secondaryBtn}
            >
              {savingPass ? (
                <ActivityIndicator size="small" color={C.amber} />
              ) : (
                <Text style={styles.secondaryBtnText}>
                  {hasPassword ? 'Update Password' : 'Create Password'}
                </Text>
              )}
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  loadingWrap: { flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  headerTitle: { color: C.text, fontSize: 19, fontWeight: '700', letterSpacing: -0.3 },
  scrollContent: { paddingHorizontal: 16, paddingTop: 24, paddingBottom: 110 },
  avatarBlock: { alignItems: 'center', marginBottom: 26 },
  avatarWrap: { position: 'relative', marginBottom: 10 },
  avatarImg: { width: 84, height: 84, borderRadius: 42, borderWidth: 1.5, borderColor: C.border },
  avatarPlaceholder: {
    width: 84,
    height: 84,
    borderRadius: 42,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraBadge: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileName: { color: C.text, fontSize: 17, fontWeight: '700' },
  profileEmail: { color: C.muted, fontSize: 12, fontFamily: MONO_FONT, marginTop: 2 },
  sectionEyebrow: {
    color: C.muted,
    fontSize: 10.5,
    fontFamily: MONO_FONT,
    letterSpacing: 1.4,
    marginBottom: 8,
    marginLeft: 4,
  },
  card: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 16,
    padding: 16,
    marginBottom: 22,
  },
  fieldGroup: { marginBottom: 2 },
  hairline: { height: 1, backgroundColor: C.border, marginVertical: 14 },
  fieldLabel: { color: C.subtext, fontSize: 12, fontWeight: '600', marginBottom: 7 },
  input: {
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 44,
    color: C.text,
    fontSize: 15,
    fontWeight: '600',
  },
  inputMono: {
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 44,
    color: C.text,
    fontSize: 15,
    fontFamily: MONO_FONT,
    fontWeight: '600',
  },
  segmentTrack: {
    flexDirection: 'row',
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    padding: 3,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    height: 36,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentBtnActive: { backgroundColor: '#23242D' },
  segmentText: { color: C.muted, fontSize: 13, fontWeight: '600' },
  segmentTextActive: { color: C.text, fontWeight: '700' },
  metricsRow: { flexDirection: 'row', gap: 10 },
  unitHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  unitPill: {
    backgroundColor: '#23242D',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  unitPillText: { color: C.subtext, fontSize: 10, fontFamily: MONO_FONT, fontWeight: '700' },
  primaryBtn: {
    marginTop: 18,
    height: 44,
    borderRadius: 12,
    backgroundColor: C.amber,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { color: palette.neutral[950], fontSize: 14, fontWeight: '700' },
  securityTop: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 14 },
  securityIconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: C.amberBg,
    borderWidth: 1,
    borderColor: C.amberBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  securityTitle: { color: C.text, fontSize: 14.5, fontWeight: '700' },
  securitySub: { color: C.muted, fontSize: 12, marginTop: 2, lineHeight: 16 },
  passwordGroup: { marginBottom: 12 },
  passwordWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 44,
  },
  passwordInput: { flex: 1, color: C.text, fontSize: 14 },
  eyeBtn: { padding: 4 },
  secondaryBtn: {
    marginTop: 4,
    height: 42,
    borderRadius: 12,
    backgroundColor: C.amberBg,
    borderWidth: 1,
    borderColor: C.amberBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: { color: C.amber, fontSize: 13.5, fontWeight: '700' },
});
