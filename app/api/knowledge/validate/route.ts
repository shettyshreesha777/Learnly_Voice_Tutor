import { currentTeacher } from "@/lib/teacher-auth";
import { validateTextbook } from "@/lib/curriculum";
import { curriculumBoards, textbookLimitBytes } from "@/lib/curriculum-config";
import { hostedTextbooks } from "@/lib/cloud-db";

export async function POST(request: Request) {
  if (!(await currentTeacher())) return Response.json({ error: "Teacher sign-in required." }, { status: 401 });
  const selection = await request.json().catch(() => null);
  if (typeof selection?.board !== "string" || typeof selection.grade !== "string" ||
      typeof selection.subject !== "string" || typeof selection.filename !== "string") {
    return Response.json({ error: "Select a board, class, subject, and textbook file." }, { status: 400 });
  }
  const error = validateTextbook(selection, curriculumBoards(), textbookLimitBytes(hostedTextbooks() ? 100 : 15));
  return error ? Response.json({ error }, { status: 400 }) : Response.json({ ready: true });
}
