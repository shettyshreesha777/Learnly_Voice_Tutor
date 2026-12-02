"use client";

import { useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { BookOpen, ChevronDown, Globe2, Sparkles, GraduationCap, ShieldCheck } from "lucide-react";
import { VoiceTutor } from "./voice-tutor";
import { GRADES, SUBJECTS } from "@/lib/curriculum";

type Language = "English" | "Hindi" | "Kannada";
type Settings = { board: string; grade: string; subject: string; language: Language; studentName: string };

export function TutorApp({ boards }: { boards: string[] }) {
  const [settings, setSettings] = useState<Settings>({ board: "CBSE", grade: "Class 6", subject: "Science", language: "English", studentName: "Student" });
  const [showSettings, setShowSettings] = useState(false);
  const [selectedPrompt, setSelectedPrompt] = useState("");

  const subtitle = useMemo(() => `${settings.grade} · ${settings.subject} · ${settings.language}`, [settings]);

  return (
    <main className="app-shell">
      <div className="ambient ambient-one" />
      <div className="ambient ambient-two" />

      <header className="topbar">
        <Link className="brand" href="/" aria-label="Learnly home">
          <div className="brand-mark"><Sparkles size={18} /></div>
          <div><strong>Learnly</strong><span>AI Voice Tutor</span></div>
        </Link>
        <div className="topbar-right">
          <div className="secure-pill"><ShieldCheck size={15} /> Safe learning space</div>
          <button className="settings-toggle settings-selector" onClick={() => setShowSettings((value) => !value)} aria-expanded={showSettings}>
            <span>{subtitle}</span><ChevronDown size={16} className={showSettings ? "rotate" : ""} />
          </button>
        </div>
      </header>

      {showSettings && (
        <section className="settings-panel glass-card">
          <div className="setting-field"><label htmlFor="board">Board</label><select id="board" value={settings.board} onChange={(event) => setSettings({ ...settings, board: event.target.value })}>{boards.map(board => <option key={board}>{board}</option>)}</select></div>
          <div className="setting-field"><label htmlFor="grade">Grade</label><select id="grade" value={settings.grade} onChange={(event) => setSettings({ ...settings, grade: event.target.value })}>{GRADES.map(grade => <option key={grade}>{grade}</option>)}</select></div>
          <div className="setting-field"><label htmlFor="subject">Subject</label><select id="subject" value={settings.subject} onChange={(event) => setSettings({ ...settings, subject: event.target.value })}>{[...SUBJECTS, "General"].map(subject => <option key={subject}>{subject}</option>)}</select></div>
          <div className="setting-field"><label htmlFor="language">Language</label><select id="language" value={settings.language} onChange={(event) => setSettings({ ...settings, language: event.target.value as Language })}><option>English</option><option>Hindi</option><option>Kannada</option></select></div>
          <div className="setting-field"><label htmlFor="studentName">Student name</label><input id="studentName" type="text" maxLength={60} value={settings.studentName} onChange={(event) => setSettings({ ...settings, studentName: event.target.value })} placeholder="Student" /></div>
          <p className="settings-note">Your language, grade, subject, board, and name are sent when a lesson starts using the exact agent variables configured for your Sarvam tutor.</p>
        </section>
      )}

      <section className="hero-grid">
        <div className="hero-copy">
          <div className="eyebrow"><span className="eyebrow-dot" /> Your personal learning companion</div>
          <h1>Ask anything.<br /><span>Understand everything.</span></h1>
          <p>Speak naturally with your AI teacher. Ask a question, explore a concept, or say “I don’t understand” — we’ll find another way to explain it.</p>
          <div className="feature-row">
            <div><BookOpen size={17} /><span>Curriculum aware</span></div>
            <div><GraduationCap size={17} /><span>Age appropriate</span></div>
            <div><Globe2 size={17} /><span>English · Hindi · Kannada</span></div>
          </div>
          <div className="school-visual">
            <Image src="/images/classroom.jpg" alt="Teacher explaining a lesson to students in a classroom, with a student raising their hand" width={1024} height={683} className="school-photo" />
          </div>
        </div>

        <VoiceTutor settings={settings} />
      </section>

      <section className="prompt-strip">
        <div className="prompt-label">Try asking</div>
        {["Why is the sky blue?", "What is photosynthesis?", "Can you explain it with an example?"].map((prompt) => (
          <button key={prompt} className={`prompt-chip ${selectedPrompt === prompt ? "selected" : ""}`} onClick={() => setSelectedPrompt(prompt)}>“{prompt}”</button>
        ))}
        {selectedPrompt && <div className="prompt-hint">When your lesson is live, try saying: <strong>{selectedPrompt}</strong></div>}
      </section>

      <footer><span>Designed for curious minds</span><span>•</span><span>Powered by Sarvam Voice Agents</span></footer>
    </main>
  );
}
