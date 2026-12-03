import { redirect } from "next/navigation";
import Link from "next/link";
import { currentTeacher } from "@/lib/teacher-auth";
import { hostedTextbooks } from "@/lib/cloud-db";
import { curriculumBoards, textbookLimitBytes } from "@/lib/curriculum-config";
import { TeacherSignOut } from "../components/teacher-forms";
import { TextbookLibrary } from "../components/textbook-library";

export default async function TeacherPage() {
  if (!(await currentTeacher())) redirect("/teacher/login");

  return (
    <main className="entry-shell">
      <section className="entry-card textbook-card glass-card" aria-labelledby="teacher-heading">
        <div className="entry-navigation"><Link href="/">Learnly home</Link><TeacherSignOut /></div>
        <h1 id="teacher-heading">Curriculum textbooks</h1>
        <p>Choose where the textbook belongs in the curriculum, then select the file.</p>
        <TextbookLibrary boards={curriculumBoards()} maxBytes={textbookLimitBytes(hostedTextbooks() ? 100 : 15)} hosted={hostedTextbooks()} />
      </section>
    </main>
  );
}
