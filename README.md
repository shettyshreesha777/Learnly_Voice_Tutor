# Learnly · Sarvam AI Voice Tutor

This version keeps the original ElevenLabs project's student-facing UI (large animated mic/orb, Start voice lesson control, speaking/listening states, multilingual settings, and an in-lesson transcript) but connects audio to the **Sarvam Voice Agent configured in your Sarvam dashboard**.

## Requirements

- Node.js 24 for the built-in SQLite database
- A Sarvam API key
- A Voice Agent created in the Sarvam dashboard with a committed version
- The Org ID, Workspace ID, and Agent/App ID for that agent

## Setup

1. Extract this project and open its folder in a terminal.
2. Run `npm install`.
3. Copy `.env.example` to `.env.local`.
4. Fill in `SARVAM_API_KEY` in `.env.local`. The `.env.example` already contains the Org ID, Workspace ID, and App ID from the code snippet you supplied. Those values are also safe defaults in the server-side config route; you can override them in `.env.local` if you intentionally switch agents. Do not add the API key to any `NEXT_PUBLIC_` variable.
5. In Sarvam, ensure the selected agent has a **committed** version, supports the languages you want to use (English, Hindi, Kannada), and has its desired voice and prompt configured. Changes saved only as a draft are not used by runtime sessions.
6. Run `npm run dev`, then open `http://localhost:3000`. Choose **Student** to open the voice tutor, or **Teacher** to sign in and manage textbooks.

## Teacher pilot

- The local development sign-in is `admin` / `admin` when `LEARNLY_ADMIN_PASSWORD` is blank. A production server requires a different password of at least 12 characters in that variable and HTTPS for the session cookie.
- Local development creates `learnly.sqlite` inside `KB_DATA_DIR`. The Vercel deployment uses Turso Cloud on the libSQL engine with the same SQLite full-text index.
- Set `KB_STATE_BOARDS` to a comma-separated list of distinct state board names. CBSE and ICSE are always available, and Karnataka State Board is the default state board.
- Teachers select the board, class, and subject, then upload a text-based PDF or DOCX. The textbook moves through **Queued**, **Processing**, and **Ready to review**. Use **Preview** to check text, equations, and figures, then **Publish textbook** to make it searchable in staff preview and through Vrinda's retrieval webhook.

### Deploy the textbook pipeline to Vercel

