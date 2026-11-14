# Tutor mathematics display

TutorReply now formats clear mathematical wording locally and synchronously. It does
not depend on the Chat Completion API. The earlier implementation silently retained
plain text when that endpoint returned HTTP 403 for the configured account. The
legacy /api/voice/math endpoint is no longer called by the chat component.

Math context is determined conservatively from recent question/answer text, not the
selected subject. Numeric answers and common short follow-ups preserve context;
unrelated questions reset it. Only tutor replies are formatted. Original spoken text
remains expandable, and neither student messages nor the audio stream is modified.

Local English rules support numbered/ordinal fractions, spoken over/by, arithmetic
operators, equality, square roots, powers, mixed fractions and numbers through 999.
Numeric fractions also work in other-language text when math context is recognized.
This is not a general natural-language math parser: ambiguous wording and unsupported
languages/constructions remain unchanged. It never invents or solves a new equation.
A teacher asking the student's class does not result in a fabricated fraction.

KaTeX renders inline with trust disabled, bounded expansion/size, accessible MathML
and plain-text fallback for invalid expressions. No additional API credit is used
for display formatting. Existing math API code remains available but unused.

Run node --test tests/local-math.test.cjs tests/math-display.test.cjs.
Regression cases include the user's reported chocolate and fraction-addition lesson,
non-math topic switches, follow-ups, powers and the real React component's MathML.