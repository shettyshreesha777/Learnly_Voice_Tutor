const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

function loadTs(file, dependencies = {}) {
  const compiled = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exported = {};
  new Function("exports", "require", compiled)(exported, name => {
    if (!(name in dependencies)) throw new Error(`Unexpected import: ${name}`);
    return dependencies[name];
  });
  return exported;
}
const playbackModule = loadTs("lib/voice/buffered-playback.ts");
const { BufferedPlayback, VOICE_TIMING } = playbackModule;

function setup(t) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 10000 });
  const contexts = [];
  class FakeContext {
    state = "running";
    destination = {};
    allSources = [];
    origin = Date.now();
    get sources() { return this.allSources.filter(source => !source.loop); }
    get currentTime() { return (Date.now() - this.origin) / 1000; }
    constructor() { contexts.push(this); }
    async resume() { this.state = "running"; }
    async close() { this.state = "closed"; }
    createBuffer(_, length, rate) {
      assert.ok(Number.isInteger(length) && length > 0);
      const samples = new Float32Array(length);
      return { length, sampleRate: rate, duration: length / rate, getChannelData: () => samples };
    }
    createBufferSource() {
      const source = {
        buffer: null, stopped: false, onended: null, loop: false,
        connect() {}, disconnect() {},
        start(at = 0) { this.at = at; },
        stop() { this.stopped = true; },
      };
      this.allSources.push(source);
      return source;
    }
  }
  const previous = global.AudioContext;
  global.AudioContext = FakeContext;
  t.after(() => { global.AudioContext = previous; });
  const phases = [], errors = [];
  const playback = new BufferedPlayback(p => phases.push(p), e => errors.push(e));
  return { playback, phases, errors, contexts, tick: ms => t.mock.timers.tick(ms) };
}

function pcm(samples, value = 4096) {
  const bytes = new Uint8Array(samples * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples; i++) view.setInt16(i * 2, value, true);
  return bytes;
}

// Resolve only promises, never real sleeps. Web Audio time is advanced explicitly.
async function settle() { for (let i = 0; i < 12; i++) await Promise.resolve(); }

function adapter(s) {
  let captureCount = 0, captureStops = 0, captureCallback, greetingDone = 0;
  class Capture {
    async start(callback) { captureCount++; captureCallback = callback; }
    async stop() { captureStops++; }
  }
  const { TutorAudio } = loadTs("lib/voice/tutor-audio.ts", {
    "sarvam-conv-ai-sdk/browser": { BrowserAudioInterface: Capture },
    "./buffered-playback": playbackModule,
  });
  const audio = new TutorAudio(p => s.phases.push(p), e => s.errors.push(e), () => { greetingDone++; });
  return { audio, input: bytes => captureCallback(bytes, bytes.length / 2), get captures() { return captureCount; }, get stops() { return captureStops; }, get greetingDone() { return greetingDone; } };
}

async function prepareAdapter(s, a) {
  const prepared = a.audio.prepare(); await settle();
  s.tick(VOICE_TIMING.deviceWarmupMs); await prepared;
}

test("keeps the first through last sample of a complete 60-packet greeting", async t => {
  const s = setup(t); await s.playback.prepare();
  for (let packet = 0; packet < 60; packet++) {
    s.playback.output(pcm(1600, packet + 1));
    s.tick(packet === 3 ? 1800 : 100); // Network stalls cannot start a partial reply.
  }
  assert.equal(s.contexts[0].sources.length, 0);
  s.playback.complete();
  s.tick(VOICE_TIMING.prebufferMs - 1); assert.equal(s.contexts[0].sources.length, 0);
  s.tick(1);
  const [source] = s.contexts[0].sources;
  const samples = source.buffer.getChannelData(0);
  assert.equal(samples.length, 96000);
  for (let i = 0; i < samples.length; i++) assert.equal(samples[i], (Math.floor(i / 1600) + 1) / 32768);
  assert.equal(source.at, s.contexts[0].currentTime + VOICE_TIMING.schedulingLeadMs / 1000);
  s.tick(VOICE_TIMING.schedulingLeadMs); assert.equal(s.phases.at(-1), "speaking");
  source.onended(); assert.equal(s.phases.at(-1), "idle");
  await s.playback.stop();
});

test("waits 1.8 seconds after speech and restarts the wait when the student continues", async t => {
  const s = setup(t); await s.playback.prepare();
  s.playback.noteInput(pcm(480));
  s.playback.output(pcm(1600)); s.playback.complete();
  s.tick(1000); s.playback.noteInput(pcm(480));
  s.tick(1799); assert.equal(s.contexts[0].sources.length, 0);
  s.playback.noteInput(pcm(480, 0));
  s.tick(1); assert.equal(s.contexts[0].sources.length, 1);
  await s.playback.stop();
});

test("short answers play on completion but an unfinished response is never partially played", async t => {
  const s = setup(t); await s.playback.prepare();
  s.playback.output(pcm(80)); s.tick(5000);
  assert.equal(s.contexts[0].sources.length, 0);
  s.playback.complete(); s.tick(VOICE_TIMING.prebufferMs);
  assert.equal(s.contexts[0].sources.length, 1);
  await s.playback.stop();
});

test("missing completion is surfaced rather than silently playing a truncated reply", async t => {
  const s = setup(t); await s.playback.prepare();
  s.playback.output(pcm(1600)); s.tick(VOICE_TIMING.incompleteReplyTimeoutMs);
  assert.equal(s.errors.length, 1); assert.equal(s.contexts[0].sources.length, 0);
  await s.playback.stop();
});

