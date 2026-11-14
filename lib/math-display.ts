export type MathTurn = { role: "user" | "agent"; text: string };
export type MathExpression = { source: string; latex: string };
export type MathDisplay = { isMath: boolean; expressions: MathExpression[] };
export const PLAIN_DISPLAY: MathDisplay = { isMath: false, expressions: [] };

// Require exact, ordered spans from the spoken answer. Never replace explanations
// or accept extra steps invented by the formatting model.
export function validateMathDisplay(value: unknown, answer: string): MathDisplay {
  if (!value || typeof value !== "object") return PLAIN_DISPLAY;
  const result = value as Record<string, unknown>;
  if (result.isMath !== true || !Array.isArray(result.expressions) || result.expressions.length > 20) return PLAIN_DISPLAY;
  const expressions: MathExpression[] = [];
  let cursor = 0;
  for (const item of result.expressions) {
    if (!item || typeof item !== "object") return PLAIN_DISPLAY;
    const { source, latex } = item as Record<string, unknown>;
    if (typeof source !== "string" || !source.trim() || source.length > 1500 ||
        typeof latex !== "string" || !latex.trim() || latex.length > 1500) return PLAIN_DISPLAY;
    const start = answer.indexOf(source, cursor);
    if (start < 0) return PLAIN_DISPLAY;
    // Formatting only: disallow links, HTML, macro definitions and external resources.
    if (/\\(?:href|url|includegraphics|html\w*|def|gdef|edef|xdef|newcommand|renewcommand|let|global)\b/i.test(latex)) return PLAIN_DISPLAY;
    expressions.push({ source, latex });
    cursor = start + source.length;
  }
  return expressions.length ? { isMath: true, expressions } : PLAIN_DISPLAY;
}