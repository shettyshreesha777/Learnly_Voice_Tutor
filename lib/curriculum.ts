export const GRADES = Array.from({ length: 12 }, (_, index) => `Class ${index + 1}`);
export const SUBJECTS = ["Mathematics", "Science", "English", "Social Science", "Hindi", "Kannada"];
export const TEXTBOOK_EXTENSIONS = [".pdf", ".docx"] as const;

export type TextbookSelection = {
  board: string;
  grade: string;
  subject: string;
  filename: string;
  size: number;
};

export function validateTextbook(selection: TextbookSelection, boards: string[], maxBytes: number) {
  if (!boards.includes(selection.board) || !GRADES.includes(selection.grade) || !SUBJECTS.includes(selection.subject)) {
    return "Select a board, class, and subject.";
  }
  if (!selection.filename || !Number.isSafeInteger(selection.size) || selection.size <= 0) {
    return "Choose a non-empty textbook file.";
  }
  if (!TEXTBOOK_EXTENSIONS.some(extension => selection.filename.toLowerCase().endsWith(extension))) {
    return "Choose a PDF or DOCX file.";
  }
  if (selection.size > maxBytes) {
    return `Choose a file up to ${maxBytes / 1024 ** 2} MB.`;
  }
  return "";
}
