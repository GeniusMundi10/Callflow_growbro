# CallingFlow production operations health

CallingFlow exposes an Admin-only operational health view at `/api/operations/health`.

## Security

- Requires a valid Supabase Auth access token in `Authorization: Bearer <token>`.
- The endpoint accepts only the configured Admin email (`CALLINGFLOW_ADMIN_EMAIL`, defaulting to the existing CallingFlow Admin account).
- It never returns SIP credentials, Supabase keys, recording URLs, transcripts, or audio.
- Responses are marked `Cache-Control: no-store`.

## Metrics

The response contains sanitized counts for:

- Active agents
- Enabled routes and route-sync failures
- Recording upload states, pending count, and failed count
- Transcript and analysis states, pending count, and failed count
- Latest call, recording, and analysis timestamps
- Oldest pending recording and analytics timestamps

The Admin dashboard refreshes this view on open and every 60 seconds while visible. A manual refresh is also available.

## Analytics job claims

Analytics workers claim `pending` or retryable `failed` rows with a conditional database update before downloading audio. If another worker has claimed the same recording, the second worker exits without processing it. This prevents duplicate transcription and duplicate analysis-provider requests during overlapping cron, webhook, or manual retries.
