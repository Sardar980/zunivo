-- =============================================================================
-- ZUNIVO Migration 032: 96-Hour Delete for Everyone, Server-Enforced View Once
-- Disappearing Media & Active Own-Device ECDH Key Sync Packets
--
-- Strictly additive & zero-data-loss:
--  - Preserves all existing conversations, messages, devices, and E2EE keys
--  - Upgrades delete_message_for_everyone window from 60 min -> 96 hours (4 days)
--  - Enforces View Once one-time consumption server-side (no replay, no public URLs)
--  - Enables real-time ECDH-encrypted key sync across user's own active devices
-- =============================================================================

-- 1. Additive View Once & private storage path columns on public.messages
alter table public.messages
  add column if not exists is_view_once boolean not null default false,
  add column if not exists view_once_opened_at timestamptz,
  add column if not exists view_once_opened_by uuid references auth.users(id) on delete set null,
  add column if not exists media_storage_path text;

create index if not exists idx_messages_view_once_conv
  on public.messages (conversation_id, created_at desc)
  where is_view_once = true;

-- 2. View Once Opening Receipts (tracks exact first opening per viewer across devices)
create table if not exists public.message_view_once_receipts (
  message_id uuid not null references public.messages(id) on delete cascade,
  viewer_id uuid not null references auth.users(id) on delete cascade,
  opened_device_id uuid references public.user_devices(id) on delete set null,
  opened_at timestamptz not null default now(),
  primary key (message_id, viewer_id)
);

create index if not exists idx_message_view_once_receipts_viewer
  on public.message_view_once_receipts (viewer_id, opened_at desc);

alter table public.message_view_once_receipts enable row level security;

drop policy if exists message_view_once_receipts_select on public.message_view_once_receipts;
create policy message_view_once_receipts_select
  on public.message_view_once_receipts
  for select
  to authenticated
  using (
    viewer_id = (select auth.uid())
    or exists (
      select 1 from public.messages m
      where m.id = message_id and m.sender_id = (select auth.uid())
    )
  );

