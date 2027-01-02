-- =============================================================================
-- ZUNIVO Migration 028: Multi-Device E2EE Key Envelopes & Linked Devices System
-- Additive, backwards-compatible, strict RLS, zero private key server storage.
-- =============================================================================

-- 1. Extend public.user_devices with primary/linked lifecycle metadata
alter table public.user_devices
  add column if not exists device_type text not null default 'primary',
  add column if not exists is_primary boolean not null default false,
  add column if not exists link_status text not null default 'active',
  add column if not exists approved_by_device_id uuid references public.user_devices(id) on delete set null,
  add column if not exists approved_at timestamptz;

alter table public.user_devices
  drop constraint if exists user_devices_device_type_check;
alter table public.user_devices
  add constraint user_devices_device_type_check
  check (device_type in ('primary', 'linked_mobile', 'linked_desktop', 'linked_web', 'linked_tablet'));

alter table public.user_devices
  drop constraint if exists user_devices_link_status_check;
alter table public.user_devices
  add constraint user_devices_link_status_check
  check (link_status in ('active', 'pending_approval', 'revoked'));

-- Ensure existing active devices have a deterministic primary device per user
with first_dev as (
  select distinct on (user_id) id
  from public.user_devices
  where revoked_at is null
  order by user_id, created_at asc
)
update public.user_devices ud
set is_primary = true,
    device_type = 'primary',
    link_status = 'active',
    approved_at = coalesce(ud.approved_at, ud.created_at)
from first_dev fd
where ud.id = fd.id
  and not exists (
    select 1 from public.user_devices p
    where p.user_id = ud.user_id and p.is_primary = true and p.revoked_at is null
  );

create index if not exists idx_user_devices_user_active
  on public.user_devices (user_id, last_active_at desc)
  where revoked_at is null and link_status = 'active';

-- Tighten user_devices SELECT policy so users only read their OWN device rows (protects FCM tokens & device names)
drop policy if exists user_devices_select_auth on public.user_devices;
drop policy if exists user_devices_select_own on public.user_devices;
create policy user_devices_select_own
  on public.user_devices
  for select
  to authenticated
  using (user_id = (select auth.uid()));

