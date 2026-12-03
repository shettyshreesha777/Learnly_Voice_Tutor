import { cloudDatabase, hostedTextbooks } from "./cloud-db.ts";
import * as local from "./textbook-store.ts";
import type { Textbook, TextbookPassage, TextbookSearchResult } from "./textbook-store.ts";

async function rows<T>(sql: string, args: (number | string)[] = []) {
  return (await (await cloudDatabase()).execute({ sql, args })).rows as unknown as T[];
}

export async function listTextbooks() {
  if (!hostedTextbooks()) return local.listTextbooks();
  return rows<Textbook>(local.bookQuery + " ORDER BY t.id DESC");
}

export async function textbookPreview(id: number, after: number) {
  if (!hostedTextbooks()) return local.textbookPreview(id, after);
  const [book] = await rows<Textbook>(local.bookQuery + " WHERE t.id = ?", [id]);
  if (!book) return null;
  const [cursor] = after ? await rows<{ page: number | null }>(
    "SELECT page FROM textbook_passages WHERE textbook_id = ? AND id = ?", [id, after],
  ) : [];
  if (after && !cursor) return { book, passages: [], hasMore: false };
  const page = cursor?.page ?? 0;
  const passages = await rows<TextbookPassage>(`
    SELECT ${local.passageFields} FROM textbook_passages p
    WHERE p.textbook_id = ? AND (coalesce(p.page, 0), p.id) > (?, ?)
    ORDER BY coalesce(p.page, 0), p.id LIMIT 31
  `, [id, page, after]);
  return { book, passages: passages.slice(0, 30), hasMore: passages.length > 30 };
}

export async function textbookFigure(id: number) {
  if (!hostedTextbooks()) return local.textbookFigure(id);
  const [figure] = await rows<{ image: ArrayBuffer }>("SELECT image FROM textbook_figures WHERE id = ?", [id]);
  return figure ? new Uint8Array(figure.image) : undefined;
}

export async function publishTextbook(id: number) {
  if (!hostedTextbooks()) return local.publishTextbook(id);
  const result = await (await cloudDatabase()).execute({
    sql: "UPDATE textbook_imports SET status = 'published' WHERE textbook_id = ? AND status = 'review'",
    args: [id],
  });
  return result.rowsAffected > 0;
}

export async function searchTextbooks(
  scope: Parameters<typeof local.searchTextbooks>[0], question: string,
): Promise<TextbookSearchResult> {
  if (!hostedTextbooks()) return local.searchTextbooks(scope, question);
  const keys = [scope.board, scope.grade, scope.subject];
  const [book] = await rows<Textbook>(local.publishedBookQuery, keys);
  if (!book) return { status: "no_textbook", passages: [] };
  const query = local.textbookSearchQuery(question);
  const passages = query ? await rows<TextbookSearchResult["passages"][number]>(local.publishedPassagesQuery, [query, ...keys]) : [];
  return { status: passages.length ? "match" : "no_match", passages };
}
