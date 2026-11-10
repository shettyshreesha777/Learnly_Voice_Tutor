import { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const RUNTIME_BASE = "https://apps.sarvam.ai/api/app-runtime";

type RouteContext = { params: Promise<{ path?: string[] }> };

async function proxy(request: NextRequest, context: RouteContext) {
  const key = process.env.SARVAM_API_KEY?.trim();
  if (!key) return Response.json({ error: "Sarvam API key is not configured on the server." }, { status: 503 });

  const { path = [] } = await context.params;
  // Fixed upstream host + validated path prevent this route from becoming an open proxy.
  // All SDK requests are forwarded only to Sarvam's app-runtime API.
  if (path.length > 8 || path.some((segment) => !/^[A-Za-z0-9._-]+$/.test(segment) || segment === "..")) {
    return Response.json({ error: "Invalid Sarvam runtime path." }, { status: 400 });
  }
  if (!["GET", "POST"].includes(request.method)) {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, POST" } });
  }

  const suffix = path.map(encodeURIComponent).join("/");
  const target = `${RUNTIME_BASE}/${suffix}${request.nextUrl.search}`;
  const headers = new Headers({ "X-API-Key": key, Accept: request.headers.get("accept") || "application/json" });
  const contentType = request.headers.get("content-type");
  if (contentType) headers.set("Content-Type", contentType);

  try {
    const upstream = await fetch(target, {
      method: request.method,
      headers,
      body: request.method === "GET" ? undefined : await request.arrayBuffer(),
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(25000),
    });

    const responseHeaders = new Headers({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    const upstreamType = upstream.headers.get("content-type");
    if (upstreamType) responseHeaders.set("Content-Type", upstreamType);
    const retryAfter = upstream.headers.get("retry-after");
    if (retryAfter) responseHeaders.set("Retry-After", retryAfter);

    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch (cause) {
    console.error("Sarvam Voice Agent proxy error:", cause instanceof Error ? cause.message : "unknown error");
    return Response.json({ error: "Unable to reach Sarvam Voice Agents runtime." }, { status: 502 });
  }
}

export const GET = proxy;
export const POST = proxy;
