import { currentTeacher } from "@/lib/teacher-auth";
import { curriculumBoards, textbookLimitBytes } from "@/lib/curriculum-config";
import { TEXTBOOK_EXTENSIONS, validateTextbook } from "@/lib/curriculum";
import { enqueueTextbook } from "@/lib/textbook-store";
import { hostedTextbooks } from "@/lib/cloud-db";

export async function POST(request: Request) {
  const teacher = await currentTeacher();
  if (!teacher) return Response.json({ error: "Teacher sign-in required." }, { status: 401 });
  if (hostedTextbooks()) return Response.json({ error: "Upload textbooks through the teacher library." }, { status: 409 });
  const contentType = request.headers.get("content-type");
  if (!request.body || !contentType?.startsWith("multipart/form-data;")) {
    return Response.json({ error: "Choose a textbook file." }, { status: 400 });
  }
  const limit = textbookLimitBytes();
  const envelopeLimit = limit + 64 * 1024;
  const tooLarge = () => Response.json({ error: `Choose a file up to ${limit / 1024 ** 2} MB.` }, { status: 413 });
  if (Number(request.headers.get("content-length")) > envelopeLimit) return tooLarge();

  let size = 0;
  let form: FormData;
  try {
    const bounded = request.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        size += chunk.byteLength;
        if (size > envelopeLimit) controller.error(new Error("Upload size limit exceeded"));
        else controller.enqueue(chunk);
      },
    }));
    form = await new Response(bounded, { headers: { "Content-Type": contentType } }).formData();
  } catch {
    return size > envelopeLimit ? tooLarge() : Response.json({ error: "The upload could not be read." }, { status: 400 });
  }

  const file = form.get("file");
  const board = form.get("board"), grade = form.get("grade"), subject = form.get("subject");
  if (!(file instanceof File) || typeof board !== "string" || typeof grade !== "string" || typeof subject !== "string") {
    return Response.json({ error: "Select a board, class, subject, and textbook file." }, { status: 400 });
  }
  const error = validateTextbook({ board, grade, subject, filename: file.name, size: file.size }, curriculumBoards(), limit);
  if (error) return file.size > limit ? tooLarge() : Response.json({ error }, { status: 400 });
  const extension = TEXTBOOK_EXTENSIONS.find(value => file.name.toLowerCase().endsWith(value))!;
  const header = Buffer.from(await file.slice(0, 1024).arrayBuffer());
  if (extension === ".pdf" ? !header.includes("%PDF-") : (header.length < 4 || header.readUInt32LE() !== 0x04034b50)) {
    return Response.json({ error: "The file contents do not match the selected format." }, { status: 400 });
  }
  const id = await enqueueTextbook(file, { board, grade, subject }, teacher.id, extension);
  return Response.json({ id, status: "queued" }, { status: 202 });
}
