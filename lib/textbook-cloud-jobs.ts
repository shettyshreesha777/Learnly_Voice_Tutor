import path from "node:path";
import { readFile } from "node:fs/promises";
import { BlobNotFoundError, del, head, issueSignedToken, presignUrl } from "@vercel/blob";
import { Sandbox } from "@vercel/sandbox";
import { cloudDatabase, cloudTransaction } from "./cloud-db.ts";
import { textbookLimitBytes } from "./curriculum-config.ts";
import type { TextbookSelection } from "./curriculum.ts";
import type { ParsedPassage, TextbookJob } from "./textbook-store.ts";
import {
  claimRanges, failRange, finishRange, managedByRanges, nextRangeCheck, pagesPerRange,
  rescheduleRange, savePagePlan, type CloudRange,
} from "./textbook-ranges.ts";

type ParseResult = { error: string } | {
  passages: (Omit<ParsedPassage, "figures"> & { figures: string[] })[];
  message: string | null;
  missing_figures?: number;
  keep_source?: boolean;
};

export function enqueueCloudTextbook(selection: TextbookSelection, teacherId: number, source: string, extension: TextbookJob["extension"]) {
  return cloudTransaction(async transaction => {
    const existing = await transaction.execute({
      sql: "SELECT textbook_id FROM textbook_imports WHERE source_key = ?", args: [source],
    });
    if (existing.rows[0]) return Number(existing.rows[0].textbook_id);
    const filename = path.win32.basename(selection.filename);
    const title = filename.slice(0, -extension.length).trim() || "Untitled textbook";
    const result = await transaction.execute({
      sql: "INSERT INTO textbooks (title, original_filename, board, grade, subject, uploaded_by) VALUES (?, ?, ?, ?, ?, ?)",
      args: [title, filename, selection.board, selection.grade, selection.subject, teacherId],
    });
    const id = Number(result.lastInsertRowid);
    const pdf = extension === ".pdf";
    await transaction.batch([
      { sql: "INSERT INTO textbook_imports (textbook_id, source_key, extension, status) VALUES (?, ?, ?, 'queued')", args: [id, source, extension] },
      { sql: "INSERT INTO textbook_sandbox_jobs (textbook_id, next_check) VALUES (?, ?)", args: [id, managedByRanges] },
      { sql: "INSERT INTO textbook_parse_ranges (textbook_id, first_page, last_page, planned) VALUES (?, ?, ?, ?)",
        args: [id, pdf ? 1 : 0, pdf ? pagesPerRange() : null, pdf ? 0 : 1] },
    ]);
    return id;
  });
}

class InvalidTextbook extends Error {}

async function startParser(job: CloudRange, sandbox: Sandbox) {
  const source = await head(job.source_key).catch(error => {
    if (error instanceof BlobNotFoundError) throw new InvalidTextbook("The uploaded textbook is missing.");
    throw error;
  });
  const limit = textbookLimitBytes(100);
  if (source.size > limit) throw new InvalidTextbook("The uploaded textbook exceeds the size limit.");
  const [parser, requirements, token] = await Promise.all([
    readFile(path.join(process.cwd(), "scripts/parse-textbook.py")),
    readFile(path.join(process.cwd(), "scripts/requirements-mineru.txt")),
    issueSignedToken({ pathname: job.source_key, operations: ["get"], validUntil: Date.now() + 10 * 60_000 }),
  ]);
  const { presignedUrl } = await presignUrl(token, {
    operation: "get", pathname: job.source_key, access: "private", useCache: false,
  });
  const inputPath = `textbook${job.extension}`;
  await sandbox.writeFiles([
    { path: "parse-textbook.py", content: parser },
    { path: "requirements-mineru.txt", content: requirements },
  ]);
  return sandbox.runCommand({
    cmd: "bash",
    args: ["-ec", [
      'curl --fail --silent --show-error --proto "=https" --max-time 300 --max-filesize "$2" --output "$1" "$TEXTBOOK_SOURCE_URL"',
      "unset TEXTBOOK_SOURCE_URL",
      "python3 -m venv .bootstrap",
      ".bootstrap/bin/python -m pip install --disable-pip-version-check uv",
      ".bootstrap/bin/uv venv --python 3.12 .venv",
      ".bootstrap/bin/uv pip install --python .venv/bin/python -r requirements-mineru.txt",
      'if [[ "$1" == *.pdf ]]; then .venv/bin/mineru-kit models download --tier basic --small-backend onnx --source huggingface; fi',
      "mkdir -p result",
      'exec .venv/bin/python -u parse-textbook.py "$1" result "$3" "$4"',
    ].join("\n"), "parse-textbook", inputPath, String(limit), String(job.first_page), String(job.last_page ?? 0)],
    env: {
      TEXTBOOK_SOURCE_URL: presignedUrl,
      MINERU_TELEMETRY_DISABLED: "1", MINERU_MODEL_ONNX_DEVICE: "cpu", MINERU_PROCESSING_WINDOW_SIZE: "8",
    },
    detached: true,
  });
}

