import { randomUUID } from "node:crypto";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { del, get } from "@vercel/blob";
import { Sandbox } from "@vercel/sandbox";
import { cloudDatabase, cloudTransaction } from "./cloud-db.ts";
import { textbookLimitBytes } from "./curriculum-config.ts";
import type { TextbookSelection } from "./curriculum.ts";
import type { ParsedPassage, TextbookJob } from "./textbook-store.ts";

type CloudJob = TextbookJob & {
  sandbox_id: string | null;
  command_id: string | null;
  lease: string;
};

type ParseResult = { error: string } | {
  passages: (Omit<ParsedPassage, "figures"> & { figures: string[] })[];
  message: string | null;
  missing_figures?: number;
};

export function enqueueCloudTextbook(selection: TextbookSelection, teacherId: number, source: string, extension: TextbookJob["extension"]) {
  return cloudTransaction(async transaction => {
    const existing = await transaction.execute({
      sql: "SELECT textbook_id FROM textbook_imports WHERE source_key = ?",
      args: [source],
    });
    if (existing.rows[0]) return Number(existing.rows[0].textbook_id);
    const filename = path.win32.basename(selection.filename);
    const title = filename.slice(0, -extension.length).trim() || "Untitled textbook";
    const result = await transaction.execute({
      sql: "INSERT INTO textbooks (title, original_filename, board, grade, subject, uploaded_by) VALUES (?, ?, ?, ?, ?, ?)",
      args: [title, filename, selection.board, selection.grade, selection.subject, teacherId],
    });
    const id = Number(result.lastInsertRowid);
    await transaction.batch([
      { sql: "INSERT INTO textbook_imports (textbook_id, source_key, extension, status) VALUES (?, ?, ?, 'queued')", args: [id, source, extension] },
      { sql: "INSERT INTO textbook_sandbox_jobs (textbook_id) VALUES (?)", args: [id] },
    ]);
    return id;
  });
}

async function claimJob(id: number) {
  const now = Date.now();
  return cloudTransaction(async transaction => {
    const result = await transaction.execute({
      sql: `
        UPDATE textbook_sandbox_jobs SET lease = ?, next_check = ?
        WHERE textbook_id = ? AND next_check <= ? AND EXISTS (
          SELECT 1 FROM textbook_imports i WHERE i.textbook_id = textbook_sandbox_jobs.textbook_id
          AND i.status IN ('queued', 'processing')
        )
        RETURNING textbook_id, sandbox_id, command_id, lease
      `,
      args: [randomUUID(), now + 6 * 60_000, id, now],
    });
    const job = result.rows[0];
    if (!job) return null;
    const claimed = await transaction.execute({
      sql: `
        UPDATE textbook_imports SET status = 'processing',
          attempt = attempt + CASE WHEN status = 'queued' THEN 1 ELSE 0 END,
          started_at = coalesce(started_at, ?)
        WHERE textbook_id = ?
        RETURNING source_key, extension, attempt
      `,
      args: [now, job.textbook_id],
    });
    return { ...job, ...claimed.rows[0] } as unknown as CloudJob;
  });
}

async function reschedule(job: CloudJob, sandboxId: string, commandId: string) {
  await (await cloudDatabase()).execute({
    sql: `
      UPDATE textbook_sandbox_jobs SET sandbox_id = ?, command_id = ?, lease = NULL, next_check = ?
      WHERE textbook_id = ? AND lease = ?
    `,
    args: [sandboxId, commandId, Date.now() + 45_000, job.textbook_id, job.lease],
  });
}

async function recordFailure(job: CloudJob, message: string, retry: boolean) {
  const retrying = retry && job.attempt < 3;
  await cloudTransaction(async transaction => {
    const changed = await transaction.execute({
      sql: `UPDATE textbook_sandbox_jobs
        SET sandbox_id = NULL, command_id = NULL, lease = NULL, next_check = ?
        WHERE textbook_id = ? AND lease = ?`,
      args: [Date.now() + (retrying ? job.attempt * 60_000 : 24 * 60 * 60_000), job.textbook_id, job.lease],
    });
    if (!changed.rowsAffected) return;
    await transaction.execute({
      sql: "UPDATE textbook_imports SET status = ?, message = ?, started_at = NULL WHERE textbook_id = ?",
      args: [retrying ? "queued" : "failed", retrying ? "Parsing will retry automatically." : message, job.textbook_id],
    });
  });
}

async function saveResult(job: CloudJob, passages: ParsedPassage[], message: string | null, keepSource: boolean) {
  await cloudTransaction(async transaction => {
    const changed = await transaction.execute({
      sql: `UPDATE textbook_sandbox_jobs
        SET lease = NULL, sandbox_id = NULL, command_id = NULL, next_check = ?
        WHERE textbook_id = ? AND lease = ?`,
      args: [Date.now() + (keepSource ? 7 * 24 * 60 * 60_000 : 0), job.textbook_id, job.lease],
    });
    if (!changed.rowsAffected) return;
    // Explicit passage IDs let each batch store passages and figures together.
    const result = await transaction.execute("SELECT coalesce(max(id), 0) AS last_id FROM textbook_passages");
    let passageId = Number(result.rows[0].last_id);
    for (let offset = 0; offset < passages.length; offset += 100) {
      const batch = passages.slice(offset, offset + 100).map(passage => ({
        sql: "INSERT INTO textbook_passages (id, textbook_id, page, heading, kind, text) VALUES (?, ?, ?, ?, ?, ?)",
        args: [++passageId, job.textbook_id, passage.page, passage.heading, passage.kind, passage.text],
      }));
      await transaction.batch(batch);
      for (const [index, statement] of batch.entries()) {
        for (const image of passages[offset + index].figures) {
          await transaction.execute({
            sql: "INSERT INTO textbook_figures (passage_id, image) VALUES (?, ?)",
            args: [statement.args[0], image],
          });
        }
      }
    }
    await transaction.execute({
      sql: "UPDATE textbook_imports SET status = 'review', message = ?, started_at = NULL WHERE textbook_id = ?",
      args: [message, job.textbook_id],
    });
  });
}

