# CallingFlow call analytics

CallingFlow contains its own server-side analytics pipeline in `server/callAnalytics.ts`. It does not depend on the 10000x project.

## Processing

1. A completed answered row in `call_recordings` is selected.
2. The private object is downloaded with the Supabase service-role key.
3. Audio is normalized to 16 kHz mono PCM WAV, split to respect the provider limit, and sent to the Wispr Flow REST API.
4. If Wispr Flow returns Indic-script text, a server-side normalization step converts it to faithful Latin-script Romanized Hinglish.
5. The transcript is analyzed with a strict structured-output model (`gpt-4o-mini` by default) to fill the existing sales-call fields.
6. Results are upserted by `recording_id` into `telephony_call_analyses`.

The browser never receives the OpenAI or Supabase service-role key.

## Server-side secrets

Configure these in the Vercel project settings, never in frontend variables:

- `WISPR_FLOW_API_KEY` — server-side Wispr Flow API token for transcription.
- `OPENAI_API_KEY` — server-side extraction/romanization key; it is not used for speech-to-text.
- `CALLINGFLOW_SUPABASE_URL` — `https://zdhhylubcwfycviccwdh.supabase.co`.
- `CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY` — rotated Supabase service-role key.
- `CALLINGFLOW_INTEGRATION_SECRET` — random secret for webhook/manual processing requests.
- `CRON_SECRET` — optional separate secret for the pending-job worker; Vercel Cron can also use the integration secret.

Optional:

- `WISPR_FLOW_API_URL` — defaults to `https://platform-api.wisprflow.ai/api/v1/dash/api`.
- `OPENAI_ANALYSIS_MODEL` — defaults to `gpt-4o-mini`.

## Endpoints

- `POST /api/analytics/analyze` with `{ "recording_id": "..." }`.
- `POST /api/analytics/webhook` with a Supabase webhook row payload; this queues the recording and returns HTTP 202.
- `GET/POST /api/analytics/process-pending` for the protected five-minute retry worker.
- `GET /api/analytics/status/:recording_id`.
- `GET /api/analytics/health`.

All processing endpoints require `X-CallingFlow-Secret`.

## Supabase webhook

Create a database webhook on `public.call_recordings` for INSERT and UPDATE. Point it to:

`https://grow-brow-calling-flow.vercel.app/api/analytics/webhook`

Send the header `X-CallingFlow-Secret` with the same value configured in Vercel. Trigger the webhook when `upload_status` becomes `uploaded`; the server independently verifies that the call is answered and the storage path is private. Vercel Cron drains queued and retryable jobs every five minutes.

## Safety

Missed calls, unuploaded recordings, empty files, invalid storage paths, and duplicate recording IDs are rejected or ignored. CRM tables are not read or modified. The analysis table is telephony-only and uses a unique recording ID for idempotency. Audio is held in memory only for the request and is not copied into a second storage location.
