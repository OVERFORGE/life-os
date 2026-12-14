/**
 * LifeOS Mobile Realtime Event Transport (Phase 2 Hardened V2.2)
 *
 * Native-compatible Server-Sent Events (SSE) streaming transport for React Native.
 * Uses XMLHttpRequest incremental response parsing (readyState 3 / LOADING) with:
 * - Complete `\n\n` / `\r\n\r\n` frame buffering across partial TCP/XHR chunks
 * - Multi-line `data:` concatenation per WHATWG SSE specification
 * - 512 KB `responseText` buffer ceiling with automatic `Last-Event-ID` reconnect rotation
 * - SecureStore Bearer token injection via getSecureToken()
 */

import { API_URL } from '../utils/api';

export interface TransportOptions {
  endpoint?: string;
  heartbeatTimeoutMs?: number;
  reconnectIntervalMs?: number;
  maxResponseBufferBytes?: number;
}

const DEFAULT_MAX_RESPONSE_BYTES = 512 * 1024;

export interface ParsedSseFrame {
  eventType: string;
  eventId: number | null;
  rawData: string | null;
}

export function extractCompleteSseFrames(
  incomingBuffer: string
): { frames: ParsedSseFrame[]; remainder: string } {
  const normalized = incomingBuffer.replace(/\r\n/g, '\n');
  const boundaryIdx = normalized.lastIndexOf('\n\n');
  if (boundaryIdx === -1) {
    return { frames: [], remainder: normalized };
  }

  const completePart = normalized.slice(0, boundaryIdx);
  const remainder = normalized.slice(boundaryIdx + 2);
  const rawMessages = completePart.split(/\n{2,}/);
  const frames: ParsedSseFrame[] = [];

  for (const msg of rawMessages) {
    const trimmed = msg.trim();
    if (!trimmed) continue;

    const lines = msg.split('\n');
    let eventType = 'message';
    let eventId: number | null = null;
    const dataLines: string[] = [];

    for (const line of lines) {
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('event:')) {
        eventType = line.slice(6).trim() || 'message';
      } else if (line.startsWith('id:')) {
        const parsed = parseInt(line.slice(3).trim(), 10);
        if (!Number.isNaN(parsed)) {
          eventId = parsed;
        }
      } else if (line.startsWith('data:')) {
        // SSE spec: strip at most one leading space after "data:"
        const value = line.startsWith('data: ') ? line.slice(6) : line.slice(5);
        dataLines.push(value);
      }
    }

    const rawData = dataLines.length > 0 ? dataLines.join('\n') : null;
    if (eventId !== null || rawData !== null || eventType !== 'message') {
      frames.push({
        eventType,
        eventId,
        rawData,
      });
    }
  }

  return { frames, remainder };
}

export class InteractionEventTransport {
  private xhr: XMLHttpRequest | null = null;
  private onProjectionCallback: ((projection: any) => void) | null = null;
  private onStatusCallback: ((status: 'CONNECTED' | 'RECONNECTING' | 'DISCONNECTED') => void) | null = null;
  private onInvalidationCallback: ((tags: string[]) => void) | null = null;
  private onResyncRequiredCallback: (() => void) | null = null;
  private lastProcessedIndex = 0;
  private sseBuffer = '';
  private isExplicitlyClosed = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private endpoint: string;
  private maxResponseBufferBytes: number;
  private lastAcknowledgedSeq = 0;

  constructor(options: TransportOptions = {}) {
    this.endpoint = options.endpoint || '/surface/events';
    this.maxResponseBufferBytes = options.maxResponseBufferBytes || DEFAULT_MAX_RESPONSE_BYTES;
  }

  public onProjection(cb: (projection: any) => void): this {
    this.onProjectionCallback = cb;
    return this;
  }

  public onStatus(cb: (status: 'CONNECTED' | 'RECONNECTING' | 'DISCONNECTED') => void): this {
    this.onStatusCallback = cb;
    return this;
  }

  public onInvalidation(cb: (tags: string[]) => void): this {
    this.onInvalidationCallback = cb;
    return this;
  }

  public onResyncRequired(cb: () => void): this {
    this.onResyncRequiredCallback = cb;
    return this;
  }

