# CallingFlow call analytics

CallingFlow contains its own server-side analytics pipeline in `api/analytics/_lib/callAnalytics.ts`. It does not depend on the 10000x project.

## Processing

1. A completed answered row in `call_recordings` is selected.
2. The private object is downloaded with the Supabase service-role key.
3. By default, audio is sent server-side to OpenAI `gpt-4o-transcribe-diarize` (speaker-turn lines `[m:ss] Speaker 1: …`; `CALLINGFLOW_TRANSCRIPTION_PROVIDER=elevenlabs` uses ElevenLabs Scribe instead) (non-WAV audio longer than 20 min or 18 MB is first decoded with ffmpeg and sent in 5-minute chunks, 3 at a time). The request does not include a continuation prompt, preventing prompt text from being hallucinated into silent/noisy sections. The browser never calls the provider directly.
4. If the optional Wispr Flow enterprise API is enabled, the same pipeline can use it by setting `CALLINGFLOW_TRANSCRIPTION_PROVIDER=wispr` and providing `WISPR_FLOW_API_KEY`. Wispr Flow's current public documentation says the API is not generally offered to new users, so it must not be treated as active without an enterprise credential.
5. If the provider returns Indic-script text, a server-side normalization step converts it to faithful Latin-script Romanized Hinglish.
6. The transcript is analyzed with a strict structured-output model (`gpt-6-luna` by default) to fill the existing sales-call fields.
7. Results are upserted by `recording_id` into `telephony_call_analyses`.

The browser never receives the OpenAI or Supabase service-role key.

## Cost and retry rules (Oct 2026)

- **Skip before paying** (`_lib/callFilter.ts`): a known duration under `ANALYSIS_MIN_SECONDS` (default 15) or a WAV with almost no sound (`ANALYSIS_MIN_SPEECH_SHARE`, default 0.03) is never transcribed; a transcript under 80 characters, too sparse for the call length, or the same few words repeated is never analysed. Such a call is saved as completed, `no_conversation`, `analyzed_by = "CallingFlow Filter"`, with the reason in `summary`, and gets no efficacy score. `ANALYSIS_FILTER=off` disables all of it.
- **Audio that can never work** ("less than half a second", empty WAV, over the upload limit, empty transcript) is saved the same way ("audio could not be read"), not retried.
- **3 tries**: after a failure the next try is due in 2 min, then 10 min; the third failure parks the call ("Needs attention"). Only the Retry button (`/api/analytics/retry`) starts a parked call again, for 3 more tries. Key and billing errors (`invalid_api_key`, 401/403, out of credit) do not use a try; they wait 30 min.
- **The transcript is saved the moment transcription succeeds.** Retries and Reanalyze reuse it; the audio is only sent again when an admin presses Re-transcribe (`retranscribe: true`) or there is no transcript. Reanalyze and Re-transcribe also bypass the skip filters.
- **Process failed (admin button)**: `POST /api/analytics/retry-failed` re-queues every call of today (India time) whose analysis failed, parked or not, with a fresh round of 3 tries. The Call logs header shows "Process N failed today" for admins.
- **ElevenLabs Scribe**: `CALLINGFLOW_TRANSCRIPTION_PROVIDER=elevenlabs` plus `ELEVENLABS_API_KEY` (optional `ELEVENLABS_STT_MODEL`, default `scribe_v2`). One request per call with speaker labels ("Speaker 1: ..."), `temperature` 0, fillers kept (word for word) and a **guard rail of keyterms** (about 45 ELT/regulatory terms such as CDSCO, BIS, MD-14, FSSAI plus the agent's name; `ELEVENLABS_KEYTERMS` adds more, `off` sends none; costs a 20% surcharge on transcription); calls over 15 minutes use the chunked OpenAI path. Set the provider back to `openai` to roll back.
- **One OpenAI text model**: `gpt-6-luna` for sales analysis, Hinglish conversion and minutes of meeting; it is fixed in code (`_lib/openaiModel.ts`), so no environment variable can switch it to another model. `OPENAI_REASONING_EFFORT` (optional) is sent as `reasoning_effort`. These models take no custom temperature, so none is sent.

## Server-side secrets

Configure these in the Vercel project settings, never in frontend variables:

- `OPENAI_API_KEY` — server-side transcription, structured extraction, and Romanized-Hinglish cleanup key.
- `CALLINGFLOW_SUPABASE_URL` — `https://zdhhylubcwfycviccwdh.supabase.co`.
- `CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY` — rotated Supabase service-role key.
- `CALLINGFLOW_INTEGRATION_SECRET` — random secret for webhook/manual processing requests.
- `CRON_SECRET` — optional separate secret for the pending-job worker; Vercel Cron can also use the integration secret.

Optional:

- `CALLINGFLOW_TRANSCRIPTION_PROVIDER` — defaults to `openai`; set to `wispr` only when a valid Wispr Flow enterprise API credential is available.
- `OPENAI_TRANSCRIPTION_MODEL` — defaults to `gpt-4o-transcribe-diarize`; `gpt-4o-transcribe` (plain text) and `whisper-1` remains available as an explicit fallback.
- `WISPR_FLOW_API_KEY` — optional enterprise Wispr Flow token when using the Wispr provider.
- `WISPR_FLOW_API_URL` — defaults to `https://platform-api.wisprflow.ai/api/v1/dash/api`.
- `ELEVENLABS_API_KEY`, `ELEVENLABS_STT_MODEL`, `ELEVENLABS_KEYTERMS`, `OPENAI_REASONING_EFFORT`, `ANALYSIS_FILTER`, `ANALYSIS_MIN_SECONDS`, `ANALYSIS_MIN_SPEECH_SHARE` — see "Cost and retry rules".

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
