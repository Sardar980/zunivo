-- Migration 017: Server-Side Privacy & Block Enforcement Across
-- Private Messaging, Chat Media Storage, and 1:1 Voice/Video Calls

-- 1. Server-side messaging & calling permission helpers
create or replace function private.can_message_user(p_target_id uuid)
returns text
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  uid uuid := (select auth.uid());
  t_privacy text;
  t_private boolean;
  t_suspended boolean;
  is_follower boolean;
begin
  if uid is null or p_target_id is null or uid = p_target_id then
    return 'denied';
  end if;

  select message_privacy, is_private, is_suspended
  into t_privacy, t_private, t_suspended
  from public.profiles
  where id = p_target_id;

  if t_privacy is null or t_suspended then
    return 'denied';
  end if;

  if (select private.is_blocked(p_target_id)) then
    return 'blocked';
  end if;

  if (select private.are_friends(uid, p_target_id)) then
    return 'allowed';
  end if;

  if t_privacy = 'contacts' then
    return 'denied';
  end if;

  if t_privacy = 'followers' then
    select exists (
      select 1 from public.follows
      where ((follower_id = uid and following_id = p_target_id)
          or (follower_id = p_target_id and following_id = uid))
        and status = 'accepted'
    ) into is_follower;
    if is_follower then
      return 'allowed';
    end if;
    return 'denied';
  end if;

  -- message_privacy = 'everyone': non-friends on private accounts land in Message Requests inbox
  if t_private then
    return 'request';
  end if;
  return 'allowed';
end;
$$;

grant execute on function private.can_message_user(uuid) to authenticated;

create or replace function private.can_call_user(p_target_id uuid)
returns text
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  uid uuid := (select auth.uid());
  t_privacy text;
  t_suspended boolean;
begin
  if uid is null or p_target_id is null or uid = p_target_id then
    return 'denied';
  end if;

  select call_privacy, is_suspended
  into t_privacy, t_suspended
  from public.profiles
  where id = p_target_id;

  if t_privacy is null or t_suspended then
    return 'denied';
  end if;

  if (select private.is_blocked(p_target_id)) then
    return 'blocked';
  end if;

  if t_privacy = 'nobody' then
    return 'denied';
  end if;

  if t_privacy = 'contacts' then
    if (select private.are_friends(uid, p_target_id)) then
      return 'allowed';
    end if;
    return 'denied';
  end if;

  return 'allowed';
end;
$$;

grant execute on function private.can_call_user(uuid) to authenticated;

