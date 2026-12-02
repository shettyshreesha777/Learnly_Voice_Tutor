import { listDocuments } from "@/lib/kb";
import { currentTeacher } from "@/lib/teacher-auth";

export async function GET() {
  if (!(await currentTeacher())) return Response.json({ error: "Teacher sign-in required." }, { status: 401 });
  return Response.json({ documents: await listDocuments() }, { headers: { "Cache-Control": "no-store" } });
}
