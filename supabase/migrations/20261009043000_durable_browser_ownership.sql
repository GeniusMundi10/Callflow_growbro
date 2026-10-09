-- Resolve only from the call-time endpoint period. Never rewrite an existing owner.
CREATE OR REPLACE FUNCTION public.callflow_browser_owner(p_endpoint text, p_did text, p_started_at timestamptz)
RETURNS TABLE(agent_name text, agent_number text)
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH matches AS (
    SELECT h.agent_name, h.agent_mobile, h.did_e164
    FROM public.telephony_route_history h
    WHERE upper(h.web_username) = upper(p_endpoint)
      AND h.effective_from <= p_started_at
      AND (h.effective_to IS NULL OR p_started_at < h.effective_to)
  ), owners AS (
    SELECT count(DISTINCT agent_name) AS total FROM matches
  )
  SELECT m.agent_name, m.agent_mobile FROM matches m, owners o
  WHERE o.total = 1 OR (m.did_e164 = p_did AND
    (SELECT count(DISTINCT agent_name) FROM matches WHERE did_e164 = p_did) = 1)
  ORDER BY (m.did_e164 = p_did) DESC NULLS LAST LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.callflow_set_cdr_browser_owner()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_endpoint text; v_owner record;
BEGIN
  IF new.direction = 'outbound' AND new.context <> 'mobile-import' AND new.agent_name IS NULL THEN
    v_endpoint := substring(coalesce(new.channel,'') FROM '(?i)(ETL_Corb_[0-9]+)');
    IF v_endpoint IS NULL AND new.extension ~ '^[0-9]+$' THEN
      v_endpoint := 'ETL_Corb_' || (new.extension::integer - 200)::text;
    END IF;
    SELECT o.agent_name, o.agent_number INTO v_owner FROM public.callflow_browser_owner(v_endpoint, coalesce(new.did_e164,new.outbound_did),new.started_at) o LIMIT 1;
    IF v_owner.agent_name IS NOT NULL THEN
      new.agent_name := v_owner.agent_name;
      new.agent_number := coalesce(new.agent_number,v_owner.agent_number);
    END IF;
  END IF;
  RETURN new;
END; $$;

CREATE OR REPLACE FUNCTION public.callflow_set_recording_browser_owner()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_endpoint text; v_owner record; v_extension text;
BEGIN
  IF new.agent_name IS NULL THEN
    SELECT c.agent_name,c.agent_number INTO v_owner FROM public.telephony_cdr_records c
    WHERE c.agent_name IS NOT NULL AND ((new.call_identity_id IS NOT NULL AND c.call_identity_id=new.call_identity_id) OR (new.linked_id IS NOT NULL AND c.linked_id=new.linked_id))
    ORDER BY c.started_at ASC NULLS LAST LIMIT 1;
    IF v_owner.agent_name IS NULL AND new.filename LIKE 'outbound_%' THEN
      v_extension := substring(new.filename FROM '^outbound_[0-9]{8}-[0-9]{6}_[^_]+_[^_]+_([0-9]+)_');
      IF v_extension IS NOT NULL THEN v_endpoint := 'ETL_Corb_' || (v_extension::integer - 200)::text; END IF;
      SELECT o.agent_name,o.agent_number INTO v_owner FROM public.callflow_browser_owner(v_endpoint,new.called_did,new.started_at) o LIMIT 1;
    END IF;
    IF v_owner.agent_name IS NOT NULL THEN new.agent_name := v_owner.agent_name; new.agent_number := coalesce(new.agent_number,v_owner.agent_number); END IF;
  END IF;
  RETURN new;
END; $$;

CREATE OR REPLACE FUNCTION public.callflow_copy_cdr_owner_to_recording()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF new.agent_name IS NOT NULL THEN
    UPDATE public.call_recordings SET agent_name=new.agent_name,agent_number=coalesce(agent_number,new.agent_number)
    WHERE agent_name IS NULL AND ((new.call_identity_id IS NOT NULL AND call_identity_id=new.call_identity_id) OR (new.linked_id IS NOT NULL AND linked_id=new.linked_id));
  END IF;
  RETURN new;
END; $$;

DROP TRIGGER IF EXISTS a_callflow_cdr_browser_owner ON public.telephony_cdr_records;
CREATE TRIGGER a_callflow_cdr_browser_owner BEFORE INSERT OR UPDATE ON public.telephony_cdr_records FOR EACH ROW EXECUTE FUNCTION public.callflow_set_cdr_browser_owner();
DROP TRIGGER IF EXISTS a_callflow_recording_browser_owner ON public.call_recordings;
CREATE TRIGGER a_callflow_recording_browser_owner BEFORE INSERT OR UPDATE ON public.call_recordings FOR EACH ROW EXECUTE FUNCTION public.callflow_set_recording_browser_owner();
DROP TRIGGER IF EXISTS z_callflow_copy_cdr_owner ON public.telephony_cdr_records;
CREATE TRIGGER z_callflow_copy_cdr_owner AFTER INSERT OR UPDATE ON public.telephony_cdr_records FOR EACH ROW EXECUTE FUNCTION public.callflow_copy_cdr_owner_to_recording();

-- Fire enrichment for unowned browser calls only; existing historical/mobile owners stay untouched.
UPDATE public.telephony_cdr_records SET agent_name=agent_name
WHERE direction='outbound' AND context <> 'mobile-import' AND agent_name IS NULL;
UPDATE public.call_recordings SET agent_name=agent_name
WHERE agent_name IS NULL AND filename LIKE 'outbound_%';

REVOKE ALL ON FUNCTION public.callflow_browser_owner(text,text,timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.callflow_set_cdr_browser_owner() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.callflow_set_recording_browser_owner() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.callflow_copy_cdr_owner_to_recording() FROM PUBLIC;
