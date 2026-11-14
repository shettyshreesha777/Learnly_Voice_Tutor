# Tutor mathematics display

Only tutor replies are eligible; student transcripts and voice playback are unchanged.
After a tutor transcript arrives, a separate server-side Sarvam chat request classifies
its current question using up to seven recent turns from this lesson. Selected subject
is not used as a gate. Greetings without a question skip this call. Non-math questions,
ambiguous content, failures and timeouts retain the original plain text.

A positive classification permits converting exact spans of the existing answer into
LaTeX. The formatter is instructed never to solve again, correct the answer or invent
steps. Ordered, nonoverlapping source spans are validated on server and client. KaTeX
renders with trust disabled, strict parsing and bounded expansion/size. Invalid math
falls back to the corresponding original words. Students can expand the original
spoken answer beneath formatted replies. Voice never waits for formatting.

Uses SARVAM_API_KEY on the server and sarvam-105b at /v1/chat/completions. The key needs
Chat Completion access as well as Voice Agent access. This adds a paid text request
for each eligible tutor reply, including non-math replies that need classification.
No new environment variable or dashboard prompt change is required. Text classification
and semantic equivalence are model-based, not guaranteed; evaluate English, Hindi and
Kannada with real lessons before a school rollout. No new transcript persistence is added.

Run node --test tests/math-display.test.cjs for mocked API and validation checks.
Manually check fractions, exponents, roots, a math follow-up, a switch to biology,
historical dates and prices without arithmetic. Test with Mathematics selected while
asking a non-math question, and Science selected while asking an arithmetic question.
Verify user bubbles and speech remain unchanged and 403/429/timeout responses preserve text.