async function readPagePlan(job: CloudRange, sandbox: Sandbox) {
  if (job.planned) return;
  const manifest = await sandbox.readFileToBuffer({ path: "result/learnly-plan.json" });
  if (!manifest) return;
  const { total_pages } = JSON.parse(manifest.toString("utf8"));
  if (!Number.isSafeInteger(total_pages) || total_pages <= 0) throw new Error("Invalid PDF page count.");
  await savePagePlan(job, total_pages);
}

async function readParseResult(job: CloudRange, sandbox: Sandbox) {
  const manifest = await sandbox.readFileToBuffer({ path: "result/learnly-result.json" });
  if (!manifest) throw new Error("The parser did not produce a result.");
  const result = JSON.parse(manifest.toString("utf8")) as ParseResult;
  if ("error" in result) throw new InvalidTextbook(result.error);
  if (!job.planned) throw new Error("The parser did not produce a PDF page plan.");
  const passages: ParsedPassage[] = [];
  for (let offset = 0; offset < result.passages.length; offset += 16) {
    passages.push(...await Promise.all(result.passages.slice(offset, offset + 16).map(async passage => {
      if (job.first_page && (passage.page === null || passage.page < job.first_page || passage.page > job.last_page!)) {
        throw new Error("The parser returned a passage outside its page range.");
      }
      const figures = await Promise.all(passage.figures.map(async name => {
        if (!/^figure-\d+\.webp$/.test(name)) throw new Error("Invalid figure reference.");
        const file = await sandbox.readFileToBuffer({ path: `result/${name}` });
        if (!file) throw new Error("An extracted figure is missing.");
        return file;
      }));
      return { ...passage, text: passage.text.normalize("NFC"), heading: passage.heading.normalize("NFC"), figures };
    })));
  }
  return { ...result, passages };
}

function sandboxStatus(error: unknown) {
  return (error as { response?: { status?: number } } | null)?.response?.status;
}

function sandboxGone(error: unknown) {
  return [404, 410].includes(sandboxStatus(error) ?? 0);
}

async function stopSandbox(sandbox: Sandbox) {
  try {
    await sandbox.stop();
  } catch (error) {
    if (!sandboxGone(error)) throw error;
  }
}

