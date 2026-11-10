import mammoth from "mammoth"; import pdfParse from "pdf-parse";
export async function extractText(file:File){const b=Buffer.from(await file.arrayBuffer()),n=file.name.toLowerCase();if(n.endsWith(".txt")||n.endsWith(".md")||n.endsWith(".markdown"))return b.toString("utf8");if(n.endsWith(".pdf"))return (await pdfParse(b)).text||"";if(n.endsWith(".docx"))return (await mammoth.extractRawText({buffer:b})).value||"";throw new Error("Supported formats: PDF, DOCX, TXT, Markdown.");}

