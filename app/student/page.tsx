import { TutorApp } from "../components/tutor-app";
import { curriculumBoards } from "@/lib/curriculum-config";

export const dynamic = "force-dynamic";

export default function StudentPage() {
  return <TutorApp boards={curriculumBoards()} />;
}
