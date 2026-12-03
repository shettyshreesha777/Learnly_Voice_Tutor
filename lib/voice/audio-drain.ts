// Tracks audio delivered through the SDK callback, not text length. The native
// SDK still owns playback. This estimates scheduled duration; it is not a speaker
// recording and cannot recover audio that never arrived from the server.
export class AudioDrain {
  private until = 0;
  private lastPacket = 0;
  private complete = true;
  constructor(private now = () => performance.now()) {}
  packet(base64: string | undefined, status: string, sampleRate = 16000) {
    const now = this.now();
    this.lastPacket = now;
    if (base64) {
      const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
      const bytes = Math.max(0, Math.floor(base64.length * 3 / 4) - padding);
      this.until = Math.max(now, this.until) + bytes / 2 / sampleRate * 1000;
      this.complete = false;
    }
    if (status === "completed") this.complete = true;
    if (status === "failed") this.complete = false;
  }
  interrupt() { this.until = 0; this.complete = true; this.lastPacket = this.now(); }
  ready() {
    const now = this.now();
    return now >= this.until + 300 && now - this.lastPacket >= (this.complete ? 1000 : 5000);
  }
  async finish(signal: AbortSignal): Promise<"complete" | "incomplete" | "cancelled"> {
    const deadline = this.now() + 120000;
    while (!signal.aborted && !this.ready() && this.now() < deadline) {
      await new Promise<void>(resolve => {
        const done = () => { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); };
        const timer = setTimeout(done, 100);
        signal.addEventListener("abort", done, { once: true });
      });
    }
    if (signal.aborted) return "cancelled";
    return this.ready() && this.complete ? "complete" : "incomplete";
  }
}