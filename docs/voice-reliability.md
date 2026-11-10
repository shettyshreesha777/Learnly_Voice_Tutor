# Voice timing and playback

## What was wrong

The installed Sarvam browser audio interface plays PCM chunks immediately. Its
constructor supports output gain and a level callback, but does not support the
`prebufferMs` property previously passed by this application. That setting had no
runtime effect and also failed TypeScript checking. Immediate playback can expose
network jitter at the start of a reply. Browser audio suspension and false
interruptions can also produce apparent clipping; live audio capture is needed
to distinguish these from incomplete audio generated upstream.

Question truncation is a different issue: Sarvam's server decides when the
student's turn has ended. Delaying playback cannot recover words that were absent
when the server generated an answer.

The first 900 ms buffering change did not resolve the reported missing opening
words. Inspection also found that the SDK sends `interaction_start` before
awaiting microphone setup. The server greeting could therefore arrive during
device initialization. That is a startup race, not proof of the precise cause on
the user's device. The revised path removes that race and buffers complete replies.

## Implemented in this app

- `lib/voice/tutor-audio.ts` implements the SDK's public `AsyncAudioInterface`.
  `prepare()` acquires the microphone before the server session starts; the SDK's
  later `start()` only attaches its input callback, without reopening devices.
- `lib/voice/buffered-playback.ts` unlocks output from the Start click, maintains
  a silent output graph, and allows 1.5 seconds for devices to settle after
  microphone acquisition. This avoids starting the greeting during device setup.
- Incoming audio is retained until the SDK delivers its `completed` audio message.
  The last chunk is included before completion. All chunks of that response are
  joined into one AudioBuffer, preserving every sample in order. Playback then
  waits another 1.2 seconds and uses a 250 ms scheduling lead on the audio clock.
  This intentionally adds latency, including the SDK's existing paced delivery.
- During the introduction, the server receives silence instead of microphone
  audio. The UI explicitly says that the microphone opens after the introduction.
  Real microphone audio opens when the complete greeting has actually finished
  playing. A no-greeting agent opens input after eight seconds with no output.
  Unexpected server interruption during the greeting reports an error instead of
  playing only its remaining words. Stop remains available.
- After the greeting, microphone PCM is forwarded unchanged. Pending replies also
  wait until 1,800 ms after the most recent microphone packet above the acoustic
  activity threshold (RMS 0.012). Continued speech restarts this quiet wait.
- Interruptions clear both pending and scheduled audio, invalidate async resume
  work, and discard partial PCM sample state. Stop closes the output context and
  releases the SDK microphone resources, including late permission responses.
- The speaking indicator follows actual playback scheduling and source drain,
  rather than the SDK's estimate (which does not include this buffer).
- A 120-second audio backlog or 15 seconds without completion/new audio reports
  an error rather than playing a truncated response. This playback layer does not
  persist audio or transcripts. An opt-in diagnostic script can save the greeting.

The acoustic wait is a playback safeguard, not a speech recognition model. It
cannot tell hesitation from completed thoughts or reliably separate a nearby
speaker from the student. Persistent background noise may postpone playback.
Use a quiet environment/headset when evaluating and tune server endpointing.
Timing constants are grouped in `VOICE_TIMING` in `buffered-playback.ts`.

## Required Sarvam configuration for complete questions

In the Sarvam agent used by this app:

1. Open **Settings → Listening** and set **Eagerness to respond → Patient**.
2. Enable **Advanced → Detect when the caller stops talking** where available.
3. Keep **Let callers interrupt** enabled so students can continue or correct
   themselves. Start with Medium sound sensitivity. If the agent interrupts
   itself on speaker echo or background sounds, try Low and verify quiet speech
   is still detected. Headphones help distinguish echo from real interruptions.
4. Delay quiet-caller nudges long enough for a student to think; start with
   10 seconds and evaluate with your students. Do not confuse nudge timeout with
   the end-of-turn setting.
5. Commit/publish the agent version and start a new lesson. Draft changes do not
   change existing sessions.

