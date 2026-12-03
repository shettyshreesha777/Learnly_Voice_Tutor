import { randomUUID } from "node:crypto";
import type { Transaction } from "@libsql/client";
import { cloudDatabase, cloudTransaction } from "./cloud-db.ts";
import type { ParsedPassage, TextbookJob } from "./textbook-store.ts";

const sandboxLimit = 2;
const activeSandboxCount = `
  (SELECT count(*) FROM textbook_parse_ranges WHERE status = 'processing') +
  (SELECT count(*) FROM textbook_sandbox_jobs j JOIN textbook_imports i USING (textbook_id)
   WHERE i.status = 'processing' AND NOT EXISTS
     (SELECT 1 FROM textbook_parse_ranges r WHERE r.textbook_id = j.textbook_id))
`;
// Keeps a book-level queue message from a previous deployment from starting a
// whole-book parse after the new worker has taken ownership.
export const managedByRanges = Number.MAX_SAFE_INTEGER;

export type CloudRange = TextbookJob & {
  first_page: number;
  last_page: number | null;
  planned: number;
  sandbox_id: string;
  command_id: string | null;
  lease: string;
  recovering: boolean;
};

export function pagesPerRange() {
  const pages = Number(process.env.TEXTBOOK_PAGES_PER_JOB ?? 25);
  return Number.isSafeInteger(pages) && pages > 0 && pages <= 50 ? pages : 25;
}

async function adoptLegacyJob(db: Transaction, id: number, now: number) {
  const { rows } = await db.execute({
    sql: `
      INSERT INTO textbook_parse_ranges
        (textbook_id, first_page, planned, status, attempt, sandbox_id, command_id, next_check)
      SELECT j.textbook_id, 0, 1, i.status, i.attempt, j.sandbox_id, j.command_id, j.next_check
      FROM textbook_sandbox_jobs j JOIN textbook_imports i USING (textbook_id)
      WHERE j.textbook_id = ? AND i.status IN ('queued', 'processing')
        AND (j.lease IS NULL OR j.next_check <= ?)
        AND NOT EXISTS (SELECT 1 FROM textbook_parse_ranges r WHERE r.textbook_id = j.textbook_id)
      RETURNING textbook_id
    `,
    args: [id, now],
  });
  if (rows.length) {
    await db.execute({
      sql: "UPDATE textbook_sandbox_jobs SET sandbox_id = NULL, command_id = NULL, lease = NULL, next_check = ? WHERE textbook_id = ?",
      args: [managedByRanges, id],
    });
  }
}

export async function claimRanges(id: number) {
  const now = Date.now();
  return cloudTransaction(async db => {
    await adoptLegacyJob(db, id, now);
    const capacity = await db.execute(`SELECT ${activeSandboxCount} AS busy`);
    let free = sandboxLimit - Number(capacity.rows[0].busy);
    const { rows } = await db.execute({
      sql: `
        SELECT r.*, i.source_key, i.extension FROM textbook_parse_ranges r
        JOIN textbook_imports i USING (textbook_id)
        WHERE r.textbook_id = ? AND i.status IN ('queued', 'processing')
          AND r.status IN ('queued', 'processing') AND r.next_check <= ?
        ORDER BY r.status, r.first_page LIMIT 2
      `,
      args: [id, now],
    });
    const claimed: CloudRange[] = [];
    for (const row of rows) {
      const recovering = row.status === "processing" && typeof row.sandbox_id === "string";
      const starting = row.status === "queued";
      if (starting && free <= 0) continue;
      if (starting) free--;
      const sandboxId = row.sandbox_id ?? `learnly-${id}-${randomUUID()}`;
      const lease = randomUUID();
      const attempt = Number(row.attempt) + (starting ? 1 : 0);
      await db.execute({
        sql: `UPDATE textbook_parse_ranges SET status = 'processing', sandbox_id = ?, lease = ?, attempt = ?, next_check = ?
              WHERE textbook_id = ? AND first_page = ?`,
        args: [sandboxId, lease, attempt, now + 6 * 60_000, id, row.first_page],
      });
      claimed.push({ ...row, sandbox_id: sandboxId, lease, attempt, recovering } as unknown as CloudRange);
    }
    if (claimed.length) {
      await db.execute({
        sql: "UPDATE textbook_imports SET status = 'processing', started_at = coalesce(started_at, ?) WHERE textbook_id = ?",
        args: [now, id],
      });
    }
    return claimed;
  });
}

export async function nextRangeCheck(id: number) {
  const result = await (await cloudDatabase()).execute({
    sql: `SELECT coalesce((SELECT min(CASE WHEN r.status = 'queued' AND capacity.busy >= ?
            THEN max(r.next_check, ?) ELSE r.next_check END)
            FROM textbook_parse_ranges r WHERE r.textbook_id = j.textbook_id
            AND r.status IN ('queued', 'processing')), j.next_check) AS next_check
          FROM textbook_sandbox_jobs j JOIN textbook_imports i USING (textbook_id)
          CROSS JOIN (SELECT ${activeSandboxCount} AS busy) capacity
          WHERE j.textbook_id = ? AND i.status IN ('queued', 'processing')`,
    args: [sandboxLimit, Date.now() + 15_000, id],
  });
  return result.rows.length ? Number(result.rows[0].next_check) : null;
}