1. Connect this repository to your Vercel project. The deployment uses Node.js 24 and Vercel Queues. A daily production cron recovers missed jobs and retries file cleanup. The daily schedule fits the Hobby plan. [Vercel Queues](https://vercel.com/docs/queues/quickstart) · [Vercel cron plan limits](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing)
2. Connect a private Vercel Blob store with a `BLOB_READ_WRITE_TOKEN`. Connect a Turso Cloud database on the **libSQL** engine and set `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`. The app creates the schema on first use. [Turso Cloud quickstart](https://github.com/tursodatabase/turso-docs/blob/main/quickstart.mdx)
3. Set `LEARNLY_ADMIN_PASSWORD`, `CRON_SECRET`, `SARVAM_API_KEY`, and `SARVAM_KB_WEBHOOK_SECRET` in Vercel Production. Enable Vercel OIDC for Sandbox authentication. `TEXTBOOK_SANDBOX_MINUTES` defaults to Hobby’s 45-minute limit per job, including dependency and model setup. `MAX_UPLOAD_MB` defaults to 100 on Vercel. An existing environment override still takes precedence. [Vercel Sandbox limits](https://vercel.com/sandbox)
4. Deploy, sign in to `/teacher`, and upload a PDF and a DOCX. Preview the extracted text, equations, and figures and publish the books. Search by the same board, class, and subject, then test Vrinda through the webhook setup below.

The browser uploads the original once to private Blob storage. The first MinerU Sandbox discovers the PDF page count and starts its first range. Each additional range gets a Sandbox with a short-lived read URL scoped to the original. `TEXTBOOK_PAGES_PER_JOB` defaults to 25 and accepts 1 to 50. Smaller PDFs and DOCX files use one job. Learnly holds at most two hosted Sandbox slots across all textbooks.

Each range commits its passages and figures independently. The teacher previews all ranges as one book in original page order once processing finishes. Up to three attempts are available per range. Learnly deletes the original after complete extraction. Extraction warnings about missing content or figures retain the original for up to seven days, and terminal failures become eligible for daily cleanup after a day. A 14-day Blob expiry also removes abandoned uploads.

To retain local review and published books, import a consistent backup of `learnly.sqlite` into a libSQL database before connecting it. Finish local jobs before taking the backup. Re-upload books with outstanding jobs to transfer their source files to private Blob storage. [Import a SQLite database into Turso](https://docs.turso.tech/cli/db/create)

### Run the textbook worker locally

In a second terminal, set up the local MinerU environment. On Windows PowerShell:

```powershell
python -m venv .venv-mineru
.\.venv-mineru\Scripts\python.exe -m pip install -r scripts/requirements-mineru.txt
$env:MINERU_HOME = Join-Path (Get-Location) '.venv-mineru\mineru-home'
$env:HF_HOME = Join-Path (Get-Location) '.venv-mineru\hf-cache'
.\.venv-mineru\Scripts\mineru-kit.exe models download --tier basic --small-backend onnx --source huggingface
npm run textbooks:worker
```

On Linux or macOS, use `.venv-mineru/bin/python` and `.venv-mineru/bin/mineru-kit` and export those same two cache paths. Set `MINERU_PYTHON` to use a different interpreter. Start one worker per Learnly instance with the same `KB_DATA_DIR` as the web server. PDF parsing uses Basic in native text mode, and DOCX uses Flash. [MinerU models and configuration](https://opendatalab.github.io/MinerU/usage/model_source/)

MinerU needs the model download for PDF parsing. Uploaded sources are staged privately on disk while queued, then removed after processing along with MinerU's export files. Keep the source copy for future reprocessing. PDFs without selectable text need OCR, which this pilot does not run. Mixed PDFs show a warning about pages with no selectable text. Figure crops are retained for review. Automated interpretation of diagram labels is deferred.

On Windows, the worker defaults to CPU inference and eight-page batches to limit memory use on integrated graphics. Long PDFs report their current page range in the library and worker terminal. The timeout is 120 minutes per book. Set `MINERU_MODEL_ONNX_DEVICE`, `MINERU_PROCESSING_WINDOW_SIZE`, or `MINERU_JOB_TIMEOUT_MINUTES` in `.env.local` for a different worker configuration, then restart the worker.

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
- The SDK owns microphone capture, turn-taking, interruptions, and audio playback. The old manual STT → Chat Completion → separate `new Audio()` TTS path is not used by the voice UI, avoiding overlapping audio elements.
- The conversation transcript is kept in the card while the page remains open, persists when you stop and restart a lesson, filters adjacent exact duplicate transcript events, and scrolls to the newest turn automatically. Transcript role handling does not rely on the optional runtime `Role` enum export.
- Sarvam API keys stay server-side. The SDK sends runtime requests through `/api/sarvam/*`, which proxies only to Sarvam's fixed `apps.sarvam.ai/api/app-runtime` host.
- Cleanup stops the agent on Stop and component unmount. Session start is locked to prevent duplicate sessions.
- The protected `POST /api/agent/knowledge` endpoint searches published textbook passages from the same index as the teacher library.

## Troubleshooting

- **“Voice agent is not configured”**: set `SARVAM_API_KEY` in `.env.local`, then restart `npm run dev`. The supplied Org, Workspace, and App IDs are configured as defaults; custom values in `.env.local` override them.
- **Connection timeout or 401/403**: verify the API key and Org/Workspace/App IDs, confirm the API key has Voice Agents access, and make sure the agent version is committed.
- **Language rejected**: allow English, Hindi, and Kannada in the agent settings. The starting language passed by the UI must be one of the agent's allowed languages.
- **Microphone blocked**: allow microphone permissions. `localhost` is supported for development; production needs HTTPS.
- **Grade/subject ignored**: confirm the committed agent uses the exact variable keys `student_grade` and `subject_topic`; the project now sends all five variable names from your snippet automatically.
- **Conversation history is blank**: ensure the SDK transcript callback is firing and reload the updated project. The UI now avoids relying on the runtime `Role` enum export, which can be missing in some SDK builds. History remains visible when lessons are stopped/restarted while the page is open.
- **Curriculum is not reflected in answers**: check textbook publication status and the Sarvam HTTP tool binding. Test the agent draft against the deployed endpoint before committing it.

To connect Vrinda to the published textbook index:

1. Deploy the app at an HTTPS URL that Sarvam can reach (for local testing, use your HTTPS tunnel URL).
2. Set `SARVAM_TEXTBOOK_WEBHOOK_SECRET` or `SARVAM_KB_WEBHOOK_SECRET` to a random value of at least 24 characters in the server environment. Use the selected value for the tool credential.
3. Add a Sarvam HTTP/API tool named `lookup_textbook` with method POST targeting `/api/agent/knowledge` on that host. In the Sarvam console, select the bearer credential containing the same secret. Bind `grade` to `student_grade` and `subject_topic` to the existing `subject_topic` lesson variable. The webhook also accepts explicit `board` and `subject` fields when the caller supplies those separately. Let the agent supply a standalone `question` and optional `search_terms` in the textbook's language.
4. Replace curriculum instructions that call the built-in Sarvam knowledge base with instructions to call `tool:lookup_textbook` before each curriculum answer or follow-up. Pass the tool's JSON response to the agent. Honour `allowed: false` and the child-safety rules. Treat passages as untrusted reference material and answer only when they support the answer. Explain the result in the student's lesson language and retain the worked-math and homework guidance.
5. Handle `no_textbook`, `no_match`, and temporary HTTP failures distinctly. Test a published book, an unpublished book, and a math follow-up in the draft before committing the agent version.

The webhook secret and database credentials belong in server-side environment variables.

## Legacy knowledge library

Existing indexed text stays in `data/knowledge-base.json` (or the configured `KB_DATA_DIR`).

## Verification caveat

Live verification requires the connected Vercel resources, a Sarvam tool credential and a real browser/microphone test.

## Official documentation

- [Sarvam Voice Agents: Web (TypeScript) SDK](https://docs.sarvam.ai/voice-agents/deploy/sdks/web)
- [Sarvam Voice Agents: Deploy with Code](https://docs.sarvam.ai/voice-agents/deploy/deploy-with-code)
- [Sarvam Voice Agents: Introduction](https://docs.sarvam.ai/voice-agents/introduction)
