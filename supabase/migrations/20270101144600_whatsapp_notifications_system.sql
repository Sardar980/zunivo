-- ============================================================================
-- ZUNIVO Migration 024: Complete WhatsApp-Style Push Notification System
-- Strictly additive: zero modifications to auth, 021, 022, or 023 objects.
-- ============================================================================

-- 1. Expand user-controlled notification_preferences with all independent category & behavior switches
alter table public.notification_preferences
  add column if not exists group_messages_enabled boolean not null default true,
  add column if not exists voice_calls_enabled boolean not null default true,
  add column if not exists video_calls_enabled boolean not null default true,
  add column if not exists missed_calls_enabled boolean not null default true,
  add column if not exists friend_requests_enabled boolean not null default true,
  add column if not exists other_activity_enabled boolean not null default true,
  add column if not exists sound_enabled boolean not null default true,
  add column if not exists vibration_enabled boolean not null default true,
  add column if not exists previews_enabled boolean not null default true,
  add column if not exists lockscreen_previews_enabled boolean not null default true,
  add column if not exists timezone_offset_minutes integer not null default 0;

-- 2. Add deduplication key & structured metadata to public.notifications
alter table public.notifications
  add column if not exists dedupe_key text,
  add column if not exists metadata jsonb not null default '{}'::jsonb;

create unique index if not exists notifications_recipient_dedupe_uidx
  on public.notifications (recipient_id, dedupe_key)
  where dedupe_key is not null;

create index if not exists notifications_recipient_unread_idx
  on public.notifications (recipient_id, created_at desc)
  where is_read = false;

-- 3. Dedicated owner-only FCM push token registry (keeps FCM tokens isolated from E2EE public device rows)
create table if not exists public.user_push_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_fingerprint text not null,
  platform text not null check (platform in ('android', 'ios', 'web')),
  device_name text not null default 'ZUNIVO Device',
  fcm_token text not null,
  app_version text not null default '1.4.0',
  is_active boolean not null default true,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, device_fingerprint)
);

create index if not exists user_push_tokens_active_user_idx
  on public.user_push_tokens (user_id)
  where is_active = true;

create index if not exists user_push_tokens_token_idx
  on public.user_push_tokens (fcm_token);

alter table public.user_push_tokens enable row level security;

drop policy if exists "user_push_tokens_own_all" on public.user_push_tokens;
create policy "user_push_tokens_own_all"
  on public.user_push_tokens
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- 4. Server-side notification delivery audit table (read-only for recipient; written only by service_role Edge Function)
create table if not exists public.notification_delivery_audit (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references auth.users(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  category text not null,
  dedupe_key text,
  delivery_status text not null,
  reason text,
  tokens_targeted integer not null default 0,
  tokens_delivered integer not null default 0,
  tokens_pruned integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists notification_delivery_audit_recipient_idx
  on public.notification_delivery_audit (recipient_id, created_at desc);

alter table public.notification_delivery_audit enable row level security;

drop policy if exists "notification_delivery_audit_select_own" on public.notification_delivery_audit;
create policy "notification_delivery_audit_select_own"
  on public.notification_delivery_audit
  for select
  to authenticated
  using (recipient_id = (select auth.uid()));

-- 5. Secure authenticated RPC: Register / refresh FCM push token (detaches token from any prior user on same handset)
create or replace function public.register_push_token(
  p_device_fingerprint text,
  p_fcm_token text,
  p_platform text default 'android',
  p_device_name text default 'ZUNIVO Android Device',
  p_app_version text default '1.4.0'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_fp text := left(btrim(coalesce(p_device_fingerprint, '')), 120);
  v_tok text := btrim(coalesce(p_fcm_token, ''));
  v_plat text := case when p_platform in ('android', 'ios', 'web') then p_platform else 'android' end;
  v_name text := left(btrim(coalesce(p_device_name, 'ZUNIVO Device')), 120);
  v_ver text := left(btrim(coalesce(p_app_version, '1.4.0')), 32);
  v_id uuid;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;
  if length(v_fp) < 4 then
    raise exception 'Invalid device fingerprint';
  end if;
  if length(v_tok) < 16 or length(v_tok) > 512 then
    raise exception 'Invalid FCM token format';
  end if;

  -- Prevent stale cross-account pushes if another user signed into the same physical device
  delete from public.user_push_tokens
   where fcm_token = v_tok
     and (user_id <> uid or device_fingerprint <> v_fp);

  insert into public.user_push_tokens (
    user_id, device_fingerprint, platform, device_name, fcm_token, app_version, is_active, last_seen_at, updated_at
  )
  values (
    uid, v_fp, v_plat, v_name, v_tok, v_ver, true, now(), now()
  )
  on conflict (user_id, device_fingerprint)
  do update set
    fcm_token = excluded.fcm_token,
    platform = excluded.platform,
    device_name = excluded.device_name,
    app_version = excluded.app_version,
    is_active = true,
    last_seen_at = now(),
    updated_at = now()
  returning id into v_id;

  return jsonb_build_object(
    'ok', true,
    'id', v_id,
    'device_fingerprint', v_fp,
    'platform', v_plat
  );
end;
$$;

-- 6. Secure authenticated RPC: Unregister push token on device logout
create or replace function public.unregister_push_token(p_device_fingerprint text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_fp text := left(btrim(coalesce(p_device_fingerprint, '')), 120);
  v_deleted integer;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  delete from public.user_push_tokens
   where user_id = uid
     and (v_fp = '' or device_fingerprint = v_fp);
  get diagnostics v_deleted = row_count;

  return jsonb_build_object('ok', true, 'removed', v_deleted);
end;
$$;

-- 7. Secure authenticated RPC: Update call status (answer / decline / missed / ended) with strict participant check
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
  if v_status not in ('ringing', 'active', 'ended', 'missed', 'declined') then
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
         ended_at = case when v_status in ('ended', 'missed', 'declined') then coalesce(ended_at, now()) else ended_at end
   where id = p_call_id;

  return jsonb_build_object('ok', true, 'call_id', p_call_id, 'status', v_status);
end;
$$;

-- 8. Strict EXECUTE permissions (revoke from PUBLIC & anon; grant only to authenticated)
revoke all on function public.register_push_token(text, text, text, text, text) from public, anon;
grant execute on function public.register_push_token(text, text, text, text, text) to authenticated;

revoke all on function public.unregister_push_token(text) from public, anon;
grant execute on function public.unregister_push_token(text) to authenticated;

revoke all on function public.update_call_status(uuid, text) from public, anon;
grant execute on function public.update_call_status(uuid, text) to authenticated;
