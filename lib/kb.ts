import { promises as fs } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export type Category = "curriculum" | "safety";
type Chunk = {
  id: string;
  documentId: string;
  filename: string;
  category: Category;
  text: string;
  terms: string[];
  uploadedAt: string;
};
type Store = { chunks: Chunk[] };

const dir = path.resolve(process.env.KB_DATA_DIR || "./data");
const file = path.join(dir, "knowledge-base.json");

function terms(value: string) {
  return Array.from(new Set(
    value.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((part) => part.length > 1),
  ));
}

function splitText(value: string) {
  const normalized = value.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
  const output: string[] = [];
  let start = 0;
  while (start < normalized.length) {
    let end = Math.min(start + 1100, normalized.length);
    if (end < normalized.length) {
      const cut = Math.max(normalized.lastIndexOf("\n", end), normalized.lastIndexOf(" ", end));
      if (cut > start + 700) end = cut;
    }
    const chunk = normalized.slice(start, end).trim();
    if (chunk) output.push(chunk);
    if (end >= normalized.length) break;
    start = Math.max(start + 1, end - 140);
  }
  return output;
}

async function read(): Promise<Store> {
  await fs.mkdir(dir, { recursive: true });
  try {
    const parsed = JSON.parse(await fs.readFile(file, "utf8")) as Store;
    return parsed && Array.isArray(parsed.chunks) ? parsed : { chunks: [] };
  } catch {
    return { chunks: [] };
  }
}

async function write(store: Store) {
  await fs.mkdir(dir, { recursive: true });
  const temporaryFile = `${file}.tmp`;
  await fs.writeFile(temporaryFile, JSON.stringify(store, null, 2), "utf8");
  await fs.rename(temporaryFile, file);
}

export async function addDocument(filename: string, category: Category, text: string) {
  const documentId = crypto.randomUUID();
  const uploadedAt = new Date().toISOString();
  const parts = splitText(text);
  if (!parts.length) throw new Error("No readable text found.");
  const chunks = parts.map((chunkText, index): Chunk => ({
    id: `${documentId}-${index}`,
    documentId,
    filename,
    category,
    text: chunkText,
    terms: terms(chunkText),
    uploadedAt,
  }));
  const store = await read();
  store.chunks.push(...chunks);
  await write(store);
  return { id: documentId, filename, category, chunks: chunks.length, uploadedAt };
}

export async function listDocuments() {
  const store = await read();
  const documents = new Map<string, { id: string; filename: string; category: Category; chunks: number; uploadedAt: string }>();
  for (const chunk of store.chunks) {
    const document = documents.get(chunk.documentId) || {
      id: chunk.documentId,
      filename: chunk.filename,
      category: chunk.category,
      chunks: 0,
      uploadedAt: chunk.uploadedAt,
    };
    document.chunks++;
    documents.set(chunk.documentId, document);
  }
  return [...documents.values()].sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
}

export async function deleteDocument(documentId: string) {
  const store = await read();
  const originalCount = store.chunks.length;
  store.chunks = store.chunks.filter((chunk) => chunk.documentId !== documentId);
  if (store.chunks.length === originalCount) return false;
  await write(store);
  return true;
}

export async function retrieve(query: string, category: Category, limit = 5) {
  const store = await read();
  const queryTerms = terms(query);
  return store.chunks
    .filter((chunk) => chunk.category === category)
    .map((chunk) => {
      const indexedTerms = new Set(chunk.terms);
      let score = 0;
      for (const term of queryTerms) if (indexedTerms.has(term)) score += term.length > 5 ? 2 : 1;
      if (query && chunk.text.toLowerCase().includes(query.toLowerCase())) score += 5;
      return { ...chunk, score };
    })
    .filter((chunk) => chunk.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
