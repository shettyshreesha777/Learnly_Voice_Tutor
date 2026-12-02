import Link from "next/link";
import { redirect } from "next/navigation";
import { currentTeacher } from "@/lib/teacher-auth";
import { TeacherSignIn } from "../../components/teacher-forms";

export default async function TeacherLoginPage() {
  if (await currentTeacher()) redirect("/teacher");

  return (
    <main className="entry-shell">
      <section className="entry-card glass-card" aria-labelledby="login-heading">
        <div className="entry-navigation"><Link href="/">Choose a role</Link></div>
        <h1 id="login-heading">Teacher sign-in</h1>
        <TeacherSignIn />
      </section>
    </main>
  );
}
