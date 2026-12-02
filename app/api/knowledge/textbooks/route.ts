import { NextRequest } from "next/server";
import { currentTeacher } from "@/lib/teacher-auth";
import { curriculumBoards } from "@/lib/curriculum-config";
import { GRADES, SUBJECTS } from "@/lib/curriculum";
import { listTextbooks, publishTextbook, searchTextbooks, textbookFigure, textbookPreview } from "@/lib/textbook-library";

const privateHeaders = { "Cache-Control": "no-store" };
const unauthorized = () => Response.json({ error: "Teacher sign-in required." }, { status: 401 });

export async function GET(request: NextRequest) {
  if (!(await currentTeacher())) return unauthorized();
  const params = request.nextUrl.searchParams;
  const json = (data: unknown) => Response.json(data, { headers: privateHeaders });
  if (params.has("figure")) {
    const figure = await textbookFigure(Number(params.get("figure")));
    return figure ? new Response(figure, { headers: { ...privateHeaders, "Content-Type": "image/webp", "X-Content-Type-Options": "nosniff" } })
      : new Response(null, { status: 404 });
  }
  if (params.has("id")) {
    const preview = await textbookPreview(Number(params.get("id")), Number(params.get("after") || "0"));
    return preview ? json(preview) : Response.json({ error: "Textbook not found." }, { status: 404 });
  }
  if (params.has("question")) {
    const board = params.get("board") ?? "", grade = params.get("grade") ?? "", subject = params.get("subject") ?? "";
    const question = params.get("question")?.trim() ?? "";
    if (!curriculumBoards().includes(board) || !GRADES.includes(grade) || !SUBJECTS.includes(subject) || !question || question.length > 4000) {
      return Response.json({ error: "Choose a board, class, and subject and enter a question." }, { status: 400 });
    }
    return json(await searchTextbooks({ board, grade, subject }, question));
  }
  return json({ textbooks: await listTextbooks() });
}

export async function POST(request: Request) {
  if (!(await currentTeacher())) return unauthorized();
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return Response.json({ error: "Expected JSON." }, { status: 415 });
  }
  const body = await request.json().catch(() => null);
  const id = body?.id;
  if (!Number.isSafeInteger(id) || id <= 0) return Response.json({ error: "Choose a textbook." }, { status: 400 });
  if (!(await publishTextbook(id))) return Response.json({ error: "The textbook is not ready to publish." }, { status: 409 });
  return Response.json({ ok: true });
}
