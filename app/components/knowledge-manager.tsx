"use client";

import { useEffect, useRef, useState } from "react";
import { BookOpen, FileText, ShieldCheck, Trash2, UploadCloud } from "lucide-react";

type Doc = { id: string; filename: string; category: "curriculum" | "safety"; chunks: number };

export function KnowledgeManager() {
  const [category, setCategory] = useState<"curriculum" | "safety">("curriculum");
  const [documents, setDocuments] = useState<Doc[]>([]);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  async function loadDocuments() {
    try {
      const response = await fetch("/api/knowledge/list", { cache: "no-store" });
      const payload = await response.json();
      if (response.ok) setDocuments(Array.isArray(payload.documents) ? payload.documents : []);
    } catch {
      setMessage("Could not load the local document list.");
    }
  }

  useEffect(() => { void loadDocuments(); }, []);

  async function upload(file: File) {
    setUploading(true);
    setMessage("");
    const form = new FormData();
    form.append("file", file);
    form.append("category", category);
    try {
      const response = await fetch("/api/knowledge/upload", { method: "POST", body: form });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Upload failed.");
      setMessage(`Indexed ${file.name} into the local ${category} library (${payload.chunks} chunks).`);
      await loadDocuments();
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Upload failed.");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function remove(id: string, filename: string) {
    if (!window.confirm(`Delete “${filename}” from the local document library?`)) return;
    try {
      const response = await fetch(`/api/knowledge/delete?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Delete failed.");
      setMessage("Document deleted from the local document library.");
      await loadDocuments();
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Delete failed.");
    }
  }

  return (
    <div className="knowledge-manager">
      <div className="knowledge-manager-intro">
        <p>Upload textbook/curriculum files separately from child-safety policies. This library is stored by the app locally.</p>
        <p className="knowledge-important"><strong>Important:</strong> the live agent does not automatically query this library. Upload the same documents to the Sarvam dashboard agent Knowledge Base or connect the protected `/api/agent/knowledge` webhook as a tool for question-time retrieval.</p>
      </div>
      <div className="knowledge-tabs">
        <button className={category === "curriculum" ? "active" : ""} onClick={() => setCategory("curriculum")}><BookOpen size={15} /> Curriculum</button>
        <button className={category === "safety" ? "active" : ""} onClick={() => setCategory("safety")}><ShieldCheck size={15} /> Safety policy</button>
      </div>
      <div className="knowledge-upload">
        <div className="upload-symbol"><UploadCloud size={21} /></div>
        <div><strong>{category === "curriculum" ? "Add curriculum documents" : "Add safety documents"}</strong><small>PDF, DOCX, TXT or Markdown · up to 15 MB</small></div>
        <button onClick={() => inputRef.current?.click()} disabled={uploading}>{uploading ? "Indexing…" : "Choose file"}</button>
        <input ref={inputRef} type="file" accept=".pdf,.docx,.txt,.md,.markdown" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file); }} />
      </div>
      {message && <p className="knowledge-message" role="status">{message}</p>}
      <div className="knowledge-list-title"><strong>Local documents</strong><span>{documents.length}</span></div>
      {documents.length ? <div className="knowledge-doc-list">{documents.map((doc) => (
        <div className="knowledge-doc" key={doc.id}>
          <span className="knowledge-doc-icon">{doc.category === "safety" ? <ShieldCheck size={17} /> : <FileText size={17} />}</span>
          <div><strong title={doc.filename}>{doc.filename}</strong><small>{doc.category} · {doc.chunks} text chunks</small></div>
          <button aria-label={`Delete ${doc.filename}`} title="Delete document" onClick={() => void remove(doc.id, doc.filename)}><Trash2 size={16} /></button>
        </div>
      ))}</div> : <p className="knowledge-empty">No documents have been uploaded here yet.</p>}
    </div>
  );
}
