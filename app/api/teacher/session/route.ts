import { NextRequest } from "next/server";
import { signInTeacher, signOutTeacher } from "@/lib/teacher-auth";

function crossSite(request: NextRequest) {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite === "same-origin") return false;
  if (fetchSite === "cross-site" || fetchSite === "same-site") return true;
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    const url = new URL(origin);
    return origin !== request.nextUrl.origin && url.host !== request.headers.get("host");
  } catch {
    return true;
  }
}

export async function POST(request: NextRequest) {
  if (crossSite(request)) return Response.json({ error: "Request must come from Learnly." }, { status: 403 });
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return Response.json({ error: "Enter a username and password." }, { status: 415 });
  }
  const credentials = await request.json().catch(() => null);
  if (typeof credentials?.username !== "string" || typeof credentials.password !== "string") {
    return Response.json({ error: "Enter a username and password." }, { status: 400 });
  }
  if (!(await signInTeacher(credentials.username.trim(), credentials.password))) {
    return Response.json({ error: "Username or password is incorrect." }, { status: 401 });
  }
  return Response.json({ ok: true });
}

export async function DELETE(request: NextRequest) {
  if (crossSite(request)) return Response.json({ error: "Request must come from Learnly." }, { status: 403 });
  await signOutTeacher();
  return Response.json({ ok: true });
}