class InvalidTextbook extends Error {}

async function startParser(job: CloudJob, sandbox: Sandbox) {
  const source = await get(job.source_key, { access: "private", useCache: false });
  if (!source?.stream || source.blob.size > textbookLimitBytes()) throw new InvalidTextbook("The textbook source is missing or too large.");
  const input = Buffer.from(await new Response(source.stream).arrayBuffer());
  const valid = job.extension === ".pdf" ? input.subarray(0, 1024).includes("%PDF-")
    : input.length >= 4 && input.readUInt32LE() === 0x04034b50;
  if (!valid) throw new InvalidTextbook("The file contents do not match the selected format.");
  const [parser, requirements] = await Promise.all([
    readFile(path.join(process.cwd(), "scripts/parse-textbook.py")),
    readFile(path.join(process.cwd(), "scripts/requirements-mineru.txt")),
  ]);
  const inputPath = `textbook${job.extension}`;
  await sandbox.writeFiles([
    { path: inputPath, content: input },
    { path: "parse-textbook.py", content: parser },
    { path: "requirements-mineru.txt", content: requirements },
  ]);
  return sandbox.runCommand({
    cmd: "bash",
    args: ["-ec", [
      "python3 -m venv .bootstrap",
      ".bootstrap/bin/python -m pip install --disable-pip-version-check uv",
      ".bootstrap/bin/uv venv --python 3.12 .venv",
      ".bootstrap/bin/uv pip install --python .venv/bin/python -r requirements-mineru.txt",
      'if [[ "$1" == *.pdf ]]; then .venv/bin/mineru-kit models download --tier basic --small-backend onnx --source huggingface; fi',
      "mkdir -p result",
      'exec .venv/bin/python -u parse-textbook.py "$1" result',
    ].join("\n"), "parse-textbook", inputPath],
    env: {
      MINERU_TELEMETRY_DISABLED: "1", MINERU_MODEL_ONNX_DEVICE: "cpu", MINERU_PROCESSING_WINDOW_SIZE: "8",
    },
    detached: true,
  });
}

async function readParseResult(sandbox: Sandbox) {
  const manifest = await sandbox.readFileToBuffer({ path: "result/learnly-result.json" });
  if (!manifest) throw new Error("The parser did not produce a result.");
  const result = JSON.parse(manifest.toString("utf8")) as ParseResult;
  if ("error" in result) throw new InvalidTextbook(result.error);
  const passages: ParsedPassage[] = [];
  for (let offset = 0; offset < result.passages.length; offset += 16) {
    passages.push(...await Promise.all(result.passages.slice(offset, offset + 16).map(async passage => {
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

export async function processCloudTextbook(id: number) {
  const job = await claimJob(id);
  if (!job) return;
  let sandbox: Sandbox | undefined;
  let stop = true;
  try {
    if (job.sandbox_id && job.command_id) {
      sandbox = await Sandbox.get({ name: job.sandbox_id });
      const command = await sandbox.getCommand(job.command_id);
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
        await reschedule(job, sandbox.name, command.cmdId);
        stop = false;
        return;
      }
      if (exitCode !== 0) {
        const stderr = await command.stderr().catch(() => "");
        console.error("MinerU command exited", exitCode, stderr.slice(-2000));
        throw new Error("MinerU command failed.");
      }
      const result = await readParseResult(sandbox);
      await saveResult(job, result.passages, result.message, Boolean(result.missing_figures));
    } else {
      const minutes = Number(process.env.TEXTBOOK_SANDBOX_MINUTES ?? 45);
      if (!Number.isInteger(minutes) || minutes < 5 || minutes > 45) throw new Error("TEXTBOOK_SANDBOX_MINUTES must be between 5 and 45 on Hobby.");
      sandbox = await Sandbox.create({ image: "vercel/sandbox/python:3.14", persistent: false, timeout: minutes * 60_000, resources: { vcpus: 2 } });
      const command = await startParser(job, sandbox);
      await reschedule(job, sandbox.name, command.cmdId);
      stop = false;
    }
  } catch (error) {
    const invalid = error instanceof InvalidTextbook;
    console.error("Textbook parsing failed", job.textbook_id, error instanceof Error ? error.message : "Unknown failure");
    await recordFailure(job, invalid ? error.message : "Textbook parsing failed after retries. Check the deployment logs.", !invalid);
  } finally {
    if (stop && sandbox) await sandbox.stop().catch(() => undefined);
  }
}

export async function nextCloudTextbookCheck(id: number) {
  const result = await (await cloudDatabase()).execute({
    sql: `SELECT j.next_check FROM textbook_sandbox_jobs j JOIN textbook_imports i USING (textbook_id)
      WHERE j.textbook_id = ? AND i.status IN ('queued', 'processing')`,
    args: [id],
  });
  return result.rows.length ? Number(result.rows[0].next_check) : null;
}

export async function dueCloudTextbooks() {
  const result = await (await cloudDatabase()).execute({
    sql: `SELECT j.textbook_id FROM textbook_sandbox_jobs j JOIN textbook_imports i USING (textbook_id)
      WHERE i.status IN ('queued', 'processing') AND j.next_check <= ?
      ORDER BY j.next_check, j.textbook_id LIMIT 50`,
    args: [Date.now()],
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
