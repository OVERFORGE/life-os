import { API_URL } from '../utils/api';
import { getSecureToken } from '../utils/secureSession';
import { getDeviceTimezone } from '../utils/timezone';
import { createStreamingThinkFilter } from '../utils/thinkFilter';
import { extractCompleteSseFrames } from './InteractionEventTransport';

export interface AvenToolActivity {
  id: string;
  providerId: string;
  providerDisplayName: string;
  capabilityURN: string;
  iconName: string;
  humanMessage: string;
  state: 'started' | 'completed' | 'failed';
  error?: string;
  details?: unknown;
}

export interface AvenConfirmation {
  actionId: string;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
}

export interface AvenMissingConnection {
  providerId: string;
  providerDisplayName: string;
  iconName: string;
  message: string;
  connectUrl: string;
}

export interface VoiceTurnContext {
  wasInterrupted?: boolean;
  spokenPrefix?: string;
  unspokenRemainder?: string;
  sessionState?: 'active' | 'interrupted' | 'holding';
}

export interface StreamConversationParams {
  message: string;
  conversationId?: string;
  model?: string;
  mode?: string;
  incognito?: boolean;
  interactionChannel?: 'text' | 'voice';
  voiceTurnContext?: VoiceTurnContext;
  surfaceContext?: Record<string, unknown>;
  onDelta?: (delta: string, fullVisibleText: string) => void;
  onConversationId?: (conversationId: string) => void;
  onToolActivity?: (activity: AvenToolActivity) => void;
  onConfirmation?: (confirmation: AvenConfirmation) => void;
  onMissingConnection?: (missing: AvenMissingConnection) => void;
}

export interface StreamConversationResult {
  conversationId?: string;
  content: string;
  toolActivities: AvenToolActivity[];
  confirmation: AvenConfirmation | null;
  missingConnection: AvenMissingConnection | null;
}

export interface ActiveAvenRequest {
  promise: Promise<StreamConversationResult>;
  abort: () => void;
}

