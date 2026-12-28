import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import {
  ArrowUp,
  Check,
  Copy,
  EyeOff,
  Menu,
  Mic,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react-native';
import { darkTheme, palette } from '@life-os/design-system';
import { MobileMarkdown } from '../ui/MobileMarkdown';
import {
  streamAvenConversation,
  type AvenConfirmation,
  type AvenMissingConnection,
  type AvenToolActivity,
} from '../../services/AvenStreamClient';
import { useConfirm } from '../ui/ConfirmSheet';
import { apiClient } from '../../utils/apiClient';
import { scheduleAllTaskReminders } from '../../utils/notifications';
import { ActiveExecutionNotificationManager } from '../../services/ActiveExecutionNotificationManager';
import { invalidateGoals, invalidateTasksAndTimeline } from '../../utils/queryClient';

export interface AvenWorkspaceMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolActivities?: AvenToolActivity[];
  confirmation?: AvenConfirmation | null;
  missingConnection?: AvenMissingConnection | null;
  createdAt?: string;
}

interface ConversationSummary {
  conversationId: string;
  title: string;
}

export interface AvenWorkspaceProps {
  initialConversationId?: string;
  initialMode?: string;
  initialPrompt?: string;
  autoFocus?: boolean;
  compact?: boolean;
  onSwitchToVoice?: (conversationId?: string) => void;
  onClose: () => void;
}

/**
 * Unified Aven Conversational Workspace (TEXT modality).
 * Strict Invariant: Never invokes microphone permissions, VoiceRecorder, or audio TTS playback.
 */