-- Helper: returns true if a direct conversation has a block between the current user and the peer
create or replace function private.is_conversation_blocked(p_conv_id uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (
    select 1
    from public.conversations c
    join public.conversation_participants cp on cp.conversation_id = c.id
    where c.id = p_conv_id
      and c.type = 'direct'
      and cp.user_id <> (select auth.uid())
      and (select private.is_blocked(cp.user_id))
  );
$$;

grant execute on function private.is_conversation_blocked(uuid) to authenticated;

-- 2. Harden conversation_participants, messages, and chat-media storage RLS against blocks & privacy bypass
drop policy if exists conv_participants_insert_creator_or_admin on public.conversation_participants;
create policy conv_participants_insert_creator_or_admin on public.conversation_participants
  for insert
  with check (
    (
      user_id = (select auth.uid())
      or (
        (
          (select private.is_conversation_admin(conversation_participants.conversation_id))
          or exists (
            select 1 from public.conversations c
            where c.id = conversation_participants.conversation_id
              and c.created_by = (select auth.uid())
          )
        )
        and not (select private.is_blocked(conversation_participants.user_id))
        and (
          -- For direct chats, require server privacy check to pass
          not exists (
            select 1 from public.conversations c
            where c.id = conversation_participants.conversation_id and c.type = 'direct'
          )
          or (select private.can_message_user(conversation_participants.user_id)) in ('allowed', 'request')
        )
      )
    )
  );

drop policy if exists messages_insert_member on public.messages;
create policy messages_insert_member on public.messages
  for insert
  with check (
    sender_id = (select auth.uid())
    and (select private.is_conversation_member(messages.conversation_id))
    and not (select private.is_conversation_blocked(messages.conversation_id))
  );

-- Enforce block check on chat-media storage downloads & uploads
create or replace function private.is_chat_media_participant(object_name text)
returns boolean
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  parts text[];
  conv_uuid uuid;
begin
  parts := string_to_array(object_name, '/');
  if array_length(parts, 1) < 3 then
    return false;
  end if;
  begin
    conv_uuid := parts[2]::uuid;
  exception when others then
    return false;
  end;
  return (select private.is_conversation_member(conv_uuid))
     and not (select private.is_conversation_blocked(conv_uuid));
end;
$$;

drop policy if exists storage_own_folder_insert on storage.objects;
create policy storage_own_folder_insert on storage.objects
  for insert
  with check (
    bucket_id = any (array['avatars'::text, 'post-media'::text, 'chat-media'::text, 'clips'::text, 'stories'::text, 'documents'::text, 'backups'::text])
    and (storage.foldername(name))[1] = ((select auth.uid()))::text
    and (
      bucket_id <> 'chat-media'::text
      or (select private.is_chat_media_participant(name))
    )
  );

-- 3. Secure Direct Conversation Creation RPC (deduplicates 1:1 DMs, enforces blocks & message_privacy, never trusts client status)
create or replace function public.start_direct_conversation(p_target_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  uid uuid := (select auth.uid());
  perm text;
  existing_conv_id uuid;
  new_conv_id uuid;
  target_status text;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;
  if p_target_id is null or p_target_id = uid then
    raise exception 'Cannot start a direct conversation with yourself.';
  end if;

  perm := (select private.can_message_user(p_target_id));
  if perm = 'blocked' then
    raise exception 'MESSAGING_BLOCKED: Messaging is unavailable with this user.';
  end if;
  if perm = 'denied' then
    raise exception 'PRIVACY_RESTRICTED: This user only accepts direct messages from friends or approved connections.';
  end if;

  -- Deduplicate existing direct conversation between uid and p_target_id
  select c.id into existing_conv_id
  from public.conversations c
  join public.conversation_participants cp1 on cp1.conversation_id = c.id and cp1.user_id = uid
  join public.conversation_participants cp2 on cp2.conversation_id = c.id and cp2.user_id = p_target_id
  where c.type = 'direct'
  order by c.last_message_at desc
  limit 1;

  if existing_conv_id is not null then
    -- Ensure caller's view is unarchived
    update public.conversation_participants
    set is_archived = false
    where conversation_id = existing_conv_id and user_id = uid;
    return jsonb_build_object('conversation_id', existing_conv_id, 'existing', true, 'permission', perm);
  end if;

  target_status := case when perm = 'request' then 'request' else 'accepted' end;

  insert into public.conversations (type, title, created_by, is_e2ee_enabled)
  values ('direct', null, uid, true)
  returning id into new_conv_id;

  insert into public.conversation_participants (conversation_id, user_id, role, status)
  values
    (new_conv_id, uid, 'owner', 'accepted'),
    (new_conv_id, p_target_id, 'member', target_status);

  return jsonb_build_object('conversation_id', new_conv_id, 'existing', false, 'permission', perm, 'target_status', target_status);
end;
$$;

revoke all on function public.start_direct_conversation(uuid) from public;
grant execute on function public.start_direct_conversation(uuid) to authenticated;

-- 4. Harden calls, call_participants, and join_call_by_room_code against blocks & call_privacy bypass
drop policy if exists call_participants_insert on public.call_participants;
create policy call_participants_insert on public.call_participants
  for insert
  with check (
    (
      user_id = (select auth.uid())
      and exists (
        select 1 from public.calls c
        where c.id = call_participants.call_id
          and (
            c.host_id = (select auth.uid())
            or not (select private.is_blocked(c.host_id))
          )
      )
    )
    or (
      exists (
        select 1 from public.calls c
        where c.id = call_participants.call_id
          and c.host_id = (select auth.uid())
      )
      and not (select private.is_blocked(call_participants.user_id))
      and (select private.can_call_user(call_participants.user_id)) = 'allowed'
    )
  );

create or replace function public.join_call_by_room_code(p_room_code text)
returns public.calls
language plpgsql
security definer
set search_path to ''
as $$
declare
  uid uuid := (select auth.uid());
  found_call public.calls;
  already_invited boolean;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  select * into found_call
  from public.calls
  where room_code = upper(trim(p_room_code))
    and status in ('scheduled', 'ringing', 'active')
  limit 1;

  if found_call.id is null then
    return null;
  end if;

  if found_call.host_id <> uid then
    if (select private.is_blocked(found_call.host_id)) then
      raise exception 'CALL_BLOCKED: You cannot join this call.';
    end if;

    select exists (
      select 1 from public.call_participants
      where call_id = found_call.id and user_id = uid
    ) into already_invited;

    if not already_invited
       and found_call.call_type in ('voice_1to1', 'video_1to1')
       and (select private.can_call_user(found_call.host_id)) <> 'allowed' then
      raise exception 'CALL_PRIVACY_RESTRICTED: Host call privacy settings restrict joining this 1:1 call.';
    end if;
  end if;

  insert into public.call_participants (call_id, user_id, role, status, joined_at)
  values (found_call.id, uid, case when found_call.host_id = uid then 'host' else 'participant' end, 'joined', now())
  on conflict (call_id, user_id) do update
    set status = 'joined', joined_at = now();

  return found_call;
end;
$$;

-- 5. Secure Direct 1:1 Call Initiation RPC (enforces call_privacy, blocks, & sends incoming-call notification)
create or replace function public.start_direct_call(p_target_id uuid, p_call_type text default 'video_1to1')
returns public.calls
language plpgsql
security definer
set search_path to ''
as $$
declare
  uid uuid := (select auth.uid());
  perm text;
  caller_prof public.public_profiles;
  target_prof public.public_profiles;
  created_call public.calls;
  clean_type text := case when p_call_type = 'voice_1to1' then 'voice_1to1' else 'video_1to1' end;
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

  select * into caller_prof from public.public_profiles where id = uid;
  select * into target_prof from public.public_profiles where id = p_target_id;

  insert into public.calls (host_id, title, call_type, max_participants, status)
  values (
    uid,
    coalesce(caller_prof.display_name, 'ZUNIVO') || ' ↔ ' || coalesce(target_prof.display_name, 'Contact'),
    clean_type,
    2,
    'ringing'
  )
  returning * into created_call;

  insert into public.call_participants (call_id, user_id, role, status, joined_at)
  values
    (created_call.id, uid, 'host', 'joined', now()),
    (created_call.id, p_target_id, 'participant', 'invited', null);

  insert into public.notifications (recipient_id, actor_id, category, title, body, deep_link)
  values (
    p_target_id,
    uid,
    'call',
    case when clean_type = 'voice_1to1' then 'Incoming Voice Call' else 'Incoming Video Call' end,
    coalesce(caller_prof.display_name, 'A ZUNIVO friend') || ' (@' || coalesce(caller_prof.username, 'user') || ') is calling you. Room: ' || created_call.room_code,
    '/calls?room=' || created_call.room_code
  );

  return created_call;
end;
$$;

revoke all on function public.start_direct_call(uuid, text) from public;
grant execute on function public.start_direct_call(uuid, text) to authenticated;
