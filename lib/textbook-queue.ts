import { send } from "@vercel/queue";

export const textbookQueue = "textbook-parsing";

export async function dispatchTextbook(id: number) {
  await send(textbookQueue, { id });
}
