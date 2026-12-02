import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readFile, readdir, rm, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";
import { activeSourceKeys, claimTextbook, failTextbook, finishTextbook, reportTextbookProgress, sourcePath, textbookStaging } from "../lib/textbook-store.ts";
import type { ParsedPassage, TextbookJob } from "../lib/textbook-store.ts";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const execute = promisify(execFile);
const localPython = process.platform === "win32" ? ".venv-mineru/Scripts/python.exe" : ".venv-mineru/bin/python";
const python = process.env.MINERU_PYTHON || (existsSync(localPython) ? path.resolve(localPython) : "python");
const script = path.resolve("scripts/parse-textbook.py");
const configuredMinutes = Number(process.env.MINERU_JOB_TIMEOUT_MINUTES);
const timeoutMinutes = Number.isInteger(configuredMinutes) && configuredMinutes > 0 && configuredMinutes <= 1440
  ? configuredMinutes : 120;
const timeout = timeoutMinutes * 60 * 1000;
const options = { timeout, maxBuffer: 8 * 1024 * 1024, windowsHide: true };
const childEnv: NodeJS.ProcessEnv = { ...process.env, MINERU_TELEMETRY_DISABLED: "1" };
if (existsSync(localPython)) {
  childEnv.MINERU_HOME ||= path.resolve(".venv-mineru/mineru-home");
  childEnv.HF_HOME ||= path.resolve(".venv-mineru/hf-cache");
}
if (process.platform === "win32") {
  // Integrated GPUs can exhaust DirectML memory partway through OCR, even in native text mode.
  childEnv.MINERU_MODEL_ONNX_DEVICE ||= "cpu";
  childEnv.MINERU_PROCESSING_WINDOW_SIZE ||= "8";
}
delete childEnv.SARVAM_API_KEY;
delete childEnv.SARVAM_KB_WEBHOOK_SECRET;
delete childEnv.LEARNLY_ADMIN_PASSWORD;

function parseWithProgress(job: TextbookJob, source: string, output: string) {
  const running = execute(python, ["-u", script, source, output], { ...options, env: childEnv });
  let partial = "";
  running.child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
    const lines = (partial + chunk).split(/[\r\n]+/);
    partial = (lines.pop() ?? "").slice(-2048);
    for (const line of lines) {
      const batch = /processing window \d+\/\d+: pages (\d+)-(\d+)\/(\d+)/i.exec(line);
      if (!batch) continue;
      const message = `Processing pages ${batch[1]}–${batch[2]} of ${batch[3]}.`;
      console.log(`Textbook ${job.textbook_id} · ${message}`);
      try {
        reportTextbookProgress(job, message);
      } catch (error) {
        console.warn("Could not save textbook progress:", error);
      }
    }
  });
  return running;
}

async function parseTextbook(job: TextbookJob) {
  const source = sourcePath(job);
  const output = await mkdtemp(path.join(textbookStaging(), "parse-"));
  let completed = false;
  try {
    await parseWithProgress(job, source, output);
    const result = JSON.parse(await readFile(path.join(output, "learnly-result.json"), "utf8"));
    if (typeof result.error === "string") {
      completed = failTextbook(job, result.error);
      return;
    }
    const passages: ParsedPassage[] = [];
    for (const passage of result.passages) {
      const figures = [];
      for (const name of passage.figures) {
        if (typeof name !== "string" || !/^figure-\d+\.webp$/.test(name)) throw new Error("Invalid figure reference");
        figures.push(await readFile(path.join(output, name)));
      }
      passages.push({ ...passage, text: passage.text.normalize("NFC"), heading: passage.heading.normalize("NFC"), figures });
    }
    completed = finishTextbook(job, passages, result.message);
  } catch (error) {
    const failure = error as Error & { stderr?: string; killed?: boolean };
    const detail = (failure.stderr || failure.message || String(error)).trim().slice(-3000);
    console.error(`MinerU import failed for textbook ${job.textbook_id}: ${detail}`);
    const message = /8007000E|out of memory|not enough memory resources/i.test(detail)
      ? "MinerU ran out of memory. Use the CPU worker settings or upload the textbook in smaller sections."
      : failure.killed
        ? `MinerU timed out after ${timeoutMinutes} minutes. Upload the textbook in smaller sections or extend the worker timeout.`
        : "MinerU could not process this textbook. Check the file and the worker log, then upload it again.";
    completed = failTextbook(job, message);
  } finally {
    await rm(output, { recursive: true, force: true }).catch(error => console.error("Cannot remove MinerU output:", error.message));
    if (completed) await unlink(source).catch(error => console.error("Cannot remove staged textbook:", error.message));
  }
}

async function cleanStaging() {
  const directory = textbookStaging();
  const active = activeSourceKeys();
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const source = /^[a-f0-9-]{36}\.(?:pdf|docx)$/.test(entry.name);
    if (!(source || (entry.isDirectory() && /^parse-[a-zA-Z0-9]+$/.test(entry.name)))) continue;
    if (source && active.has(path.parse(entry.name).name)) continue;
    const target = path.join(directory, entry.name);
    const metadata = await stat(target).catch(() => null);
    if (metadata && metadata.mtimeMs < cutoff) await rm(target, { recursive: entry.isDirectory(), force: true });
  }
}

try {
  await execute(python, [script, "--check"], { ...options, env: childEnv });
  await mkdir(textbookStaging(), { recursive: true });
  console.log("MinerU textbook worker is ready.");
  let running = true;
  process.on("SIGINT", () => { running = false; });
  process.on("SIGTERM", () => { running = false; });
  let lastCleanup = 0;
  while (running) {
    if (Date.now() - lastCleanup > 60 * 60 * 1000) {
      await cleanStaging().catch(error => console.error("Cannot clean textbook staging:", error.message));
      lastCleanup = Date.now();
    }
    const job = claimTextbook(Date.now() - timeout - 5 * 60 * 1000);
    if (job) await parseTextbook(job);
    else if (process.argv.includes("--once")) break;
    else await setTimeout(1500);
  }
} catch (error) {
  console.error("Could not run the MinerU textbook worker. Check MINERU_PYTHON and install scripts/requirements-mineru.txt.", error);
  process.exitCode = 1;
}
