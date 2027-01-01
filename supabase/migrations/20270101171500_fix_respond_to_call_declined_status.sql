-- ZUNIVO Migration 026: Fix respond_to_call participant status mapping ('decline' -> 'declined')
create or replace function public.respond_to_call(
  p_call_id uuid,
  p_action text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_call public.calls;
  v_allowed boolean := false;
  v_act text := lower(btrim(coalesce(p_action, '')));
  v_remaining integer := 0;
  v_final_status text;
  v_part_status text;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;
  if v_act not in ('accept', 'decline', 'busy', 'leave', 'end', 'missed') then
    raise exception 'Invalid call action';
  end if;

  select * into v_call from public.calls where id = p_call_id;
  if v_call.id is null then
    raise exception 'Call not found.';
  end if;

  select exists (
    select 1 from public.call_participants cp
    where cp.call_id = p_call_id and cp.user_id = uid
  ) or v_call.host_id = uid into v_allowed;

  if not v_allowed then
    raise exception 'FORBIDDEN: You are not a participant of this call.';
  end if;

  if v_act = 'accept' then
    if v_call.status in ('ended', 'missed', 'declined', 'busy') then
      raise exception 'This call has already ended.';
    end if;
    insert into public.call_participants (call_id, user_id, role, status, joined_at)
    values (p_call_id, uid, case when v_call.host_id = uid then 'host' else 'participant' end, 'joined', now())
    on conflict (call_id, user_id) do update
      set status = 'joined', joined_at = coalesce(public.call_participants.joined_at, now()), left_at = null;

    update public.calls
       set status = 'active',
           started_at = coalesce(started_at, now())
     where id = p_call_id;
    v_final_status := 'active';

  elsif v_act in ('decline', 'busy') then
    v_part_status := case when v_act = 'busy' then 'busy' else 'declined' end;
    update public.call_participants
       set status = v_part_status, left_at = now()
     where call_id = p_call_id and user_id = uid;

    if v_call.call_type in ('voice_1to1', 'video_1to1') then
      update public.calls
         set status = v_part_status,
             ended_at = coalesce(ended_at, now())
       where id = p_call_id and status in ('ringing', 'scheduled');
      v_final_status := v_part_status;
    else
      v_final_status := v_call.status;
    end if;

  elsif v_act = 'missed' then
    update public.call_participants
       set status = 'missed'
     where call_id = p_call_id and status = 'invited';
    update public.calls
       set status = 'missed', ended_at = coalesce(ended_at, now())
     where id = p_call_id and status in ('ringing', 'scheduled');
    v_final_status := 'missed';

  elsif v_act = 'end' then
    update public.call_participants
       set status = case when status = 'invited' then 'missed' else 'left' end,
           left_at = coalesce(left_at, now())
     where call_id = p_call_id and status in ('joined', 'invited');

    update public.calls
       set status = case when started_at is null and status = 'ringing' then 'missed' else 'ended' end,
           ended_at = coalesce(ended_at, now())
     where id = p_call_id;
    v_final_status := case when v_call.started_at is null and v_call.status = 'ringing' then 'missed' else 'ended' end;

  elsif v_act = 'leave' then
    update public.call_participants
       set status = 'left', left_at = now()
     where call_id = p_call_id and user_id = uid;

    select count(*) into v_remaining
    from public.call_participants
    where call_id = p_call_id and status = 'joined';

    if v_remaining <= 1 then
      update public.calls
         set status = case when started_at is null and status = 'ringing' then 'missed' else 'ended' end,
             ended_at = coalesce(ended_at, now())
       where id = p_call_id and status in ('ringing', 'active');
      v_final_status := case when v_call.started_at is null and v_call.status = 'ringing' then 'missed' else 'ended' end;
    else
      v_final_status := v_call.status;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'call_id', p_call_id, 'status', v_final_status);
end;
$$;

revoke all on function public.respond_to_call(uuid, text) from public, anon;
grant execute on function public.respond_to_call(uuid, text) to authenticated;
