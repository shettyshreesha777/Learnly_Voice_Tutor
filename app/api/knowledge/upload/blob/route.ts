import { randomUUID } from "node:crypto";
import { head, BlobNotFoundError } from "@vercel/blob";
import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";
import { hostedTextbooks } from "@/lib/cloud-db";
import { curriculumBoards, textbookLimitBytes } from "@/lib/curriculum-config";
import { TEXTBOOK_EXTENSIONS, validateTextbook } from "@/lib/curriculum";
import { currentTeacher } from "@/lib/teacher-auth";
import { enqueueCloudTextbook } from "@/lib/textbook-cloud-jobs";
import { dispatchTextbook } from "@/lib/textbook-queue";

export async function POST(request: Request) {
  if (!hostedTextbooks()) return new Response(null, { status: 404 });
  const teacher = await currentTeacher();
  if (!teacher) return Response.json({ error: "Teacher sign-in required." }, { status: 401 });
  const body = await request.json().catch(() => null);
  const { board, grade, subject, filename, size, pathname } = body ?? {};
  if (![board, grade, subject, filename].every(value => typeof value === "string") || filename.length > 255
    || typeof size !== "number") {
    return Response.json({ error: "Select a board, class, subject, and textbook file." }, { status: 400 });
  }
  const limit = textbookLimitBytes(100);
  const error = validateTextbook({ board, grade, subject, filename, size }, curriculumBoards(), limit);
  if (error) return Response.json({ error }, { status: 400 });
  const extension = TEXTBOOK_EXTENSIONS.find(value => filename.toLowerCase().endsWith(value))!;
  const prefix = `textbook-originals/${teacher.id}/`;
  if (pathname === undefined) {
    const destination = `${prefix}${randomUUID()}${extension}`;
    const token = await generateClientTokenFromReadWriteToken({
      pathname: destination, maximumSizeInBytes: size, validUntil: Date.now() + 15 * 60_000,
      addRandomSuffix: false, allowOverwrite: false, ttlDays: 14,
    });
    return Response.json({ pathname: destination, token });
  }
  if (typeof pathname !== "string" || !pathname.startsWith(prefix)
    || !/^[0-9a-f-]{36}\.(pdf|docx)$/.test(pathname.slice(prefix.length)) || !pathname.endsWith(extension)) {
    return Response.json({ error: "Invalid textbook upload." }, { status: 400 });
  }
  const blob = await head(pathname).catch((cause: unknown) => {
    if (cause instanceof BlobNotFoundError) return null;
    throw cause;
  });
  if (!blob || blob.size !== size) return Response.json({ error: "The textbook upload is incomplete." }, { status: 409 });
  const id = await enqueueCloudTextbook({ board, grade, subject, filename, size }, teacher.id, pathname, extension);
  try {
    await dispatchTextbook(id);
  } catch (cause) {
    // The daily recovery job can dispatch any upload already saved in the database.
    console.error("Could not dispatch textbook", id, cause instanceof Error ? cause.name : "Unknown error");
  }
  return Response.json({ id, status: "queued" }, { status: 202 });
}