export async function savePagePlan(job: CloudRange, total: number) {
  if (job.first_page !== 1 || job.planned || !job.last_page) return;
  const size = job.last_page;
  await cloudTransaction(async db => {
    const changed = await db.execute({
      sql: "UPDATE textbook_parse_ranges SET planned = 1, last_page = ? WHERE textbook_id = ? AND first_page = 1 AND lease = ? AND planned = 0",
      args: [Math.min(size, total), job.textbook_id, job.lease],
    });
    if (!changed.rowsAffected) return;
    const ranges = [];
    for (let first = size + 1; first <= total; first += size) {
      ranges.push({
        sql: "INSERT INTO textbook_parse_ranges (textbook_id, first_page, last_page, planned) VALUES (?, ?, ?, 1)",
        args: [job.textbook_id, first, Math.min(first + size - 1, total)],
      });
    }
    for (let offset = 0; offset < ranges.length; offset += 100) {
      await db.batch(ranges.slice(offset, offset + 100));
    }
    await updateBookStatus(db, job.textbook_id);
  });
  job.planned = 1;
  job.last_page = Math.min(size, total);
}

export async function rescheduleRange(job: CloudRange, commandId: string) {
  await (await cloudDatabase()).execute({
    sql: `UPDATE textbook_parse_ranges SET command_id = ?, lease = NULL, next_check = ?
          WHERE textbook_id = ? AND first_page = ? AND lease = ?`,
    args: [commandId, Date.now() + (job.planned ? 30_000 : 10_000), job.textbook_id, job.first_page, job.lease],
  });
}

async function updateBookStatus(db: Transaction, id: number) {
  const { rows } = await db.execute({
    sql: "SELECT status, message, keep_source FROM textbook_parse_ranges WHERE textbook_id = ? ORDER BY first_page",
    args: [id],
  });
  const done = rows.filter(row => row.status === "complete").length;
  if (rows.some(row => row.status === "queued" || row.status === "processing")) {
    const restarting = rows.some(row => row.status === "queued" && Number(row.attempt) > 0);
    await db.execute({
      sql: "UPDATE textbook_imports SET message = ? WHERE textbook_id = ?",
      args: [`${done} of ${rows.length} parsing jobs complete.${restarting ? " A range will retry automatically." : ""}`, id],
    });
    return;
  }
  const failure = rows.find(row => row.status === "failed" && row.message);
  const hasText = !failure && (await db.execute({
    sql: "SELECT 1 FROM textbook_passages WHERE textbook_id = ? AND length(trim(text)) > 0 LIMIT 1", args: [id],
  })).rows.length > 0;
  const ready = !failure && hasText;
  const warnings = rows.map(row => row.message).filter(Boolean).join(" ");
  const message = ready ? warnings || null : failure?.message ?? "MinerU found no searchable textbook text.";
  const retainDays = ready ? (rows.some(row => Boolean(row.keep_source)) ? 7 : 0) : 1;
  await db.batch([
    { sql: "UPDATE textbook_imports SET status = ?, message = ?, started_at = NULL WHERE textbook_id = ?", args: [ready ? "review" : "failed", message, id] },
    { sql: "UPDATE textbook_sandbox_jobs SET next_check = ? WHERE textbook_id = ?", args: [Date.now() + retainDays * 86_400_000, id] },
  ]);
}

export async function failRange(job: CloudRange, message: string, retry: boolean) {
  await cloudTransaction(async db => {
    const priorFailure = await db.execute({
      sql: "SELECT 1 FROM textbook_parse_ranges WHERE textbook_id = ? AND status = 'failed' LIMIT 1", args: [job.textbook_id],
    });
    const retrying = retry && job.attempt < 3 && priorFailure.rows.length === 0;
    const changed = await db.execute({
      sql: `UPDATE textbook_parse_ranges SET sandbox_id = NULL, command_id = NULL, lease = NULL,
              status = ?, message = ?, next_check = ?
            WHERE textbook_id = ? AND first_page = ? AND lease = ?`,
      args: [retrying ? "queued" : "failed", retrying ? null : message, Date.now() + job.attempt * 60_000,
        job.textbook_id, job.first_page, job.lease],
    });
    if (!changed.rowsAffected) return;
    if (!retrying) {
      await db.execute({
        sql: "UPDATE textbook_parse_ranges SET status = 'failed' WHERE textbook_id = ? AND status = 'queued'",
        args: [job.textbook_id],
      });
    }
    await updateBookStatus(db, job.textbook_id);
  });
}

export async function finishRange(job: CloudRange, passages: ParsedPassage[], message: string | null, keepSource: boolean) {
  await cloudTransaction(async db => {
    const changed = await db.execute({
      sql: `UPDATE textbook_parse_ranges SET status = 'complete', sandbox_id = NULL, command_id = NULL,
              lease = NULL, message = ?, keep_source = ?
            WHERE textbook_id = ? AND first_page = ? AND lease = ?`,
      args: [message, Number(keepSource), job.textbook_id, job.first_page, job.lease],
    });
    if (!changed.rowsAffected) return;
    const result = await db.execute("SELECT coalesce(max(id), 0) AS last_id FROM textbook_passages");
    let passageId = Number(result.rows[0].last_id);
    for (let offset = 0; offset < passages.length; offset += 100) {
      const section = passages.slice(offset, offset + 100);
      const batch = section.map(passage => ({
        sql: "INSERT INTO textbook_passages (id, textbook_id, page, heading, kind, text) VALUES (?, ?, ?, ?, ?, ?)",
        args: [++passageId, job.textbook_id, passage.page, passage.heading, passage.kind, passage.text],
      }));
      await db.batch(batch);
      for (const [index, passage] of section.entries()) {
        for (const image of passage.figures) {
          await db.execute({
            sql: "INSERT INTO textbook_figures (passage_id, image) VALUES (?, ?)",
            args: [batch[index].args[0], image],
          });
        }
      }
    }
    await updateBookStatus(db, job.textbook_id);
  });
}
