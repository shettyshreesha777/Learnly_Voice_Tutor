"use client";

import { Fragment, useMemo } from "react";
import katex from "katex";
import type { MathExpression, MathTurn } from "@/lib/math-display";
import { formatLocalMath, hasMathContext } from "@/lib/local-math";

const cue = /^(?:first(?: of all)?|next|then|now|so|therefore|finally|step\s+[\p{L}\p{M}\p{N}]+|सबसे पहले|पहले|फिर|अब|इसलिए|अतः|अंत में|चरण\s+[\p{L}\p{M}\p{N}]+|ಮೊದಲು|ಮುಂದೆ|ನಂತರ|ಈಗ|ಆದ್ದರಿಂದ|ಕೊನೆಗೆ|ಹಂತ\s+[\p{L}\p{M}\p{N}]+)(?![\p{L}\p{M}\p{N}])/iu;
const printedNumber = /^(?:(?:step|चरण|ಹಂತ)\s+[\p{L}\p{M}\p{N}]+\s*[:,.)]|[\p{N}]+[.)]\s+)\s*/iu;
const firstStep = /^(?:first|सबसे पहले|पहले|ಮೊದಲು|(?:step|चरण|ಹಂತ)\s+(?:one|1|१|೧)|[1१೧][.)])(?=[\s,.):]|$)/iu;

function splitSteps(text: string) {
  const breaks = [...text.matchAll(/\n+|(?<=[.!?।])[^\S\n]+/gu)];
  const marked = breaks.filter(boundary => {
    const next = text.slice(boundary.index + boundary[0].length).trimStart();
    return cue.test(next) || printedNumber.test(next);
  });
  const boundaries = marked.length ? marked : breaks.filter(boundary => boundary[0].includes("\n\n"));
  const steps: string[] = [];
  let start = 0;
  for (const boundary of boundaries.length ? boundaries : breaks.filter(boundary => boundary[0].includes("\n"))) {
    const step = text.slice(start, boundary.index).trim();
    if (step) steps.push(step);
    start = boundary.index + boundary[0].length;
  }
  const last = text.slice(start).trim();
  if (last) steps.push(last);
  const introduction = steps.length > 2 && firstStep.test(steps[1]) && !cue.test(steps[0]) && !printedNumber.test(steps[0])
    ? steps.shift() : undefined;
  return { introduction, steps: steps.map(step => step.replace(printedNumber, "").trim()).filter(Boolean) };
}

function typesetReply(text: string, expressions: MathExpression[], showEquationLines: boolean) {
  const parts: { text?: string; html?: string; source?: string; display?: boolean }[] = [];
  let cursor = 0;
  for (const expression of expressions) {
    const start = text.indexOf(expression.source, cursor);
    if (start < 0) return [{ text }];
    parts.push({ text: text.slice(cursor, start) });
    cursor = start + expression.source.length;
    const display = showEquationLines && /[=+−]|\s-\s|\\(?:times|div)\b/.test(expression.latex);
    try {
      const html = katex.renderToString(expression.latex, {
        displayMode: display, throwOnError: true, trust: false, strict: "error",
        maxExpand: 200, maxSize: 10, output: "htmlAndMathml",
      });
      parts.push({ html, source: expression.source, display });
      if (display) cursor += text.slice(cursor).match(/^[ \t]*[.,;:](?=\s|$)/)?.[0].length ?? 0;
    } catch {
      parts.push({ text: expression.source });
    }
  }
  parts.push({ text: text.slice(cursor) });
  return parts;
}

export function TutorReply({ text, turns }: { text: string; turns: MathTurn[] }) {
  const reply = useMemo(() => {
    const display = formatLocalMath(text, turns);
    const { introduction, steps } = text.length <= 12000 && (display.isMath || hasMathContext(turns))
      ? splitSteps(text) : { steps: [], introduction: undefined };
    return {
      ordered: steps.length > 1,
      introduction,
      sections: steps.length > 1
        ? steps.map(step => typesetReply(step, formatLocalMath(step, turns).expressions, true))
        : [typesetReply(text, display.expressions, false)],
    };
  }, [text, turns]);

  const content = reply.sections.map((parts, section) => {
    const rendered = parts.map((part, index) => <Fragment key={index}>
      {part.html ? <span className={part.display ? "tutor-equation tutor-equation-line" : "tutor-equation"}
        title={part.source} dangerouslySetInnerHTML={{ __html: part.html }} /> : part.text}
    </Fragment>);
    return reply.ordered ? <li key={section}>{rendered}</li> : <Fragment key={section}>{rendered}</Fragment>;
  });

  return <div className="tutor-reply">
    {reply.ordered && reply.introduction && <div className="tutor-reply-text tutor-steps-intro">{reply.introduction}</div>}
    {reply.ordered ? <ol className="tutor-reply-text tutor-math-steps">{content}</ol> : <div className="tutor-reply-text">{content}</div>}
    {(reply.ordered || reply.sections.some(parts => parts.some(part => part.html))) &&
      <details className="spoken-answer"><summary>Original spoken answer</summary><p>{text}</p></details>}
  </div>;
}
