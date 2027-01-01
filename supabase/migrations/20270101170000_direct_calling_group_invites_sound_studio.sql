-- ============================================================================
-- ZUNIVO Migration 025: Direct WhatsApp-Style Calling, Group Call Invites,
-- Sound & Ringtone Studio Preferences, and Storage Analytics
-- Strictly additive: preserves existing auth, 021, 022, 023, and 024 objects.
-- ============================================================================

-- 1. Expand call & participant status constraints to support busy & declined cleanly
alter table public.calls drop constraint if exists calls_status_check;
alter table public.calls
  add constraint calls_status_check
  check (status = any (array['scheduled'::text, 'ringing'::text, 'active'::text, 'ended'::text, 'missed'::text, 'declined'::text, 'busy'::text]));

alter table public.call_participants drop constraint if exists call_participants_status_check;
alter table public.call_participants
  add constraint call_participants_status_check
  check (status = any (array['invited'::text, 'waiting'::text, 'joined'::text, 'left'::text, 'missed'::text, 'removed'::text, 'declined'::text, 'busy'::text]));

-- Helpful indexes for call history & live busy-state detection
create index if not exists call_participants_user_status_idx
  on public.call_participants (user_id, status, call_id);

create index if not exists calls_status_created_idx
  on public.calls (status, created_at desc);

-- 2. Sound & Ringtone Studio cloud-persisted preferences on public.notification_preferences
alter table public.notification_preferences
  add column if not exists voice_ringtone text not null default 'zunivo_ring_horizon',
  add column if not exists video_ringtone text not null default 'zunivo_video_aurora',
  add column if not exists message_tone text not null default 'zunivo_msg_crystal',
  add column if not exists group_tone text not null default 'zunivo_grp_pulse',
  add column if not exists custom_sound_name text;

-- 3. Upgrade start_direct_call to support rich incoming-call metadata & real busy detection
create or replace function public.start_direct_call(
  p_target_id uuid,
  p_call_type text default 'video_1to1'
)
returns public.calls
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  perm text;
  caller_prof public.public_profiles;
  target_prof public.public_profiles;
  created_call public.calls;
  target_is_busy boolean := false;
  clean_type text := case when p_call_type = 'voice_1to1' then 'voice_1to1' else 'video_1to1' end;
  is_vid boolean := (clean_type = 'video_1to1');
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;
  if p_target_id is null or p_target_id = uid then
    raise exception 'Cannot start a direct call with yourself.';
  end if;

  perm := (select private.can_call_user(p_target_id));
  if perm = 'blocked' then
    raise exception 'CALL_BLOCKED: Calling is unavailable with this user.';
  end if;
  if perm <> 'allowed' then
    raise exception 'CALL_PRIVACY_RESTRICTED: This user''s call privacy settings do not allow calls from you.';
  end if;

  -- Detect if recipient is already actively joined in another live call within the last 30 minutes
  select exists (
    select 1
    from public.call_participants cp
    join public.calls c on c.id = cp.call_id
    where cp.user_id = p_target_id
      and cp.status = 'joined'
      and c.status = 'active'
      and c.ended_at is null
      and coalesce(c.started_at, c.created_at) > now() - interval '30 minutes'
  ) into target_is_busy;

  select * into caller_prof from public.public_profiles where id = uid;
  select * into target_prof from public.public_profiles where id = p_target_id;

  insert into public.calls (host_id, title, call_type, max_participants, status, ended_at)
  values (
    uid,
    coalesce(caller_prof.display_name, 'ZUNIVO') || ' ↔ ' || coalesce(target_prof.display_name, 'Contact'),
    clean_type,
    2,
    case when target_is_busy then 'busy' else 'ringing' end,
    case when target_is_busy then now() else null end
  )
  returning * into created_call;

  insert into public.call_participants (call_id, user_id, role, status, joined_at)
  values
    (created_call.id, uid, 'host', 'joined', now()),
    (created_call.id, p_target_id, 'participant', case when target_is_busy then 'busy' else 'invited' end, null);

  if not target_is_busy then
    insert into public.notifications (recipient_id, actor_id, category, title, body, deep_link, dedupe_key, metadata)
    values (
      p_target_id,
      uid,
      'call',
      case when is_vid then 'Incoming Video Call' else 'Incoming Voice Call' end,
      coalesce(caller_prof.display_name, 'A ZUNIVO user') || ' (@' || coalesce(caller_prof.username, 'user') || ') is calling you.',
      '/calls?callId=' || created_call.id::text || '&action=answer',
      'call_incoming:' || created_call.id::text || ':' || p_target_id::text,
      jsonb_build_object(
        'eventType', 'call_incoming',
        'callId', created_call.id,
        'callType', clean_type,
        'isVideo', is_vid,
        'isGroup', false,
        'callerId', uid,
        'callerName', coalesce(caller_prof.display_name, 'ZUNIVO Member'),
        'callerUsername', coalesce(caller_prof.username, ''),
        'callerAvatar', caller_prof.avatar_url
      )
    )
    on conflict (recipient_id, dedupe_key) where dedupe_key is not null do nothing;
  end if;

  return created_call;
