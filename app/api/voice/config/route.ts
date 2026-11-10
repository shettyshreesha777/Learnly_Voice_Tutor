import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// These defaults are taken from the user's Sarvam Voice Agent code snippet.
// Environment values can override them without requiring a code change.
const DEFAULT_AGENT_CONFIG = {
  orgId: "01a14879-ce84-771d-99a0-5f92e3f9b7c0",
  workspaceId: "01a14879-ce8b-7f34-b5d2-1620a910c29f",
  appId: "Conversatio-0853fce8-6209",
};

function resolveIdentifier(envName: string, fallback: string) {
  const configured = process.env[envName]?.trim();
  // Ignore the template placeholders from an older .env.local file.
  if (!configured || configured.startsWith("replace_")) return fallback;
  return configured;
}

export async function GET() {
  const apiKey = process.env.SARVAM_API_KEY?.trim();

  if (!apiKey || apiKey.startsWith("replace_")) {
    return NextResponse.json(
      { error: "Set SARVAM_API_KEY in .env.local, then restart the development server." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  // Never return the API key to browser JavaScript.
  return NextResponse.json({
    orgId: resolveIdentifier("SARVAM_ORG_ID", DEFAULT_AGENT_CONFIG.orgId),
    workspaceId: resolveIdentifier("SARVAM_WORKSPACE_ID", DEFAULT_AGENT_CONFIG.workspaceId),
    appId: resolveIdentifier("SARVAM_APP_ID", DEFAULT_AGENT_CONFIG.appId),
  }, { headers: { "Cache-Control": "no-store" } });
}
