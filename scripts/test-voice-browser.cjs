// Opt-in browser integration test against a running app at VOICE_TEST_URL.
// Uses fake silent microphone input, never the user's microphone or browser profile.
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const assert = require("node:assert/strict");

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const directory = path.resolve("artifacts/voice-debug");
  await fs.mkdir(directory, { recursive: true });
  const silence = Buffer.alloc(44 + 16000 * 2 * 20);
  silence.write("RIFF"); silence.writeUInt32LE(silence.length - 8, 4); silence.write("WAVEfmt ", 8);
  silence.writeUInt32LE(16, 16); silence.writeUInt16LE(1, 20); silence.writeUInt16LE(1, 22);
  silence.writeUInt32LE(16000, 24); silence.writeUInt32LE(32000, 28); silence.writeUInt16LE(2, 32); silence.writeUInt16LE(16, 34);
  silence.write("data", 36); silence.writeUInt32LE(silence.length - 44, 40);
  const silenceFile = path.join(directory, "silence.wav");
  await fs.writeFile(silenceFile, silence);
  const browserPath = process.env.VOICE_TEST_BROWSER || "C:/Program Files/Google/Chrome/Application/chrome.exe";
  const browser = spawn(browserPath, [
    "--headless=new", "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=0",
    `--user-data-dir=${path.join(directory, `test-profile-${Date.now()}`)}`,
    "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
    `--use-file-for-fake-audio-capture=${silenceFile}`, "--mute-audio", "about:blank",
  ], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  let cdp;
  try {
    const debuggerUrl = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Browser startup timed out.")), 15000);
      browser.on("error", () => { clearTimeout(timeout); reject(new Error("Cannot launch the test browser.")); });
      let output = "";
      browser.stderr.on("data", data => {
        output += data.toString();
        const match = output.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (match) { clearTimeout(timeout); resolve(match[1]); }
      });
    });
    cdp = new WebSocket(debuggerUrl);
    await new Promise((resolve, reject) => {
      cdp.addEventListener("open", resolve, { once: true });
      cdp.addEventListener("error", () => reject(new Error("Browser debugger failed.")), { once: true });
    });
    let nextId = 0;
    const pending = new Map(), raw = [];
    let completed = false, interruptions = 0;
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Browser command timed out: ${method}`)); }, 10000);
      pending.set(id, { resolve: result => { clearTimeout(timer); resolve(result); }, reject });
      cdp.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
    cdp.addEventListener("message", event => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) {
        const callback = pending.get(msg.id); pending.delete(msg.id);
        msg.error ? callback.reject(new Error("Browser command failed.")) : callback.resolve(msg.result);
      }
      if (msg.method === "Network.webSocketFrameReceived") {
        try {
          const packet = JSON.parse(msg.params.response.payloadData);
          if (packet.type === "server.event.user_interrupt") interruptions++;
          if (!completed && packet.type === "server.media.audio_chunk") {
            if (packet.audio_base64) raw.push(Buffer.from(packet.audio_base64, "base64"));
            if (packet.status === "completed" && raw.length) completed = true;
          }
        } catch { /* Non-JSON WebSocket frames are irrelevant. */ }
      }
    });
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    await send("Network.enable", {}, sessionId);
    await send("Page.enable", {}, sessionId);
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `
      window.__voiceProbe = { samples: null, ended: false, contextState: null };
      const original = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function(...args) {
        if (!this.loop && this.buffer && this.buffer.getChannelData(0).some(value => value !== 0) && !window.__voiceProbe.samples) {
          window.__voiceProbe.samples = Array.from(this.buffer.getChannelData(0), value => Math.round(value * 32768));
          window.__voiceProbe.contextState = this.context.state;
          this.addEventListener("ended", () => { window.__voiceProbe.ended = true; });
        }
        return original.apply(this, args);
      };
    ` }, sessionId);
    const evaluate = async expression => {
      const result = await send("Runtime.evaluate", { expression, returnByValue: true, userGesture: true }, sessionId);
      if (result.exceptionDetails) throw new Error("Browser evaluation failed.");
      return result.result.value;
    };
    await send("Page.navigate", { url: process.env.VOICE_TEST_URL || "http://localhost:3169" }, sessionId);
    const waitFor = async (expression, timeoutMs) => {
      const started = Date.now();
      while (Date.now() - started < timeoutMs) {
        if (await evaluate(expression)) return;
        await delay(200);
      }
      const state = await evaluate("({ title: document.title, button: document.querySelector('.start-button')?.textContent, status: document.querySelector('.voice-status h2')?.textContent, message: document.querySelector('.error-box, .session-status')?.textContent, hasPlayback: !!window.__voiceProbe?.samples, ended: window.__voiceProbe?.ended })");
      throw new Error(JSON.stringify({ error: "Browser check timed out", condition: expression, state, packets: raw.length, completed, interruptions }));
    };
    await waitFor("!!document.querySelector('.start-button') && !document.querySelector('.start-button').disabled", 15000);
    await evaluate("document.querySelector('.start-button').click()");
    await waitFor("window.__voiceProbe.ended || !!document.querySelector('.error-box')", 60000);
    if (await evaluate("!!document.querySelector('.error-box')")) throw new Error(await evaluate("document.querySelector('.error-box').textContent"));
    const probe = await evaluate("window.__voiceProbe");
    assert.equal(completed, true, "Server completion must precede playback.");
    assert.equal(probe.contextState, "running");
    assert.equal(interruptions, 0, "Silent startup must not interrupt the greeting.");
    const received = Buffer.concat(raw);
    const played = Buffer.alloc(probe.samples.length * 2);
    probe.samples.forEach((sample, index) => played.writeInt16LE(sample, index * 2));
    assert.ok(received.equals(played), "Browser playback must contain every upstream sample in order, including the opening words.");
    await waitFor("!!document.querySelector('.round-control') && !document.querySelector('.round-control').disabled", 3000);
    await evaluate("document.querySelector('.end-button').click()");
    await waitFor("!!document.querySelector('.start-button') && !document.querySelector('.start-button').disabled", 5000);
    console.log(JSON.stringify({ passed: true, packets: raw.length, samples: probe.samples.length, seconds: probe.samples.length / 16000, exactPcmMatch: true, interruptions, microphoneOpenedAfterGreeting: true }));
    await send("Browser.close");
  } finally {
    cdp?.close();
    browser.kill();
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