test("interrupt cancels pending and playing replies; a new complete reply starts from sample zero", async t => {
  const s = setup(t); await s.playback.prepare();
  s.playback.output(pcm(1600)); s.playback.complete(); s.playback.interrupt(); s.tick(2000);
  assert.equal(s.contexts[0].sources.length, 0);
  s.playback.output(pcm(1600)); s.playback.complete(); s.tick(VOICE_TIMING.prebufferMs);
  const old = s.contexts[0].sources[0]; s.playback.interrupt();
  assert.equal(old.stopped, true);
  s.playback.output(pcm(1600, 8192)); s.playback.complete(); s.tick(VOICE_TIMING.prebufferMs);
  assert.equal(s.contexts[0].sources[1].buffer.getChannelData(0)[0], 0.25);
  await s.playback.stop();
});

test("preserves split PCM samples and typed-array offsets", async t => {
  const s = setup(t); await s.playback.prepare();
  const bytes = new Uint8Array([99, 0, 16, 0, 32, 99]);
  s.playback.output(bytes.subarray(1, 2)); s.playback.output(bytes.subarray(2, 5));
  s.playback.complete(); s.tick(VOICE_TIMING.prebufferMs);
  assert.deepEqual([...s.contexts[0].sources[0].buffer.getChannelData(0)], [0.125, 0.25]);
  await s.playback.stop();
});

test("stop during suspended resume cannot resurrect old audio and stops silent warmup", async t => {
  const s = setup(t); await s.playback.prepare(); const ctx = s.contexts[0];
  let resume;
  ctx.state = "suspended"; ctx.resume = () => new Promise(r => { resume = r; });
  s.playback.output(pcm(1600)); s.playback.complete(); s.tick(VOICE_TIMING.prebufferMs);
  await s.playback.stop(); resume(); await settle();
  assert.equal(ctx.sources.length, 0); assert.equal(ctx.state, "closed");
  assert.ok(ctx.allSources.every(source => source.stopped));
});

test("queued complete replies never overlap", async t => {
  const s = setup(t); await s.playback.prepare();
  s.playback.output(pcm(16000)); s.playback.complete(); s.tick(VOICE_TIMING.prebufferMs);
  s.playback.output(pcm(1600, 8192)); s.playback.complete(); s.tick(2000);
  assert.equal(s.contexts[0].sources.length, 1);
  s.contexts[0].sources[0].onended(); s.tick(0);
  assert.equal(s.contexts[0].sources.length, 2);
  await s.playback.stop();
});

test("bounded buffers fail visibly", async t => {
  const s = setup(t); await s.playback.prepare();
  s.playback.output(pcm(16000 * (VOICE_TIMING.maxBufferedSeconds + 1)));
  assert.equal(s.errors.length, 1); s.tick(2000);
  assert.equal(s.contexts[0].sources.length, 0);
  await s.playback.stop();
});

test("microphone is acquired and warmed before SDK start; greeting input is silent until playback ends", async t => {
  const s = setup(t), a = adapter(s);
  const prepared = a.audio.prepare(); await settle();
  assert.equal(a.captures, 1);
  let ready = false; prepared.then(() => { ready = true; });
  s.tick(VOICE_TIMING.deviceWarmupMs - 1); await settle(); assert.equal(ready, false);
  s.tick(1); await prepared;
  const sent = [];
  await a.audio.start(async bytes => { sent.push(bytes); });
  assert.equal(a.captures, 1); // SDK start does not open the device a second time.
  await a.input(pcm(480)); assert.ok(sent[0].every(value => value === 0));
  await a.audio.output(pcm(1600)); a.audio.complete(); s.tick(VOICE_TIMING.prebufferMs);
  assert.equal(a.greetingDone, 0);
  await a.input(pcm(480)); assert.ok(sent[1].every(value => value === 0));
  s.contexts[0].sources[0].onended(); assert.equal(a.greetingDone, 1);
  const question = pcm(480); await a.input(question); assert.equal(sent[2], question);
  await a.audio.stop();
});

test("an unexpected greeting interruption cannot play just the remaining words", async t => {
  const s = setup(t), a = adapter(s); await prepareAdapter(s, a);
  await a.audio.start(async () => {});
  await a.audio.output(pcm(1600)); a.audio.interrupt();
  await a.audio.output(pcm(1600, 8192)); a.audio.complete(); s.tick(5000);
  assert.equal(s.errors.length, 1); assert.equal(s.contexts[0].sources.length, 0);
  await a.audio.stop();
});

test("an agent without a greeting eventually opens the microphone", async t => {
  const s = setup(t), a = adapter(s); await prepareAdapter(s, a);
  await a.audio.start(async () => {}); s.tick(8000);
  assert.equal(a.greetingDone, 1); await a.audio.stop();
});

test("a queued server nudge cannot keep the microphone locked after the greeting", async t => {
  const s = setup(t), a = adapter(s); await prepareAdapter(s, a);
  const sent = [];
  await a.audio.start(async bytes => { sent.push(bytes); });
  await a.audio.output(pcm(1600)); a.audio.complete(); s.tick(VOICE_TIMING.prebufferMs);
  await a.audio.output(pcm(1600, 8192)); // A nudge starts arriving before the greeting drains.
  s.contexts[0].sources[0].onended();
  assert.equal(a.greetingDone, 1);
  const question = pcm(480); await a.input(question); assert.equal(sent[0], question);
  await a.audio.stop();
});

test("stopping during device warmup releases preparation without starting a session", async t => {
  const s = setup(t), a = adapter(s);
  const prepared = a.audio.prepare(); await settle();
  await a.audio.stop(); await prepared;
  await a.audio.start(async () => assert.fail("Input after stop"));
  await a.input(pcm(480)); s.tick(10000);
  assert.equal(a.greetingDone, 0); assert.equal(s.contexts[0].state, "closed");
});
