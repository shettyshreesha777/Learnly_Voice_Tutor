export type PlaybackPhase = "idle" | "buffering" | "speaking";

export const VOICE_TIMING = {
  deviceWarmupMs: 1500,
  prebufferMs: 1200,
  quietBeforeReplyMs: 1800,
  schedulingLeadMs: 250,
  incompleteReplyTimeoutMs: 15000,
  maxBufferedSeconds: 120,
} as const;

/** Collect complete replies, then play each as one continuous PCM buffer. */
export class BufferedPlayback {
  private context: AudioContext | null = null;
  private keepAlive: AudioBufferSourceNode | null = null;
  private pending: AudioBuffer[] = [];
  private ready: { buffer: AudioBuffer; availableAt: number }[] = [];
  private source: AudioBufferSourceNode | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private speakingTimer: ReturnType<typeof setTimeout> | undefined;
  private incompleteTimer: ReturnType<typeof setTimeout> | undefined;
  private warmupTimer: ReturnType<typeof setTimeout> | undefined;
  private resolveWarmup: (() => void) | undefined;
  private lastSpeechAt = -Infinity;
  private bufferedSeconds = 0;
  private generation = 0;
  private trailingByte: number | undefined;
  private phase: PlaybackPhase = "idle";

  constructor(
    private onPhase: (phase: PlaybackPhase) => void,
    private onError: (error: Error) => void,
    private onResponseEnded: () => void = () => {},
  ) {}

  /** Unlock from the Start click and keep an actual silent output graph running. */
  async prepare() {
    if (!this.context) this.context = new AudioContext({ latencyHint: "playback" });
    const context = this.context;
    await context.resume();
    if (context !== this.context) return;
    if (context.state !== "running") throw new Error("Audio playback is blocked. Tap Start again to enable sound.");
    if (!this.keepAlive) {
      const silence = context.createBufferSource();
      silence.buffer = context.createBuffer(1, 1600, 16000);
      silence.loop = true;
      silence.connect(context.destination);
      silence.start();
      this.keepAlive = silence;
    }
  }

  /** Run after microphone acquisition, which can change the OS audio route. */
  async warmUp() {
    await this.prepare();
    if (!this.context) return;
    await new Promise<void>(resolve => {
      this.resolveWarmup = resolve;
      this.warmupTimer = setTimeout(() => {
        this.resolveWarmup = undefined;
        resolve();
      }, VOICE_TIMING.deviceWarmupMs);
    });
    if (this.context && this.context.state !== "running") {
      throw new Error("The audio device paused during setup. Please start the lesson again.");
    }
  }

  noteInput(audio: Uint8Array) {
    const view = new DataView(audio.buffer, audio.byteOffset, audio.byteLength);
    let energy = 0;
    const count = Math.floor(audio.length / 2);
    for (let i = 0; i < count; i++) energy += (view.getInt16(i * 2, true) / 32768) ** 2;
    if (count && Math.sqrt(energy / count) >= 0.012) {
      this.lastSpeechAt = Date.now();
      this.arm();
    }
  }