export function streamAvenConversation(params: StreamConversationParams): ActiveAvenRequest {
  let xhr: XMLHttpRequest | null = null;
  let aborted = false;

  const promise = new Promise<StreamConversationResult>(async (resolve, reject) => {
    try {
      const token = await getSecureToken();
      if (aborted) {
        reject(new Error('Request aborted'));
        return;
      }

      const timezone = getDeviceTimezone();
      const thinkFilter = createStreamingThinkFilter();
      const toolActivities: AvenToolActivity[] = [];
      let fullVisibleText = '';
      let conversationId: string | undefined = params.conversationId;
      let confirmation: AvenConfirmation | null = null;
      let missingConnection: AvenMissingConnection | null = null;

      let lastProcessedIndex = 0;
      let sseBuffer = '';
      let settled = false;

      const handleEvent = (ev: any) => {
        if (!ev || typeof ev !== 'object') return;
        if (typeof ev.conversationId === 'string' && ev.conversationId) {
          const nextCid = ev.conversationId;
          conversationId = nextCid;
          params.onConversationId?.(nextCid);
        }

        if (ev.type === 'assistant_delta' && typeof ev.text === 'string') {
          const cleanDelta = thinkFilter.push(ev.text);
          if (cleanDelta) {
            fullVisibleText += cleanDelta;
            params.onDelta?.(cleanDelta, fullVisibleText);
          }
        } else if (ev.type === 'tool_activity') {
          const record: AvenToolActivity = {
            id: `${ev.providerId}_${ev.capabilityURN}`,
            providerId: String(ev.providerId || ''),
            providerDisplayName: String(ev.providerDisplayName || ''),
            capabilityURN: String(ev.capabilityURN || ''),
            iconName: String(ev.iconName || 'zap'),
            humanMessage: String(ev.humanMessage || ''),
            state: ev.state || 'started',
            error: ev.error,
            details: ev.details,
          };
          const idx = toolActivities.findIndex((t) => t.id === record.id);
          if (idx >= 0) {
            toolActivities[idx] = record;
          } else {
            toolActivities.push(record);
          }
          params.onToolActivity?.(record);
        } else if (ev.type === 'confirmation' || ev.type === 'confirmation_required') {
          confirmation = ev as AvenConfirmation;
          params.onConfirmation?.(confirmation);
        } else if (ev.type === 'missing_connection') {
          missingConnection = ev as AvenMissingConnection;
          params.onMissingConnection?.(missingConnection);
        } else if (ev.type === 'error' && ev.message) {
          throw new Error(String(ev.message));
        }
      };

      const processIncremental = (responseText: string) => {
        if (!responseText || responseText.length <= lastProcessedIndex) return;
        const chunk = responseText.slice(lastProcessedIndex);
        lastProcessedIndex = responseText.length;

        const { frames, remainder } = extractCompleteSseFrames(sseBuffer + chunk);
        sseBuffer = remainder;

        for (const frame of frames) {
          if (!frame.rawData) continue;
          try {
            const parsed = JSON.parse(frame.rawData);
            handleEvent(parsed);
          } catch {
            // Skip malformed partial JSON frames
          }
        }
      };

      xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_URL}/conversation`, true);
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.setRequestHeader('Accept', 'text/event-stream, application/json');
      xhr.setRequestHeader('x-timezone', timezone);
      if (token) {
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      }

      xhr.onreadystatechange = () => {
        if (!xhr || settled) return;

        if (xhr.readyState === 3 || xhr.readyState === 4) {
          if (xhr.status >= 200 && xhr.status < 300) {
            const rawText = xhr.responseText || '';
            if (rawText.includes('data:')) {
              try {
                processIncremental(rawText);
              } catch (streamErr) {
                settled = true;
                reject(streamErr instanceof Error ? streamErr : new Error('Stream processing error'));
                return;
              }
            }
          }
        }

        if (xhr.readyState === 4) {
          settled = true;
          if (aborted) {
            reject(new Error('Request aborted'));
            return;
          }

          if (xhr.status === 401) {
            reject(new Error('Session expired. Please sign in again.'));
            return;
          }

          if (xhr.status < 200 || xhr.status >= 300) {
            reject(new Error(`Conversation failed (HTTP ${xhr.status})`));
            return;
          }

          const rawText = xhr.responseText || '';
          if (rawText.includes('data:')) {
            // Flush any trailing line not terminated with double newline
            if (sseBuffer.trim().startsWith('data:')) {
              try {
                const { frames } = extractCompleteSseFrames(`${sseBuffer}\n\n`);
                for (const frame of frames) {
                  if (frame.rawData) handleEvent(JSON.parse(frame.rawData));
                }
              } catch {
                // Ignore trailing partial
              }
            }
            const flushed = thinkFilter.flush();
            if (flushed) {
              fullVisibleText += flushed;
              params.onDelta?.(flushed, fullVisibleText);
            }
          } else if (rawText.trim()) {
            try {
              const json = JSON.parse(rawText);
              if (typeof json.conversationId === 'string' && json.conversationId) {
                const nextCid = json.conversationId;
                conversationId = nextCid;
                params.onConversationId?.(nextCid);
              }
              const rawReply = String(json.message?.content || json.response || '');
              const visible = thinkFilter.push(rawReply) + thinkFilter.flush();
              if (visible) {
                fullVisibleText = visible;
                params.onDelta?.(visible, fullVisibleText);
              }
              if (Array.isArray(json.toolActivities)) {
                for (const act of json.toolActivities) {
                  toolActivities.push(act);
                  params.onToolActivity?.(act);
                }
              }
              if (json.confirmation) {
                confirmation = json.confirmation;
                params.onConfirmation?.(confirmation!);
              }
              if (json.missingConnection) {
                missingConnection = json.missingConnection;
                params.onMissingConnection?.(missingConnection!);
              }
            } catch {
              const visible = thinkFilter.push(rawText) + thinkFilter.flush();
              if (visible) {
                fullVisibleText = visible;
                params.onDelta?.(visible, fullVisibleText);
              }
            }
          }

          resolve({
            conversationId,
            content: fullVisibleText.trim() || 'Done.',
            toolActivities,
            confirmation,
            missingConnection,
          });
        }
      };

      xhr.onerror = () => {
        if (settled) return;
        settled = true;
        reject(new Error('Network error reaching Aven'));
      };

      xhr.send(
        JSON.stringify({
          message: params.message,
          conversationId: params.conversationId || undefined,
          model: params.model || 'openai/gpt-oss-120b',
          mode: params.mode || 'general',
          incognito: Boolean(params.incognito),
          interactionChannel: params.interactionChannel,
          voiceTurnContext: params.voiceTurnContext,
          surfaceContext: params.surfaceContext,
          streamFormat: 'events',
          clientPlatform: 'mobile',
          timezone,
        })
      );
    } catch (err) {
      reject(err instanceof Error ? err : new Error('Failed to start Aven stream'));
    }
  });

  return {
    promise,
    abort: () => {
      aborted = true;
      if (xhr) {
        try {
          xhr.abort();
        } catch {
          // Ignore abort errors
        }
      }
    },
  };
}
