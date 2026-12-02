"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";
import type { Textbook, TextbookPassage, TextbookSearchResult } from "@/lib/textbook-store";
import { GRADES, SUBJECTS } from "@/lib/curriculum";
import { TextbookForm } from "./teacher-forms";
import { TextbookPassageContent } from "./textbook-passage";

type Preview = { book: Textbook; passages: TextbookPassage[]; hasMore: boolean };

const endpoint = "/api/knowledge/textbooks";
const statusLabels = {
  queued: "Queued", processing: "Processing", review: "Ready to review", published: "Published", failed: "Failed",
};

async function request(url: string, options?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...options });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || "The textbook request failed.");
  return data;
}

export function TextbookLibrary({ boards, maxBytes, hosted }: { boards: string[]; maxBytes: number; hosted: boolean }) {
  const [books, setBooks] = useState<Textbook[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [search, setSearch] = useState<TextbookSearchResult | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const hasJobs = books.some(book => book.status === "queued" || book.status === "processing");

  const loadBooks = useCallback(async () => {
    try {
      const data = await request(endpoint);
      setBooks(data.textbooks);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load the textbook library.");
    }
  }, []);

  useEffect(() => { void loadBooks(); }, [loadBooks]);
  useEffect(() => {
    if (!hasJobs) return;
    const timer = setInterval(() => void loadBooks(), 2000);
    return () => clearInterval(timer);
  }, [hasJobs, loadBooks]);

  async function run(action: () => Promise<void>) {
    setPending(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The textbook request failed.");
    } finally {
      setPending(false);
    }
  }

  function openPreview(id: number, after = 0) {
    return run(async () => {
      const result: Preview = await request(`${endpoint}?id=${id}&after=${after}`);
      setPreview(previous => after && previous?.book.id === id
        ? { ...result, passages: [...previous.passages, ...result.passages] } : result);
    });
  }

  function publish(id: number) {
    return run(async () => {
      await request(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
      setPreview(previous => previous?.book.id === id ? { ...previous, book: { ...previous.book, status: "published" } } : previous);
      await loadBooks();
    });
  }

  function searchBooks(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const params = new URLSearchParams();
    new FormData(event.currentTarget).forEach((value, key) => params.set(key, String(value)));
    setSearch(null);
    void run(async () => setSearch(await request(`${endpoint}?${params}`)));
  }

  return <>
    <TextbookForm boards={boards} maxBytes={maxBytes} hosted={hosted} onUpload={() => void loadBooks()} />
    <section className="textbook-library">
      <h2>Textbook library</h2>
      {error && <p className="entry-error" role="alert">{error}</p>}
      {!books.length && <p className="entry-note">No textbooks uploaded yet.</p>}
      {books.map(book => <article className="textbook-item" key={book.id}>
        <strong>{book.title}</strong>
        <p className="entry-note">{book.board} · {book.grade} · {book.subject} · {statusLabels[book.status]}</p>
        {book.message && <p className="entry-note">{book.message}</p>}
        {(book.status === "review" || book.status === "published") && <button className="entry-secondary" type="button" disabled={pending} onClick={() => void openPreview(book.id)}>Preview {book.title}</button>}
      </article>)}
    </section>
    {preview && <section className="textbook-library" aria-label="Textbook preview">
      <div className="entry-navigation"><h2>{preview.book.title}</h2><button className="entry-secondary" type="button" disabled={pending} onClick={() => setPreview(null)}>Close preview</button></div>
      {preview.book.status === "review" && <p className="entry-note">Check reading order, equations, and diagram labels before publishing.</p>}
      {preview.passages.map(passage => <article className="textbook-item" key={passage.id}>
        <p className="entry-note">{[passage.page && `Page ${passage.page}`, passage.heading].filter(Boolean).join(" · ")}</p>
        <TextbookPassageContent passage={passage} />
      </article>)}
      {preview.hasMore && <button className="entry-secondary" type="button" disabled={pending} onClick={() => void openPreview(preview.book.id, preview.passages.at(-1)?.id)}>Load more passages</button>}
      {preview.book.status === "review" && <button className="entry-primary" type="button" disabled={pending} onClick={() => void publish(preview.book.id)}>Publish textbook</button>}
    </section>}
    <section className="textbook-library">
      <h2>Search published textbooks</h2>
      <form className="entry-form" onSubmit={searchBooks}>
        {(["board", "grade", "subject"] as const).map((name, index) => <label key={name}>{["Board", "Class", "Subject"][index]}
          <select required name={name}>
            <option value="">Select</option>
            {[boards, GRADES, SUBJECTS][index].map(value => <option key={value}>{value}</option>)}
          </select>
        </label>)}
        <label>Question<input name="question" required maxLength={4000} /></label>
        <button className="entry-primary" disabled={pending}>Search</button>
      </form>
      {search && <div aria-live="polite">
        {search.status === "no_textbook" && <p className="entry-note">There are no published textbooks for this selection.</p>}
        {search.status === "no_match" && <p className="entry-note">No matching passage was found.</p>}
        {search.passages.map(passage => <article className="textbook-item" key={passage.id}>
          <strong>{passage.title}</strong>
          <p className="entry-note">{[passage.page && `Page ${passage.page}`, passage.heading].filter(Boolean).join(" · ")}</p>
          <TextbookPassageContent passage={passage} />
        </article>)}
      </div>}
    </section>
  </>;
}
