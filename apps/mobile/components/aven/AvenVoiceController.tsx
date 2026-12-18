import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { router } from 'expo-router';
import { Download, Mic, MicOff, MessageSquare, PhoneOff, RotateCcw, ShieldAlert, X } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { darkTheme, palette } from '@life-os/design-system';
import { AvenOrb, type OrbVisualState } from './AvenOrb';
import { VoiceRecorder, transcribeAudio } from '../../utils/audioCapture';
import {
  StreamingTtsQueue,
  splitIntoSpeechClauses,
  stopSpeaking,
} from '../../utils/ttsManager';
import { streamAvenConversation, type VoiceTurnContext } from '../../services/AvenStreamClient';
import { scheduleAllTaskReminders } from '../../utils/notifications';
import { ActiveExecutionNotificationManager } from '../../services/ActiveExecutionNotificationManager';
import { MobileVoiceModelManager } from '../../services/localVoice/MobileVoiceModelManager';
import { isNativeLocalVoiceSupported } from '../../services/localVoice/MobileLocalVoiceRuntime';

export interface AvenVoiceControllerProps {
  conversationId?: string;
  incognito?: boolean;
  onConversationId?: (id: string) => void;
  onSwitchToText?: (conversationId?: string) => void;
  onClose: () => void;
}

const STATUS_LABELS: Record<OrbVisualState, string> = {
  IDLE: 'Ready',
  CHECKING_PERMISSION: 'Checking mic...',
  PERMISSION_DENIED: 'Microphone access required',
  LISTENING: 'Listening...',
  TRANSCRIBING: 'Transcribing...',
  THINKING: 'Thinking...',
  SPEAKING: 'Speaking...',
  PAUSED: 'Paused',
  ERROR: 'Connection interrupted',
};

