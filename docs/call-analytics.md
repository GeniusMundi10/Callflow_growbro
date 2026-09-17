# CallingFlow call analytics

CallingFlow now contains a server-side analytics pipeline in `api/_lib/callAnalytics.ts`.

## Processing

1. A completed answered row in `call_recordings` is selected.
2. The private object is downloaded with the Supabase service-role key.
3. Audio is transcribed with OpenAI Whisper (`whisper-1`).
4. The transcript is analyzed with a strict structured-output model (`gpt-4o-mini` by default).
5. Results are upserted by `recording_id` into `telephony_call_analyses`.

The browser never receives the OpenAI or Supabase service-role key.

## Server-side secrets

Configure these in the Vercel project settings, never in frontend variables:

- `OPENAI_API_KEY` — OpenAI transcription and analysis key.
- `CALLINGFLOW_SUPABASE_URL` — `https://zdhhylubcwfycviccwdh.supabase.co`.
- `CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY` — rotated Supabase service-role key.
- `CALLINGFLOW_INTEGRATION_SECRET` — random secret for webhook/manual processing requests.

Optional:

- `OPENAI_TRANSCRIPTION_MODEL` — defaults to `whisper-1`.
- `OPENAI_ANALYSIS_MODEL` — defaults to `gpt-4o-mini`.

## Endpoints

- `POST /api/analytics/analyze` with `{ "recording_id": "..." }`.
- `POST /api/analytics/webhook` with a Supabase webhook row payload.
- `GET /api/analytics/status/:recording_id`.
- `GET /api/analytics/health`.

All processing endpoints require `X-CallingFlow-Secret`.

## Supabase webhook

Create a database webhook on `public.call_recordings` for INSERT and UPDATE. Point it to:

`https://grow-brow-calling-flow.vercel.app/api/analytics/webhook`

Send the header `X-CallingFlow-Secret` with the same value configured in Vercel. Trigger processing when `upload_status` is `uploaded`; the server independently verifies that the call is answered and the storage path is private.

## Safety

Missed calls, unuploaded recordings, empty files, invalid storage paths, and duplicate recording IDs are rejected or ignored. CRM tables are not read or modified. The analysis table is telephony-only and uses a unique recording ID for idempotency.
