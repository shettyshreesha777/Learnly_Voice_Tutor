import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

let connection: DatabaseSync | undefined;

export function knowledgeDirectory() {
  return path.resolve(process.env.KB_DATA_DIR || "./data");
}

export function teacherDatabase() {
  if (connection) return connection;

  const directory = knowledgeDirectory();
  mkdirSync(directory, { recursive: true });
  const database = new DatabaseSync(path.join(directory, "learnly.sqlite"));
  try {
    database.exec("PRAGMA busy_timeout = 5000;");
    database.exec(teacherSchema);
  } catch (error) {
    database.close();
    throw error;
  }
  connection = database;
  return connection;
}

export const teacherSchema = `
      CREATE TABLE IF NOT EXISTS teachers (
        id INTEGER PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS teacher_sessions (
        token_hash TEXT PRIMARY KEY,
        teacher_id INTEGER NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS textbooks (
        id INTEGER PRIMARY KEY,
        title TEXT NOT NULL,
        original_filename TEXT NOT NULL,
        board TEXT NOT NULL CHECK (length(trim(board)) > 0),
        grade TEXT NOT NULL CHECK (length(trim(grade)) > 0),
        subject TEXT NOT NULL CHECK (length(trim(subject)) > 0),
        uploaded_by INTEGER NOT NULL REFERENCES teachers(id),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS textbooks_scope ON textbooks(board, grade, subject);
      CREATE TABLE IF NOT EXISTS textbook_imports (
        textbook_id INTEGER PRIMARY KEY REFERENCES textbooks(id) ON DELETE CASCADE,
        source_key TEXT NOT NULL UNIQUE,
        extension TEXT NOT NULL CHECK (extension IN ('.pdf', '.docx')),
        status TEXT NOT NULL CHECK (status IN ('queued', 'processing', 'review', 'published', 'failed')),
        attempt INTEGER NOT NULL DEFAULT 0,
        started_at INTEGER,
        message TEXT
      );
      CREATE TABLE IF NOT EXISTS textbook_passages (
        id INTEGER PRIMARY KEY,
        textbook_id INTEGER NOT NULL REFERENCES textbooks(id) ON DELETE CASCADE,
        page INTEGER,
        heading TEXT NOT NULL,
        kind TEXT NOT NULL,
        text TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS textbook_passages_book ON textbook_passages(textbook_id);
      CREATE TABLE IF NOT EXISTS textbook_figures (
        id INTEGER PRIMARY KEY,
        passage_id INTEGER NOT NULL REFERENCES textbook_passages(id) ON DELETE CASCADE,
        image BLOB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS textbook_figures_passage ON textbook_figures(passage_id);
      CREATE VIRTUAL TABLE IF NOT EXISTS textbook_search USING fts5(
        text, heading, content='textbook_passages', content_rowid='id',
        tokenize="unicode61 remove_diacritics 0 categories 'L* N* M*'"
      );
      CREATE TRIGGER IF NOT EXISTS textbook_passage_index_insert AFTER INSERT ON textbook_passages BEGIN
        INSERT INTO textbook_search(rowid, text, heading) VALUES (new.id, new.text, new.heading);
      END;
      CREATE TRIGGER IF NOT EXISTS textbook_passage_index_delete AFTER DELETE ON textbook_passages BEGIN
        INSERT INTO textbook_search(textbook_search, rowid, text, heading)
          VALUES ('delete', old.id, old.text, old.heading);
      END;
    `;
