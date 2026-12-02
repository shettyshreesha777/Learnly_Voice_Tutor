import Link from "next/link";
import { BookOpen, GraduationCap, Sparkles } from "lucide-react";

export default function Home() {
  return (
    <main className="entry-shell">
      <section className="entry-card glass-card" aria-labelledby="entry-heading">
        <span className="brand-mark"><Sparkles size={20} aria-hidden="true" /></span>
        <h1 id="entry-heading">Welcome to Learnly</h1>
        <div className="role-links">
          <Link href="/student"><GraduationCap size={22} aria-hidden="true" /><span><strong>Student</strong><small>Open the voice tutor</small></span></Link>
          <Link href="/teacher"><BookOpen size={22} aria-hidden="true" /><span><strong>Teacher</strong><small>Manage textbooks</small></span></Link>
        </div>
      </section>
    </main>
  );
}