export function AvenVoiceController({
  conversationId: initialConversationId,
  incognito = false,
  onConversationId,
  onSwitchToText,
  onClose,
}: AvenVoiceControllerProps) {
  const [voiceState, setVoiceState] = useState<OrbVisualState>('CHECKING_PERMISSION');
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(0);
  const [userTranscript, setUserTranscript] = useState('');
  const [assistantTranscript, setAssistantTranscript] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [consentBlocked, setConsentBlocked] = useState(false);
  const [showModelPrompt, setShowModelPrompt] = useState(false);

  const mountedRef = useRef(true);
  const isMutedRef = useRef(false);
  const convIdRef = useRef<string | undefined>(initialConversationId);
  const recorderRef = useRef(new VoiceRecorder());
  const streamAbortRef = useRef<(() => void) | null>(null);
  const turnSeqRef = useRef(0);
  const ttsQueueRef = useRef<StreamingTtsQueue | null>(null);
  const pendingInterruptionRef = useRef<VoiceTurnContext | undefined>(undefined);
  const sentenceBufRef = useRef('');
  const firstClauseEmittedRef = useRef(false);

  const stopAllAudioAndStreams = useCallback(async () => {
    turnSeqRef.current++;
    sentenceBufRef.current = '';
    firstClauseEmittedRef.current = false;
    streamAbortRef.current?.();
    streamAbortRef.current = null;
    if (ttsQueueRef.current) {
      await ttsQueueRef.current.interrupt();
      ttsQueueRef.current = null;
    } else {
      await stopSpeaking();
    }
    await recorderRef.current.cancelRecording();
  }, []);

  const startListeningTurnRef = useRef<() => Promise<void>>(async () => {});

  const processSpeechTurn = useCallback(async (audioUri: string | null, myTurn: number) => {
    if (!mountedRef.current || myTurn !== turnSeqRef.current) return;

    if (!audioUri) {
      if (!isMutedRef.current) {
        setVoiceState('IDLE');
      }
      return;
    }

    setVoiceState('TRANSCRIBING');
    const stt = await transcribeAudio(audioUri);
    if (!mountedRef.current || myTurn !== turnSeqRef.current) return;

    if (stt.consentRequired) {
      setConsentBlocked(true);
      setErrorMessage(stt.error || 'Cloud voice transcription is disabled in Settings.');
      setVoiceState('ERROR');
      return;
    }

    if (stt.error) {
      setErrorMessage(stt.error);
      setVoiceState('ERROR');
      return;
    }

    const spokenText = (stt.text || '').trim();
    if (!spokenText || spokenText.length <= 1 || /^[.\s,!?]+$/.test(spokenText)) {
      if (!isMutedRef.current) {
        void startListeningTurnRef.current();
      } else {
        setVoiceState('PAUSED');
      }
      return;
    }

    setUserTranscript(spokenText);
    setAssistantTranscript('');
    setVoiceState('THINKING');

    if (ttsQueueRef.current) {
      await ttsQueueRef.current.interrupt();
      ttsQueueRef.current = null;
    }
    sentenceBufRef.current = '';
    firstClauseEmittedRef.current = false;
    let bargeInArmed = false;

    const armBargeIn = () => {
      if (bargeInArmed || isMutedRef.current || !mountedRef.current || myTurn !== turnSeqRef.current) return;
      bargeInArmed = true;
      void recorderRef.current.cancelRecording().then(() => {
        if (!mountedRef.current || myTurn !== turnSeqRef.current || isMutedRef.current) return;
        recorderRef.current = new VoiceRecorder();
        void recorderRef.current.startRecording(
          (bargeUri) => {
            if (!mountedRef.current || isMutedRef.current) return;
            const nextTurn = ++turnSeqRef.current;
            void processSpeechTurn(bargeUri, nextTurn);
          },
          {
            isBargeIn: true,
            onBargeIn: () => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              streamAbortRef.current?.();
              streamAbortRef.current = null;
              const activeQueue = ttsQueueRef.current;
              ttsQueueRef.current = null;
              if (activeQueue) {
                void activeQueue.interrupt().then((ctx) => {
                  if (ctx.spokenPrefix || ctx.unspokenRemainder) {
                    pendingInterruptionRef.current = {
                      wasInterrupted: true,
                      spokenPrefix: ctx.spokenPrefix,
                      unspokenRemainder: ctx.unspokenRemainder,
                      sessionState: 'interrupted',
                    };
                  }
                });
              } else {
                void stopSpeaking();
              }
              if (mountedRef.current) setVoiceState('LISTENING');
            },
            onVolume: (vol) => {
              if (mountedRef.current) setVolume(vol);
            },
          }
        );
      });
    };

    const queue = new StreamingTtsQueue({
      onStartSpeaking: () => {
        if (!mountedRef.current || myTurn !== turnSeqRef.current) return;
        setVoiceState('SPEAKING');
        armBargeIn();
      },
      onAllDone: () => {
        if (!mountedRef.current || myTurn !== turnSeqRef.current) return;
        if (!isMutedRef.current) {
          void startListeningTurnRef.current();
        } else {
          setVoiceState('PAUSED');
        }
      },
    });
    ttsQueueRef.current = queue;

    const voiceTurnContext = pendingInterruptionRef.current;
    pendingInterruptionRef.current = undefined;

    const req = streamAvenConversation({
      message: spokenText,
      conversationId: convIdRef.current,
      mode: 'general',
      incognito,
      interactionChannel: 'voice',
      voiceTurnContext,
      onConversationId: (id) => {
        convIdRef.current = id;
        onConversationId?.(id);
      },
      onDelta: (delta, visible) => {
        if (!mountedRef.current || myTurn !== turnSeqRef.current) return;
        setAssistantTranscript(visible);
        sentenceBufRef.current += delta;
        const { ready, remainder } = splitIntoSpeechClauses(
          sentenceBufRef.current,
          !firstClauseEmittedRef.current
        );
        sentenceBufRef.current = remainder;
        if (ready.length > 0) {
          firstClauseEmittedRef.current = true;
          for (const clause of ready) {
            queue.enqueue(clause);
          }
        }
      },
    });
    streamAbortRef.current = req.abort;

    try {
      const result = await req.promise;
      streamAbortRef.current = null;
      if (!mountedRef.current || myTurn !== turnSeqRef.current) return;

      const reply = result.content.trim() || 'Done.';
      setAssistantTranscript(reply);

      void scheduleAllTaskReminders().catch(() => {});
      void ActiveExecutionNotificationManager.getInstance().refreshState().catch(() => {});

      const leftover = sentenceBufRef.current.trim();
      sentenceBufRef.current = '';

      if (leftover.length > 0) {
        firstClauseEmittedRef.current = true;
        queue.enqueue(leftover);
      } else if (!firstClauseEmittedRef.current && reply) {
        firstClauseEmittedRef.current = true;
        queue.enqueue(reply);
      }
      queue.markStreamFinished();
    } catch (err: any) {
      streamAbortRef.current = null;
      if (!mountedRef.current || myTurn !== turnSeqRef.current) return;
      if (err?.message === 'Request aborted') return;
      setErrorMessage(err?.message || 'Unable to reach Aven');
      setVoiceState('ERROR');
    }
  }, [incognito, onConversationId]);

  const startListeningTurn = useCallback(async () => {
    if (!mountedRef.current || isMutedRef.current) {
      setVoiceState('PAUSED');
      return;
    }

    const myTurn = ++turnSeqRef.current;
    setErrorMessage('');
    setConsentBlocked(false);
    setVoiceState('LISTENING');

    const started = await recorderRef.current.startRecording(
      (uri) => {
        void processSpeechTurn(uri, myTurn);
      },
      {
        isBargeIn: false,
        onVolume: (vol) => {
          if (mountedRef.current) setVolume(vol);
        },
        onIdleTimeout: () => {
          if (mountedRef.current && myTurn === turnSeqRef.current) {
            setVoiceState('IDLE');
          }
        },
      }
    );

    if (!started && mountedRef.current && myTurn === turnSeqRef.current) {
      setVoiceState('PERMISSION_DENIED');
      setErrorMessage('Microphone permission denied or audio device busy.');
    }
  }, [processSpeechTurn]);

  useEffect(() => {
    startListeningTurnRef.current = startListeningTurn;
  }, [startListeningTurn]);

  useEffect(() => {
    mountedRef.current = true;
    void startListeningTurn();

    if (isNativeLocalVoiceSupported()) {
      void Promise.all([
        MobileVoiceModelManager.initialize(),
        MobileVoiceModelManager.isVoicePromptDismissed(),
      ]).then(([snap, dismissed]) => {
        if (mountedRef.current && !dismissed && snap.sttState !== 'ready' && snap.ttsState !== 'ready') {
          setShowModelPrompt(true);
        }
      });
    }

    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState === 'background' || nextState === 'inactive') {
        void stopAllAudioAndStreams();
        if (mountedRef.current) setVoiceState('PAUSED');
      }
    });

    const handleOrbPress = async () => {
    void Haptics.selectionAsync();
    if (voiceState === 'LISTENING') {
      await recorderRef.current.stopRecording();
      return;
    }
    if (voiceState === 'SPEAKING' || voiceState === 'THINKING') {
      await stopAllAudioAndStreams();
      await startListeningTurn();
      return;
    }
    if (isMutedRef.current) {
      await handleToggleMute();
    } else {
      await startListeningTurn();
    }
  };

  return () => {
      mountedRef.current = false;
      sub.remove();
      void stopAllAudioAndStreams();
    };
  }, [startListeningTurn, stopAllAudioAndStreams]);

  const handleToggleMute = async () => {
    const nextMuted = !isMutedRef.current;
    isMutedRef.current = nextMuted;
    setIsMuted(nextMuted);
    void Haptics.selectionAsync();

    if (nextMuted) {
      await stopSpeaking();
      await recorderRef.current.cancelRecording();
      setVoiceState('PAUSED');
    } else {
      await startListeningTurn();
    }
  };

  const handleClose = async () => {
    await stopAllAudioAndStreams();
    onClose();
  };

  const handleOrbPress = async () => {
    void Haptics.selectionAsync();
    if (voiceState === 'LISTENING') {
      await recorderRef.current.stopRecording();
      return;
    }
    if (voiceState === 'SPEAKING' || voiceState === 'THINKING') {
      await stopAllAudioAndStreams();
      await startListeningTurn();
      return;
    }
    if (isMutedRef.current) {
      await handleToggleMute();
    } else {
      await startListeningTurn();
    }
  };

  return (
    <View style={styles.root}>
      {/* Top Bar */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Text style={styles.title}>Aven Voice</Text>
          <View style={styles.modeBadge}>
            <View style={styles.modeDot} />
            <Text style={styles.modeText}>{incognito ? 'PRIVATE' : 'LIVE'}</Text>
          </View>
        </View>
        <TouchableOpacity
          onPress={() => void handleClose()}
          accessibilityRole="button"
          accessibilityLabel="Close Aven Voice"
          style={styles.closeBtn}
        >
          <X size={18} color={darkTheme.colors.text.secondary} />
        </TouchableOpacity>
      </View>

      {/* Center Orb & Transcript */}
      <View style={styles.center}>
        <TouchableOpacity
          onPress={() => void handleOrbPress()}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel="Interact with Aven Orb"
        >
          <AvenOrb state={voiceState} volume={volume} />
        </TouchableOpacity>

        <View style={styles.statusPill}>
          <Text style={styles.statusText}>{STATUS_LABELS[voiceState]}</Text>
        </View>

        {userTranscript ? (
          <View style={styles.transcriptCard}>
            <Text style={styles.transcriptSpeaker}>YOU</Text>
            <Text style={styles.transcriptBody} numberOfLines={3}>
              {userTranscript}
            </Text>
          </View>
        ) : null}

        {assistantTranscript ? (
          <View style={[styles.transcriptCard, styles.assistantCard]}>
            <Text style={styles.assistantSpeaker}>AVEN</Text>
            <Text style={styles.transcriptBody} numberOfLines={5}>
              {assistantTranscript}
            </Text>
          </View>
        ) : null}

        {errorMessage ? (
          <View style={styles.errorCard}>
            <ShieldAlert size={16} color={darkTheme.colors.status.error} />
            <Text style={styles.errorText}>{errorMessage}</Text>
            {!consentBlocked ? (
              <TouchableOpacity onPress={() => void startListeningTurn()} style={styles.retryBtn}>
                <RotateCcw size={14} color={darkTheme.colors.brand.lighter} />
                <Text style={styles.retryLabel}>Retry</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}
        {showModelPrompt ? (
          <View style={styles.promptCard}>
            <Download size={16} color={darkTheme.colors.brand.primary} />
            <View style={{ flex: 1 }}>
              <Text style={styles.promptTitle}>On-device voice models</Text>
              <Text style={styles.promptSub}>Download once for instant offline speech.</Text>
            </View>
            <TouchableOpacity
              onPress={() => {
                setShowModelPrompt(false);
                void stopAllAudioAndStreams();
                onClose();
                try {
                  router.push('/(stack)/settings/aven-voice' as any);
                } catch {}
              }}
              style={styles.promptBtn}
            >
              <Text style={styles.promptBtnText}>Download</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => {
                setShowModelPrompt(false);
                void MobileVoiceModelManager.dismissVoicePrompt();
              }}
              style={styles.promptDismiss}
            >
              <Text style={styles.promptDismissText}>Later</Text>
            </TouchableOpacity>
          </View>
        ) : null}
      </View>

      {/* Controls Dock */}
      <View style={styles.controls}>
        <TouchableOpacity
          onPress={() => void handleToggleMute()}
          accessibilityRole="button"
          accessibilityLabel={isMuted ? 'Unmute microphone' : 'Mute microphone'}
          style={[styles.controlCircle, isMuted && styles.controlCircleMuted]}
        >
          {isMuted ? (
            <MicOff size={22} color={darkTheme.colors.status.error} />
          ) : (
            <Mic size={22} color={darkTheme.colors.brand.lighter} />
          )}
        </TouchableOpacity>

        {onSwitchToText ? (
          <TouchableOpacity
            onPress={async () => {
              await stopAllAudioAndStreams();
              onSwitchToText(convIdRef.current);
            }}
            accessibilityRole="button"
            accessibilityLabel="Switch to text mode"
            style={styles.controlCircle}
          >
            <MessageSquare size={20} color={darkTheme.colors.text.primary} />
          </TouchableOpacity>
        ) : null}

        <TouchableOpacity
          onPress={() => void handleClose()}
          accessibilityRole="button"
          accessibilityLabel="End voice session"
          style={styles.endCallBtn}
        >
          <PhoneOff size={18} color={darkTheme.colors.background.base} />
          <Text style={styles.endCallText}>End</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: darkTheme.colors.background.base,
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 28,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  title: {
    color: darkTheme.colors.text.primary,
    fontSize: 18,
    fontWeight: '700',
  },
  modeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: 'rgba(107, 142, 123, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(107, 142, 123, 0.35)',
  },
  modeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: palette.status.success,
  },
  modeText: {
    color: palette.status.success,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
  },
  closeBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[600],
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
  },
  statusPill: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[600],
  },
  statusText: {
    color: darkTheme.colors.brand.lighter,
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.6,
  },
  transcriptCard: {
    width: '100%',
    backgroundColor: darkTheme.colors.background.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: palette.neutral[600],
    padding: 14,
  },
  assistantCard: {
    borderColor: 'rgba(217, 139, 43, 0.3)',
  },
  transcriptSpeaker: {
    color: darkTheme.colors.text.muted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.2,
    marginBottom: 4,
  },
  assistantSpeaker: {
    color: darkTheme.colors.brand.primary,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.2,
    marginBottom: 4,
  },
  transcriptBody: {
    color: darkTheme.colors.text.primary,
    fontSize: 14,
    lineHeight: 20,
  },
  errorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(222, 67, 67, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(222, 67, 67, 0.35)',
    borderRadius: 14,
    padding: 12,
    width: '100%',
  },
  errorText: {
    flex: 1,
    color: darkTheme.colors.text.primary,
    fontSize: 12,
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: darkTheme.colors.background.elevated,
  },
  retryLabel: {
    color: darkTheme.colors.brand.lighter,
    fontSize: 12,
    fontWeight: '600',
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
  },
  controlCircle: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[600],
    alignItems: 'center',
    justifyContent: 'center',
  },
  controlCircleMuted: {
    borderColor: 'rgba(222, 67, 67, 0.45)',
    backgroundColor: 'rgba(222, 67, 67, 0.12)',
  },
  endCallBtn: {
    height: 54,
    paddingHorizontal: 22,
    borderRadius: 27,
    backgroundColor: darkTheme.colors.brand.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  endCallText: {
    color: darkTheme.colors.background.base,
    fontSize: 15,
    fontWeight: '700',
  },
  promptCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[700],
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    width: '100%',
  },
  promptTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 12,
    fontWeight: '700',
  },
  promptSub: {
    color: darkTheme.colors.text.muted,
    fontSize: 11,
    marginTop: 1,
  },
  promptBtn: {
    backgroundColor: darkTheme.colors.brand.primary,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  promptBtnText: {
    color: darkTheme.colors.background.base,
    fontSize: 11,
    fontWeight: '800',
  },
  promptDismiss: {
    paddingHorizontal: 6,
    paddingVertical: 6,
  },
  promptDismissText: {
    color: darkTheme.colors.text.muted,
    fontSize: 11,
    fontWeight: '600',
  },
});
