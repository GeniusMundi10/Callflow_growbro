alter table public.telephony_routes add column if not exists website_number text;
alter table public.telephony_routes add constraint telephony_routes_website_number_format check (website_number is null or website_number ~ '^\+91[1-9][0-9]{9}$');

create or replace function public.save_telephony_route_priority_targets(p_route_id uuid,p_targets jsonb,p_requested_by text default 'admin_app') returns jsonb language plpgsql security definer set search_path=public as $$
declare
  v_route public.telephony_routes%rowtype;
  v_item jsonb;
  v_agent public.sales_agents%rowtype;
  v_priority smallint:=0;
  v_ring integer;
  v_mode text;
  v_web text;
  v_first jsonb;
  v_request_id uuid;
  v_seen uuid[]:='{}';
begin
  if p_targets is null or jsonb_typeof(p_targets) <> 'array' then raise exception 'Priority list must contain between 1 and 10 agents'; end if;
  if jsonb_array_length(p_targets)<1 or jsonb_array_length(p_targets)>10 then raise exception 'Priority list must contain between 1 and 10 agents'; end if;
  select * into v_route from public.telephony_routes where id=p_route_id for update;
  if not found then raise exception 'Route not found'; end if;
  if exists(select 1 from public.routing_change_requests where route_id=p_route_id and status='applying') then
    raise exception 'A routing change is currently applying for this DID. Wait for it to finish, then refresh and retry.';
  end if;
  -- Validate identities before touching the previous priority list.
  for v_item in select value from jsonb_array_elements(p_targets) loop
    if nullif(v_item->>'agent_id','') is null then raise exception 'A priority item is missing a sales agent'; end if;
    if (v_item->>'agent_id')::uuid=any(v_seen) then raise exception 'A priority list cannot assign the same sales agent more than once for one DID'; end if;
    v_seen:=array_append(v_seen,(v_item->>'agent_id')::uuid);
  end loop;
  delete from public.telephony_route_priority_targets where route_id=p_route_id;
  for v_item in select value from jsonb_array_elements(p_targets) loop
    v_priority:=v_priority+1;
    select * into v_agent from public.sales_agents where id=(v_item->>'agent_id')::uuid and active=true;
    if not found then raise exception 'Priority item % references an inactive or missing sales agent',v_priority; end if;
    v_ring:=coalesce(nullif(v_item->>'ring_seconds','')::integer,15);
    if v_ring<5 or v_ring>120 then raise exception 'Priority item % ring_seconds must be between 5 and 120',v_priority; end if;
    v_mode:=case when coalesce((select web_only from public.agent_call_preferences where agent_name=v_agent.full_name limit 1),false) then 'web' else 'mobile' end;
    v_web:=null;
    if v_mode='web' then
      select web_username into v_web from public.telephony_routes where agent_id=v_agent.id and enabled=true and delivery_mode='web' and nullif(web_username,'') is not null order by updated_at desc limit 1;
      if v_web is null then
        select h.web_username into v_web from public.telephony_route_history h where h.agent_id=v_agent.id and h.delivery_mode='web' and nullif(h.web_username,'') is not null
        and not exists(select 1 from public.telephony_routes r where r.enabled=true and r.delivery_mode='web' and r.web_username=h.web_username and r.agent_id is distinct from v_agent.id)
        order by h.effective_from desc limit 1;
      end if;
      if v_web is null then raise exception 'No unique browser endpoint is provisioned for %. Administrator assignment is required.',v_agent.full_name; end if;
    end if;
    if v_priority=1 then v_first:=jsonb_build_object('agent_id',v_agent.id,'agent_name',v_agent.full_name,'agent_mobile',v_agent.mobile,'delivery_mode',v_mode,'web_username',v_web); end if;
    insert into public.telephony_route_priority_targets(route_id,priority,agent_id,agent_name,agent_mobile,ring_seconds,delivery_mode,web_username,enabled) values(p_route_id,v_priority,v_agent.id,v_agent.full_name,v_agent.mobile,v_ring,v_mode,v_web,true);
  end loop;
  update public.routing_change_requests set status='rolled_back',error_message='Superseded by a newer priority routing request' where route_id=p_route_id and status='pending';
  insert into public.routing_change_requests(route_id,did_e164,previous_agent_id,previous_agent_name,previous_agent_mobile,requested_agent_id,requested_agent_name,requested_agent_mobile,previous_delivery_mode,previous_web_username,requested_delivery_mode,requested_web_username,requested_source_name,requested_priority_targets,status,requested_by)
  values(v_route.id,v_route.did_e164,v_route.agent_id,v_route.agent_name,v_route.agent_mobile,(v_first->>'agent_id')::uuid,v_first->>'agent_name',v_first->>'agent_mobile',coalesce(v_route.delivery_mode,'mobile'),coalesce(v_route.web_username,''),v_first->>'delivery_mode',coalesce(v_first->>'web_username',''),v_route.source_name,p_targets,'pending',coalesce(nullif(p_requested_by,''),'admin_app')) returning id into v_request_id;
  return jsonb_build_object('request_id',v_request_id,'route_id',p_route_id,'target_count',jsonb_array_length(p_targets));
end; $$;
