-- CallingFlow telephony bucket configuration.
-- Applied to Supabase project zdhhylubcwfycviccwdh.
-- Keep the bucket private; these are the audio MIME types used by Android and Asterisk uploads.
UPDATE storage.buckets
SET allowed_mime_types = ARRAY[
  'audio/wav',
  'audio/x-wav',
  'audio/mp4',
  'audio/mpeg',
  'audio/aac',
  'audio/amr',
  'audio/3gpp',
  'audio/ogg',
  'audio/opus',
  'audio/x-matroska'
]::text[]
WHERE id = 'call-recordings';
