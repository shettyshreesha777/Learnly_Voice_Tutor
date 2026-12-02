"use client";

import { FormEvent, useState } from "react";
import { GRADES, SUBJECTS, TEXTBOOK_EXTENSIONS, validateTextbook } from "@/lib/curriculum";

async function submitJson(url: string, data: object) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error || "The request failed. Try again.");
  }
}

export function TeacherSignIn() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      await submitJson("/api/teacher/session", { username: form.get("username"), password: form.get("password") });
      window.location.replace("/teacher");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not sign in.");
      setPending(false);
    }
  }

  return (
    <form className="entry-form" onSubmit={signIn} method="post">
      <label>Username<input name="username" autoComplete="username" required maxLength={100} /></label>
      <label>Password<input name="password" type="password" autoComplete="current-password" required maxLength={256} /></label>
      <button className="entry-primary" disabled={pending}>{pending ? "Signing in…" : "Sign in"}</button>
      {error && <p className="entry-error" role="alert">{error}</p>}
    </form>
  );
}

export function TeacherSignOut() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function signOut() {
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/teacher/session", { method: "DELETE" });
      if (!response.ok) throw new Error();
      window.location.replace("/teacher/login");
    } catch {
      setError("Could not sign out. Try again.");
      setPending(false);
    }
  }

  return <div>
    <button className="entry-secondary" type="button" onClick={signOut} disabled={pending}>{pending ? "Signing out…" : "Sign out"}</button>
    {error && <p className="entry-error" role="alert">{error}</p>}
  </div>;
}

async function uploadHostedTextbook(file: File, selection: Parameters<typeof validateTextbook>[0]) {
  async function send(payload: typeof selection & { pathname?: string }) {
    const response = await fetch("/api/knowledge/upload/blob", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "The upload failed.");
    return result;
  }
  const { pathname, token } = await send(selection);
  const { put } = await import("@vercel/blob/client");
  await put(pathname, file, { access: "private", token, multipart: true });
  await send({ ...selection, pathname });
}

export function TextbookForm({ boards, maxBytes, hosted, onUpload }: {
  boards: string[]; maxBytes: number; hosted: boolean; onUpload: () => void;
}) {
  const [board, setBoard] = useState("");
  const [grade, setGrade] = useState("");
  const [subject, setSubject] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const selection = { board, grade, subject, filename: file?.name ?? "", size: file?.size ?? 0 };
  const validationError = validateTextbook(selection, boards, maxBytes);
  const isComplete = board && grade && subject && file;

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (validationError || pending || !file) return;
    const form = event.currentTarget;
    setPending(true);
    setError("");
    setMessage("");
    try {
      if (hosted) {
        await uploadHostedTextbook(file, selection);
      } else {
        const response = await fetch("/api/knowledge/upload", { method: "POST", body: new FormData(form) });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "The upload failed.");
      }
      form.reset();
      setFile(null);
      setMessage(`${selection.filename} is queued for MinerU.`);
      onUpload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not upload the textbook.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="entry-form" method="post" onSubmit={upload} onChange={() => { setMessage(""); setError(""); }}>
      <fieldset disabled={pending}>
        <legend className="sr-only">Textbook details</legend>
        <label>Board<select name="board" required value={board} onChange={event => setBoard(event.target.value)}>
          <option value="">Select a board</option>
          {boards.map(option => <option key={option}>{option}</option>)}
        </select></label>
        <label>Class<select name="grade" required value={grade} onChange={event => setGrade(event.target.value)}>
          <option value="">Select a class</option>
          {GRADES.map(option => <option key={option}>{option}</option>)}
        </select></label>
        <label>Subject<select name="subject" required value={subject} onChange={event => setSubject(event.target.value)}>
          <option value="">Select a subject</option>
          {SUBJECTS.map(option => <option key={option}>{option}</option>)}
        </select></label>
        <label>Textbook file<input name="file" type="file" required accept={TEXTBOOK_EXTENSIONS.join(",")} aria-describedby="textbook-formats" onChange={event => setFile(event.target.files?.[0] ?? null)} /></label>
        <p className="entry-note" id="textbook-formats">Text-based PDF or DOCX up to {maxBytes / 1024 ** 2} MB.</p>
        <button className="entry-primary" disabled={Boolean(validationError) || pending}>{pending ? "Uploading…" : "Upload textbook"}</button>
      </fieldset>
      {(error || (isComplete && validationError)) && <p className="entry-error" role="alert">{error || validationError}</p>}
      {message && <p className="entry-success" role="status">{message}</p>}
    </form>
  );
}
