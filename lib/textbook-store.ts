import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { knowledgeDirectory, teacherDatabase } from "./teacher-db.ts";

type Scope = { board: string; grade: string; subject: string };
type Extension = ".pdf" | ".docx";
export type Textbook = Scope & {
  id: number;
  title: string;
  original_filename: string;
  status: "queued" | "processing" | "review" | "published" | "failed";
  message: string | null;
};
export type TextbookJob = { textbook_id: number; source_key: string; extension: Extension; attempt: number };
export type ParsedPassage = { page: number | null; heading: string; kind: string; text: string; figures: Uint8Array[] };
export type TextbookPassage = Omit<ParsedPassage, "figures"> & { id: number; figure_ids: string | null };
export type TextbookSearchResult = {
  status: "match" | "no_match" | "no_textbook";
  passages: (TextbookPassage & { title: string })[];
};

export function textbookStaging() {
  return path.join(knowledgeDirectory(), "textbook-staging");
}

export function sourcePath(job: Pick<TextbookJob, "source_key" | "extension">) {
  return path.join(textbookStaging(), job.source_key + job.extension);
}

function transaction<T>(operation: (db: ReturnType<typeof teacherDatabase>) => T) {
  const db = teacherDatabase();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = operation(db);
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export async function enqueueTextbook(file: File, scope: Scope, teacherId: number, extension: Extension) {
  const source_key = randomUUID();
  const source = sourcePath({ source_key, extension });
  const filename = path.win32.basename(file.name);
  const title = filename.slice(0, -extension.length).trim() || "Untitled textbook";
  await mkdir(textbookStaging(), { recursive: true });
  try {
    await writeFile(source, new Uint8Array(await file.arrayBuffer()), { flag: "wx", mode: 0o600 });
    return transaction(db => {
      const { lastInsertRowid } = db.prepare(`
        INSERT INTO textbooks (title, original_filename, board, grade, subject, uploaded_by)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(title, filename, scope.board, scope.grade, scope.subject, teacherId);
      db.prepare("INSERT INTO textbook_imports (textbook_id, source_key, extension, status) VALUES (?, ?, ?, 'queued')")
        .run(lastInsertRowid, source_key, extension);
      return Number(lastInsertRowid);
    });
  } catch (error) {
    await unlink(source).catch(() => undefined);
    throw error;
  }
}

export function claimTextbook(staleBefore: number) {
  return teacherDatabase().prepare(`
    UPDATE textbook_imports
    SET status = 'processing', started_at = ?, attempt = attempt + 1, message = NULL
    WHERE textbook_id = (
      SELECT textbook_id FROM textbook_imports
      WHERE status = 'queued' OR (status = 'processing' AND started_at < ?)
      ORDER BY textbook_id LIMIT 1
    )
    RETURNING textbook_id, source_key, extension, attempt
  `).get(Date.now(), staleBefore) as TextbookJob | undefined;
}

export function reportTextbookProgress(job: TextbookJob, message: string) {
  teacherDatabase().prepare(`
    UPDATE textbook_imports SET message = ?
    WHERE textbook_id = ? AND status = 'processing' AND attempt = ?
  `).run(message, job.textbook_id, job.attempt);
}

export function finishTextbook(job: TextbookJob, passages: ParsedPassage[], message: string | null) {
  return transaction(db => {
    const change = db.prepare(`
      UPDATE textbook_imports SET status = 'review', message = ?, started_at = NULL
      WHERE textbook_id = ? AND status = 'processing' AND attempt = ?
    `).run(message, job.textbook_id, job.attempt);
    if (!change.changes) return false;
    const insertPassage = db.prepare("INSERT INTO textbook_passages (textbook_id, page, heading, kind, text) VALUES (?, ?, ?, ?, ?)");
    const insertFigure = db.prepare("INSERT INTO textbook_figures (passage_id, image) VALUES (?, ?)");
    for (const passage of passages) {
      const { lastInsertRowid } = insertPassage.run(job.textbook_id, passage.page, passage.heading, passage.kind, passage.text);
      for (const figure of passage.figures) insertFigure.run(lastInsertRowid, figure);
    }
    return true;
  });
}

export function failTextbook(job: TextbookJob, message: string) {
  return Boolean(teacherDatabase().prepare(`
    UPDATE textbook_imports SET status = 'failed', message = ?, started_at = NULL
    WHERE textbook_id = ? AND status = 'processing' AND attempt = ?
  `).run(message, job.textbook_id, job.attempt).changes);
}

export function activeSourceKeys() {
  return new Set(teacherDatabase().prepare("SELECT source_key FROM textbook_imports WHERE status IN ('queued', 'processing')")
    .all().map(row => row.source_key));
}

export const bookQuery = `
  SELECT t.id, t.title, t.original_filename, t.board, t.grade, t.subject, i.status, i.message
  FROM textbooks t JOIN textbook_imports i ON i.textbook_id = t.id
`;

export const passageFields = `
  p.id, p.page, p.heading, p.kind, p.text,
  (SELECT group_concat(id) FROM (
    SELECT id FROM textbook_figures WHERE passage_id = p.id ORDER BY id
  )) AS figure_ids
`;

export function listTextbooks() {
  return teacherDatabase().prepare(bookQuery + " ORDER BY t.id DESC").all() as Textbook[];
}

export function textbookPreview(id: number, after: number) {
  const db = teacherDatabase();
  const book = db.prepare(bookQuery + " WHERE t.id = ?").get(id) as Textbook | undefined;
  if (!book) return null;
  const passages = db.prepare(`
    SELECT ${passageFields} FROM textbook_passages p
    WHERE p.textbook_id = ? AND p.id > ? ORDER BY p.id LIMIT 31
  `).all(id, after) as TextbookPassage[];
  return { book, passages: passages.slice(0, 30), hasMore: passages.length > 30 };
}

export function textbookFigure(id: number) {
  return teacherDatabase().prepare("SELECT image FROM textbook_figures WHERE id = ?").get(id)?.image as Uint8Array<ArrayBuffer> | undefined;
}

export function publishTextbook(id: number) {
  return Boolean(teacherDatabase().prepare("UPDATE textbook_imports SET status = 'published' WHERE textbook_id = ? AND status = 'review'").run(id).changes);
}

export function textbookSearchQuery(question: string) {
  const stopWords = new Set(["what", "is", "the", "of", "a", "an", "how", "are", "do", "to", "in", "and", "please", "explain"]);
  const words = [...new Set(question.normalize("NFC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])]
    .filter(word => !stopWords.has(word)).slice(0, 24);
  return words.map(word => `"${word}"`).join(" OR ");
}

export const publishedBookQuery = bookQuery + " WHERE t.board = ? AND t.grade = ? AND t.subject = ? AND i.status = 'published' LIMIT 1";

export const publishedPassagesQuery = `
    SELECT ${passageFields}, t.title
    FROM textbook_search s JOIN textbook_passages p ON p.id = s.rowid
    JOIN textbooks t ON t.id = p.textbook_id JOIN textbook_imports i ON i.textbook_id = t.id
    WHERE textbook_search MATCH ? AND t.board = ? AND t.grade = ? AND t.subject = ? AND i.status = 'published'
    ORDER BY rank, p.id LIMIT 8
  `;

export function searchTextbooks(scope: Scope, question: string): TextbookSearchResult {
  const db = teacherDatabase();
  const keys = [scope.board, scope.grade, scope.subject] as const;
  const hasBook = db.prepare(publishedBookQuery).get(...keys);
  const query = textbookSearchQuery(question);
  if (!hasBook || !query) return { status: hasBook ? "no_match" : "no_textbook", passages: [] };
  const passages = db.prepare(publishedPassagesQuery).all(query, ...keys) as TextbookSearchResult["passages"];
  return { status: passages.length ? "match" : "no_match", passages };
}
