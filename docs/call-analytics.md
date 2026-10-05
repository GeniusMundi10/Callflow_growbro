# CallingFlow call analytics

CallingFlow contains its own server-side analytics pipeline in `api/analytics/_lib/callAnalytics.ts`. It does not depend on the 10000x project.

## Processing

1. A completed answered row in `call_recordings` is selected.
2. The private object is downloaded with the Supabase service-role key.
3. By default, audio is sent server-side to OpenAI `gpt-4o-transcribe`. The request does not include a continuation prompt, preventing prompt text from being hallucinated into silent/noisy sections. The browser never calls the provider directly.
4. If the optional Wispr Flow enterprise API is enabled, the same pipeline can use it by setting `CALLINGFLOW_TRANSCRIPTION_PROVIDER=wispr` and providing `WISPR_FLOW_API_KEY`. Wispr Flow's current public documentation says the API is not generally offered to new users, so it must not be treated as active without an enterprise credential.
5. If the provider returns Indic-script text, a server-side normalization step converts it to faithful Latin-script Romanized Hinglish.
6. The transcript is analyzed with a strict structured-output model (`gpt-4o-mini` by default) to fill the existing sales-call fields.
7. Results are upserted by `recording_id` into `telephony_call_analyses`.

The browser never receives the OpenAI or Supabase service-role key.

## Server-side secrets

Configure these in the Vercel project settings, never in frontend variables:

- `OPENAI_API_KEY` — server-side transcription, structured extraction, and Romanized-Hinglish cleanup key.
- `CALLINGFLOW_SUPABASE_URL` — `https://zdhhylubcwfycviccwdh.supabase.co`.
- `CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY` — rotated Supabase service-role key.
- `CALLINGFLOW_INTEGRATION_SECRET` — random secret for webhook/manual processing requests.
- `CRON_SECRET` — optional separate secret for the pending-job worker; Vercel Cron can also use the integration secret.

Optional:

- `CALLINGFLOW_TRANSCRIPTION_PROVIDER` — defaults to `openai`; set to `wispr` only when a valid Wispr Flow enterprise API credential is available.
- `OPENAI_TRANSCRIPTION_MODEL` — defaults to `gpt-4o-transcribe`; `whisper-1` remains available as an explicit fallback.
- `WISPR_FLOW_API_KEY` — optional enterprise Wispr Flow token when using the Wispr provider.
- `WISPR_FLOW_API_URL` — defaults to `https://platform-api.wisprflow.ai/api/v1/dash/api`.
- `OPENAI_ANALYSIS_MODEL` — defaults to `gpt-4o-mini`.

## Endpoints

- `POST /api/analytics/analyze` with `{ "recording_id": "..." }`.
- `POST /api/analytics/webhook` with a Supabase webhook row payload; this queues the recording and returns HTTP 202.
- `GET/POST /api/analytics/process-pending` for the protected minute-level retry worker. It processes a bounded batch concurrently and skips recordings already locked by another worker.
- `GET /api/analytics/status/:recording_id`.
- `GET /api/analytics/health`.
- `GET /api/operations/health` — Admin-only sanitized production pipeline health.

All processing endpoints require `X-CallingFlow-Secret`.

The Admin operations health endpoint uses the signed-in Supabase Auth access token and does not expose service credentials or recording content.

## Supabase webhook

Create a database webhook on `public.call_recordings` for INSERT and UPDATE when the deployment supports it. Point it to:

`https://grow-brow-calling-flow.vercel.app/api/analytics/webhook`

Send the header `X-CallingFlow-Secret` with the same value configured in Vercel. Trigger the webhook when `upload_status` becomes `uploaded`; the server independently verifies that the call is answered and the storage path is private. Vercel Cron drains queued and retryable jobs every minute as a durable fallback, so processing does not depend on the webhook being enabled.

## Safety

Missed calls, unuploaded recordings, empty files, invalid storage paths, and duplicate recording IDs are rejected or ignored. CRM tables are not read or modified. The analysis table is telephony-only and uses a unique recording ID for idempotency. Audio is held in memory only for the request and is not copied into a second storage location.
