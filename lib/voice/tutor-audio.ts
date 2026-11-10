import { BrowserAudioInterface, type AsyncAudioInterface } from "sarvam-conv-ai-sdk/browser";
import { BufferedPlayback, type PlaybackPhase } from "./buffered-playback";

/** Prepare devices before opening the session; protect the introductory greeting. */
export class TutorAudio implements AsyncAudioInterface {
  private capture = new BrowserAudioInterface(16000);
  private playback: BufferedPlayback;
  private stopped = false;
  private muted = false;
  private greeting = true;
  private receivedGreeting = false;
  private greetingComplete = false;
  private greetingInterrupted = false;
  private greetingTimer: ReturnType<typeof setTimeout> | undefined;
  private inputCallback: Parameters<AsyncAudioInterface["start"]>[0] | undefined;
  private preparation: Promise<void> | undefined;
  private captureCleanup: Promise<void> = Promise.resolve();

  constructor(onPhase: (phase: PlaybackPhase) => void, private onError: (error: Error) => void, private onGreetingDone: () => void = () => {}) {
    this.playback = new BufferedPlayback(onPhase, onError, () => {
      // Release on the first reply's actual end, even if a server nudge is queued.
      if (this.greetingComplete && !this.stopped) this.releaseGreeting();
    });
  }

  prepare() {
    if (!this.preparation) this.preparation = this.prepareDevices();
    return this.preparation;
  }

  private async prepareDevices() {
    try {
      // Resume output from the click before microphone/network permission awaits.
      await this.playback.prepare();
      if (this.stopped) return;
      await this.capture.start(async (audio, frames) => {
        if (this.stopped || !this.inputCallback) return;
        if (this.greeting) {
          // Startup transients/speaker echo cannot cancel the opening greeting.
          await this.inputCallback(new Uint8Array(audio.length), frames);
        } else {
          if (!this.muted) this.playback.noteInput(audio);
          await this.inputCallback(audio, frames);
        }
      });
      if (!this.stopped) await this.playback.warmUp();
    } finally {
      if (this.stopped) await this.stopCapture();
    }
  }

  setMuted(muted: boolean) { this.muted = muted; }
  get isIntroducing() { return this.greeting; }

  async start(inputCallback: Parameters<AsyncAudioInterface["start"]>[0]) {
    await this.prepare();
    if (this.stopped) return;
    this.inputCallback = inputCallback;
    // Agents configured to wait for the student may have no greeting at all.
    if (!this.receivedGreeting) this.greetingTimer = setTimeout(() => {
      if (!this.receivedGreeting && !this.stopped) this.releaseGreeting();
    }, 8000);
  }

  async output(audio: Uint8Array, sampleRate?: number) {
    if (this.stopped || this.greetingInterrupted) return;
    if (audio.length && this.greeting) {
      this.receivedGreeting = true;
      clearTimeout(this.greetingTimer);
    }
    this.playback.output(audio, sampleRate);
  }

  complete() {
    if (this.stopped || this.greetingInterrupted) return;
    if (this.greeting && this.receivedGreeting) this.greetingComplete = true;
    this.playback.complete();
  }

  interrupt() {
    if (this.greeting && !this.greetingInterrupted && !this.stopped) {
      this.greetingInterrupted = true;
      this.greetingComplete = false;
      this.playback.interrupt();
      this.onError(new Error("The introduction was interrupted before it finished. Please start the lesson again."));
      return;
    }
    this.playback.interrupt();
  }

  // Explicit user Stop must not be reported as an interrupted server greeting.
  cancel() { this.greetingComplete = false; this.playback.interrupt(); }

  async stop() {
    this.stopped = true;
    this.inputCallback = undefined;
    clearTimeout(this.greetingTimer);
    await Promise.all([this.stopCapture(), this.playback.stop()]);
  }

  private releaseGreeting() {
    if (!this.greeting) return;
    this.greeting = false;
    clearTimeout(this.greetingTimer);
    this.onGreetingDone();
  }

  private stopCapture() {
    this.captureCleanup = this.captureCleanup.catch(() => undefined).then(() => this.capture.stop());
    return this.captureCleanup;
  }
}
