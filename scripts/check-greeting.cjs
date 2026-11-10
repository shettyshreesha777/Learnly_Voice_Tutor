// Opt-in live diagnostic: receives only the agent greeting, never opens a microphone.
// Uses the existing server key without logging credentials or signed URLs.
const fs = require("node:fs/promises");

async function main() {
  process.loadEnvFile(".env.local");
  const env = process.env;
  const id = (name, fallback) => env[name]?.trim() && !env[name].startsWith("replace_") ? env[name].trim() : fallback;
  const org = id("SARVAM_ORG_ID", "01a14879-ce84-771d-99a0-5f92e3f9b7c0");
  const workspace = id("SARVAM_WORKSPACE_ID", "01a14879-ce8b-7f34-b5d2-1620a910c29f");
  const app = id("SARVAM_APP_ID", "Conversatio-0853fce8-6209");
  const response = await fetch(`https://apps.sarvam.ai/api/app-runtime/orgs/${encodeURIComponent(org)}/workspaces/${encodeURIComponent(workspace)}/apps/${encodeURIComponent(app)}/url?interaction_type=call`, {
    headers: { "X-API-Key": env.SARVAM_API_KEY.trim() }, signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`Runtime authentication returned HTTP ${response.status}.`);
  const signed = await response.json();
  if (typeof signed.url !== "string") throw new Error("Runtime did not return a session URL.");
  const url = new URL(signed.url);
  url.searchParams.set("user_identifier", `greeting-diagnostic-${Date.now()}`);
  url.searchParams.set("user_identifier_type", "custom");
  url.searchParams.set("interaction_type", "call");
  url.searchParams.set("input_sample_rate", "16000");
  url.searchParams.set("output_sample_rate", "16000");
  const chunks = [], events = [];
  let rate = 16000;
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let finished = false;
    const finish = (error) => {
      if (finished) return;
      finished = true; clearTimeout(timeout); clearInterval(silence);
      ws.close(); error ? reject(error) : resolve();
    };
    const send = (message) => ws.send(JSON.stringify({ origin: "client", timestamp: Date.now() / 1000, ...message }));
    const timeout = setTimeout(() => finish(new Error("No complete greeting arrived within 25 seconds.")), 25000);
    const silence = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) send({ type: "client.media.audio_chunk", audio_base64: Buffer.alloc(960).toString("base64"), format: "audio/wav", sample_rate: 16000 });
    }, 30);
    ws.addEventListener("open", () => send({
      type: "client.action.interaction_start", initial_language_name: "English",
      agent_variables: { call_summary: "New tutoring session.", student_grade: "Class 6", subject_topic: "Science curriculum (CBSE)", tutoring_outcome: "Explain science clearly and patiently.", user_name: "Student" },
    }));
    ws.addEventListener("message", event => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === "server.system.ping") send({ type: "client.system.pong", event_id: msg.event_id });
        if (msg.type === "server.event.user_interrupt") events.push("interrupt");
        if (msg.type === "server.event.transcription") events.push({ role: msg.role, text: msg.content });
        if (msg.type === "server.media.audio_chunk") {
          if (msg.audio_base64) {
            const bytes = Buffer.from(msg.audio_base64, "base64");
            if (bytes.toString("ascii", 0, 4) === "RIFF") throw new Error("Received WAV containers; inspect format before concatenating.");
            chunks.push(bytes); rate = msg.sample_rate || rate;
          }
          if (msg.status === "completed" && chunks.length) finish();
        }
      } catch (error) { finish(error); }
    });
    ws.addEventListener("error", () => finish(new Error("Greeting WebSocket connection failed.")));
    ws.addEventListener("close", () => { if (!finished) finish(new Error("Session closed before the greeting completed.")); });
  });
  const pcm = Buffer.concat(chunks);
  const header = Buffer.alloc(44);
  header.write("RIFF"); header.writeUInt32LE(pcm.length + 36, 4); header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write("data", 36); header.writeUInt32LE(pcm.length, 40);
  const wav = Buffer.concat([header, pcm]);
  await fs.mkdir("artifacts/voice-debug", { recursive: true });
  await fs.writeFile("artifacts/voice-debug/greeting.wav", wav);
  console.log(JSON.stringify({ packets: chunks.length, seconds: pcm.length / (rate * 2), rate, events }));
  if (process.argv.includes("--transcribe")) {
    const form = new FormData();
    form.append("file", new Blob([wav], { type: "audio/wav" }), "greeting.wav");
    form.append("model", "saaras:v3"); form.append("mode", "transcribe");
    const stt = await fetch("https://api.sarvam.ai/speech-to-text", { method: "POST", headers: { "api-subscription-key": env.SARVAM_API_KEY.trim() }, body: form, signal: AbortSignal.timeout(25000) });
    if (!stt.ok) throw new Error(`Greeting saved, but transcription returned HTTP ${stt.status}.`);
    const result = await stt.json();
    console.log(JSON.stringify({ upstreamAudioTranscript: result.transcript }));
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
