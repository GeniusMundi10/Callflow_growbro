-- Per-recording chunk checkpoint; private conversation text follows the analysis table's existing RLS.
ALTER TABLE public.telephony_call_analyses ADD COLUMN IF NOT EXISTS transcription_checkpoint jsonb;
ALTER TABLE public.telephony_call_analyses ADD COLUMN IF NOT EXISTS consecutive_failures integer NOT NULL DEFAULT 0;
UPDATE public.telephony_call_analyses SET consecutive_failures=least(coalesce(processing_attempts,0),6) WHERE analysis_status='failed';
