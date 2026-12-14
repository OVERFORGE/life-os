import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { ArrowLeft, Check, Download, Trash2, Volume2, X } from 'lucide-react-native';
import { apiClient } from '../../../utils/apiClient';
import { speakAndListen, stopSpeaking } from '../../../utils/ttsManager';
import {
  MobileVoiceModelManager,
  type LocalVoiceModelSnapshot,
} from '../../../services/localVoice/MobileVoiceModelManager';
import {
  KOKORO_TTS_SPEC,
  KOKORO_VOICES,
  WHISPER_MODELS,
  type LocalVoiceId,
  type WhisperTier,
} from '../../../services/localVoice/voiceModelRegistry';

const C = {
  bg: '#111113',
  card: '#17171A',
  elevated: '#1E1F24',
  border: '#23242A',
  amber: '#D98B2B',
  amberBg: 'rgba(217,139,43,0.12)',
  amberBorder: 'rgba(217,139,43,0.35)',
  sand: '#F5E6C8',
  sage: '#6B8E7B',
  sageBg: 'rgba(107,142,123,0.12)',
  coral: '#E05A5A',
  sub: '#A1A1AA',
  muted: '#71717A',
};

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB on disk';
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB on disk`;
}

export default function AvenVoiceSettingsScreen() {
  const router = useRouter();
  const [snap, setSnap] = useState<LocalVoiceModelSnapshot>(MobileVoiceModelManager.getSnapshot());
  const [previewingId, setPreviewingId] = useState<LocalVoiceId | null>(null);
  const [savingPref, setSavingPref] = useState(false);

  useEffect(() => {
    const unsub = MobileVoiceModelManager.subscribe(setSnap);
    void MobileVoiceModelManager.initialize();

    apiClient
      .get<{ user?: { preferences?: { localVoice?: string; preferLocalVoice?: boolean } } }>('/user')
      .then((res) => {
        const prefs = res?.user?.preferences;
        if (prefs?.localVoice) {
          void MobileVoiceModelManager.setLocalVoice(prefs.localVoice as LocalVoiceId);
        }
        if (typeof prefs?.preferLocalVoice === 'boolean') {
          void MobileVoiceModelManager.setPreferLocalVoice(prefs.preferLocalVoice);
        }
      })
      .catch(() => {});

    return () => {
      unsub();
      void stopSpeaking();
    };
  }, []);

  const handleSelectVoice = async (voiceId: LocalVoiceId) => {
    await MobileVoiceModelManager.setLocalVoice(voiceId);
    setSavingPref(true);
    apiClient
      .patch('/user', { preferences: { localVoice: voiceId } })
      .catch(() => {})
      .finally(() => setSavingPref(false));
  };

  const handlePreviewVoice = async (voiceId: LocalVoiceId, label: string) => {
    if (previewingId === voiceId) {
      await stopSpeaking();
      setPreviewingId(null);
      return;
    }
    setPreviewingId(voiceId);
    await speakAndListen(
      `Ready when you are. This is ${label}.`,
      () => setPreviewingId(null),
      voiceId
    );
  };

  const handleTogglePreferLocal = async (value: boolean) => {
    await MobileVoiceModelManager.setPreferLocalVoice(value);
    apiClient.patch('/user', { preferences: { preferLocalVoice: value } }).catch(() => {});
  };

  const handleTierSelect = (tier: WhisperTier) => {
    if (snap.sttState === 'downloading') return;
    void MobileVoiceModelManager.setWhisperTier(tier);
  };

  const sttSpec = WHISPER_MODELS[snap.whisperTier];

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={styles.backBtn}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <ArrowLeft size={17} color={C.sub} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Aven & Voice</Text>
          <Text style={styles.subtitle}>Voice identity & on-device models</Text>
        </View>
        {savingPref ? <ActivityIndicator size="small" color={C.amber} /> : null}
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* Voice Selection */}
        <Text style={styles.eyebrow}>AVEN VOICE</Text>
        <View style={styles.card}>
          {KOKORO_VOICES.map((v, idx) => {
            const active = snap.localVoice === v.id;
            const isPreviewing = previewingId === v.id;
            return (
              <View key={v.id}>
                {idx > 0 ? <View style={styles.hairline} /> : null}
                <View style={styles.voiceRow}>
                  <TouchableOpacity
                    onPress={() => void handleSelectVoice(v.id)}
                    style={styles.voiceSelectArea}
                    activeOpacity={0.75}
                  >
                    <View style={[styles.radio, active && styles.radioActive]}>
                      {active ? <Check size={12} color={C.bg} /> : null}
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.voiceName, active && { color: C.sand }]}>{v.name}</Text>
                      <Text style={styles.voiceAccent}>{v.accent}</Text>
                    </View>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => void handlePreviewVoice(v.id, v.name)}
                    style={[styles.previewBtn, isPreviewing && styles.previewBtnActive]}
                  >
                    <Volume2 size={14} color={isPreviewing ? C.bg : C.amber} />
                    <Text style={[styles.previewText, isPreviewing && { color: C.bg }]}>
                      {isPreviewing ? 'Stop' : 'Preview'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          })}
        </View>

        {/* On-Device Models */}
        <Text style={styles.eyebrow}>ON-DEVICE MODELS</Text>

        {snap.isExpoGo ? (
          <View style={styles.noticeCard}>
            <Text style={styles.noticeText}>
              On-device models require an installed Android build. Cloud voice is active.
            </Text>
          </View>
        ) : null}

        {/* STT Card */}
        <View style={styles.card}>
          <View style={styles.modelHeader}>
            <View style={{ flex: 1 }}>
              <View style={styles.titleRow}>
                <Text style={styles.modelTitle}>{sttSpec.subtitle}</Text>
                {snap.sttState === 'ready' ? (
                  <View style={styles.badgeReady}>
                    <Text style={styles.badgeReadyText}>Installed</Text>
                  </View>
                ) : null}
              </View>
              <Text style={styles.modelSub}>Speech recognition · {sttSpec.label}</Text>
            </View>

            {snap.sttState === 'downloading' ? (
              <TouchableOpacity
                onPress={() => void MobileVoiceModelManager.cancelDownload('stt')}
                style={styles.iconActionBtn}
              >
                <X size={15} color={C.coral} />
              </TouchableOpacity>
            ) : snap.sttState === 'ready' ? (
              <TouchableOpacity
                onPress={() => void MobileVoiceModelManager.removeModel('stt')}
                style={styles.iconActionBtn}
              >
                <Trash2 size={15} color={C.sub} />
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                onPress={() => void MobileVoiceModelManager.downloadWhisperModel()}
                style={styles.downloadBtn}
              >
                <Download size={14} color={C.bg} />
                <Text style={styles.downloadBtnText}>Download</Text>
              </TouchableOpacity>
            )}
          </View>

          {/* Tier Toggle */}
          <View style={styles.tierRow}>
            {(['fast', 'balanced'] as WhisperTier[]).map((tier) => {
              const selected = snap.whisperTier === tier;
              const info = WHISPER_MODELS[tier];
              return (
                <TouchableOpacity
                  key={tier}
                  onPress={() => handleTierSelect(tier)}
                  style={[styles.tierPill, selected && styles.tierPillActive]}
                >
                  <Text style={[styles.tierText, selected && styles.tierTextActive]}>
                    {info.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {snap.sttState === 'downloading' ? (
            <View style={styles.progressWrap}>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${snap.sttProgress}%` }]} />
              </View>
              <Text style={styles.progressPct}>{snap.sttProgress}%</Text>
            </View>
          ) : null}

          {snap.sttError ? <Text style={styles.errorText}>{snap.sttError}</Text> : null}
        </View>

        {/* TTS Card */}
        <View style={styles.card}>
          <View style={styles.modelHeader}>
            <View style={{ flex: 1 }}>
              <View style={styles.titleRow}>
                <Text style={styles.modelTitle}>{KOKORO_TTS_SPEC.label}</Text>
                {snap.ttsState === 'ready' ? (
                  <View style={styles.badgeReady}>
                    <Text style={styles.badgeReadyText}>Installed</Text>
                  </View>
                ) : null}
              </View>
              <Text style={styles.modelSub}>Voice synthesis · {KOKORO_TTS_SPEC.subtitle}</Text>
            </View>

            {snap.ttsState === 'downloading' ? (
              <TouchableOpacity
                onPress={() => void MobileVoiceModelManager.cancelDownload('tts')}
                style={styles.iconActionBtn}
              >
                <X size={15} color={C.coral} />
              </TouchableOpacity>
            ) : snap.ttsState === 'ready' ? (
              <TouchableOpacity
                onPress={() => void MobileVoiceModelManager.removeModel('tts')}
                style={styles.iconActionBtn}
              >
                <Trash2 size={15} color={C.sub} />
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                onPress={() => void MobileVoiceModelManager.downloadKokoroModel()}
                style={styles.downloadBtn}
              >
                <Download size={14} color={C.bg} />
                <Text style={styles.downloadBtnText}>Download</Text>
              </TouchableOpacity>
            )}
          </View>

          {snap.ttsState === 'downloading' ? (
            <View style={styles.progressWrap}>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${snap.ttsProgress}%` }]} />
              </View>
              <Text style={styles.progressPct}>{snap.ttsProgress}%</Text>
            </View>
          ) : null}

          {snap.ttsError ? <Text style={styles.errorText}>{snap.ttsError}</Text> : null}
        </View>

        {/* Preference Toggle */}
        <View style={styles.card}>
          <View style={styles.toggleRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.modelTitle}>Use on-device models when downloaded</Text>
              <Text style={styles.modelSub}>Falls back to cloud automatically when unavailable.</Text>
            </View>
            <Switch
              value={snap.preferLocalVoice}
              onValueChange={(v) => void handleTogglePreferLocal(v)}
              trackColor={{ false: '#25262E', true: C.amber }}
              thumbColor="#F7F5F0"
            />
          </View>
        </View>

        <Text style={styles.diskFooter}>{formatBytes(snap.diskUsageBytes)}</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  header: {
    paddingTop: 12,
    paddingBottom: 14,
    paddingHorizontal: 20,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { color: C.sand, fontSize: 17, fontWeight: '800' },
  subtitle: { color: C.muted, fontSize: 12, marginTop: 1 },
  scroll: { padding: 16, paddingBottom: 80 },
  eyebrow: {
    color: C.muted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.4,
    marginBottom: 10,
    marginTop: 6,
    marginLeft: 4,
  },
  card: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
  },
  hairline: { height: 1, backgroundColor: C.border, marginVertical: 10 },
  voiceRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  voiceSelectArea: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: C.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioActive: { backgroundColor: C.amber, borderColor: C.amber },
  voiceName: { color: C.sub, fontSize: 14, fontWeight: '700' },
  voiceAccent: { color: C.muted, fontSize: 11, marginTop: 1 },
  previewBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: C.amberBg,
    borderWidth: 1,
    borderColor: C.amberBorder,
  },
  previewBtnActive: { backgroundColor: C.amber, borderColor: C.amber },
  previewText: { color: C.amber, fontSize: 11, fontWeight: '700' },
  noticeCard: {
    backgroundColor: C.elevated,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  noticeText: { color: C.sub, fontSize: 12, lineHeight: 17 },
  modelHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  modelTitle: { color: C.sand, fontSize: 14, fontWeight: '700' },
  modelSub: { color: C.muted, fontSize: 12, marginTop: 2 },
  badgeReady: {
    backgroundColor: C.sageBg,
    borderRadius: 99,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  badgeReadyText: { color: C.sage, fontSize: 10, fontWeight: '700' },
  downloadBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: C.amber,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  downloadBtnText: { color: C.bg, fontSize: 12, fontWeight: '800' },
  iconActionBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: C.elevated,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tierRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  tierPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.elevated,
    borderWidth: 1,
    borderColor: C.border,
  },
  tierPillActive: { backgroundColor: C.amberBg, borderColor: C.amberBorder },
  tierText: { color: C.muted, fontSize: 11, fontWeight: '700' },
  tierTextActive: { color: C.amber },
  progressWrap: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12 },
  progressTrack: {
    flex: 1,
    height: 5,
    borderRadius: 3,
    backgroundColor: C.elevated,
    overflow: 'hidden',
  },
  progressFill: { height: '100%', backgroundColor: C.amber, borderRadius: 3 },
  progressPct: { color: C.amber, fontSize: 11, fontWeight: '700', width: 34, textAlign: 'right' },
  errorText: { color: C.coral, fontSize: 11, marginTop: 8 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  diskFooter: { color: C.muted, fontSize: 11, textAlign: 'center', marginTop: 4 },
});
