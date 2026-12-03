import { createClient, type InStatement, type Transaction } from "@libsql/client";
import { teacherDatabase, teacherSchema } from "./teacher-db.ts";

export function hostedTextbooks() {
  return process.env.VERCEL === "1" || Boolean(process.env.TURSO_DATABASE_URL);
}

const cloudSchema = `
  CREATE TABLE IF NOT EXISTS textbook_sandbox_jobs (
    textbook_id INTEGER PRIMARY KEY REFERENCES textbooks(id) ON DELETE CASCADE,
    sandbox_id TEXT,
    command_id TEXT,
    next_check INTEGER NOT NULL DEFAULT 0,
    lease TEXT,
    source_deleted INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS textbook_parse_ranges (
    textbook_id INTEGER NOT NULL REFERENCES textbook_sandbox_jobs(textbook_id) ON DELETE CASCADE,
    first_page INTEGER NOT NULL,
    last_page INTEGER,
    planned INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'queued',
    attempt INTEGER NOT NULL DEFAULT 0,
    sandbox_id TEXT,
    command_id TEXT,
    lease TEXT,
    next_check INTEGER NOT NULL DEFAULT 0,
    message TEXT,
    keep_source INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (textbook_id, first_page)
  );
  CREATE INDEX IF NOT EXISTS textbook_ranges_status ON textbook_parse_ranges(status);
`;

let startup: ReturnType<typeof connect> | undefined;

async function connect() {
  const url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;
  if (!url || !authToken) throw new Error("Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN.");
  const client = createClient({ url, authToken });
  try {
    await client.executeMultiple(teacherSchema + cloudSchema);
    return client;
  } catch (error) {
    client.close();
    throw error;
  }
}

export function cloudDatabase() {
  startup ??= connect().catch(error => {
    startup = undefined;
    throw error;
  });
  return startup;
}

export async function cloudTransaction<T>(operation: (transaction: Transaction) => Promise<T>) {
  const transaction = await (await cloudDatabase()).transaction("write");
  try {
    const result = await operation(transaction);
    await transaction.commit();
    return result;
  } finally {
    transaction.close();
  }
}

type Value = string | number | null;
export async function teacherRow<T>(sql: string, ...args: Value[]) {
  const row = hostedTextbooks()
    ? (await (await cloudDatabase()).execute({ sql, args })).rows[0]
    : teacherDatabase().prepare(sql).get(...args);
  return row as T | undefined;
}

export async function teacherWrite(sql: string, ...args: Value[]) {
  if (hostedTextbooks()) return (await (await cloudDatabase()).execute({ sql, args })).rowsAffected;
  return teacherDatabase().prepare(sql).run(...args).changes;
}

export async function rotateTeacherPassword(id: number, previous: string, next: string) {
  const statements = [
    { sql: "UPDATE teachers SET password_hash = ? WHERE id = ? AND password_hash = ?", args: [next, id, previous] },
    { sql: "DELETE FROM teacher_sessions WHERE teacher_id = ? AND changes() > 0", args: [id] },
  ] satisfies InStatement[];
  if (hostedTextbooks()) {
    await (await cloudDatabase()).batch(statements, "write");
    return;
  }
  const database = teacherDatabase();
  database.exec("BEGIN IMMEDIATE");
  try {
    for (const { sql, args } of statements) database.prepare(sql).run(...args);
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}
