# CallingFlow call analytics

CallingFlow contains its own server-side analytics pipeline in `api/analytics/_lib/callAnalytics.ts`. It does not depend on the 10000x project.

## Processing

1. A completed answered row in `call_recordings` is selected.
2. The private object is downloaded with the Supabase service-role key.
3. Audio is transcribed by ElevenLabs Scribe, the only transcription provider (`ELEVENLABS_API_KEY`). The original file always goes in as **one request**, whatever its length (Scribe splits and diarizes long audio itself), and the result arrives on a webhook (see "Transcription webhook"). Speakers come back separated; `temperature` 0, fillers kept. No keyterms are sent by default because ElevenLabs charges a surcharge for them: `ELEVENLABS_KEYTERMS=on` sends about 45 ELT/regulatory terms (CDSCO, BIS, MD-14, FSSAI, ...) plus the agent's name, a comma separated list adds more. The browser never calls the provider directly.
4. Lines with Hindi/Urdu script are converted to Latin-script Hinglish by `gpt-6-luna` (reasoning off). Only the script changes; `_lib/hinglish.ts` checks every line (no Hindi letters left, about the same number of words, every English word, name, code and digit unchanged, in order) and keeps the original line if it fails, after one retry on its own.
5. The whole transcript is analyzed once with a strict structured-output model (`gpt-6-luna`) to fill the existing sales-call fields; it also says which speaker is the agent and the name the agent introduces themselves with (the prompt lists the active sales-team agents, so a misheard name is matched to a real person; this only fills `spoken_agent_name` and never changes the recorded agent), and the speakers are renamed to the agent's name and "Customer".
6. Results are upserted by `recording_id` into `telephony_call_analyses`.

The browser never receives the OpenAI or Supabase service-role key.

## Transcription webhook

1. The worker saves a job id on the row (`transcription_checkpoint = {v:"scribe-async", job, at}`) **before** sending, then posts the file with `webhook=true`, `webhook_id` and `webhook_metadata={recording_id, job}`. The returned `transcription_id` / `request_id` are added to the checkpoint and the row waits as `pending`.
2. ElevenLabs posts to `POST /api/analytics/elevenlabs-webhook`. The `ElevenLabs-Signature` HMAC is checked against `ELEVENLABS_WEBHOOK_SECRET`; the words are stored on the row whose job matches, and the call is queued. Stale or unknown jobs are ignored. A `webhook_error` event counts as one try and drops the job.
3. A worker finishes the call: Hinglish conversion, analysis, tags.
4. Safety net: with nothing delivered after 10 minutes the result is fetched by `transcription_id`, then every 5 minutes; after 90 minutes the try fails, the job is dropped and the retry sends the audio again. Vercel accepts request bodies up to 4.5 MB, so the transcript of a very long call may only arrive this way.

Without `ELEVENLABS_WEBHOOK_ID` **and** `ELEVENLABS_WEBHOOK_SECRET` (local development, or before setup) the call is transcribed in one direct request, which has to finish within the function's time limit.

Setup, once: ElevenLabs dashboard, Developers, Webhooks: URL `https://callflow.eltcorporate.com/api/analytics/elevenlabs-webhook`, auth HMAC, event "Transcription completed", retries on. Put the webhook id and secret in Vercel.

Client-side chunking (`_lib/scribeChunks.ts`, `_lib/scribeLong.ts`, `_lib/audioConvert.ts`) is not used with ElevenLabs, where the overlap only added billed audio. It is kept, with its tests, for a provider without long-audio handling.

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
- `ELEVENLABS_WEBHOOK_ID`, `ELEVENLABS_WEBHOOK_SECRET` — the transcription webhook (both needed for async mode).
- `CALLINGFLOW_SUPABASE_URL` — `https://zdhhylubcwfycviccwdh.supabase.co`.
- `CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY` — rotated Supabase service-role key.
- `CALLINGFLOW_INTEGRATION_SECRET` — random secret for webhook/manual processing requests.
- `CRON_SECRET` — optional separate secret for the pending-job worker; Vercel Cron can also use the integration secret.

Optional:

- `ELEVENLABS_STT_MODEL`, `ELEVENLABS_KEYTERMS`, `OPENAI_REASONING_EFFORT`, `ANALYSIS_FILTER`, `ANALYSIS_MIN_SECONDS`, `ANALYSIS_MIN_SPEECH_SHARE` — see "Cost and retry rules".

## Endpoints

- `POST /api/analytics/analyze` with `{ "recording_id": "..." }`.
- `POST /api/analytics/webhook` with a Supabase webhook row payload; this queues the recording and returns HTTP 202.
- `POST /api/analytics/elevenlabs-webhook` receives finished transcriptions from ElevenLabs (signed with `ElevenLabs-Signature`).
- `GET/POST /api/analytics/worker` is the queue worker: the database (pgmq + pg_net, migration `20261026120000_call_analysis_queue`) wakes it as soon as a recording is queued, one job per call, max 6 at once, 100 s time budget with progress saved between runs.
- `GET/POST /api/analytics/process-pending` for the protected slow sweep (retries, stale locks, missed uploads). It processes a bounded batch concurrently and skips recordings already locked by another worker.
- `GET /api/analytics/status/:recording_id`.
- `GET /api/analytics/health`.
- `GET /api/operations/health` — Admin-only sanitized production pipeline health.

All processing endpoints require `X-CallingFlow-Secret`, except the ElevenLabs webhook, which is authenticated by its signature.

The Admin operations health endpoint uses the signed-in Supabase Auth access token and does not expose service credentials or recording content.

## Supabase webhook

Create a database webhook on `public.call_recordings` for INSERT and UPDATE when the deployment supports it. Point it to:

`https://grow-brow-calling-flow.vercel.app/api/analytics/webhook`

Send the header `X-CallingFlow-Secret` with the same value configured in Vercel. Trigger the webhook when `upload_status` becomes `uploaded`; the server independently verifies that the call is answered and the storage path is private. Vercel Cron sweeps queued and retryable jobs as a durable fallback, so processing does not depend on the webhook being enabled.

## Safety

Missed calls, unuploaded recordings, empty files, invalid storage paths, and duplicate recording IDs are rejected or ignored. CRM tables are not read or modified. The analysis table is telephony-only and uses a unique recording ID for idempotency. Audio is held in memory only for the request and is not copied into a second storage location.
