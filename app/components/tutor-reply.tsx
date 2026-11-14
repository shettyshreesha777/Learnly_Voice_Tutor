"use client";

import { Fragment, useMemo } from "react";
import katex from "katex";
import type { MathTurn } from "@/lib/math-display";
import { formatLocalMath } from "@/lib/local-math";

export function TutorReply({ text, turns }: { text: string; turns: MathTurn[] }) {
  const expressions = useMemo(() => formatLocalMath(text, turns).expressions, [text, turns]);

  const parts = useMemo(() => {
    const result: { text?: string; html?: string; source?: string }[] = [];
    let cursor = 0;
    for (const expression of expressions) {
      const start = text.indexOf(expression.source, cursor);
      if (start < 0) return [{ text }];
      result.push({ text: text.slice(cursor, start) });
      try {
        const html = katex.renderToString(expression.latex, {
          displayMode: false, throwOnError: true, trust: false, strict: "error",
          maxExpand: 200, maxSize: 10, output: "htmlAndMathml",
        });
        result.push({ html, source: expression.source });
      } catch { result.push({ text: expression.source }); }
      cursor = start + expression.source.length;
    }
    result.push({ text: text.slice(cursor) });
    return result;
  }, [text, expressions]);

  return <div className="tutor-reply">
    <div className="tutor-reply-text">{parts.map((part, index) => <Fragment key={index}>
      {part.html ? <span className="tutor-equation" title={part.source} dangerouslySetInnerHTML={{ __html: part.html }} /> : part.text}
    </Fragment>)}</div>
    {parts.some(part => part.html) && <details className="spoken-answer"><summary>Original spoken answer</summary><p>{text}</p></details>}
  </div>;
}