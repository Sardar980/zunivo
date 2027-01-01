-- Migration 023: Complete Chat Management, Wallpapers & Appearance Preferences
-- Strictly additive. Preserves all existing auth, migrations 021/022, OTP, and block RLS.

-- 1. Persistent user appearance preferences on public.profiles
alter table public.profiles
  add column if not exists dashboard_wallpaper text not null default 'default',
  add column if not exists chat_wallpaper text not null default 'default',
  add column if not exists chat_wallpaper_opacity numeric(3,2) not null default 0.35
    check (chat_wallpaper_opacity >= 0.10 and chat_wallpaper_opacity <= 0.90),
  add column if not exists accent_theme text not null default 'cobalt'
    check (accent_theme in ('cobalt', 'violet', 'emerald', 'amber', 'rose', 'titanium'));

-- 2. Per-participant chat management & per-conversation wallpaper override
alter table public.conversation_participants
  add column if not exists cleared_at timestamptz,
  add column if not exists deleted_at timestamptz,
  add column if not exists chat_wallpaper text;

create index if not exists conv_participants_user_active_idx
  on public.conversation_participants (user_id, is_pinned desc, is_archived, deleted_at)
  where deleted_at is null;

-- 3. Enforce cleared_at & deleted_at server-side in messages SELECT RLS
drop policy if exists "messages_select_member" on public.messages;
create policy "messages_select_member" on public.messages
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.conversation_participants cp
      where cp.conversation_id = messages.conversation_id
        and cp.user_id = (select auth.uid())
        and cp.deleted_at is null
        and (cp.cleared_at is null or messages.created_at > cp.cleared_at)
    )
    and not ((select auth.uid()) = any(messages.deleted_for_users))
  );

-- 4. Server-side trigger: if an UNBLOCKED peer sends a brand-new message to a conversation
--    that another participant previously soft-deleted, unhide the thread for the new message
--    while PRESERVING cleared_at so previously cleared/deleted history remains gone.
create or replace function private.unhide_deleted_conversation_on_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.conversation_participants cp
     set deleted_at = null
   where cp.conversation_id = new.conversation_id
     and cp.user_id <> new.sender_id
     and cp.deleted_at is not null
     and not exists (
       select 1 from public.user_blocks ub
       where (ub.blocker_id = cp.user_id and ub.blocked_id = new.sender_id)
          or (ub.blocker_id = new.sender_id and ub.blocked_id = cp.user_id)
     );
  return new;
end;
$$;

drop trigger if exists messages_unhide_deleted_recipient on public.messages;
create trigger messages_unhide_deleted_recipient
  after insert on public.messages
  for each row
  execute function private.unhide_deleted_conversation_on_message();