async function runRange(job: CloudRange) {
  let sandbox: Sandbox | undefined;
  const starting = !job.command_id;
  let creating = false;
  let stopped = false;
  try {
    if (job.recovering) {
      // A previous invocation may have created a VM before recording its command.
      // Reconcile its known name before another attempt can use the slot.
      try {
        sandbox = await Sandbox.get({ name: job.sandbox_id });
      } catch (error) {
        if (!starting || !sandboxGone(error)) throw error;
        stopped = true;
      }
      if (starting) {
        if (sandbox) {
          await stopSandbox(sandbox);
          sandbox = undefined;
          stopped = true;
        }
        throw new Error("Recovered an incomplete Sandbox start.");
      }
    }
    if (starting) {
      const minutes = Number(process.env.TEXTBOOK_SANDBOX_MINUTES ?? 45);
      if (!Number.isInteger(minutes) || minutes < 5 || minutes > 45) throw new Error("Invalid Hobby Sandbox duration.");
      creating = true;
      sandbox = await Sandbox.create({
        name: job.sandbox_id, image: "vercel/sandbox/python:3.14", persistent: false,
        timeout: minutes * 60_000, resources: { vcpus: 2 },
      });
      const command = await startParser(job, sandbox);
      await rescheduleRange(job, command.cmdId);
      return;
    }
    const running = sandbox!;
    const command = await running.getCommand(job.command_id!);
    await readPagePlan(job, running);
    let exitCode = command.exitCode;
    if (exitCode === null) {
      const signal = AbortSignal.timeout(3000);
      try {
        exitCode = (await command.wait({ signal })).exitCode;
      } catch (error) {
        if (!signal.aborted) throw error;
      }
    }
    if (exitCode === null) {
      await rescheduleRange(job, command.cmdId);
      return;
    }
    if (exitCode !== 0) throw new Error(`MinerU command exited with status ${exitCode}.`);
    await readPagePlan(job, running);
    const result = await readParseResult(job, running);
    await stopSandbox(running);
    stopped = true;
    sandbox = undefined;
    await finishRange(job, result.passages, result.message, Boolean(result.keep_source || result.missing_figures));
  } catch (error) {
    // Retain the slot if an unreachable Sandbox might still be running.
    const status = sandboxStatus(error) ?? 0;
    const uncertainCreation = creating && (status < 400 || status >= 500 || status === 409);
    if (sandbox) await stopSandbox(sandbox);
    else if (!stopped && (uncertainCreation || (job.recovering && !creating && !sandboxGone(error)))) throw error;
    const invalid = error instanceof InvalidTextbook;
    console.error("Textbook range failed", job.textbook_id, job.first_page, error instanceof Error ? error.name : "Unknown failure");
    const range = job.first_page ? `Pages ${job.first_page}–${job.last_page}` : "Textbook";
    await failRange(job, invalid ? error.message : `${range} could not be parsed after retries.`, !invalid);
  }
}

export async function processCloudTextbook(id: number) {
  const results = await Promise.allSettled((await claimRanges(id)).map(runRange));
  const failure = results.find(result => result.status === "rejected");
  if (failure) throw failure.reason;
}

export { nextRangeCheck as nextCloudTextbookCheck };

export async function dueCloudTextbooks() {
  const now = Date.now();
  const result = await (await cloudDatabase()).execute({
    sql: `SELECT j.textbook_id FROM textbook_sandbox_jobs j JOIN textbook_imports i USING (textbook_id)
          WHERE i.status IN ('queued', 'processing') AND (j.next_check <= ? OR EXISTS (
            SELECT 1 FROM textbook_parse_ranges r WHERE r.textbook_id = j.textbook_id
              AND r.status IN ('queued', 'processing') AND r.next_check <= ?
          ))
          ORDER BY j.textbook_id LIMIT 50`,
    args: [now, now],
  });
  return result.rows.map(row => Number(row.textbook_id));
}

export async function deleteCompletedSources(remove: (source: string) => Promise<void> = del) {
  const db = await cloudDatabase();
  const result = await db.execute({
    sql: `SELECT i.textbook_id, i.source_key FROM textbook_imports i JOIN textbook_sandbox_jobs j USING (textbook_id)
          WHERE i.status IN ('review', 'published', 'failed') AND j.source_deleted = 0 AND j.next_check <= ?
          ORDER BY j.next_check LIMIT 10`,
    args: [Date.now()],
  });
  for (const source of result.rows) {
    if (typeof source.source_key !== "string") continue;
    await remove(source.source_key);
    await db.execute({
      sql: "UPDATE textbook_sandbox_jobs SET source_deleted = 1 WHERE textbook_id = ?",
      args: [source.textbook_id],
    });
  }
}