  public async connect(): Promise<void> {
    this.isExplicitlyClosed = false;
    this.cleanup();

    try {
      const url = `${API_URL}${this.endpoint}`;
      this.xhr = new XMLHttpRequest();
      this.lastProcessedIndex = 0;
      this.sseBuffer = '';

      this.xhr.open('GET', url, true);
      this.xhr.setRequestHeader('Accept', 'text/event-stream');
      this.xhr.setRequestHeader('Cache-Control', 'no-cache');
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { getDeviceTimezone } = require('../utils/timezone');
        this.xhr.setRequestHeader('x-timezone', getDeviceTimezone());
      } catch {
        // Fallback if timezone helper unavailable
      }

      const { getSecureToken } = await import('../utils/secureSession');
      const token = await getSecureToken();
      if (token) {
        this.xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      }

      if (this.lastAcknowledgedSeq > 0) {
        this.xhr.setRequestHeader('Last-Event-ID', String(this.lastAcknowledgedSeq));
      }

      this.xhr.onreadystatechange = () => {
        if (!this.xhr) return;

        if (this.xhr.readyState === 3 || this.xhr.readyState === 4) {
          if (this.xhr.status === 200) {
            this.reconnectAttempts = 0;
            this.onStatusCallback?.('CONNECTED');
            this.processResponseText(this.xhr.responseText);

            if (this.xhr && this.xhr.responseText.length >= this.maxResponseBufferBytes) {
              // Rotate connection before unbounded XHR responseText growth stalls JS memory
              this.cleanup();
              if (!this.isExplicitlyClosed) {
                void this.connect();
              }
              return;
            }
          } else if (this.xhr.status === 401 || this.xhr.status === 403) {
            this.onStatusCallback?.('DISCONNECTED');
            this.disconnect();
            return;
          }
        }

        if (this.xhr && this.xhr.readyState === 4) {
          if (!this.isExplicitlyClosed) {
            this.scheduleReconnect();
          }
        }
      };

      this.xhr.onerror = () => {
        if (!this.isExplicitlyClosed) {
          this.scheduleReconnect();
        }
      };

      this.xhr.send();
    } catch (err) {
      console.warn('[InteractionEventTransport] Connection error:', err);
      this.scheduleReconnect();
    }
  }

  private processResponseText(fullText: string): void {
    if (!fullText || fullText.length <= this.lastProcessedIndex) return;

    const newChunk = fullText.substring(this.lastProcessedIndex);
    this.lastProcessedIndex = fullText.length;

    const { frames, remainder } = extractCompleteSseFrames(this.sseBuffer + newChunk);
    this.sseBuffer = remainder;

    for (const frame of frames) {
      if (frame.eventId !== null && frame.eventId > this.lastAcknowledgedSeq) {
        this.lastAcknowledgedSeq = frame.eventId;
      }

      if (frame.eventType === 'system.resync_required') {
        this.onResyncRequiredCallback?.();
        continue;
      }

      if (frame.rawData) {
        try {
          const payload = JSON.parse(frame.rawData);
          if (payload?.type === 'INVALIDATE' && Array.isArray(payload.tags)) {
            this.onInvalidationCallback?.(payload.tags);
          } else if (payload?.projection) {
            this.onProjectionCallback?.(payload.projection);
          }
        } catch {
          // Ignore non-JSON SSE control frames
        }
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.isExplicitlyClosed) return;
    this.onStatusCallback?.('RECONNECTING');

    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    const delay = Math.min(1000 * Math.pow(1.5, this.reconnectAttempts), 30000);
    this.reconnectAttempts++;

    this.reconnectTimer = setTimeout(() => {
      void this.connect();
    }, delay);
  }

  private cleanup(): void {
    if (this.xhr) {
      try {
        this.xhr.abort();
      } catch {
        // Ignore abort errors
      }
      this.xhr = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.sseBuffer = '';
    this.lastProcessedIndex = 0;
  }

  public disconnect(): void {
    this.isExplicitlyClosed = true;
    this.cleanup();
    this.onStatusCallback?.('DISCONNECTED');
  }

  public getLastAcknowledgedSeq(): number {
    return this.lastAcknowledgedSeq;
  }
}
