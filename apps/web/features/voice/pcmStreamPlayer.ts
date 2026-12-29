/**
 * Persistent WebAudio streaming playback engine for LifeOS Desktop/Web voice.
 *
 * Keeps ONE AudioContext (24kHz) and a monotonic `nextPlayTime` cursor across
 * clauses so playback is gapless and barge-in stops all scheduled audio in <15ms.
 * Supports:
 * - True streaming raw 16-bit signed LE mono PCM (`audio/pcm`) with odd-byte carry-over
 * - Encoded audio buffers (MP3/WAV) decoded and scheduled onto the same timeline
 */
export class PcmStreamPlayer {
  private ctx: AudioContext | null = null;
  private nextPlayTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private generation = 0;
  private onDrainCallback: (() => void) | null = null;

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx || this.ctx.state === "closed") {
      try {
        this.ctx = new AudioCtx({ sampleRate: 24000 });
      } catch {
        this.ctx = new AudioCtx();
      }
      this.nextPlayTime = 0;
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public getGeneration(): number {
    return this.generation;
  }

  public get isPlaying(): boolean {
    return this.activeSources.size > 0;
  }

  public setOnDrain(cb: (() => void) | null): void {
    this.onDrainCallback = cb;
  }

  public stopImmediate(): void {
    this.generation++;
    for (const src of this.activeSources) {
      try {
        src.onended = null;
        src.stop(0);
        src.disconnect();
      } catch {}
    }
    this.activeSources.clear();
    this.nextPlayTime = 0;
  }

  private scheduleBuffer(ctx: AudioContext, audioBuffer: AudioBuffer, gen: number): void {
    if (gen !== this.generation) return;
    const src = ctx.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(ctx.destination);

    const startAt = Math.max(ctx.currentTime + 0.015, this.nextPlayTime);
    this.nextPlayTime = startAt + audioBuffer.duration;
    this.activeSources.add(src);

    src.onended = () => {
      this.activeSources.delete(src);
      if (gen === this.generation && this.activeSources.size === 0) {
        this.onDrainCallback?.();
      }
    };

    try {
      src.start(startAt);
    } catch {
      this.activeSources.delete(src);
    }
  }

  /**
   * Streams raw 24kHz 16-bit signed LE mono PCM directly from a Fetch Response body.
   * Handles arbitrary network chunk boundaries (odd byte carry-over) so audio never glitches.
   */
  public async playPcmStream(
    response: Response,
    sampleRate = 24000,
    gen?: number,
    onFirstAudio?: () => void
  ): Promise<boolean> {
    const myGen = gen ?? this.generation;
    const ctx = this.ensureContext();
    if (!ctx || !response.body) return false;

    const reader = response.body.getReader();
    let carry: number | null = null;
    let firstChunkSent = false;

    try {
      while (myGen === this.generation) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        let byteView: Uint8Array;
        if (carry !== null) {
          byteView = new Uint8Array(value.byteLength + 1);
          byteView[0] = carry;
          byteView.set(value, 1);
          carry = null;
        } else {
          byteView = value;
        }

        const evenLength = byteView.byteLength & ~1;
        if (byteView.byteLength !== evenLength) {
          carry = byteView[byteView.byteLength - 1];
        }
        if (evenLength < 2) continue;

        const sampleCount = evenLength / 2;
        const audioBuffer = ctx.createBuffer(1, sampleCount, sampleRate);
        const channel = audioBuffer.getChannelData(0);
        const view = new DataView(byteView.buffer, byteView.byteOffset, evenLength);
        for (let i = 0; i < sampleCount; i++) {
          channel[i] = view.getInt16(i * 2, true) / 32768;
        }

        if (!firstChunkSent) {
          firstChunkSent = true;
          onFirstAudio?.();
        }
        this.scheduleBuffer(ctx, audioBuffer, myGen);
      }
      return firstChunkSent;
    } catch {
      return firstChunkSent;
    } finally {
      try {
        reader.releaseLock();
      } catch {}
    }
  }

  /**
   * Decodes and schedules an encoded MP3/WAV ArrayBuffer onto the persistent timeline.
   */
  public async playEncodedBuffer(
    arrBuf: ArrayBuffer,
    gen?: number,
    onFirstAudio?: () => void
  ): Promise<boolean> {
    const myGen = gen ?? this.generation;
    const ctx = this.ensureContext();
    if (!ctx || myGen !== this.generation) return false;
    try {
      const decoded = await ctx.decodeAudioData(arrBuf.slice(0));
      if (myGen !== this.generation) return false;
      onFirstAudio?.();
      this.scheduleBuffer(ctx, decoded, myGen);
      return true;
    } catch {
      return false;
    }
  }

  public dispose(): void {
    this.stopImmediate();
    if (this.ctx && this.ctx.state !== "closed") {
      void this.ctx.close().catch(() => {});
    }
    this.ctx = null;
  }
}
