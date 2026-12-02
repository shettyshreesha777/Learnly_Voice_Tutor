import { handleCallback } from "@vercel/queue";
import { deleteCompletedSources, nextCloudTextbookCheck, processCloudTextbook } from "@/lib/textbook-cloud-jobs";

export const runtime = "nodejs";
export const maxDuration = 300;

class TextbookStillProcessing extends Error {
  constructor(readonly delaySeconds: number) {
    super("Textbook parsing is still in progress.");
  }
}

const consumeTextbook = handleCallback<{ id: number }>(async message => {
  if (!message || !Number.isSafeInteger(message.id) || message.id <= 0) return;
  await processCloudTextbook(message.id);
  const nextCheck = await nextCloudTextbookCheck(message.id);
  if (nextCheck !== null) {
    throw new TextbookStillProcessing(Math.max(5, Math.ceil((nextCheck - Date.now()) / 1000)));
  }
  await deleteCompletedSources();
}, {
  retry: (error, metadata) => ({
    afterSeconds: error instanceof TextbookStillProcessing ? error.delaySeconds : Math.min(300, 15 * metadata.deliveryCount),
  }),
});

export function POST(request: Request) {
  return consumeTextbook(request);
}
