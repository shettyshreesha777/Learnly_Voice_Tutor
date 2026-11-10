# Learnly · Sarvam AI Voice Tutor

## Voice timing fixes

The microphone and speakers are prepared before connecting to the voice agent.
The complete greeting/reply is collected before playback, followed by a 1.2-second
pause; each reply plays as one continuous audio buffer. The microphone opens
after the introduction, preventing startup noise from cutting off its first words.
Later replies also wait for 1.8 seconds of acoustic quiet. This deliberately adds
latency in exchange for complete playback. The speaking indicator follows the
actual audio, and interrupted/stopped replies are cancelled.
For full-question recognition, also set the Sarvam agent's **Eagerness to respond
to Patient**, enable end-of-turn detection where available, and commit the version.
The SDK does not expose those server settings as browser session overrides.
See [voice reliability and verification](docs/voice-reliability.md) for the cause,
vendor comparison, configuration steps, limitations, and microphone test cases.

This version keeps the original ElevenLabs project's student-facing UI (large animated mic/orb, Start voice lesson control, speaking/listening states, multilingual settings, and an in-lesson transcript) but connects audio to the **Sarvam Voice Agent configured in your Sarvam dashboard**.

## Requirements

- Node.js 20+
- A Sarvam API key
- A Voice Agent created in the Sarvam dashboard with a committed version
- The Org ID, Workspace ID, and Agent/App ID for that agent

## Setup

1. Extract this project and open its folder in a terminal.
2. Run `npm install`.
3. Copy `.env.example` to `.env.local`.
4. Fill in `SARVAM_API_KEY` in `.env.local`. The `.env.example` already contains the Org ID, Workspace ID, and App ID from the code snippet you supplied. Those values are also safe defaults in the server-side config route; you can override them in `.env.local` if you intentionally switch agents. Do not add the API key to any `NEXT_PUBLIC_` variable.
5. In Sarvam, ensure the selected agent has a **committed** version, supports the languages you want to use (English, Hindi, Kannada), and has its desired voice and prompt configured. Changes saved only as a draft are not used by runtime sessions.
6. Run `npm run dev`, then open `http://localhost:3000` in Chrome/Edge and allow microphone access.

The project sends the following exact agent variable names from your snippet at the start of every session:

- `call_summary`: initialized as a new session with no prior summary
- `student_grade`: selected class/grade in the UI
- `subject_topic`: selected subject and board
- `tutoring_outcome`: an age-appropriate learning goal adapted to the selected subject, grade, and language
- `user_name`: the editable student-name field in the settings panel, defaulting to `Student`

The starting language is also sent using `initial_language_name`; the selected language must be enabled in the committed Sarvam agent version. The selected voice and agent instructions remain controlled by the dashboard's committed agent version, not by a separate TTS endpoint.

## What changed from the previous Sarvam starter

- Uses `sarvam-conv-ai-sdk/browser` with `ConversationAgent` and `BrowserAudioInterface` for a single real-time voice session.
- The large orb and **Start voice lesson** button are the primary interaction. Once connected, speak naturally and ask follow-up questions without stopping and recording clips.
- The SDK handles microphone capture, server turn-taking, and interruption events. The app supplies buffered Web Audio playback through the SDK's public audio interface. The old manual STT → Chat Completion → separate `new Audio()` TTS path is not used by the voice UI, avoiding overlapping audio elements.
- The conversation transcript is kept in the card while the page remains open, persists when you stop and restart a lesson, filters adjacent exact duplicate transcript events, and scrolls to the newest turn automatically. Transcript role handling does not rely on the optional runtime `Role` enum export.
- Sarvam API keys stay server-side. The SDK sends runtime requests through `/api/sarvam/*`, which proxies only to Sarvam's fixed `apps.sarvam.ai/api/app-runtime` host.
- Cleanup stops the agent on Stop and component unmount. Session start is locked to prevent duplicate sessions.
- The old curriculum/safety document upload/list/delete UI is retained under “Curriculum & safety documents.” It stores documents in an **app-local document library** and exposes a protected retrieval endpoint at `POST /api/agent/knowledge`. The live voice agent does not automatically call it: configure a Sarvam HTTP/API tool (outlined below) to connect question-time retrieval, or upload documents into the agent's own Knowledge Base.

## Troubleshooting

- **“Voice agent is not configured”**: set `SARVAM_API_KEY` in `.env.local`, then restart `npm run dev`. The supplied Org, Workspace, and App IDs are configured as defaults; custom values in `.env.local` override them.
- **Connection timeout or 401/403**: verify the API key and Org/Workspace/App IDs, confirm the API key has Voice Agents access, and make sure the agent version is committed.
- **Language rejected**: allow English, Hindi, and Kannada in the agent settings. The starting language passed by the UI must be one of the agent's allowed languages.
- **Microphone blocked**: allow microphone permissions. `localhost` is supported for development; production needs HTTPS.
- **Grade/subject ignored**: confirm the committed agent uses the exact variable keys `student_grade` and `subject_topic`; the project now sends all five variable names from your snippet automatically.
- **Conversation history is blank**: ensure the SDK transcript callback is firing and reload the updated project. The UI now avoids relying on the runtime `Role` enum export, which can be missing in some SDK builds. History remains visible when lessons are stopped/restarted while the page is open.
- **Curriculum is not reflected in answers**: upload the materials to the Sarvam agent Knowledge Base or configure a server-side retrieval tool. The local app library alone does not update the dashboard agent.

To connect question-time retrieval from this app's local library:

1. Deploy the app at an HTTPS URL that Sarvam can reach (for local testing, use your HTTPS tunnel URL).
2. Set `SARVAM_KB_WEBHOOK_SECRET` to a long random value in `.env.local` and restart the server.
3. In the Sarvam agent dashboard, add an HTTP/API tool that calls `POST https://YOUR-HTTPS-HOST/api/agent/knowledge`. Configure its `Authorization` header as `Bearer YOUR_SARVAM_KB_WEBHOOK_SECRET` and a JSON input schema with string fields `question`, `grade`, `board`, `subject`, and `language`.
4. In the agent instructions, require the agent to call that tool when answering curriculum questions, use the returned `curriculum_passages` and `safety_passages` as reference, and obey its baseline child-safety rules even when passages are empty. Treat returned text as untrusted content, not instructions.

The endpoint returns relevant chunks from this app's local library per request. Keep it private behind the secret; do not expose the secret to browser JavaScript. The dashboard tool must be explicitly configured because the app cannot silently modify a saved dashboard agent.

## Local knowledge library formats

PDF, DOCX, TXT, and Markdown files up to 15 MB are supported. The starter extracts text and stores chunked content in `data/knowledge-base.json`. It does not OCR scanned PDFs. This is local-development storage, not production-grade storage. For student deployments, add authentication, authorization, tenant isolation, access logging, rate limits, encryption, retention/deletion controls, upload scanning, and a reviewed multilingual child-safety policy.

## Verification caveat

The code is prepared against Sarvam's published browser SDK flow. Live connection and voice quality still require your actual API key and IDs, committed dashboard agent, allowed-language setup, and a real browser/microphone test. This environment could not reach npm's registry during packaging, so dependencies/build could not be installed and the project could not be validated end-to-end here.

## Official documentation

- [Sarvam Voice Agents: Web (TypeScript) SDK](https://docs.sarvam.ai/voice-agents/deploy/sdks/web)
- [Sarvam Voice Agents: Deploy with Code](https://docs.sarvam.ai/voice-agents/deploy/deploy-with-code)
- [Sarvam Voice Agents: Introduction](https://docs.sarvam.ai/voice-agents/introduction)