-- 3. Server-enforced atomic View Once consumption RPC
--    - Only non-sender active participants in the conversation may consume a View Once item
--    - Succeeds AT MOST ONCE per message; subsequent attempts return { ok: false, reason: 'already_opened' }
--    - Never returns permanent public URLs; returns private storage path + E2EE media envelope ONCE
create or replace function public.consume_view_once_message(
  p_message_id uuid,
  p_device_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_msg public.messages;
  v_now timestamptz := now();
  v_e2ee_media jsonb;
  v_storage_path text;
begin
  if uid is null or p_message_id is null then
    raise exception 'Authentication and message_id required';
  end if;

  -- Lock message row to prevent concurrent double-open replay races across multiple devices
  select * into v_msg
  from public.messages
  where id = p_message_id
  for update;

  if v_msg.id is null then
    raise exception 'Message not found.';
  end if;

  if not exists (
    select 1
    from public.conversation_participants cp
    where cp.conversation_id = v_msg.conversation_id
      and cp.user_id = uid
      and cp.deleted_at is null
  ) then
    raise exception 'FORBIDDEN: Not a participant in this conversation.';
  end if;

  if v_msg.deleted_for_everyone_at is not null or uid = any(coalesce(v_msg.deleted_for_users, '{}'::uuid[])) then
    return jsonb_build_object('ok', false, 'reason', 'deleted');
  end if;

  if not v_msg.is_view_once then
    raise exception 'Message is not a View Once item.';
  end if;

  if v_msg.sender_id = uid then
    return jsonb_build_object(
      'ok', false,
      'reason', 'sender_sealed',
      'opened_at', v_msg.view_once_opened_at
    );
  end if;

  if v_msg.view_once_opened_at is not null then
    return jsonb_build_object(
      'ok', false,
      'reason', 'already_opened',
      'opened_at', v_msg.view_once_opened_at
    );
  end if;

  v_storage_path := coalesce(v_msg.media_storage_path, v_msg.metadata->>'storage_path');
  v_e2ee_media := v_msg.metadata->'e2ee_media';

  insert into public.message_view_once_receipts (message_id, viewer_id, opened_device_id, opened_at)
  values (v_msg.id, uid, p_device_id, v_now)
  on conflict (message_id, viewer_id) do nothing;

  -- Mark consumed immediately and clear any direct media_url / e2ee_media key envelope from the DB row
  -- so subsequent queries or re-fetches cannot replay the View Once content!
  update public.messages
     set view_once_opened_at = v_now,
         view_once_opened_by = uid,
         media_url = null,
         metadata = coalesce(metadata, '{}'::jsonb) - 'e2ee_media' - 'storage_path' || jsonb_build_object('view_once_consumed', true)
   where id = v_msg.id;

  return jsonb_build_object(
    'ok', true,
    'message_id', v_msg.id,
    'message_type', v_msg.message_type,
    'opened_at', v_now,
    'media_storage_path', v_storage_path,
    'media_mime_type', v_msg.media_mime_type,
    'media_filename', v_msg.media_filename,
    'media_duration_ms', v_msg.media_duration_ms,
    'e2ee_media', v_e2ee_media
  );
end;
$$;

-- 4. Upgrade delete_message_for_everyone to exact 96-hour (4-day = 345600 seconds) window
--    - Enforces sender ownership & 96h boundary strictly on the server
--    - Clears body, ciphertext, iv, media URLs, E2EE media envelopes, pins, stars & reactions
--    - Writes sanitized audit entry without exposing deleted content
create or replace function public.delete_message_for_everyone(p_message_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_sender uuid;
  v_conv_id uuid;
  v_msg_type text;
  v_created_at timestamptz;
  v_already_deleted timestamptz;
  v_storage_path text;
  v_deleted_at timestamptz := now();
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  select sender_id, conversation_id, message_type, created_at, deleted_for_everyone_at,
         coalesce(media_storage_path, metadata->>'storage_path')
    into v_sender, v_conv_id, v_msg_type, v_created_at, v_already_deleted, v_storage_path
  from public.messages
  where id = p_message_id;

  if v_sender is null then
    raise exception 'Message not found.';
  end if;
  if v_sender <> uid then
    raise exception 'FORBIDDEN: Only the sender can delete a message for everyone.';
  end if;
  if v_already_deleted is not null then
    return jsonb_build_object('ok', true, 'already_deleted', true, 'message_id', p_message_id);
  end if;
  -- Exact 4-day (96 hours = 345,600 seconds) server-side enforcement
  if extract(epoch from (now() - v_created_at)) > 345600 then
    raise exception 'DELETE_WINDOW_EXCEEDED: Delete for everyone is only available within 96 hours (4 days) of sending.';
  end if;

  update public.messages
     set deleted_for_everyone_at = v_deleted_at,
         body = null,
         ciphertext = null,
         iv = null,
         ephemeral_pub_jwk = null,
         media_url = null,
         media_storage_path = null,
         media_filename = null,
         media_mime_type = null,
         media_size_bytes = null,
         media_duration_ms = null,
         is_pinned = false,
         metadata = '{}'::jsonb
   where id = p_message_id and sender_id = uid;

  delete from public.message_reactions where message_id = p_message_id;
  delete from public.starred_messages where message_id = p_message_id;
  delete from public.message_view_once_receipts where message_id = p_message_id;

  insert into public.security_audit_events (user_id, event_type, summary, metadata)
  values (
    uid,
    'message_deleted_for_everyone',
    'Deleted a message for everyone within the 96-hour window.',
    jsonb_build_object('message_id', p_message_id, 'conversation_id', v_conv_id, 'message_type', v_msg_type)
  );

  return jsonb_build_object(
    'ok', true,
    'message_id', p_message_id,
    'deleted_at', v_deleted_at,
    'window_hours', 96,
    'media_storage_path', v_storage_path
  );
end;
$$;

-- 5. Active Own-Device ECDH Key Sync Packets (transfers v1 conv keys + v2 CEKs strictly encrypted
--    between the user's OWN already-authorized active devices without exposing private keys!)
create table if not exists public.device_key_sync_packets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source_device_id uuid not null references public.user_devices(id) on delete cascade,
  target_device_id uuid not null references public.user_devices(id) on delete cascade,
  encrypted_bundle jsonb not null,
  key_count integer not null default 0 check (key_count >= 0),
  consumed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint device_key_sync_packets_distinct_devices check (source_device_id <> target_device_id),
  unique (source_device_id, target_device_id)
);

create index if not exists idx_device_key_sync_packets_target
  on public.device_key_sync_packets (user_id, target_device_id, updated_at desc)
  where consumed_at is null;

alter table public.device_key_sync_packets enable row level security;

drop policy if exists device_key_sync_packets_own_all on public.device_key_sync_packets;
create policy device_key_sync_packets_own_all
  on public.device_key_sync_packets
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.user_devices sd
      where sd.id = source_device_id
        and sd.user_id = (select auth.uid())
        and sd.revoked_at is null
        and sd.link_status = 'active'
    )
    and exists (
      select 1 from public.user_devices td
      where td.id = target_device_id
        and td.user_id = (select auth.uid())
        and td.revoked_at is null
        and td.link_status = 'active'
    )
  );