export function AvenWorkspace({
  initialConversationId,
  initialMode = 'general',
  initialPrompt,
  autoFocus = false,
  compact = false,
  onSwitchToVoice,
  onClose,
}: AvenWorkspaceProps) {
  const insets = useSafeAreaInsets();

  const [messages, setMessages] = useState<AvenWorkspaceMessage[]>([]);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | undefined>(
    initialConversationId
  );
  const [activeTitle, setActiveTitle] = useState('Aven');
  const [incognito, setIncognito] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(!compact);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const abortRef = useRef<(() => void) | null>(null);
  const flatListRef = useRef<FlatList<AvenWorkspaceMessage>>(null);
  const initialLoadDoneRef = useRef(false);
  const initialPromptSentRef = useRef(false);
  const displayMessages = useMemo(() => [...messages].reverse(), [messages]);

  const loadConversation = useCallback(async (convId: string) => {
    setHistoryLoading(true);
    try {
      const data = await apiClient.get<{ messages?: any[] } | any[]>(
        `/conversations/${encodeURIComponent(convId)}`
      );
      const rawMsgs = Array.isArray(data) ? data : data?.messages ?? [];
      setMessages(
        rawMsgs.map((m: any, idx: number) => ({
          id: String(m._id || m.id || `${convId}_${idx}`),
          role: m.role === 'user' ? 'user' : 'assistant',
          content: String(m.content || ''),
          createdAt: m.createdAt,
        }))
      );
    } catch {
      setMessages([]);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  const loadConversations = useCallback(async () => {
    if (compact || incognito) {
      setHistoryLoading(false);
      return;
    }
    try {
      const data = await apiClient.get<ConversationSummary[] | { conversations?: ConversationSummary[] }>(
        '/conversations'
      );
      const list = Array.isArray(data) ? data : data?.conversations ?? [];
      setConversations(list);
      if (
        list.length > 0 &&
        !initialLoadDoneRef.current &&
        !initialConversationId &&
        !initialPrompt?.trim()
      ) {
        initialLoadDoneRef.current = true;
        const first = list[0];
        setActiveConversationId(first.conversationId);
        setActiveTitle(first.title || 'Aven');
        await loadConversation(first.conversationId);
        return;
      }
      initialLoadDoneRef.current = true;
    } catch {
      // Fresh chat fallback
    }
    setHistoryLoading(false);
  }, [compact, incognito, initialConversationId, initialPrompt, loadConversation]);

  useEffect(() => {
    queueMicrotask(() => {
      void loadConversations();
    });
    return () => {
      abortRef.current?.();
    };
  }, [loadConversations]);

  const handleSend = (forcedText?: string) => {
    const text = (forcedText ?? input).trim();
    if (!text || sending) return;

    const userMsgId = `u_${Date.now()}`;
    const assistantMsgId = `a_${Date.now()}`;

    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: 'user', content: text },
      { id: assistantMsgId, role: 'assistant', content: '', toolActivities: [] },
    ]);
    if (!forcedText) setInput('');
    setSending(true);

    const req = streamAvenConversation({
      message: text,
      conversationId: incognito ? undefined : activeConversationId,
      mode: initialMode,
      incognito,
      onConversationId: (convId) => {
        if (!incognito) setActiveConversationId(convId);
      },
      onDelta: (_delta, fullVisibleText) => {
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantMsgId ? { ...m, content: fullVisibleText } : m))
        );
      },
      onToolActivity: (act) => {
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== assistantMsgId) return m;
            const list = m.toolActivities ? [...m.toolActivities] : [];
            const idx = list.findIndex((t) => t.id === act.id);
            if (idx >= 0) list[idx] = act;
            else list.push(act);
            return { ...m, toolActivities: list };
          })
        );
      },
      onConfirmation: (confirmation) => {
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantMsgId ? { ...m, confirmation } : m))
        );
      },
      onMissingConnection: (missingConnection) => {
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantMsgId ? { ...m, missingConnection } : m))
        );
      },
    });

    abortRef.current = req.abort;

    req.promise
      .then((res) => {
        abortRef.current = null;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  content: res.content,
                  toolActivities: res.toolActivities,
                  confirmation: res.confirmation,
                  missingConnection: res.missingConnection,
                }
              : m
          )
        );
        void scheduleAllTaskReminders().catch(() => {});
        void ActiveExecutionNotificationManager.getInstance().refreshState().catch(() => {});
        // Ensure timeline, tasks, goals, and surface immediately reflect any Aven mutations
        void invalidateTasksAndTimeline().catch(() => {});
        void invalidateGoals().catch(() => {});
      })
      .catch((err) => {
        abortRef.current = null;
        if (err?.message === 'Request aborted') return;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? { ...m, content: err?.message || 'Unable to reach Aven. Please try again.' }
              : m
          )
        );
      })
      .finally(() => {
        setSending(false);
        setTimeout(() => flatListRef.current?.scrollToEnd({ animated: true }), 80);
      });
  };

  const handleSendRef = useRef<(forcedText?: string) => void>(() => {});
  handleSendRef.current = handleSend;

  useEffect(() => {
    const promptText = initialPrompt?.trim();
    if (!promptText || initialPromptSentRef.current) return;
    initialPromptSentRef.current = true;
    queueMicrotask(() => {
      handleSendRef.current(promptText);
    });
  }, [initialPrompt]);

  const handleConfirmDecision = (confirm: AvenConfirmation, approved: boolean) => {
    handleSend(approved ? `Confirm action (${confirm.actionId})` : `Cancel action (${confirm.actionId})`);
  };

  const { confirm } = useConfirm();
  const handleDeleteConversation = async (convId: string) => {
    const ok = await confirm({
      title: 'Delete conversation?',
      description: 'Remove this thread from history?',
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await apiClient.delete(`/conversations/${encodeURIComponent(convId)}`);
      setConversations((prev) => prev.filter((c) => c.conversationId !== convId));
      if (activeConversationId === convId) {
        setActiveConversationId(undefined);
        setMessages([]);
        setActiveTitle('Aven');
      }
    } catch {
      // Ignore delete error
    }
  };

  return (
    <KeyboardAvoidingView
      style={[styles.root, !compact && { paddingTop: insets.top }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          {!compact ? (
            <TouchableOpacity
              onPress={() => setDrawerOpen(true)}
              accessibilityRole="button"
              accessibilityLabel="Conversation history"
              style={styles.iconBtn}
            >
              <Menu size={18} color={darkTheme.colors.text.secondary} />
            </TouchableOpacity>
          ) : (
            <View style={styles.avenBadge}>
              <Sparkles size={15} color={darkTheme.colors.brand.primary} />
            </View>
          )}
          <Text style={styles.headerTitle} numberOfLines={1}>
            {incognito ? 'Private Thread' : activeTitle}
          </Text>
        </View>

        <View style={styles.headerActions}>
          <TouchableOpacity
            onPress={() => {
              const next = !incognito;
              setIncognito(next);
              if (next) {
                setActiveConversationId(undefined);
                setMessages([]);
              }
            }}
            accessibilityRole="button"
            accessibilityLabel={incognito ? 'Disable private thread' : 'Enable private thread'}
            style={[styles.privatePill, incognito && styles.privatePillActive]}
          >
            <EyeOff
              size={13}
              color={incognito ? darkTheme.colors.brand.lighter : darkTheme.colors.text.muted}
            />
            <Text style={[styles.privateText, incognito && styles.privateTextActive]}>Private</Text>
          </TouchableOpacity>

          {onSwitchToVoice ? (
            <TouchableOpacity
              onPress={() => {
                abortRef.current?.();
                onSwitchToVoice(incognito ? undefined : activeConversationId);
              }}
              accessibilityRole="button"
              accessibilityLabel="Switch to voice mode"
              style={styles.iconBtn}
            >
              <Mic size={17} color={darkTheme.colors.brand.primary} />
            </TouchableOpacity>
          ) : null}

          <TouchableOpacity
            onPress={() => {
              abortRef.current?.();
              onClose();
            }}
            accessibilityRole="button"
            accessibilityLabel="Close Aven"
            style={styles.iconBtn}
          >
            <X size={18} color={darkTheme.colors.text.secondary} />
          </TouchableOpacity>
        </View>
      </View>

      {/* Message List */}
      {historyLoading ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator color={darkTheme.colors.brand.primary} />
        </View>
      ) : (
        <FlatList
          ref={flatListRef}
          data={displayMessages}
          inverted={displayMessages.length > 0}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <Sparkles size={28} color={darkTheme.colors.brand.primary} style={{ marginBottom: 12 }} />
              <Text style={styles.emptyTitle}>Ask Aven anything.</Text>
              <Text style={styles.emptySub}>
                Plan your day, inspect goal pressure, log workouts, or trigger connected actions.
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const isUser = item.role === 'user';
            const hasContent = Boolean(item.content && item.content.trim().length > 0);
            const isCopied = copiedId === item.id;
            return (
              <View style={[styles.msgWrap, isUser ? styles.msgUser : styles.msgAssistant]}>
                {isUser ? (
                  <View style={styles.userBubble}>
                    <Text style={styles.userText}>{item.content}</Text>
                  </View>
                ) : (
                  <View style={styles.assistantEditorial}>
                    {item.toolActivities?.map((act) => (
                      <View key={act.id} style={styles.toolStrip}>
                        {act.state === 'started' && !hasContent ? (
                          <View style={styles.thinkingDot} />
                        ) : (
                          <Check size={12} color="#6B8E7B" />
                        )}
                        <Text style={styles.toolStripText}>{act.humanMessage}</Text>
                      </View>
                    ))}
                    {hasContent ? (
                      <MobileMarkdown content={item.content} />
                    ) : (
                      <View style={styles.thinkingRow}>
                        <View style={styles.thinkingRing}>
                          <View style={styles.thinkingDot} />
                        </View>
                        <Text style={styles.thinkingText}>Thinking through your request…</Text>
                      </View>
                    )}
                    {item.confirmation ? (
                      <View style={styles.confirmCard}>
                        <Text style={styles.confirmTitle}>{item.confirmation.title}</Text>
                        <Text style={styles.confirmBody}>{item.confirmation.message}</Text>
                        <View style={styles.confirmActions}>
                          <TouchableOpacity
                            onPress={() => handleConfirmDecision(item.confirmation!, true)}
                            style={styles.confirmBtnPrimary}
                          >
                            <Check size={14} color={darkTheme.colors.background.base} />
                            <Text style={styles.confirmBtnPrimaryText}>
                              {item.confirmation.confirmLabel || 'Confirm'}
                            </Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            onPress={() => handleConfirmDecision(item.confirmation!, false)}
                            style={styles.confirmBtnGhost}
                          >
                            <Text style={styles.confirmBtnGhostText}>
                              {item.confirmation.cancelLabel || 'Dismiss'}
                            </Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    ) : null}
                    {item.missingConnection ? (
                      <TouchableOpacity
                        onPress={() => {
                          onClose();
                          try {
                            router.push('/(stack)/settings/connections' as any);
                          } catch {
                            // Standalone AvenActivity without router container
                          }
                        }}
                        style={styles.connectCard}
                      >
                        <Text style={styles.connectTitle}>
                          Connect {item.missingConnection.providerDisplayName}
                        </Text>
                        <Text style={styles.connectSub}>{item.missingConnection.message}</Text>
                      </TouchableOpacity>
                    ) : null}
                    {hasContent && !sending ? (
                      <TouchableOpacity
                        onPress={() => {
                          void Clipboard.setStringAsync(item.content).catch(() => {});
                          setCopiedId(item.id);
                          setTimeout(() => {
                            setCopiedId((cur) => (cur === item.id ? null : cur));
                          }, 1600);
                        }}
                        accessibilityRole="button"
                        accessibilityLabel="Copy response"
                        style={styles.copyBtn}
                      >
                        {isCopied ? (
                          <Check size={12} color="#6B8E7B" />
                        ) : (
                          <Copy size={12} color="#85827A" />
                        )}
                        <Text style={[styles.copyText, isCopied && { color: '#6B8E7B' }]}>
                          {isCopied ? 'Copied' : 'Copy'}
                        </Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                )}
              </View>
            );
          }}
        />
      )}

      {/* Composer */}
      <View style={[styles.composerRow, { paddingBottom: Math.max(insets.bottom, 12) }]}>
        <TextInput
          value={input}
          onChangeText={setInput}
          placeholder="Message Aven..."
          placeholderTextColor={darkTheme.colors.text.muted}
          autoFocus={autoFocus}
          multiline
          maxLength={2000}
          style={styles.input}
        />
        <TouchableOpacity
          onPress={() => handleSend()}
          disabled={sending || !input.trim()}
          accessibilityRole="button"
          accessibilityLabel="Send message"
          style={[styles.sendBtn, (!input.trim() || sending) && styles.sendBtnDisabled]}
        >
          <ArrowUp size={18} color={darkTheme.colors.background.base} />
        </TouchableOpacity>
      </View>

      {/* History Drawer */}
      <Modal visible={drawerOpen} transparent animationType="fade" onRequestClose={() => setDrawerOpen(false)}>
        <View style={styles.drawerBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setDrawerOpen(false)} />
          <View style={[styles.drawerSheet, { paddingTop: insets.top + 16 }]}>
            <View style={styles.drawerHeader}>
              <Text style={styles.drawerTitle}>Conversations</Text>
              <TouchableOpacity
                onPress={() => {
                  setDrawerOpen(false);
                  setIncognito(false);
                  setActiveConversationId(undefined);
                  setActiveTitle('New Thread');
                  setMessages([]);
                }}
                style={styles.newChatBtn}
              >
                <Plus size={16} color={darkTheme.colors.background.base} />
                <Text style={styles.newChatText}>New</Text>
              </TouchableOpacity>
            </View>
            <FlatList
              data={conversations}
              keyExtractor={(c) => c.conversationId}
              renderItem={({ item }) => (
                <View style={styles.threadRow}>
                  <TouchableOpacity
                    style={{ flex: 1 }}
                    onPress={() => {
                      setDrawerOpen(false);
                      setIncognito(false);
                      setActiveConversationId(item.conversationId);
                      setActiveTitle(item.title || 'Aven');
                      void loadConversation(item.conversationId);
                    }}
                  >
                    <Text
                      style={[
                        styles.threadTitle,
                        item.conversationId === activeConversationId && {
                          color: darkTheme.colors.brand.lighter,
                        },
                      ]}
                      numberOfLines={1}
                    >
                      {item.title || 'Untitled conversation'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => handleDeleteConversation(item.conversationId)}
                    accessibilityLabel={`Delete ${item.title}`}
                  >
                    <Trash2 size={15} color={darkTheme.colors.text.muted} />
                  </TouchableOpacity>
                </View>
              )}
            />
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: darkTheme.colors.background.base,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: palette.neutral[600],
  },
  headerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginRight: 8,
  },
  headerTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 16,
    fontWeight: '700',
    flex: 1,
  },
  avenBadge: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(217, 139, 43, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[600],
    alignItems: 'center',
    justifyContent: 'center',
  },
  privatePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: palette.neutral[600],
    backgroundColor: darkTheme.colors.background.card,
  },
  privatePillActive: {
    borderColor: darkTheme.colors.brand.primary,
    backgroundColor: 'rgba(217, 139, 43, 0.14)',
  },
  privateText: {
    color: darkTheme.colors.text.muted,
    fontSize: 11,
    fontWeight: '600',
  },
  privateTextActive: {
    color: darkTheme.colors.brand.lighter,
  },
  loadingWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listContent: {
    padding: 16,
    flexGrow: 1,
  },
  emptyWrap: {
    flex: 1,
    paddingTop: 72,
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  emptyTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 8,
  },
  emptySub: {
    color: darkTheme.colors.text.muted,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 20,
  },
  msgWrap: {
    marginBottom: 20,
  },
  msgUser: {
    alignItems: 'flex-end',
  },
  msgAssistant: {
    alignItems: 'flex-start',
  },
  userBubble: {
    maxWidth: '82%',
    backgroundColor: '#1C1C20',
    borderWidth: 1,
    borderColor: '#27282F',
    borderRadius: 20,
    paddingHorizontal: 15,
    paddingVertical: 10,
  },
  userText: {
    color: '#F7F5F0',
    fontSize: 15,
    lineHeight: 22,
  },
  assistantEditorial: {
    width: '100%',
    paddingVertical: 2,
  },
  thinkingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    alignSelf: 'flex-start',
    paddingVertical: 6,
  },
  thinkingRing: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: 'rgba(217, 139, 43, 0.4)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thinkingDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#D98B2B',
  },
  thinkingText: {
    color: '#B8B4AA',
    fontSize: 13,
  },
  toolStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
    alignSelf: 'flex-start',
  },
  toolStripText: {
    color: '#85827A',
    fontSize: 12,
  },
  copyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    alignSelf: 'flex-start',
    marginTop: 8,
    paddingVertical: 4,
    paddingHorizontal: 2,
  },
  copyText: {
    color: '#85827A',
    fontSize: 11.5,
    fontWeight: '500',
  },
  confirmCard: {
    marginTop: 12,
    backgroundColor: darkTheme.colors.background.elevated,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(217, 139, 43, 0.35)',
    padding: 12,
  },
  confirmTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 14,
    fontWeight: '700',
  },
  confirmBody: {
    color: darkTheme.colors.text.secondary,
    fontSize: 12,
    marginTop: 4,
    lineHeight: 18,
  },
  confirmActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  confirmBtnPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: darkTheme.colors.brand.primary,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
  },
  confirmBtnPrimaryText: {
    color: darkTheme.colors.background.base,
    fontSize: 12,
    fontWeight: '700',
  },
  confirmBtnGhost: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: palette.neutral[600],
  },
  confirmBtnGhostText: {
    color: darkTheme.colors.text.secondary,
    fontSize: 12,
    fontWeight: '600',
  },
  connectCard: {
    marginTop: 10,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: darkTheme.colors.brand.primary,
    backgroundColor: 'rgba(217, 139, 43, 0.1)',
  },
  connectTitle: {
    color: darkTheme.colors.brand.lighter,
    fontSize: 13,
    fontWeight: '700',
  },
  connectSub: {
    color: darkTheme.colors.text.secondary,
    fontSize: 12,
    marginTop: 3,
  },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 10,
    paddingHorizontal: 14,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: palette.neutral[600],
    backgroundColor: darkTheme.colors.background.base,
  },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    backgroundColor: darkTheme.colors.background.card,
    borderWidth: 1,
    borderColor: palette.neutral[600],
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 11,
    color: darkTheme.colors.text.primary,
    fontSize: 14,
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: darkTheme.colors.brand.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDisabled: {
    opacity: 0.45,
  },
  drawerBackdrop: {
    flex: 1,
    backgroundColor: palette.overlay.modal,
    flexDirection: 'row',
  },
  drawerSheet: {
    width: '78%',
    backgroundColor: darkTheme.colors.background.card,
    borderRightWidth: 1,
    borderRightColor: palette.neutral[600],
    paddingHorizontal: 16,
    paddingBottom: 24,
  },
  drawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  drawerTitle: {
    color: darkTheme.colors.text.primary,
    fontSize: 18,
    fontWeight: '700',
  },
  newChatBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: darkTheme.colors.brand.primary,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 12,
  },
  newChatText: {
    color: darkTheme.colors.background.base,
    fontSize: 12,
    fontWeight: '700',
  },
  threadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: palette.neutral[600],
  },
  threadTitle: {
    color: darkTheme.colors.text.secondary,
    fontSize: 14,
    fontWeight: '500',
  },
});