These settings are hosted by Sarvam. The installed SDK's `InteractionConfig`
does not expose a silence-duration or endpointing override. This project does not
pretend to set one through arbitrary agent variables, modify undocumented APIs,
or compress pauses in a student's microphone stream. The dashboard configuration
has not been changed or verified by this code change.

## Comparison with established voice platforms

| Platform | Documented approach | Application here |
| --- | --- | --- |
| ElevenLabs | Patient turn eagerness and configurable silence timeouts | Configure Sarvam's equivalent Patient setting on the server. |
| Vapi | Separate endpointing, wait-before-speaking, and interruption plans; multilingual text endpointing differs from English semantic endpointing | Keep listening decisions separate from buffered playback and interruption cancellation. |
| Sarvam | Patient/Normal/Eager listening, sound sensitivity, caller interruptions, optional end-of-turn detection | Retain the native speech pipeline and configure its supported server controls. |

References:

- https://docs.sarvam.ai/voice-agents/build/conversation-settings
- https://docs.sarvam.ai/voice-agents/deploy/sdks/web
- https://elevenlabs.io/docs/eleven-agents/customization/conversation-flow
- https://docs.vapi.ai/customization/voice-pipeline-configuration

These implementations use the same separation of responsibilities. This app does
not claim to reproduce those vendors' proprietary semantic turn detectors.

## Verification

Run `npm test`, `npm run typecheck`, and `npm run build`.
Deterministic tests check every sample of a complete 60-packet greeting, jitter,
short answers, missing completion, sample boundaries, quiet waits, interruptions,
reply ordering, stop during async resume/warmup, microphone preparation, greeting
protection, and bounded backlogs.

`node scripts/check-greeting.cjs` opens a short diagnostic session with silence
(no microphone), saves the raw server greeting as `artifacts/voice-debug/greeting.wav`,
and prints packet counts. These artifacts are gitignored. Optional `--transcribe`
sends that greeting to Sarvam's speech-to-text API if the key has that permission.
The live diagnostic in this investigation received 60 packets / 5.95 seconds of
16 kHz audio, with no server interruption event. The transcription endpoint
returned HTTP 403, so an automated word-level transcription was not available.
This confirms transport delivery, not what the user's physical speakers played.

`node scripts/test-voice-browser.cjs` runs an opt-in headless Chrome check against
a running production app (default `http://localhost:3169`). It uses an isolated
browser profile, fake silent microphone, and muted physical output. It compares
the received WebSocket PCM with the entire AudioBuffer scheduled by the real
browser, then checks that the microphone opens and the lesson can stop. This
starts a live Sarvam session and uses account credits; it is not part of `npm test`.

During this investigation the browser comparison confirmed an exact PCM match
for the complete greeting, but caught a microphone lock when a later response
was already queued. That release condition was fixed and covered by a regression
test. The subsequent live rerun was blocked by Sarvam HTTP 402, Insufficient
Balance. Thus the full final browser flow has not passed a live rerun, and physical
speaker/headset playback still needs a user test after credits are available.

After publishing the Sarvam settings, test in Chrome/Edge with a microphone:

1. Ask a question with a one-second pause halfway through. Repeat with a longer
   hesitation and in English, Hindi, and Kannada. Confirm the transcript and
   answer include both halves. A pause longer than the configured server patience
   can still end a turn; no fixed timeout guarantees arbitrary pauses.
2. Compare the first words of the transcript with the first words heard, including
   the greeting and a short answer. Repeat after several seconds of silence.
3. Continue speaking while a reply is buffering; confirm the server cancels the
   early reply and answers the completed question. If it does not, review the
   committed endpointing/interrupt settings rather than increasing playback delay.
4. After the introduction finishes, interrupt a long answer. Old buffered audio
   must not return after the new turn.
5. Stop during buffering, end/start several lessons, and navigate away. Check that
   no delayed reply plays and the microphone indicator clears.
6. Repeat with headphones, speakers, and a slower connection. If the transcript
   starts correctly but the upstream audio itself omits words even with buffering,
   inspect Sarvam recordings/voice settings; client buffering cannot reconstruct
   missing generated audio or correct linguistic pronunciation.

Live voice quality and server endpointing require this browser/dashboard test;
the automated tests simulate a Web Audio device and cannot certify either.
