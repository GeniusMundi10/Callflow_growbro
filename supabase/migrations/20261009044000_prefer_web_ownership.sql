-- Legacy mobile routes may retain a browser username. Prefer actual web periods.
CREATE OR REPLACE FUNCTION public.callflow_browser_owner(p_endpoint text,p_did text,p_started_at timestamptz)
RETURNS TABLE(agent_name text,agent_number text) LANGUAGE sql STABLE SET search_path=public AS $$
WITH periods AS (
  SELECT h.agent_name,h.agent_mobile,h.did_e164,h.delivery_mode
  FROM public.telephony_route_history h
  WHERE upper(h.web_username)=upper(p_endpoint) AND h.effective_from<=p_started_at
    AND (h.effective_to IS NULL OR p_started_at<h.effective_to)
), matches AS (
  SELECT agent_name,agent_mobile,did_e164 FROM periods
  WHERE delivery_mode='web' OR NOT EXISTS(SELECT 1 FROM periods WHERE delivery_mode='web')
), owners AS (SELECT count(DISTINCT agent_name) AS total FROM matches)
SELECT m.agent_name,m.agent_mobile FROM matches m,owners o
WHERE o.total=1 OR (m.did_e164=p_did AND (SELECT count(DISTINCT agent_name) FROM matches WHERE did_e164=p_did)=1)
ORDER BY (m.did_e164=p_did) DESC NULLS LAST LIMIT 1;
$$;
CREATE OR REPLACE FUNCTION public.callflow_copy_cdr_owner_to_recording()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF new.agent_name IS NOT NULL THEN
    UPDATE public.call_recordings SET agent_name=new.agent_name,agent_number=coalesce(agent_number,new.agent_number)
    WHERE agent_name IS NULL AND ((new.call_identity_id IS NOT NULL AND call_identity_id=new.call_identity_id) OR (new.linked_id IS NOT NULL AND linked_id=new.linked_id));
    UPDATE public.telephony_call_identities SET agent_name=coalesce(agent_name,new.agent_name),agent_number=coalesce(agent_number,new.agent_number)
    WHERE id=new.call_identity_id AND agent_name IS NULL;
  END IF;
  RETURN new;
END; $$;
-- Repair only outbound tags conflicting with legacy mobile snapshot evidence.
WITH corrected AS (
  SELECT c.id,o.agent_name,o.agent_number
  FROM public.telephony_cdr_records c CROSS JOIN LATERAL public.callflow_browser_owner(substring(coalesce(c.channel,'') FROM '(?i)(ETL_Corb_[0-9]+)'),coalesce(c.did_e164,c.outbound_did),c.started_at) o
  WHERE c.context='elt-outbound-call' AND c.direction='outbound' AND c.agent_name IS DISTINCT FROM o.agent_name
  AND (c.agent_name IS NULL OR EXISTS(SELECT 1 FROM public.telephony_route_history h WHERE h.delivery_mode='mobile' AND h.agent_name=c.agent_name AND upper(h.web_username)=upper(substring(coalesce(c.channel,'') FROM '(?i)(ETL_Corb_[0-9]+)')) AND h.effective_from<=c.started_at AND (h.effective_to IS NULL OR c.started_at<h.effective_to)))
)
UPDATE public.telephony_cdr_records c SET agent_name=x.agent_name,agent_number=x.agent_number FROM corrected x WHERE c.id=x.id;
UPDATE public.call_recordings r SET agent_name=c.agent_name,agent_number=c.agent_number FROM public.telephony_cdr_records c WHERE r.call_identity_id=c.call_identity_id AND c.context='elt-outbound-call' AND c.agent_name IS NOT NULL AND r.agent_name IS DISTINCT FROM c.agent_name;
UPDATE public.telephony_call_identities i SET agent_name=c.agent_name,agent_number=c.agent_number FROM public.telephony_cdr_records c WHERE i.id=c.call_identity_id AND c.context='elt-outbound-call' AND c.agent_name IS NOT NULL AND i.agent_name IS DISTINCT FROM c.agent_name;
