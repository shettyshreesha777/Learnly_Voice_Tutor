import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { cookies } from "next/headers";
import { rotateTeacherPassword, teacherRow, teacherWrite } from "./cloud-db";

const deriveKey = promisify(scrypt);
const sessionName = "learnly_teacher";
const sessionSeconds = 8 * 60 * 60;
const isProduction = process.env.NODE_ENV === "production";
type Teacher = { id: number; username: string; password_hash: string };

function sessionHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

async function passwordHash(password: string) {
  const salt = randomBytes(16).toString("hex");
  const hash = await deriveKey(password, salt, 64) as Buffer;
  return `${salt}:${hash.toString("hex")}`;
}

async function passwordMatches(password: string, stored: string) {
  const [salt, hash] = stored.split(":");
  const expected = Buffer.from(hash, "hex");
  const actual = await deriveKey(password, salt, expected.length) as Buffer;
  return timingSafeEqual(actual, expected);
}

let setup: Promise<void> | undefined;

function configuredPassword() {
  const password = process.env.LEARNLY_ADMIN_PASSWORD || (isProduction ? "" : "admin");
  if (password.length > 256 || (isProduction && (password === "admin" || password.length < 12))) return "";
  return password;
}

async function seedAdmin() {
  const configured = process.env.LEARNLY_ADMIN_PASSWORD;
  const password = configuredPassword();
  if (!password) return;

  const existing = await teacherRow<Teacher>("SELECT * FROM teachers WHERE username = 'admin'");
  if (!existing) {
    await teacherWrite("INSERT OR IGNORE INTO teachers (username, password_hash) VALUES ('admin', ?)", await passwordHash(password));
  } else if (configured && !(await passwordMatches(configured, existing.password_hash))) {
    await rotateTeacherPassword(existing.id, existing.password_hash, await passwordHash(configured));
  }
}

function adminReady() {
  setup ??= seedAdmin().catch(error => {
    setup = undefined;
    throw error;
  });
  return setup;
}

export async function signInTeacher(username: string, password: string) {
  if (!configuredPassword() || !username || username.length > 100 || !password || password.length > 256) return false;
  await adminReady();
  const teacher = await teacherRow<Teacher>("SELECT * FROM teachers WHERE username = ?", username);
  if (!teacher || (isProduction && password === "admin") || !(await passwordMatches(password, teacher.password_hash))) return false;

  const token = randomBytes(32).toString("hex");
  const now = Date.now();
  await teacherWrite("DELETE FROM teacher_sessions WHERE expires_at <= ?", now);
  await teacherWrite("INSERT INTO teacher_sessions (token_hash, teacher_id, expires_at) VALUES (?, ?, ?)",
    sessionHash(token), teacher.id, now + sessionSeconds * 1000);
  (await cookies()).set(sessionName, token, {
    httpOnly: true, secure: isProduction, sameSite: "lax", path: "/", maxAge: sessionSeconds,
  });
  return true;
}

export async function currentTeacher() {
  const token = (await cookies()).get(sessionName)?.value;
  if (!configuredPassword() || !token || !/^[a-f0-9]{64}$/.test(token)) return null;
  await adminReady();
  const teacher = await teacherRow<Pick<Teacher, "id" | "username">>(`
    SELECT teachers.id, teachers.username FROM teacher_sessions
    JOIN teachers ON teachers.id = teacher_sessions.teacher_id
    WHERE token_hash = ? AND expires_at > ?
  `, sessionHash(token), Date.now());
  return teacher ?? null;
}

export async function signOutTeacher() {
  const jar = await cookies();
  const token = jar.get(sessionName)?.value;
  if (token && /^[a-f0-9]{64}$/.test(token)) {
    await teacherWrite("DELETE FROM teacher_sessions WHERE token_hash = ?", sessionHash(token));
  }
  jar.delete(sessionName);
}
