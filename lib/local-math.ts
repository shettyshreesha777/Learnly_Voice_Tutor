import { PLAIN_DISPLAY, validateMathDisplay, type MathDisplay, type MathTurn } from "./math-display";

const small = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const tens = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const under100 = `(?:${small.join("|")}|(?:${tens.join("|")})(?:[ -](?:${small.slice(1,10).join("|")}))?)`;
const digit = "[0-9०-९೦-೯]";
const literalNumber = new RegExp(`^-?${digit}+(?:\\.${digit}+)?$`);
const number = `(?:-?${digit}+(?:\\.${digit}+)?|(?:negative )?(?:(?:${small.slice(1,10).join("|")}) hundred(?: (?:and )?${under100})?|${under100}))`;
const ordinals: Record<string, number> = { half: 2, halves: 2, third: 3, thirds: 3, quarter: 4, quarters: 4, fourth: 4, fourths: 4, fifth: 5, fifths: 5, sixth: 6, sixths: 6, seventh: 7, sevenths: 7, eighth: 8, eighths: 8, ninth: 9, ninths: 9, tenth: 10, tenths: 10 };
const ordinal = `(?:${Object.keys(ordinals).sort((a,b)=>b.length-a.length).join("|")})`;
const fraction = `(?:${number}\\s+(?:over|by)\\s+${number}|${number}\\s*[/⁄]\\s*${number}|${number}\\s+${ordinal})`;
const angle = /(?:∠\s*|(?:angle|कोण|ಕೋನ)\s+)([a-z](?:[ \t]+[a-z]){2}(?![\p{L}\p{M}])|[a-z]{3}|[a-z])/iu;
const degree = "(?:\\s*°|\\s+(?:degrees?|डिग्री|ಡಿಗ್ರಿ))";
const coefficient = `(${number})[ \\t]*([xyz])`;
const base = `(?:${angle.source}|${number}${degree}|${fraction}|${coefficient}|${number}|[xyz])`;
const atom = `(?:${number} and ${number} ${ordinal}|square root of ${number}|${base} (?:squared|cubed)|${base} to the power of ${number}|${base})`;
const symbols: Record<string, string> = {
  plus: "+", minus: "-", times: "\\times", "multiplied by": "\\times", "divided by": "\\div",
  equals: "=", "is equal to": "=", is: "=", "+": "+", "-": "-", "−": "-", "×": "\\times", "÷": "\\div", "=": "=",
};
const operator = `(?:\\s*(?:[+×÷=−-]|(?:,?\\s+which\\s+)?equals)\\s*|\\s+(?:plus|minus|times|multiplied by|divided by|is equal to|is)\\s+)`;
const expression = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])${atom}(?:${operator}${atom})*(?![\\p{L}\\p{M}\\p{N}_])`, "giu");
const nextAtom = new RegExp(atom, "iyu");
const nextOperator = new RegExp(operator, "iyu");
const degreeAtom = new RegExp(`^(${number})${degree}$`, "iu");
const coefficientAtom = new RegExp(`^${coefficient}$`, "iu");
const angleAtom = new RegExp(`^${angle.source}$`, "iu");
const mathTopic = /\b(fractions?|numerators?|denominators?|arithmetic|algebra|equations?|geometry|angles?|parallel lines|percentages?|calculate|calculation|multiplication|division|addition|subtraction|multiply|divide|subtract|square root)\b|(?:∠|कोण|भिन्न|समीकरण|ಕೋನ|ಭಿನ್ನರಾಶಿ|ಸಮೀಕರಣ)/iu;
const operationSignal = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])${base}${operator}${base}(?![\\p{L}\\p{M}\\p{N}_])|${digit}+\\s*[/⁄]\\s*${digit}+|${number}\\s+over\\s+${number}`, "iu");

function numeric(source: string): string {
  const text = source.toLowerCase().trim().replace(/[०-९೦-೯]/gu, character => {
    const zero = character <= "९" ? "०" : "೦";
    return String(character.charCodeAt(0) - zero.charCodeAt(0));
  });
  if (literalNumber.test(text)) return text;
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
  const namedAngle = source.trim().match(angleAtom)?.[1];
  if (namedAngle) {
    if (/^[a-z]{3}$/i.test(namedAngle) && !/^[A-Z]{3}$/.test(namedAngle) && !source.trim().startsWith("∠")) throw new Error("Unclear angle label");
    return `\\angle ${namedAngle.replace(/\s/g, "")}`;
  }
  let m = s.match(degreeAtom);
  if (m) return `${numeric(m[1])}^{\\circ}`;
  m = s.match(coefficientAtom);
  if (m) return `${numeric(m[1])}${m[2]}`;
  m = s.match(new RegExp(`^(${number}) and (${number}) (${ordinal})$`, "i"));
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

function latexExpression(source: string) {
  let offset = 0;
  let previous = "";
  const parts: string[] = [];
  while (offset < source.length) {
    nextAtom.lastIndex = offset;
    const term = nextAtom.exec(source)?.[0];
    if (!term) throw new Error("Unsupported term");
    const latex = latexAtom(term);
    if (previous === "is" && !parts.at(-2)?.includes("\\angle") && !latex.includes("\\circ") &&
        !/[xyz]$/.test(parts.at(-2) ?? "")) throw new Error("Ambiguous equality");
    parts.push(latex);
    offset = nextAtom.lastIndex;
    if (offset === source.length) break;

    nextOperator.lastIndex = offset;
    const operation = nextOperator.exec(source)?.[0];
    if (!operation) throw new Error("Unsupported operation");
    previous = operation.trim().toLowerCase().replace(/^,?\s*which\s+/, "");
    parts.push(symbols[previous]);
    offset = nextOperator.lastIndex;
  }
  return parts.join(" ");
}

export function hasMathContext(turns: MathTurn[]): boolean {
  let active = false;
  for (const turn of turns) {
    const text = turn.text.trim();
    if (mathTopic.test(text) || operationSignal.test(text.replace(/\b\d{4}-\d{2,4}\b/g, " "))) { active = true; continue; }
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
  if (answer.length > 12000 || !hasMathContext(turns)) return PLAIN_DISPLAY;
  const expressions: { source: string; latex: string }[] = [];
  for (const match of answer.matchAll(expression)) {
    const source = match[0];
    // A bare variable or the pronoun "one" is not a numerical expression.
    if (/^(?:[xyz]|one)$/i.test(source)) continue;
    // Skip literal digits already readable as-is.
    if (literalNumber.test(source)) continue;
    try {
      expressions.push({ source, latex: latexExpression(source) });
    } catch { /* Leave unsupported wording unchanged rather than guess. */ }
    if (expressions.length === 20) break;
  }
  return validateMathDisplay({ isMath:true, expressions }, answer);
}