-- 2. Device Link Sessions table (QR code + 8-digit numeric pairing code + Main Device approval/rejection)
create table if not exists public.device_link_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  pairing_code text not null,
  qr_token text not null unique,
  requesting_device_id uuid references public.user_devices(id) on delete cascade,
  requesting_device_fingerprint text not null,
  requesting_device_name text not null,
  requesting_platform text not null,
  requesting_pub_jwk jsonb not null,
  requesting_key_fingerprint text,
  approving_device_id uuid references public.user_devices(id) on delete set null,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'expired', 'completed')),
  encrypted_key_sync_bundle jsonb,
  expires_at timestamptz not null default (now() + interval '5 minutes'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_device_link_sessions_user_status
  on public.device_link_sessions (user_id, status, expires_at desc);

create index if not exists idx_device_link_sessions_code
  on public.device_link_sessions (user_id, pairing_code)
  where status = 'pending';

alter table public.device_link_sessions enable row level security;

drop policy if exists device_link_sessions_own_all on public.device_link_sessions;
create policy device_link_sessions_own_all
  on public.device_link_sessions
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- 3. Safe SECURITY DEFINER RPC: Return ONLY public E2EE keys for active authorized devices of participants in caller's conversation
create or replace function public.get_conversation_authorized_devices(p_conversation_id uuid)
returns table (
  device_id uuid,
  user_id uuid,
  platform text,
  is_primary boolean,
  e2ee_identity_pub_jwk jsonb,
  e2ee_key_fingerprint text,
  last_active_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
begin
  if uid is null or p_conversation_id is null then
    raise exception 'Authentication and conversation_id required';
  end if;

  if not exists (
    select 1
    from public.conversation_participants cp
    where cp.conversation_id = p_conversation_id
      and cp.user_id = uid
      and cp.deleted_at is null
  ) then
    raise exception 'FORBIDDEN: Not a participant in this conversation';
  end if;

  return query
  select
    ud.id as device_id,
    ud.user_id,
    ud.platform,
    ud.is_primary,
    ud.e2ee_identity_pub_jwk,
    ud.e2ee_key_fingerprint,
    ud.last_active_at
  from public.conversation_participants cp
  join public.user_devices ud on ud.user_id = cp.user_id
  where cp.conversation_id = p_conversation_id
    and cp.deleted_at is null
    and ud.revoked_at is null
    and ud.link_status = 'active'
    and ud.e2ee_identity_pub_jwk is not null
  order by ud.is_primary desc, ud.last_active_at desc;
end;
$$;

-- 4. Safe RPC: Register/sync current device & auto-assign Primary if user has no active Primary yet
create or replace function public.register_current_device(
  p_device_fingerprint text,
  p_device_name text,
  p_platform text,
  p_e2ee_pub_jwk jsonb,
  p_e2ee_fingerprint text
)
returns public.user_devices
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_has_primary boolean;
  v_existing public.user_devices;
  v_dev_type text;
  v_result public.user_devices;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;
  if p_device_fingerprint is null or length(btrim(p_device_fingerprint)) < 4 then
    raise exception 'Invalid device fingerprint';
  end if;

  select * into v_existing
  from public.user_devices
  where user_id = uid and device_fingerprint = btrim(p_device_fingerprint)
  limit 1;

  select exists (
    select 1 from public.user_devices
    where user_id = uid and is_primary = true and revoked_at is null and link_status = 'active'
      and id <> coalesce(v_existing.id, '00000000-0000-0000-0000-000000000000'::uuid)
  ) into v_has_primary;

  v_dev_type := case
    when not v_has_primary then 'primary'
    when lower(coalesce(p_platform, '')) = 'android' then 'linked_mobile'
    when lower(coalesce(p_platform, '')) = 'desktop_web' then 'linked_desktop'
    when lower(coalesce(p_platform, '')) = 'tablet_web' then 'linked_tablet'
    else 'linked_web'
  end;

  insert into public.user_devices (
    user_id, device_fingerprint, device_name, platform,
    e2ee_identity_pub_jwk, e2ee_key_fingerprint,
    device_type, is_primary, link_status,
    approved_at, last_active_at, revoked_at
  )
  values (
    uid,
    btrim(p_device_fingerprint),
    left(coalesce(nullif(btrim(p_device_name), ''), 'ZUNIVO Device'), 120),
    left(coalesce(nullif(btrim(p_platform), ''), 'web'), 40),
    p_e2ee_pub_jwk,
    p_e2ee_fingerprint,
    v_dev_type,
    not v_has_primary,
    'active',
    now(),
    now(),
    null
  )
  on conflict (user_id, device_fingerprint) do update
  set device_name = excluded.device_name,
      platform = excluded.platform,
      e2ee_identity_pub_jwk = coalesce(excluded.e2ee_identity_pub_jwk, public.user_devices.e2ee_identity_pub_jwk),
      e2ee_key_fingerprint = coalesce(excluded.e2ee_key_fingerprint, public.user_devices.e2ee_key_fingerprint),
      is_primary = case when not v_has_primary then true else public.user_devices.is_primary end,
      device_type = case when not v_has_primary then 'primary' else public.user_devices.device_type end,
      link_status = case when public.user_devices.revoked_at is not null then 'active' else public.user_devices.link_status end,
      revoked_at = null,
      last_active_at = now()
  returning * into v_result;

  return v_result;
end;
$$;

-- 5. Create Device Link Session (QR token + 8-digit numeric pairing code XXXX-XXXX, expires in 5 min)
create or replace function public.create_device_link_session(
  p_device_id uuid,
  p_device_fingerprint text,
  p_device_name text,
  p_platform text,
  p_pub_jwk jsonb,
  p_key_fingerprint text
)
returns public.device_link_sessions
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_digits text;
  v_code text;
  v_qr text;
  v_row public.device_link_sessions;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;
  if p_pub_jwk is null then
    raise exception 'Device public key is required for secure linking';
  end if;

  -- Expire stale pending requests for this device
  update public.device_link_sessions
     set status = 'expired', updated_at = now()
   where user_id = uid
     and requesting_device_fingerprint = btrim(p_device_fingerprint)
     and status = 'pending';

  -- Generate 8-digit numeric pairing code formatted as XXXX-XXXX
  v_digits := lpad((floor(random() * 100000000))::bigint::text, 8, '0');
  v_code := substr(v_digits, 1, 4) || '-' || substr(v_digits, 5, 4);
  v_qr := 'zunivo-link:' || replace(gen_random_uuid()::text, '-', '') || ':' || v_code;

  insert into public.device_link_sessions (
    user_id, pairing_code, qr_token,
    requesting_device_id, requesting_device_fingerprint, requesting_device_name,
    requesting_platform, requesting_pub_jwk, requesting_key_fingerprint,
    status, expires_at
  )
  values (
    uid, v_code, v_qr,
    p_device_id, btrim(p_device_fingerprint),
    left(coalesce(nullif(btrim(p_device_name), ''), 'Linked ZUNIVO Device'), 120),
    left(coalesce(nullif(btrim(p_platform), ''), 'web'), 40),
    p_pub_jwk, p_key_fingerprint,
    'pending', now() + interval '5 minutes'
  )
  returning * into v_row;

  return v_row;
end;
$$;

-- 6. Approve Device Link Request (by session ID, 8-digit numeric code, OR scanned QR token)
create or replace function public.approve_device_link_session(
  p_approving_device_id uuid,
  p_session_id uuid default null,
  p_pairing_code text default null,
  p_qr_token text default null,
  p_encrypted_key_sync_bundle jsonb default null
)
returns public.device_link_sessions
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_sess public.device_link_sessions;
  v_norm_code text;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  if p_pairing_code is not null then
    v_norm_code := regexp_replace(btrim(p_pairing_code), '[^0-9]', '', 'g');
    if length(v_norm_code) = 8 then
      v_norm_code := substr(v_norm_code, 1, 4) || '-' || substr(v_norm_code, 5, 4);
    end if;
  end if;

  select * into v_sess
  from public.device_link_sessions
  where user_id = uid
    and status = 'pending'
    and expires_at > now()
    and (
      (p_session_id is not null and id = p_session_id)
      or (v_norm_code is not null and pairing_code = v_norm_code)
      or (p_qr_token is not null and qr_token = btrim(p_qr_token))
    )
  order by created_at desc
  limit 1;

  if v_sess.id is null then
    raise exception 'Pairing request not found, already used, or expired (codes expire after 5 minutes).';
  end if;

  -- Mark linked device active & approved
  if v_sess.requesting_device_id is not null then
    update public.user_devices
       set link_status = 'active',
           is_trusted = true,
           approved_by_device_id = p_approving_device_id,
           approved_at = now(),
           revoked_at = null,
           e2ee_identity_pub_jwk = v_sess.requesting_pub_jwk,
           e2ee_key_fingerprint = v_sess.requesting_key_fingerprint,
           last_active_at = now()
     where id = v_sess.requesting_device_id
       and user_id = uid;
  end if;

  update public.device_link_sessions
     set status = 'approved',
         approving_device_id = p_approving_device_id,
         encrypted_key_sync_bundle = coalesce(p_encrypted_key_sync_bundle, encrypted_key_sync_bundle),
         updated_at = now()
   where id = v_sess.id
   returning * into v_sess;

  return v_sess;
end;
$$;

-- 7. Reject Device Link Request
create or replace function public.reject_device_link_session(p_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  update public.device_link_sessions
     set status = 'rejected', updated_at = now()
   where id = p_session_id
     and user_id = uid
     and status = 'pending';

  if not found then
    raise exception 'Pending link request not found.';
  end if;

  return jsonb_build_object('ok', true, 'status', 'rejected');
end;
$$;

-- 8. Revoke Linked Device (also revokes its sessions & removes FCM token so future messages & pushes exclude it)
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

  return jsonb_build_object('ok', true, 'revoked_device_id', p_target_device_id);
end;
$$;

-- Explicit least-privilege execute grants
revoke all on function public.get_conversation_authorized_devices(uuid) from public;
grant execute on function public.get_conversation_authorized_devices(uuid) to authenticated;

revoke all on function public.register_current_device(text, text, text, jsonb, text) from public;
grant execute on function public.register_current_device(text, text, text, jsonb, text) to authenticated;

revoke all on function public.create_device_link_session(uuid, text, text, text, jsonb, text) from public;
grant execute on function public.create_device_link_session(uuid, text, text, text, jsonb, text) to authenticated;

revoke all on function public.approve_device_link_session(uuid, uuid, text, text, jsonb) from public;
grant execute on function public.approve_device_link_session(uuid, uuid, text, text, jsonb) to authenticated;

revoke all on function public.reject_device_link_session(uuid) from public;
grant execute on function public.reject_device_link_session(uuid) to authenticated;

revoke all on function public.revoke_linked_device(uuid) from public;
grant execute on function public.revoke_linked_device(uuid) to authenticated;
