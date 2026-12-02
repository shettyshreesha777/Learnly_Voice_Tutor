import { NextRequest } from "next/server";
import { deleteDocument } from "@/lib/kb";
import { currentTeacher } from "@/lib/teacher-auth";

export async function DELETE(request: NextRequest) {
  if (!(await currentTeacher())) return Response.json({ error: "Teacher sign-in required." }, { status: 401 });
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return Response.json({ error: "Missing id." }, { status: 400 });
  return await deleteDocument(id) ? Response.json({ ok: true }) : Response.json({ error: "Not found." }, { status: 404 });
}