-- 6. Extend revoke_linked_device so revoking a device also immediately deletes any own-device sync packets targeting it
create or replace function public.revoke_linked_device(p_target_device_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_target public.user_devices;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  select * into v_target
  from public.user_devices
  where id = p_target_device_id and user_id = uid;

  if v_target.id is null then
    raise exception 'Device not found.';
  end if;

  update public.user_devices
     set revoked_at = now(),
         link_status = 'revoked',
         is_trusted = false,
         is_primary = false,
         fcm_token = null
   where id = p_target_device_id and user_id = uid;

  update public.user_sessions
     set revoked_at = now(), is_current = false
   where device_id = p_target_device_id and user_id = uid and revoked_at is null;

  update public.user_device_key_history
     set status = 'revoked', superseded_at = coalesce(superseded_at, now())
   where device_id = p_target_device_id and user_id = uid;

  update public.device_link_sessions
     set status = 'expired',
         encrypted_key_sync_bundle = null,
         updated_at = now()
   where user_id = uid
     and requesting_device_id = p_target_device_id
     and status in ('pending', 'approved');

  delete from public.device_key_sync_packets
   where user_id = uid
     and (target_device_id = p_target_device_id or source_device_id = p_target_device_id);

  insert into public.security_audit_events (user_id, event_type, summary, device_label, metadata)
  values (
    uid,
    'device_revoked',
    'Linked device revoked; future E2EE messages, key sync packets, and push alerts exclude this device.',
    v_target.device_name,
    jsonb_build_object('revoked_device_id', p_target_device_id, 'platform', v_target.platform)
  );

  return jsonb_build_object('ok', true, 'revoked_device_id', p_target_device_id);
end;
$$;

-- 7. Explicit least-privilege execute grants
revoke all on function public.consume_view_once_message(uuid, uuid) from public, anon;
grant execute on function public.consume_view_once_message(uuid, uuid) to authenticated;

revoke all on function public.delete_message_for_everyone(uuid) from public, anon;
grant execute on function public.delete_message_for_everyone(uuid) to authenticated;

revoke all on function public.revoke_linked_device(uuid) from public, anon;
grant execute on function public.revoke_linked_device(uuid) to authenticated;

-- 8. Ensure device_key_sync_packets is published on supabase_realtime
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'device_key_sync_packets'
  ) then
    alter publication supabase_realtime add table public.device_key_sync_packets;
  end if;
end $$;
