# Tutor mathematics display

TutorReply now formats clear mathematical wording locally and synchronously. It does
not depend on the Chat Completion API. The earlier implementation silently retained
plain text when that endpoint returned HTTP 403 for the configured account. The
legacy /api/voice/math endpoint is no longer called by the chat component.

Math context is determined conservatively from recent question/answer text, not the
selected subject. Numeric answers and common short follow-ups preserve context;
unrelated questions reset it. Only tutor replies are formatted. Original spoken text
remains expandable, and neither student messages nor the audio stream is modified.

Local rules support fractions, arithmetic, roots, powers, named angles, degree
calculations, and simple linear equations. English number words work through 999.
Hindi and Kannada step cues, written numerals, and symbolic equations are also supported.
This is not a general natural-language math parser: ambiguous wording and unsupported
languages/constructions remain unchanged. It never invents or solves a new equation.
A teacher asking the student's class does not result in a fabricated fraction.

Conversation history uses numbered steps when the transcript has recognizable
step cues or line breaks. It puts calculations on separate equation lines and
keeps the wording and order of the spoken explanation. A single explanation
keeps its inline layout. KaTeX uses accessible MathML and plain-text fallback.
The display runs locally. The existing math API remains unused.

The app includes step-by-step guidance in the existing `tutoring_outcome` agent
variable. Include that variable in the committed Sarvam agent instructions, or
add the following to the agent's instructions directly:

> When working through a math calculation, explain one operation at a time.
> Introduce each step with a clear spoken cue in the lesson language, such as
> “First”, “Next”, and “So”. Say the calculation and the reason it follows in
> natural speech. Keep the conclusion consistent with the calculations.

Run node --test tests/local-math.test.cjs tests/math-display.test.cjs.
Regression cases include the user's reported chocolate and fraction-addition lesson,
non-math topic switches, follow-ups, powers and the real React component's MathML.