  output(audio: Uint8Array, sampleRate = 16000) {
    const context = this.context;
    if (!context || context.state === "closed" || !audio.length) return;
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
      this.fail(new Error("Invalid audio sample rate.")); return;
    }
    const bytes = new Uint8Array(audio.length + (this.trailingByte === undefined ? 0 : 1));
    if (this.trailingByte !== undefined) bytes[0] = this.trailingByte;
    bytes.set(audio, this.trailingByte === undefined ? 0 : 1);
    this.trailingByte = bytes.length % 2 ? bytes[bytes.length - 1] : undefined;
    const samples = Math.floor(bytes.length / 2);
    clearTimeout(this.incompleteTimer);
    this.incompleteTimer = setTimeout(() => this.fail(new Error("The tutor's audio response was incomplete. Please restart the lesson.")), VOICE_TIMING.incompleteReplyTimeoutMs);
    if (!samples) return;
    if (this.bufferedSeconds + samples / sampleRate > VOICE_TIMING.maxBufferedSeconds) {
      this.fail(new Error("The tutor's audio reply is too long to buffer safely. Please restart the lesson.")); return;
    }
    if (this.pending.length && this.pending[0].sampleRate !== sampleRate) {
      this.fail(new Error("The audio sample rate changed within a reply. Please restart the lesson.")); return;
    }
    const buffer = context.createBuffer(1, samples, sampleRate);
    const channel = buffer.getChannelData(0);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < samples; i++) channel[i] = view.getInt16(i * 2, true) / 32768;
    this.bufferedSeconds += buffer.duration;
    this.pending.push(buffer);
    if (!this.source) this.setPhase("buffering");
  }

  /** Called for the SDK's COMPLETED audio message, after its last PCM chunk. */
  complete() {
    clearTimeout(this.incompleteTimer);
    if (this.trailingByte !== undefined) {
      this.fail(new Error("The tutor sent an incomplete audio sample. Please restart the lesson.")); return;
    }
    if (!this.context || !this.pending.length) return;
    const parts = this.pending.splice(0);
    const length = parts.reduce((sum, part) => sum + part.length, 0);
    const buffer = this.context.createBuffer(1, length, parts[0].sampleRate);
    const channel = buffer.getChannelData(0);
    let offset = 0;
    for (const part of parts) { channel.set(part.getChannelData(0), offset); offset += part.length; }
    this.ready.push({ buffer, availableAt: Date.now() + VOICE_TIMING.prebufferMs });
    this.arm();
  }

  private arm() {
    clearTimeout(this.timer);
    if (this.source || !this.ready.length) return;
    const readyAt = Math.max(this.ready[0].availableAt, this.lastSpeechAt + VOICE_TIMING.quietBeforeReplyMs);
    const generation = this.generation;
    this.timer = setTimeout(() => void this.flush(generation), Math.max(0, readyAt - Date.now()));
  }

  private async flush(generation: number) {
    const context = this.context;
    if (!context) return;
    try {
      if (context.state !== "running") await context.resume();
      if (generation !== this.generation || !this.ready.length || this.source) return;
      if (context.state !== "running") throw new Error("Audio is suspended. Restart the lesson to enable sound.");
      if (this.lastSpeechAt + VOICE_TIMING.quietBeforeReplyMs > Date.now()) { this.arm(); return; }
      const { buffer } = this.ready.shift()!;
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      this.source = source;
      source.onended = () => {
        if (this.source !== source) return;
        this.source = null;
        source.disconnect();
        this.bufferedSeconds = Math.max(0, this.bufferedSeconds - buffer.duration);
        this.onResponseEnded();
        if (this.ready.length || this.pending.length) {
          this.setPhase("buffering"); this.arm();
        } else this.setPhase("idle");
      };
      // A single buffer includes the first through the last sample of the reply.
      source.start(context.currentTime + VOICE_TIMING.schedulingLeadMs / 1000);
      this.speakingTimer = setTimeout(() => {
        if (generation === this.generation && this.source === source) this.setPhase("speaking");
      }, VOICE_TIMING.schedulingLeadMs);
    } catch (cause) {
      if (generation === this.generation) this.fail(cause instanceof Error ? cause : new Error("Audio playback failed."));
    }
  }

  interrupt() {
    this.generation++;
    clearTimeout(this.timer);
    clearTimeout(this.speakingTimer);
    clearTimeout(this.incompleteTimer);
    this.pending = []; this.ready = [];
    if (this.source) {
      this.source.onended = null;
      try { this.source.stop(); } catch { /* Already stopped. */ }
      this.source.disconnect(); this.source = null;
    }
    this.trailingByte = undefined;
    this.bufferedSeconds = 0;
    this.setPhase("idle");
  }

  async stop() {
    this.interrupt();
    clearTimeout(this.warmupTimer);
    this.resolveWarmup?.(); this.resolveWarmup = undefined;
    this.lastSpeechAt = -Infinity;
    if (this.keepAlive) {
      try { this.keepAlive.stop(); } catch { /* Already stopped. */ }
      this.keepAlive.disconnect(); this.keepAlive = null;
    }
    const context = this.context; this.context = null;
    if (context && context.state !== "closed") await context.close();
  }

  private setPhase(phase: PlaybackPhase) {
    if (phase !== this.phase) { this.phase = phase; this.onPhase(phase); }
  }
  private fail(error: Error) { this.interrupt(); this.onError(error); }
}
