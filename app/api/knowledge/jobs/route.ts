import { deleteCompletedSources, dueCloudTextbooks } from "@/lib/textbook-cloud-jobs";
import { dispatchTextbook } from "@/lib/textbook-queue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response(null, { status: 401 });
  }
  try {
    for (const id of await dueCloudTextbooks()) await dispatchTextbook(id);
  } finally {
    await deleteCompletedSources();
  }
  return new Response(null, { status: 204 });
}