end;
$$;

-- 4. Start a direct multi-person Group Voice or Video Call (internal session, zero room codes)
create or replace function public.start_group_call(
  p_target_ids uuid[],
  p_call_type text default 'group_video',
  p_title text default null,
  p_conversation_id uuid default null
)
returns public.calls
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  caller_prof public.public_profiles;
  created_call public.calls;
  clean_type text := case when p_call_type = 'group_voice' then 'group_voice' else 'group_video' end;
  is_vid boolean := (clean_type = 'group_video');
  tid uuid;
  invited_count integer := 0;
  v_title text;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;
  if p_target_ids is null or array_length(p_target_ids, 1) is null then
    raise exception 'Select at least one friend to start a group call.';
  end if;

  select * into caller_prof from public.public_profiles where id = uid;
  v_title := coalesce(nullif(btrim(p_title), ''), coalesce(caller_prof.display_name, 'ZUNIVO') || '''s Group Call');

  insert into public.calls (host_id, conversation_id, title, call_type, max_participants, status)
  values (uid, p_conversation_id, left(v_title, 120), clean_type, 8, 'ringing')
  returning * into created_call;

  insert into public.call_participants (call_id, user_id, role, status, joined_at)
  values (created_call.id, uid, 'host', 'joined', now());

  foreach tid in array p_target_ids loop
    if tid is null or tid = uid or invited_count >= 7 then
      continue;
    end if;
    if (select private.can_call_user(tid)) <> 'allowed' then
      continue;
    end if;

    insert into public.call_participants (call_id, user_id, role, status)
    values (created_call.id, tid, 'participant', 'invited')
    on conflict (call_id, user_id) do nothing;

    invited_count := invited_count + 1;

    insert into public.notifications (recipient_id, actor_id, category, title, body, deep_link, dedupe_key, metadata)
    values (
      tid,
      uid,
      'call',
      case when is_vid then 'Incoming Group Video Call' else 'Incoming Group Voice Call' end,
      coalesce(caller_prof.display_name, 'A ZUNIVO user') || ' invited you to ' || left(v_title, 80),
      '/calls?callId=' || created_call.id::text || '&action=answer',
      'call_incoming:' || created_call.id::text || ':' || tid::text,
      jsonb_build_object(
        'eventType', 'call_incoming',
        'callId', created_call.id,
        'callType', clean_type,
        'isVideo', is_vid,
        'isGroup', true,
        'callerId', uid,
        'callerName', coalesce(caller_prof.display_name, 'ZUNIVO Member'),
        'callerUsername', coalesce(caller_prof.username, ''),
        'callerAvatar', caller_prof.avatar_url,
        'callTitle', left(v_title, 80)
      )
    )
    on conflict (recipient_id, dedupe_key) where dedupe_key is not null do nothing;
  end loop;

  if invited_count = 0 then
    delete from public.calls where id = created_call.id;
    raise exception 'CALL_PRIVACY_RESTRICTED: None of the selected contacts can currently receive your call.';
  end if;

  return created_call;
end;
$$;

-- 5. Invite another friend into an active call (seamlessly upgrades 1:1 to group call!)
create or replace function public.invite_to_active_call(
  p_call_id uuid,
  p_target_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_call public.calls;
  v_is_member boolean := false;
  v_perm text;
  v_count integer;
  caller_prof public.public_profiles;
  target_prof public.public_profiles;
  v_next_type text;
  v_is_vid boolean;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;
  if p_target_id is null or p_target_id = uid then
    raise exception 'Choose a valid contact to invite.';
  end if;

  select * into v_call from public.calls where id = p_call_id;
  if v_call.id is null or v_call.status in ('ended', 'missed', 'declined', 'busy') then
    raise exception 'This call is no longer active.';
  end if;

  select exists (
    select 1 from public.call_participants cp
    where cp.call_id = p_call_id
      and cp.user_id = uid
      and cp.status = 'joined'
  ) or v_call.host_id = uid into v_is_member;

  if not v_is_member then
    raise exception 'FORBIDDEN: Only active participants can invite people to this call.';
  end if;

  v_perm := (select private.can_call_user(p_target_id));
  if v_perm = 'blocked' then
    raise exception 'CALL_BLOCKED: Cannot invite this user.';
  end if;
  if v_perm <> 'allowed' then
    raise exception 'CALL_PRIVACY_RESTRICTED: This user''s call privacy settings do not allow invitations from you.';
  end if;

  select count(*) into v_count
  from public.call_participants
  where call_id = p_call_id and status in ('joined', 'invited');

  if v_count >= 8 then
    raise exception 'Group WebRTC call limit (8 participants) reached.';
  end if;

  v_is_vid := v_call.call_type in ('video_1to1', 'group_video');
  v_next_type := case when v_is_vid then 'group_video' else 'group_voice' end;

  update public.calls
     set call_type = v_next_type,
         max_participants = greatest(max_participants, 8)
   where id = p_call_id;

  insert into public.call_participants (call_id, user_id, role, status)
  values (p_call_id, p_target_id, 'participant', 'invited')
  on conflict (call_id, user_id) do update
    set status = 'invited', left_at = null;

  select * into caller_prof from public.public_profiles where id = uid;
  select * into target_prof from public.public_profiles where id = p_target_id;

  insert into public.notifications (recipient_id, actor_id, category, title, body, deep_link, dedupe_key, metadata)
  values (
    p_target_id,
    uid,
    'call',
    case when v_is_vid then 'Group Video Call Invitation' else 'Group Voice Call Invitation' end,
    coalesce(caller_prof.display_name, 'A ZUNIVO user') || ' added you to an active call.',
    '/calls?callId=' || p_call_id::text || '&action=answer',
    'call_invite:' || p_call_id::text || ':' || p_target_id::text || ':' || extract(epoch from date_trunc('minute', now()))::bigint::text,
    jsonb_build_object(
      'eventType', 'call_incoming',
      'callId', p_call_id,
      'callType', v_next_type,
      'isVideo', v_is_vid,
      'isGroup', true,
      'callerId', uid,
      'callerName', coalesce(caller_prof.display_name, 'ZUNIVO Member'),
      'callerUsername', coalesce(caller_prof.username, ''),
      'callerAvatar', caller_prof.avatar_url
    )
  )
  on conflict (recipient_id, dedupe_key) where dedupe_key is not null do nothing;

  return jsonb_build_object(
    'ok', true,
    'call_id', p_call_id,
    'call_type', v_next_type,
    'invited_user', jsonb_build_object(
      'id', target_prof.id,
      'display_name', target_prof.display_name,
      'username', target_prof.username,
      'avatar_url', target_prof.avatar_url
    )
  );
end;
$$;

-- 6. Atomic, permission-enforced call state transition RPC (accept / decline / busy / leave / end / missed)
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
    update public.call_participants
       set status = v_act, left_at = now()
     where call_id = p_call_id and user_id = uid;

    -- For 1:1 calls or when nobody else is invited/joined beyond the host, end the call with declined/busy
    if v_call.call_type in ('voice_1to1', 'video_1to1') then
      update public.calls
         set status = case when v_act = 'busy' then 'busy' else 'declined' end,
             ended_at = coalesce(ended_at, now())
       where id = p_call_id and status in ('ringing', 'scheduled');
      v_final_status := case when v_act = 'busy' then 'busy' else 'declined' end;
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

-- 7. Get enriched call session with ONLY public profile fields (participant-only access)
create or replace function public.get_call_session(p_call_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_call public.calls;
  v_allowed boolean := false;
  v_parts jsonb;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  select * into v_call from public.calls where id = p_call_id;
  if v_call.id is null then
    return null;
  end if;

  select exists (
    select 1 from public.call_participants cp
    where cp.call_id = p_call_id and cp.user_id = uid
  ) or v_call.host_id = uid into v_allowed;

  if not v_allowed then
    raise exception 'FORBIDDEN: Call session access denied.';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'user_id', cp.user_id,
      'role', cp.role,
      'status', cp.status,
      'is_muted', cp.is_muted,
      'is_camera_off', cp.is_camera_off,
      'is_screen_sharing', cp.is_screen_sharing,
      'network_quality', cp.network_quality,
      'joined_at', cp.joined_at,
      'profile', jsonb_build_object(
        'id', pp.id,
        'zunivo_uid', pp.zunivo_uid,
        'username', pp.username,
        'display_name', pp.display_name,
        'avatar_url', pp.avatar_url,
        'is_verified', pp.is_verified,
        'is_online', pp.is_online
      )
    ) order by cp.joined_at nulls last
  ), '[]'::jsonb)
  into v_parts
  from public.call_participants cp
  join public.public_profiles pp on pp.id = cp.user_id
  where cp.call_id = p_call_id;

  return jsonb_build_object(
    'call', to_jsonb(v_call),
    'participants', v_parts
  );
end;
$$;

-- 8. Get enriched personal call history (zero raw room codes required in UI)
create or replace function public.get_my_call_history(p_limit integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_lim integer := greatest(1, least(coalesce(p_limit, 30), 60));
  v_rows jsonb;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  with my_calls as (
    select distinct c.*
    from public.calls c
    left join public.call_participants cp on cp.call_id = c.id
    where c.host_id = uid or cp.user_id = uid
    order by c.created_at desc
    limit v_lim
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', mc.id,
      'call_type', mc.call_type,
      'title', mc.title,
      'status', mc.status,
      'host_id', mc.host_id,
      'direction', case when mc.host_id = uid then 'outgoing' else 'incoming' end,
      'is_group', mc.call_type in ('group_voice', 'group_video', 'audio_room'),
      'started_at', mc.started_at,
      'ended_at', mc.ended_at,
      'created_at', mc.created_at,
      'duration_seconds', case
        when mc.started_at is not null and mc.ended_at is not null
          then greatest(0, extract(epoch from (mc.ended_at - mc.started_at))::integer)
        else 0
      end,
      'peers', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', pp.id,
            'zunivo_uid', pp.zunivo_uid,
            'username', pp.username,
            'display_name', pp.display_name,
            'avatar_url', pp.avatar_url,
            'is_online', pp.is_online,
            'participant_status', cp2.status
          )
        )
        from public.call_participants cp2
        join public.public_profiles pp on pp.id = cp2.user_id
        where cp2.call_id = mc.id and cp2.user_id <> uid
      ), '[]'::jsonb)
    ) order by mc.created_at desc
  ), '[]'::jsonb)
  into v_rows
  from my_calls mc;

  return v_rows;
end;
$$;

-- 9. Real authenticated storage summary RPC for Settings -> Storage & Data
create or replace function public.get_my_storage_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_msg_count integer := 0;
  v_msg_media_count integer := 0;
  v_msg_media_bytes bigint := 0;
  v_posts_count integer := 0;
  v_clips_count integer := 0;
  v_stories_count integer := 0;
  v_backups_count integer := 0;
  v_backups_bytes bigint := 0;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  select
    count(*),
    count(*) filter (where media_url is not null),
    coalesce(sum(coalesce(media_size_bytes, 0)), 0)
  into v_msg_count, v_msg_media_count, v_msg_media_bytes
  from public.messages
  where sender_id = uid;

  select count(*) into v_posts_count from public.posts where author_id = uid;
  select count(*) into v_clips_count from public.clips where author_id = uid;
  select count(*) into v_stories_count from public.stories where author_id = uid;
  select count(*), coalesce(sum(coalesce(size_bytes, 0)), 0)
    into v_backups_count, v_backups_bytes
  from public.chat_backups where user_id = uid;

  return jsonb_build_object(
    'messages_sent', v_msg_count,
    'chat_media_files', v_msg_media_count,
    'chat_media_bytes', v_msg_media_bytes,
    'posts_count', v_posts_count,
    'clips_count', v_clips_count,
    'stories_count', v_stories_count,
    'backups_count', v_backups_count,
    'backups_bytes', v_backups_bytes,
    'total_tracked_bytes', v_msg_media_bytes + v_backups_bytes
  );
end;
$$;

-- 10. Expand update_call_status to also accept 'busy'
create or replace function public.update_call_status(
  p_call_id uuid,
  p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_allowed boolean;
  v_status text := lower(btrim(coalesce(p_status, '')));
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;
  if v_status not in ('ringing', 'active', 'ended', 'missed', 'declined', 'busy') then
    raise exception 'Invalid call status';
  end if;

  select exists (
    select 1 from public.calls c
    where c.id = p_call_id
      and (
        c.host_id = uid
        or uid = any(c.co_host_ids)
        or exists (
          select 1 from public.call_participants cp
          where cp.call_id = c.id and cp.user_id = uid
        )
      )
  ) into v_allowed;

  if not v_allowed then
    raise exception 'Call not found or access denied.';
  end if;

  update public.calls
     set status = v_status,
         started_at = case when v_status = 'active' and started_at is null then now() else started_at end,
         ended_at = case when v_status in ('ended', 'missed', 'declined', 'busy') then coalesce(ended_at, now()) else ended_at end
   where id = p_call_id;

  return jsonb_build_object('ok', true, 'call_id', p_call_id, 'status', v_status);
end;
$$;

-- 11. Strict EXECUTE permissions (revoke PUBLIC & anon; grant only to authenticated)
revoke all on function public.start_direct_call(uuid, text) from public, anon;
grant execute on function public.start_direct_call(uuid, text) to authenticated;

revoke all on function public.start_group_call(uuid[], text, text, uuid) from public, anon;
grant execute on function public.start_group_call(uuid[], text, text, uuid) to authenticated;

revoke all on function public.invite_to_active_call(uuid, uuid) from public, anon;
grant execute on function public.invite_to_active_call(uuid, uuid) to authenticated;

revoke all on function public.respond_to_call(uuid, text) from public, anon;
grant execute on function public.respond_to_call(uuid, text) to authenticated;

revoke all on function public.get_call_session(uuid) from public, anon;
grant execute on function public.get_call_session(uuid) to authenticated;

revoke all on function public.get_my_call_history(integer) from public, anon;
grant execute on function public.get_my_call_history(integer) to authenticated;

revoke all on function public.get_my_storage_summary() from public, anon;
grant execute on function public.get_my_storage_summary() to authenticated;

revoke all on function public.update_call_status(uuid, text) from public, anon;
grant execute on function public.update_call_status(uuid, text) to authenticated;
