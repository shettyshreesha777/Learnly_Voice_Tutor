// Generate a standalone, offline comparison using the exact current playback class.
// No API calls, no microphone recording, and no application playback changes.
const fs = require("node:fs");
const ts = require("typescript");
const path = require("node:path");

const wavPath = path.resolve("artifacts/voice-debug/greeting.wav");
const wav = fs.readFileSync(wavPath);
if (wav.toString("ascii", 0, 4) !== "RIFF" || wav.readUInt16LE(20) !== 1 || wav.readUInt16LE(22) !== 1 || wav.readUInt16LE(34) !== 16) {
  throw new Error("Expected the diagnostic's mono PCM16 WAV recording.");
}
const code = ts.transpileModule(fs.readFileSync("lib/voice/buffered-playback.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Voice playback comparison</title>
<style>body{font:17px/1.5 system-ui;max-width:850px;margin:40px auto;padding:0 24px;color:#18243b}button{padding:12px 16px;margin:8px 8px 8px 0;cursor:pointer}section{padding:16px;border:1px solid #ccd3df;border-radius:10px;margin:20px 0}audio{width:100%}pre{font-size:12px;white-space:pre-wrap;background:#f2f4f8;padding:12px}label{display:block;margin:14px 0}</style>
<h1>Compare the same greeting</h1>
<p>Both players use the identical saved audio received from Sarvam. This page runs entirely offline and uses no API credits.</p>
<p>Listen for the opening words in each test. Wait for one test to finish before starting another.</p>
<section><h2>A. Browser audio player</h2><audio id="original" controls preload="auto" src="data:audio/wav;base64,${wav.toString("base64")}"></audio></section>
<section><h2>B. Current tutor playback code</h2><button id="tutor">Play through tutor</button><button id="primed">Play with a soft tone first</button><button id="stop">Stop</button>
<p>The tone test changes only the sound before the greeting. It does not alter or remove any speech samples.</p>
<label><input id="mic" type="checkbox"> Open the microphone during test B to reproduce call audio mode. Its audio stays local and is neither recorded nor transmitted.</label>
<p id="state">Ready</p></section>
<p>Report whether A, B, or the tone test misses the opening. These results distinguish the source recording from the browser/device playback path.</p><pre id="log"></pre>
<script>
const exports = {};
(function(exports) {
${code.replace(/<\/script/gi, "<\\/script")}
})(exports);
const { BufferedPlayback, VOICE_TIMING } = exports;
const bytes = Uint8Array.from(atob(${JSON.stringify(wav.toString("base64"))}), c => c.charCodeAt(0));
const view = new DataView(bytes.buffer), rate = view.getUint32(24, true);
const pcm = bytes.slice(44, 44 + view.getUint32(40, true));
let player, stream, run = 0;
const log = value => { document.querySelector('#log').textContent += JSON.stringify(value) + '\\n'; };
const state = text => { document.querySelector('#state').textContent = text; };
async function stop() {
  run++; document.querySelector('#original').pause();
  if (player) { const old = player; player = null; await old.stop(); }
  if (stream) { stream.getTracks().forEach(track => track.stop()); stream = null; }
  state('Stopped');
}
async function play(primed) {
  await stop(); const token = run;
  document.querySelector('#log').textContent = '';
  player = new BufferedPlayback(phase => { state(phase); log({ phase, at: performance.now() }); }, error => { state(error.message); log({ error: error.message }); }, () => {
    if (stream) { stream.getTracks().forEach(track => track.stop()); stream = null; }
  });
  try {
    await player.prepare();
    if (document.querySelector('#mic').checked) {
      const acquired = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true } });
      if (token !== run) { acquired.getTracks().forEach(track => track.stop()); return; }
      stream = acquired;
      log({ mic: stream.getAudioTracks()[0].label });
    }
    await player.warmUp(); if (token !== run) return;
    const context = player.context;
    log({ sampleRate: context.sampleRate, state: context.state, baseLatency: context.baseLatency, outputLatency: context.outputLatency, sourceSeconds: pcm.length / 2 / rate });
    if (primed) {
      const tone = context.createOscillator(), gain = context.createGain();
      tone.frequency.value = 440; gain.gain.value = 0.015;
      tone.connect(gain).connect(context.destination);
      tone.start(); tone.stop(context.currentTime + VOICE_TIMING.prebufferMs / 1000);
      tone.onended = () => { tone.disconnect(); gain.disconnect(); };
    }
    for (let i = 0; i < pcm.length; i += 3200) player.output(pcm.subarray(i, i + 3200), rate);
    player.complete();
  } catch (error) { state(error.message); await stop(); }
}
document.querySelector('#tutor').onclick = () => play(false);
document.querySelector('#primed').onclick = () => play(true);
document.querySelector('#stop').onclick = stop;
window.addEventListener('pagehide', () => { stream?.getTracks().forEach(track => track.stop()); void player?.stop(); });
</script></html>`;
const destination = path.resolve("artifacts/voice-debug/audio-comparison.html");
fs.writeFileSync(destination, html);
// Syntax-check the generated inline script before asking anyone to open it.
new (require("node:vm").Script)(html.match(/<script>([\s\S]*?)<\/script>/)[1]);
console.log(destination);