-- 5. Update start_direct_conversation to cleanly clear deleted_at when explicitly starting a new chat
--    with a non-blocked user (preserving cleared_at so deleted history is NEVER restored).
create or replace function public.start_direct_conversation(p_target_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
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

  select c.id into existing_conv_id
  from public.conversations c
  join public.conversation_participants cp1 on cp1.conversation_id = c.id and cp1.user_id = uid
  join public.conversation_participants cp2 on cp2.conversation_id = c.id and cp2.user_id = p_target_id
  where c.type = 'direct'
  order by c.last_message_at desc
  limit 1;

  if existing_conv_id is not null then
    update public.conversation_participants
       set is_archived = false,
           deleted_at = null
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

-- 6. Server-side RPC: Delete message for myself only (works for sent & received messages)
create or replace function public.delete_message_for_me(p_message_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_conv_id uuid;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  select m.conversation_id into v_conv_id
  from public.messages m
  join public.conversation_participants cp
    on cp.conversation_id = m.conversation_id and cp.user_id = uid and cp.deleted_at is null
  where m.id = p_message_id;

  if v_conv_id is null then
    raise exception 'Message not found or access denied.';
  end if;

  update public.messages
     set deleted_for_users = array(
       select distinct unnest(coalesce(deleted_for_users, '{}'::uuid[]) || array[uid])
     )
   where id = p_message_id;

  delete from public.starred_messages
  where user_id = uid and message_id = p_message_id;

  return jsonb_build_object('ok', true, 'message_id', p_message_id);
end;
$$;

-- 7. Server-side RPC: Delete message for everyone (sender-only, 60-minute window, clears all content & reactions)
create or replace function public.delete_message_for_everyone(p_message_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_sender uuid;
  v_created_at timestamptz;
  v_already_deleted timestamptz;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  select sender_id, created_at, deleted_for_everyone_at
    into v_sender, v_created_at, v_already_deleted
  from public.messages
  where id = p_message_id;

  if v_sender is null then
    raise exception 'Message not found.';
  end if;
  if v_sender <> uid then
    raise exception 'Only the sender can delete a message for everyone.';
  end if;
  if v_already_deleted is not null then
    return jsonb_build_object('ok', true, 'already_deleted', true);
  end if;
  if extract(epoch from (now() - v_created_at)) > 3600 then
    raise exception 'DELETE_WINDOW_EXCEEDED: Delete for everyone is only available within 60 minutes of sending.';
  end if;

  update public.messages
     set deleted_for_everyone_at = now(),
         body = null,
         ciphertext = null,
         iv = null,
         media_url = null,
         media_filename = null,
         is_pinned = false
   where id = p_message_id and sender_id = uid;

  delete from public.message_reactions where message_id = p_message_id;
  delete from public.starred_messages where message_id = p_message_id;

  return jsonb_build_object('ok', true, 'message_id', p_message_id);
end;
$$;

-- 8. Server-side RPC: Clear chat history for caller only (never affects blocks or peer's copy)
create or replace function public.clear_conversation_history(p_conversation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_cleared_at timestamptz := now();
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  update public.conversation_participants
     set cleared_at = v_cleared_at,
         unread_count = 0,
         last_read_at = v_cleared_at
   where conversation_id = p_conversation_id
     and user_id = uid;

  if not found then
    raise exception 'Conversation not found or access denied.';
  end if;

  delete from public.starred_messages sm
  using public.messages m
  where sm.message_id = m.id
    and sm.user_id = uid
    and m.conversation_id = p_conversation_id;

  return jsonb_build_object('ok', true, 'conversation_id', p_conversation_id, 'cleared_at', v_cleared_at);
end;
$$;

-- 9. Server-side RPC: Delete entire conversation for caller only (independent of user_blocks!)
create or replace function public.delete_conversation_for_me(p_conversation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_now timestamptz := now();
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  update public.conversation_participants
     set deleted_at = v_now,
         cleared_at = v_now,
         is_pinned = false,
         is_archived = false,
         unread_count = 0
   where conversation_id = p_conversation_id
     and user_id = uid;

  if not found then
    raise exception 'Conversation not found or access denied.';
  end if;

  delete from public.starred_messages sm
  using public.messages m
  where sm.message_id = m.id
    and sm.user_id = uid
    and m.conversation_id = p_conversation_id;

  return jsonb_build_object('ok', true, 'conversation_id', p_conversation_id, 'deleted_at', v_now);
end;
$$;

-- 10. Server-side RPC: Update per-conversation mute / archive / pin / wallpaper atomically
create or replace function public.update_conversation_preferences(
  p_conversation_id uuid,
  p_is_muted boolean default null,
  p_is_archived boolean default null,
  p_is_pinned boolean default null,
  p_chat_wallpaper text default null,
  p_clear_wallpaper boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_row public.conversation_participants%rowtype;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  update public.conversation_participants
     set is_muted = coalesce(p_is_muted, is_muted),
         is_archived = coalesce(p_is_archived, is_archived),
         is_pinned = coalesce(p_is_pinned, is_pinned),
         chat_wallpaper = case
           when p_clear_wallpaper then null
           when p_chat_wallpaper is not null then left(btrim(p_chat_wallpaper), 500)
           else chat_wallpaper
         end
   where conversation_id = p_conversation_id
     and user_id = uid
     and deleted_at is null
  returning * into v_row;

  if not found then
    raise exception 'Conversation not found or access denied.';
  end if;

  return jsonb_build_object(
    'ok', true,
    'conversation_id', v_row.conversation_id,
    'is_muted', v_row.is_muted,
    'is_archived', v_row.is_archived,
    'is_pinned', v_row.is_pinned,
    'chat_wallpaper', v_row.chat_wallpaper
  );
end;
$$;

-- 11. Server-side RPC: Blocked Users & Blacklist Management directory (respecting privacy rules)
create or replace function public.get_blocked_users_directory()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  result_arr jsonb;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'block_id', ub.id,
    'blocked_at', ub.created_at,
    'reason', coalesce(ub.reason, 'blocked_by_user'),
    'profile', jsonb_build_object(
      'id', pp.id,
      'zunivo_uid', pp.zunivo_uid,
      'username', pp.username,
      'display_name', pp.display_name,
      'avatar_url', pp.avatar_url,
      'is_verified', pp.is_verified,
      'is_private', pp.is_private,
      'bio', case when pp.is_private then '' else coalesce(pp.bio, '') end
    )
  ) order by ub.created_at desc), '[]'::jsonb)
  into result_arr
  from public.user_blocks ub
  join public.public_profiles pp on pp.id = ub.blocked_id
  where ub.blocker_id = uid;

  return result_arr;
end;
$$;

-- 12. Strict EXECUTE permissions (revoke from PUBLIC and anon; grant only to authenticated)
revoke all on function public.start_direct_conversation(uuid) from public, anon;
grant execute on function public.start_direct_conversation(uuid) to authenticated;

revoke all on function public.delete_message_for_me(uuid) from public, anon;
grant execute on function public.delete_message_for_me(uuid) to authenticated;

revoke all on function public.delete_message_for_everyone(uuid) from public, anon;
grant execute on function public.delete_message_for_everyone(uuid) to authenticated;

revoke all on function public.clear_conversation_history(uuid) from public, anon;
grant execute on function public.clear_conversation_history(uuid) to authenticated;

revoke all on function public.delete_conversation_for_me(uuid) from public, anon;
grant execute on function public.delete_conversation_for_me(uuid) to authenticated;

revoke all on function public.update_conversation_preferences(uuid, boolean, boolean, boolean, text, boolean) from public, anon;
grant execute on function public.update_conversation_preferences(uuid, boolean, boolean, boolean, text, boolean) to authenticated;

revoke all on function public.get_blocked_users_directory() from public, anon;
grant execute on function public.get_blocked_users_directory() to authenticated;

-- 13. Secure Storage bucket for user-uploaded custom wallpapers (max 8 MB, images only, own-folder RLS)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'wallpapers',
  'wallpapers',
  true,
  8388608,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set file_size_limit = 8388608,
      allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists "storage_wallpapers_read" on storage.objects;
create policy "storage_wallpapers_read" on storage.objects
  for select
  using (bucket_id = 'wallpapers');

drop policy if exists "storage_wallpapers_own_insert" on storage.objects;
create policy "storage_wallpapers_own_insert" on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'wallpapers'
    and (storage.foldername(name))[1] = ((select auth.uid())::text)
  );

drop policy if exists "storage_wallpapers_own_update" on storage.objects;
create policy "storage_wallpapers_own_update" on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'wallpapers'
    and (storage.foldername(name))[1] = ((select auth.uid())::text)
  )
  with check (
    bucket_id = 'wallpapers'
    and (storage.foldername(name))[1] = ((select auth.uid())::text)
  );

drop policy if exists "storage_wallpapers_own_delete" on storage.objects;
create policy "storage_wallpapers_own_delete" on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'wallpapers'
    and (storage.foldername(name))[1] = ((select auth.uid())::text)
  );
