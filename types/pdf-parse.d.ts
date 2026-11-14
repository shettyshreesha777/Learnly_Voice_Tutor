// Declaration for the pdf-parse 1.x API used by lib/extract.ts.
declare module "pdf-parse" {
  export default function pdfParse(data: Buffer): Promise<{ text: string }>;
}