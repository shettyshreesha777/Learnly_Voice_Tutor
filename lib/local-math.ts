import { PLAIN_DISPLAY, validateMathDisplay, type MathDisplay, type MathTurn } from "./math-display";

const small = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const tens = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const under100 = `(?:${small.join("|")}|(?:${tens.join("|")})(?:[ -](?:${small.slice(1,10).join("|")}))?)`;
const number = `(?:-?\\d+(?:\\.\\d+)?|(?:negative )?(?:(?:${small.slice(1,10).join("|")}) hundred(?: (?:and )?${under100})?|${under100}))`;
const ordinals: Record<string, number> = { half: 2, halves: 2, third: 3, thirds: 3, quarter: 4, quarters: 4, fourth: 4, fourths: 4, fifth: 5, fifths: 5, sixth: 6, sixths: 6, seventh: 7, sevenths: 7, eighth: 8, eighths: 8, ninth: 9, ninths: 9, tenth: 10, tenths: 10 };
const ordinal = `(?:${Object.keys(ordinals).sort((a,b)=>b.length-a.length).join("|")})`;
const fraction = `(?:${number}\\s+(?:over|by)\\s+${number}|${number}\\s*[/⁄]\\s*${number}|${number}\\s+${ordinal})`;
const base = `(?:${fraction}|${number}|[xyz])`;
const atom = `(?:${number} and ${number} ${ordinal}|square root of ${number}|${base} (?:squared|cubed)|${base} to the power of ${number}|${base})`;
const operator = `(?:plus|minus|times|multiplied by|divided by|equals|is equal to|[+×÷=−])`;
const expression = new RegExp(`(?<![\\p{L}\\p{N}_])${atom}(?:\\s*${operator}\\s*${atom})*(?![\\p{L}\\p{N}_])`, "giu");
const mathTopic = /\b(fractions?|numerators?|denominators?|arithmetic|algebra|equations?|geometry|percentages?|calculate|calculation|multiplication|division|addition|subtraction|multiply|divide|subtract|square root)\b/i;
const operationSignal = new RegExp(`${base}\\s*${operator}\\s*${base}|\\d+\\s*[/⁄]\\s*\\d+|${number}\\s+over\\s+${number}`, "i");

function numeric(source: string): string {
  const text = source.toLowerCase().trim();
  if (/^-?\d+(?:\.\d+)?$/.test(text)) return text;
  let value = 0;
  for (const word of text.replace(/^negative /, "").split(/[ -]+/)) {
    if (word === "hundred") value *= 100;
    else if (small.includes(word)) value += small.indexOf(word);
    else if (tens.includes(word)) value += (tens.indexOf(word) + 2) * 10;
    else if (word !== "and") throw new Error("Unsupported number");
  }
  return `${text.startsWith("negative ") ? "-" : ""}${value}`;
}

function latexAtom(source: string): string {
  const s = source.toLowerCase().trim();
  let m = s.match(new RegExp(`^(${number}) and (${number}) (${ordinal})$`, "i"));
  if (m) return `${numeric(m[1])}\\frac{${numeric(m[2])}}{${ordinals[m[3]]}}`;
  m = s.match(new RegExp(`^(${number})\\s+(?:over|by)\\s+(${number})$|^(${number})\\s*[/⁄]\\s*(${number})$`, "i"));
  if (m) return `\\frac{${numeric(m[1] ?? m[3])}}{${numeric(m[2] ?? m[4])}}`;
  m = s.match(new RegExp(`^(${number}) (${ordinal})$`, "i"));
  if (m) return `\\frac{${numeric(m[1])}}{${ordinals[m[2]]}}`;
  if (s.startsWith("square root of ")) return `\\sqrt{${numeric(s.slice(15))}}`;
  m = s.match(/^(.*) (squared|cubed)$/);
  if (m) return `{${latexAtom(m[1])}}^{${m[2] === "squared" ? 2 : 3}}`;
  m = s.match(/^(.*) to the power of (.*)$/);
  if (m) return `{${latexAtom(m[1])}}^{${numeric(m[2])}}`;
  if (/^[xyz]$/.test(s)) return s;
  return numeric(s);
}

export function hasMathContext(turns: MathTurn[]): boolean {
  let active = false;
  for (const turn of turns) {
    const text = turn.text.trim();
    if (mathTopic.test(text) || operationSignal.test(text)) { active = true; continue; }
    if (turn.role === "user") {
      // Preserve an established lesson through numeric answers and short follow-ups,
      // but an unrelated question must not inherit math mode from older turns.
      const followup = /^(?:yes|no|okay|ok|sure|why|how|again|continue|go on|explain(?: it)? again|i don.t understand|could you give me a numerical example)[.!?]*$/i.test(text)
        || new RegExp(`^${number}[.!?]*$`, "i").test(text)
        || /\b(?:class|grade)\s+(?:\d+|seven|eight|six|five)\b/i.test(text);
      if (!followup) active = false;
    }
  }
  return active;
}

export function formatLocalMath(answer: string, turns: MathTurn[]): MathDisplay {
  if (!hasMathContext(turns) || answer.length > 12000) return PLAIN_DISPLAY;
  const expressions: { source: string; latex: string }[] = [];
  for (const match of answer.matchAll(expression)) {
    const source = match[0];
    // A bare variable or the pronoun "one" is not a numerical expression.
    if (/^(?:[xyz]|one)$/i.test(source)) continue;
    // Skip literal digits already readable as-is.
    if (/^-?\d+(?:\.\d+)?$/.test(source)) continue;
    try {
      const pieces = source.split(new RegExp(`\\s*(${operator})\\s*`, "i"));
      const symbols: Record<string,string> = { plus:"+", minus:"-", times:"\\times", "multiplied by":"\\times", "divided by":"\\div", equals:"=", "is equal to":"=", "+":"+", "−":"-", "×":"\\times", "÷":"\\div", "=":"=" };
      const latex = pieces.map((piece,index) => index % 2 ? symbols[piece.toLowerCase()] : latexAtom(piece)).join(" ");
      expressions.push({ source, latex });
    } catch { /* Leave unsupported wording unchanged rather than guess. */ }
    if (expressions.length === 20) break;
  }
  return validateMathDisplay({ isMath:true, expressions }, answer);
}