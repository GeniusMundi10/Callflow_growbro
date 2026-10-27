# CallingFlow call analytics

CallingFlow contains its own server-side analytics pipeline in `api/analytics/_lib/callAnalytics.ts`. It does not depend on the 10000x project.

## Processing

1. A completed answered row in `call_recordings` is selected.
2. The private object is downloaded with the Supabase service-role key.
3. Audio is transcribed by ElevenLabs Scribe, the only transcription provider (`ELEVENLABS_API_KEY`). A call of up to 5 minutes goes in as the original file in one request. A longer call is decoded (ffmpeg for non-WAV), cut into 5 minute pieces that overlap by 30 s, and the pieces are transcribed **one after the other** (see "Long calls"). Speakers come back separated; `temperature` 0, fillers kept, and a guard rail of keyterms (about 45 ELT/regulatory terms such as CDSCO, BIS, MD-14, FSSAI plus the agent's name; `ELEVENLABS_KEYTERMS` adds more, `off` sends none; 20% surcharge). The browser never calls the provider directly.
4. Lines with Hindi/Urdu script are converted to Latin-script Hinglish by `gpt-6-luna` (reasoning off). Only the script changes; `_lib/hinglish.ts` checks every line (no Hindi letters left, about the same number of words, every English word, name, code and digit unchanged, in order) and keeps the original line if it fails, after one retry on its own.
5. The whole transcript is analyzed once with a strict structured-output model (`gpt-6-luna`) to fill the existing sales-call fields; it also says which speaker is the agent, and the speakers are renamed to the agent's name and "Customer".
6. Results are upserted by `recording_id` into `telephony_call_analyses`.

The browser never receives the OpenAI or Supabase service-role key.

## Long calls (over 5 minutes)

- **Pieces:** 300 s each plus a 30 s overlap with the next one; a tail under 90 s joins the piece before it (a 26 minute call is 5 pieces, 28 minutes of audio billed, about 7.7% more). `_lib/scribeChunks.ts`.
- **Speakers:** ElevenLabs numbers speakers separately in every piece, so piece 2's "speaker_0" may be the other person. The shared 30 s is transcribed twice; who talks at the same moment in both versions is the same person, which maps piece 2's speakers onto piece 1's (code, no LLM, no prompt). Measured on a real 10 minute call: 98.1% of words agreed with the whole-file speakers, against 1.9% with the labels used as they came. A speaker left over after the others are matched takes the one label left (two-person calls); with no evidence at all the speaker gets a new label and the link is logged as weak (`[analytics] weak speaker match`).
- **Merge:** each piece contributes its words up to the middle of the next overlap; the duplicate half is dropped. A speaker's line that continues across a piece boundary is joined.
- **Sequential, resumable (`_lib/scribeLong.ts`):** one piece at a time; before each piece the run checks that at least 40 s of its 100 s budget are left. If not, progress is saved and the call is handed over (row stays `pending`, the queue wakes the next run at once). After each piece the checkpoint (`transcription_checkpoint`, version 3) holds that piece's final converted lines, its words in the stretch the next piece repeats and the global speaker labels, so a resumed run gives exactly the same transcript as an uninterrupted one. A failed piece keeps the finished ones; the retry starts at the failed piece. A checkpoint from other audio is ignored.
- **Roles:** the analysis call names the agent once, on the whole stitched transcript.

## Cost and retry rules (Oct 2026)

- **Skip before paying** (`_lib/callFilter.ts`): a known duration under `ANALYSIS_MIN_SECONDS` (default 15) or a WAV with almost no sound (`ANALYSIS_MIN_SPEECH_SHARE`, default 0.03) is never transcribed; a transcript under 80 characters, too sparse for the call length, or the same few words repeated is never analysed. Such a call is saved as completed, `no_conversation`, `analyzed_by = "CallingFlow Filter"`, with the reason in `summary`, and gets no efficacy score. `ANALYSIS_FILTER=off` disables all of it.
- **Audio that can never work** ("less than half a second", empty WAV, over the upload limit, empty transcript) is saved the same way ("audio could not be read"), not retried.
- **3 tries**: after a failure the next try is due in 2 min, then 10 min; the third failure parks the call ("Needs attention"). Only the Retry button (`/api/analytics/retry`) starts a parked call again, for 3 more tries. Key and billing errors (`invalid_api_key`, 401/403, out of credit) do not use a try; they wait 30 min.
- **The transcript is saved the moment transcription succeeds.** Retries and Reanalyze reuse it; the audio is only sent again when an admin presses Re-transcribe (`retranscribe: true`) or there is no transcript. Reanalyze and Re-transcribe also bypass the skip filters.
- **Process failed (admin button)**: `POST /api/analytics/retry-failed` re-queues every call of today (India time) whose analysis failed, parked or not, with a fresh round of 3 tries. The Call logs header shows "Process N failed today" for admins.
- **One OpenAI text model**: `gpt-6-luna` for sales analysis, Hinglish conversion and minutes of meeting; it is fixed in code (`_lib/openaiModel.ts`), so no environment variable can switch it to another model. `OPENAI_REASONING_EFFORT` (optional) is sent as `reasoning_effort`. These models take no custom temperature, so none is sent.

## Server-side secrets

Configure these in the Vercel project settings, never in frontend variables:

- `OPENAI_API_KEY` — `gpt-6-luna` for the analysis, the Hinglish conversion and the minutes of meeting (no audio goes to OpenAI).
- `ELEVENLABS_API_KEY` — speech to text (Speech to Text permission is enough).
- `CALLINGFLOW_SUPABASE_URL` — `https://zdhhylubcwfycviccwdh.supabase.co`.
- `CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY` — rotated Supabase service-role key.
- `CALLINGFLOW_INTEGRATION_SECRET` — random secret for webhook/manual processing requests.
- `CRON_SECRET` — optional separate secret for the pending-job worker; Vercel Cron can also use the integration secret.

Optional:

- `ELEVENLABS_STT_MODEL`, `ELEVENLABS_KEYTERMS`, `OPENAI_REASONING_EFFORT`, `ANALYSIS_FILTER`, `ANALYSIS_MIN_SECONDS`, `ANALYSIS_MIN_SPEECH_SHARE` — see "Cost and retry rules".

## Endpoints

- `POST /api/analytics/analyze` with `{ "recording_id": "..." }`.
- `POST /api/analytics/webhook` with a Supabase webhook row payload; this queues the recording and returns HTTP 202.
- `GET/POST /api/analytics/worker` is the queue worker: the database (pgmq + pg_net, migration `20261026120000_call_analysis_queue`) wakes it as soon as a recording is queued, one job per call, max 6 at once, 100 s time budget with progress saved between runs.
- `GET/POST /api/analytics/process-pending` for the protected slow sweep (retries, stale locks, missed uploads). It processes a bounded batch concurrently and skips recordings already locked by another worker.
- `GET /api/analytics/status/:recording_id`.
- `GET /api/analytics/health`.
- `GET /api/operations/health` — Admin-only sanitized production pipeline health.

All processing endpoints require `X-CallingFlow-Secret`.

The Admin operations health endpoint uses the signed-in Supabase Auth access token and does not expose service credentials or recording content.

## Supabase webhook

Create a database webhook on `public.call_recordings` for INSERT and UPDATE when the deployment supports it. Point it to:

`https://grow-brow-calling-flow.vercel.app/api/analytics/webhook`

Send the header `X-CallingFlow-Secret` with the same value configured in Vercel. Trigger the webhook when `upload_status` becomes `uploaded`; the server independently verifies that the call is answered and the storage path is private. Vercel Cron sweeps queued and retryable jobs as a durable fallback, so processing does not depend on the webhook being enabled.

## Safety

Missed calls, unuploaded recordings, empty files, invalid storage paths, and duplicate recording IDs are rejected or ignored. CRM tables are not read or modified. The analysis table is telephony-only and uses a unique recording ID for idempotency. Audio is held in memory only for the request and is not copied into a second storage location.
