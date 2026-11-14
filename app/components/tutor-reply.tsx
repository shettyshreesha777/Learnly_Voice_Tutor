"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import katex from "katex";
import { validateMathDisplay, type MathTurn, type MathExpression } from "@/lib/math-display";

export function TutorReply({ text, turns }: { text: string; turns: MathTurn[] }) {
  const [expressions, setExpressions] = useState<MathExpression[]>([]);
  useEffect(() => {
    // No classification call for an opening greeting, oversized reply or absent question.
    if (text.length > 4000 || !turns.some(t => t.role === "user")) return;
    const controller = new AbortController();
    let active = true;
    void (async () => {
      try {
        const response = await fetch("/api/voice/math", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ turns }), signal: controller.signal,
        });
        if (!response.ok) return;
        const display = validateMathDisplay(await response.json(), text);
        if (active && display.isMath) setExpressions(display.expressions);
      } catch { /* The original answer remains readable if formatting is unavailable. */ }
    })();
    return () => { active = false; controller.abort(); };
  }, [text, turns]);

  const parts = useMemo(() => {
    const result: { text?: string; html?: string; source?: string }[] = [];
    let cursor = 0;
    for (const expression of expressions) {
      const start = text.indexOf(expression.source, cursor);
      if (start < 0) return [{ text }];
      result.push({ text: text.slice(cursor, start) });
      try {
        const html = katex.renderToString(expression.latex, {
          displayMode: true, throwOnError: true, trust: false, strict: "error",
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
      {part.html ? <div className="tutor-equation" title={part.source} dangerouslySetInnerHTML={{ __html: part.html }} /> : part.text}
    </Fragment>)}</div>
    {parts.some(part => part.html) && <details className="spoken-answer"><summary>Original spoken answer</summary><p>{text}</p></details>}
  </div>;
}