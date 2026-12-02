"use client";

import { Fragment, type ReactNode } from "react";
import katex from "katex";
import type { TextbookPassage } from "@/lib/textbook-store";

function math(source: string, fallback: string, displayMode: boolean): ReactNode {
  if (source.length > 2000) return fallback;
  try {
    const html = katex.renderToString(source, {
      displayMode, throwOnError: true, trust: false, strict: "error",
      maxExpand: 200, maxSize: 10, output: "htmlAndMathml",
    });
    return <span className={displayMode ? "textbook-equation" : undefined} dangerouslySetInnerHTML={{ __html: html }} />;
  } catch {
    return fallback;
  }
}

function passageText(text: string, kind: string) {
  if (kind === "equation") return math(text, text, true);

  const parts: ReactNode[] = [];
  let cursor = 0;
  const markup = /(?<!\\)\$\$([^$]+)\$\$|(?<![\\$])\$([^$\r\n]+)(?<!\\)\$|\*\*([^*\r\n]+)\*\*/g;
  for (const match of text.matchAll(markup)) {
    parts.push(text.slice(cursor, match.index));
    const [original, block, inline, bold] = match;
    parts.push(<Fragment key={match.index}>
      {bold !== undefined ? <strong>{bold}</strong> : math(block ?? inline, original, block !== undefined)}
    </Fragment>);
    cursor = match.index + original.length;
  }
  parts.push(text.slice(cursor));
  return parts;
}

export function TextbookPassageContent({ passage }: { passage: TextbookPassage }) {
  return <>
    {passage.text && <div className="textbook-passage">{passageText(passage.text, passage.kind)}</div>}
    {passage.figure_ids?.split(",").map((id, index) =>
      // Figures are served only to authenticated teachers.
      // eslint-disable-next-line @next/next/no-img-element
      <img key={id} src={`/api/knowledge/textbooks?figure=${id}`} loading="lazy" alt={`Textbook figure ${index + 1}${passage.page ? ` from page ${passage.page}` : ""}`} />)}
  </>;
}
