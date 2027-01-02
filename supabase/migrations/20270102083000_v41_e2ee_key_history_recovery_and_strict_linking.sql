-- =============================================================================
-- ZUNIVO Migration 031: E2EE Key Version History, Encrypted Key Recovery Backup,
-- Zero-Silent-Trust Device Linking & Historical Public Key Directory
--
-- Strictly additive & zero-data-loss:
--  - Preserves all existing users, messages, user_devices, and E2EE keys
--  - NEVER stores plaintext private keys or recovery passphrases on the server
--  - Archives superseded public keys so historical v1/v2 messages remain decryptable
--  - Blocks silent trust of newly registered devices when a trusted primary exists
--  - Blocks revoked devices from self-reactivating or reading pending key bundles
-- =============================================================================

-- 1. Extend public.user_devices with key versioning metadata (additive)
alter table public.user_devices
  add column if not exists key_version integer not null default 1,
  add column if not exists key_id text;

-- Backfill deterministic key_id (first 24 hex chars of SHA-256 of public JWK x.y)
update public.user_devices
set key_id = left(
  encode(
    pg_catalog.sha256(
      convert_to(
        coalesce(e2ee_identity_pub_jwk->>'x', '') || '.' || coalesce(e2ee_identity_pub_jwk->>'y', ''),
        'utf8'
      )
    ),
    'hex'
  ),
  24
)
where key_id is null
  and e2ee_identity_pub_jwk is not null
  and (e2ee_identity_pub_jwk->>'x') is not null
  and (e2ee_identity_pub_jwk->>'y') is not null;

create index if not exists idx_user_devices_user_key_fp
  on public.user_devices (user_id, e2ee_key_fingerprint)
  where e2ee_key_fingerprint is not null;

-- 2. Public Key Version Archive (ZERO private keys; preserves historical public keys for message decryption)
create table if not exists public.user_device_key_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid references public.user_devices(id) on delete set null,
  device_fingerprint text,
  key_version integer not null default 1 check (key_version >= 1),
  key_id text not null check (char_length(btrim(key_id)) between 8 and 64),
  public_jwk jsonb not null,
  key_fingerprint text,
  status text not null default 'active' check (status in ('active', 'superseded', 'revoked')),
  created_at timestamptz not null default now(),
  superseded_at timestamptz
);

create unique index if not exists idx_user_device_key_history_user_key_id
  on public.user_device_key_history (user_id, key_id);

create index if not exists idx_user_device_key_history_user_device
  on public.user_device_key_history (user_id, device_id, created_at desc);

alter table public.user_device_key_history enable row level security;

drop policy if exists user_device_key_history_select_own on public.user_device_key_history;
create policy user_device_key_history_select_own
  on public.user_device_key_history
  for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists user_device_key_history_insert_own on public.user_device_key_history;
create policy user_device_key_history_insert_own
  on public.user_device_key_history
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

-- Backfill ALL existing user_devices public keys into user_device_key_history (zero loss)
insert into public.user_device_key_history (
  user_id, device_id, device_fingerprint, key_version, key_id,
  public_jwk, key_fingerprint, status, created_at
)
select
  ud.user_id,
  ud.id,
  ud.device_fingerprint,
  coalesce(ud.key_version, 1),
  coalesce(
    ud.key_id,
    left(
      encode(
        pg_catalog.sha256(
          convert_to(
            coalesce(ud.e2ee_identity_pub_jwk->>'x', '') || '.' || coalesce(ud.e2ee_identity_pub_jwk->>'y', ''),
            'utf8'
          )
        ),
        'hex'
      ),
      24
    )
  ),
  ud.e2ee_identity_pub_jwk,
  ud.e2ee_key_fingerprint,
  case when ud.revoked_at is not null or ud.link_status = 'revoked' then 'revoked' else 'active' end,
  ud.created_at
from public.user_devices ud
where ud.e2ee_identity_pub_jwk is not null
  and (ud.e2ee_identity_pub_jwk->>'x') is not null
  and (ud.e2ee_identity_pub_jwk->>'y') is not null
on conflict (user_id, key_id) do nothing;

-- 3. Optional Zero-Knowledge Client-Encrypted Key Backup (server NEVER sees plaintext keys or passphrase)
create table if not exists public.user_key_backups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  backup_version integer not null default 1 check (backup_version >= 1),
  kdf_algorithm text not null default 'PBKDF2-SHA-256' check (kdf_algorithm = 'PBKDF2-SHA-256'),
  kdf_iterations integer not null default 310000 check (kdf_iterations between 250000 and 1000000),
  salt_b64 text not null check (char_length(salt_b64) between 16 and 128),
  iv_b64 text not null check (char_length(iv_b64) between 12 and 64),
  ciphertext_b64 text not null check (char_length(ciphertext_b64) between 24 and 2000000),
  integrity_mac_b64 text not null check (char_length(integrity_mac_b64) between 32 and 128),
  key_count integer not null default 1 check (key_count >= 1),
  cek_count integer not null default 0 check (cek_count >= 0),
  key_fingerprints text[] not null default '{}',
  created_by_device_id uuid references public.user_devices(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_user_key_backups_user_id
  on public.user_key_backups (user_id);

alter table public.user_key_backups enable row level security;

drop policy if exists user_key_backups_own_all on public.user_key_backups;
create policy user_key_backups_own_all
  on public.user_key_backups
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- 4. Safe Participant-Scoped Historical Public Key Directory RPC
-- Returns BOTH active and historical/superseded PUBLIC JWKs for participants in caller's conversation
-- so historical v1/v2 messages remain decryptable even after a peer rotates or revokes an old device.
-- NOTE: get_conversation_authorized_devices() remains strictly active-only for encrypting NEW messages!
create or replace function public.get_conversation_key_directory(p_conversation_id uuid)
returns table (
  device_id uuid,
  user_id uuid,
  key_id text,
  key_version integer,
  e2ee_identity_pub_jwk jsonb,
  e2ee_key_fingerprint text,
  status text,
  created_at timestamptz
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
  with part_users as (
    select cp.user_id
    from public.conversation_participants cp
    where cp.conversation_id = p_conversation_id
      and cp.deleted_at is null
  ),
  combined as (
    select
      h.device_id,
      h.user_id,
      h.key_id,
      h.key_version,
      h.public_jwk as e2ee_identity_pub_jwk,
      h.key_fingerprint as e2ee_key_fingerprint,
      h.status,
      h.created_at
    from public.user_device_key_history h
    join part_users pu on pu.user_id = h.user_id
    where h.public_jwk is not null

    union all

    select
      ud.id as device_id,
      ud.user_id,
      coalesce(ud.key_id, left(ud.id::text, 24)) as key_id,
      coalesce(ud.key_version, 1) as key_version,
      ud.e2ee_identity_pub_jwk,
      ud.e2ee_key_fingerprint,
      case when ud.revoked_at is not null or ud.link_status = 'revoked' then 'revoked' else 'active' end as status,
      ud.created_at
    from public.user_devices ud
    join part_users pu on pu.user_id = ud.user_id
    where ud.e2ee_identity_pub_jwk is not null
  )
  select distinct on (c.user_id, (c.e2ee_identity_pub_jwk->>'x'), (c.e2ee_identity_pub_jwk->>'y'))
    c.device_id,
    c.user_id,
    c.key_id,
    c.key_version,
    c.e2ee_identity_pub_jwk,
    c.e2ee_key_fingerprint,
    c.status,
    c.created_at
  from combined c
  order by c.user_id, (c.e2ee_identity_pub_jwk->>'x'), (c.e2ee_identity_pub_jwk->>'y'),
           (c.status = 'active') desc, c.created_at desc;
end;
$$;

-- 5. Hardened register_current_device:
--    - Reclaims existing device by fingerprint OR non-revoked e2ee_key_fingerprint (normal re-login keeps key & device ID!)
--    - NEVER silently overwrites an existing public key without archiving it in user_device_key_history
--    - ZERO SILENT TRUST: new devices register as 'pending_approval' (is_trusted = false) when an active Primary exists
--    - Revoked devices CANNOT self-reactivate without explicit approval or backup recovery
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
  v_fp text := btrim(coalesce(p_device_fingerprint, ''));
  v_key_id text;
  v_has_other_primary boolean;
  v_existing public.user_devices;
  v_dev_type text;
  v_next_version integer;
  v_result public.user_devices;
  v_key_changed boolean := false;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;
  if length(v_fp) < 4 then
    raise exception 'Invalid device fingerprint';
  end if;

  if p_e2ee_pub_jwk is not null
     and (p_e2ee_pub_jwk->>'x') is not null
     and (p_e2ee_pub_jwk->>'y') is not null then
    v_key_id := left(
      encode(
        pg_catalog.sha256(
          convert_to((p_e2ee_pub_jwk->>'x') || '.' || (p_e2ee_pub_jwk->>'y'), 'utf8')
        ),
        'hex'
      ),
      24
    );
  end if;

  -- Step A: Locate existing device by exact device_fingerprint first
  select * into v_existing
  from public.user_devices
  where user_id = uid and device_fingerprint = v_fp
  limit 1;

  -- Step B: If fingerprint changed (e.g. WebView localStorage cleared while key survived in Android Keystore/IndexedDB),
  --         reclaim the existing non-revoked device holding the exact same e2ee_key_fingerprint!
  if v_existing.id is null and p_e2ee_fingerprint is not null and length(btrim(p_e2ee_fingerprint)) >= 8 then
    select * into v_existing
    from public.user_devices
    where user_id = uid
      and e2ee_key_fingerprint = btrim(p_e2ee_fingerprint)
      and revoked_at is null
      and link_status <> 'revoked'
    order by is_primary desc, last_active_at desc
    limit 1;
  end if;

  -- Check if another active trusted primary device exists
  select exists (
    select 1 from public.user_devices
    where user_id = uid
      and is_primary = true
      and revoked_at is null
      and link_status = 'active'
      and id <> coalesce(v_existing.id, '00000000-0000-0000-0000-000000000000'::uuid)
  ) into v_has_other_primary;

  -- Existing device path
  if v_existing.id is not null then
    -- Revoked device MUST NOT silently reactivate itself!
    if v_existing.revoked_at is not null or v_existing.link_status = 'revoked' then
      return v_existing;
    end if;

    v_key_changed := (
      p_e2ee_pub_jwk is not null
      and v_existing.e2ee_identity_pub_jwk is not null
      and (
        coalesce(v_existing.e2ee_identity_pub_jwk->>'x', '') <> coalesce(p_e2ee_pub_jwk->>'x', '')
        or coalesce(v_existing.e2ee_identity_pub_jwk->>'y', '') <> coalesce(p_e2ee_pub_jwk->>'y', '')
      )
    );

    if v_key_changed then
      -- Archive previous public key safely BEFORE updating
      insert into public.user_device_key_history (
        user_id, device_id, device_fingerprint, key_version, key_id,
        public_jwk, key_fingerprint, status, created_at, superseded_at
      )
      values (
        uid,
        v_existing.id,
        v_existing.device_fingerprint,
        coalesce(v_existing.key_version, 1),
        coalesce(
          v_existing.key_id,
          left(
            encode(
              pg_catalog.sha256(
                convert_to(
                  coalesce(v_existing.e2ee_identity_pub_jwk->>'x', '') || '.' || coalesce(v_existing.e2ee_identity_pub_jwk->>'y', ''),
                  'utf8'
                )
              ),
              'hex'
            ),
            24
          )
        ),
        v_existing.e2ee_identity_pub_jwk,
        v_existing.e2ee_key_fingerprint,
        'superseded',
        v_existing.created_at,
        now()
      )
      on conflict (user_id, key_id) do update
      set status = 'superseded', superseded_at = coalesce(public.user_device_key_history.superseded_at, now());

      v_next_version := coalesce(v_existing.key_version, 1) + 1;

      insert into public.security_audit_events (user_id, event_type, summary, device_label, metadata)
      values (
        uid,
        'device_key_version_archived',
        'Previous device public key archived to key history; new key version recorded.',
        left(coalesce(nullif(btrim(p_device_name), ''), v_existing.device_name), 120),
        jsonb_build_object(
          'device_id', v_existing.id,
          'previous_version', coalesce(v_existing.key_version, 1),
          'new_version', v_next_version,
          'new_key_id', v_key_id
        )
      );
    else
      v_next_version := coalesce(v_existing.key_version, 1);
    end if;

    update public.user_devices
       set device_name = left(coalesce(nullif(btrim(p_device_name), ''), public.user_devices.device_name), 120),
           platform = left(coalesce(nullif(btrim(p_platform), ''), public.user_devices.platform), 40),
           e2ee_identity_pub_jwk = coalesce(p_e2ee_pub_jwk, public.user_devices.e2ee_identity_pub_jwk),
           e2ee_key_fingerprint = coalesce(p_e2ee_fingerprint, public.user_devices.e2ee_key_fingerprint),
           key_id = coalesce(v_key_id, public.user_devices.key_id),
           key_version = v_next_version,
           is_primary = case when not v_has_other_primary and public.user_devices.link_status = 'active' then true else public.user_devices.is_primary end,
           device_type = case when not v_has_other_primary and public.user_devices.link_status = 'active' then 'primary' else public.user_devices.device_type end,
           last_active_at = now()
     where id = v_existing.id
     returning * into v_result;

    if p_e2ee_pub_jwk is not null and v_key_id is not null then
      insert into public.user_device_key_history (
        user_id, device_id, device_fingerprint, key_version, key_id,
        public_jwk, key_fingerprint, status
      )
      values (
        uid, v_result.id, v_result.device_fingerprint, v_next_version, v_key_id,
        p_e2ee_pub_jwk, p_e2ee_fingerprint, 'active'
      )
      on conflict (user_id, key_id) do update
      set device_id = excluded.device_id,
          status = 'active';
    end if;

    return v_result;
  end if;

  -- Brand-new device path: ZERO SILENT TRUST if user already has an active primary device!
  v_dev_type := case
    when not v_has_other_primary then 'primary'
    when lower(coalesce(p_platform, '')) = 'android' then 'linked_mobile'
    when lower(coalesce(p_platform, '')) = 'desktop_web' then 'linked_desktop'
    when lower(coalesce(p_platform, '')) = 'tablet_web' then 'linked_tablet'
    else 'linked_web'
  end;

  insert into public.user_devices (
    user_id, device_fingerprint, device_name, platform,
    e2ee_identity_pub_jwk, e2ee_key_fingerprint, key_id, key_version,
    device_type, is_primary, is_trusted, link_status,
    approved_at, last_active_at, revoked_at
  )
  values (
    uid,
    v_fp,
    left(coalesce(nullif(btrim(p_device_name), ''), 'ZUNIVO Device'), 120),
    left(coalesce(nullif(btrim(p_platform), ''), 'web'), 40),
    p_e2ee_pub_jwk,
    p_e2ee_fingerprint,
    v_key_id,
    1,
    v_dev_type,
    not v_has_other_primary,
    not v_has_other_primary,
    case when not v_has_other_primary then 'active' else 'pending_approval' end,
    case when not v_has_other_primary then now() else null end,
    now(),
    null
  )
  returning * into v_result;

  if p_e2ee_pub_jwk is not null and v_key_id is not null then
    insert into public.user_device_key_history (
      user_id, device_id, device_fingerprint, key_version, key_id,
      public_jwk, key_fingerprint, status
    )
    values (
      uid, v_result.id, v_result.device_fingerprint, 1, v_key_id,
      p_e2ee_pub_jwk, p_e2ee_fingerprint, 'active'
    )
    on conflict (user_id, key_id) do nothing;
  end if;

  insert into public.security_audit_events (user_id, event_type, summary, device_label, metadata)
  values (
    uid,
    case when not v_has_other_primary then 'primary_device_registered' else 'device_pending_approval' end,
    case when not v_has_other_primary
      then 'Primary trusted device registered with on-device E2EE key.'
      else 'New device registered and waiting for approval from your trusted primary device.'
    end,
    v_result.device_name,
    jsonb_build_object('device_id', v_result.id, 'platform', v_result.platform, 'key_id', v_key_id)
  );

  return v_result;
end;
$$;

-- 6. Hardened approve_device_link_session:
--    - Verifies approving device is an active, trusted, non-revoked device owned by caller
--    - Anti-replay: strictly matches status = 'pending' AND expires_at > now()
--    - Archives public key into user_device_key_history and records sanitized audit event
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
  v_approver public.user_devices;
  v_sess public.device_link_sessions;
  v_norm_code text;
  v_req_key_id text;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  select * into v_approver
  from public.user_devices
  where id = p_approving_device_id
    and user_id = uid
    and revoked_at is null
    and link_status = 'active'
  limit 1;

  if v_approver.id is null then
    raise exception 'FORBIDDEN: Only an active trusted device on your account can approve new devices.';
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

  if v_sess.requesting_pub_jwk is not null
     and (v_sess.requesting_pub_jwk->>'x') is not null
     and (v_sess.requesting_pub_jwk->>'y') is not null then
    v_req_key_id := left(
      encode(
        pg_catalog.sha256(
          convert_to((v_sess.requesting_pub_jwk->>'x') || '.' || (v_sess.requesting_pub_jwk->>'y'), 'utf8')
        ),
        'hex'
      ),
      24
    );
  end if;

  if v_sess.requesting_device_id is not null then
    update public.user_devices
       set link_status = 'active',
           is_trusted = true,
           approved_by_device_id = v_approver.id,
           approved_at = now(),
           revoked_at = null,
           e2ee_identity_pub_jwk = v_sess.requesting_pub_jwk,
           e2ee_key_fingerprint = v_sess.requesting_key_fingerprint,
           key_id = coalesce(v_req_key_id, public.user_devices.key_id),
           last_active_at = now()
     where id = v_sess.requesting_device_id
       and user_id = uid;

    if v_req_key_id is not null then
      insert into public.user_device_key_history (
        user_id, device_id, device_fingerprint, key_version, key_id,
        public_jwk, key_fingerprint, status
      )
      values (
        uid, v_sess.requesting_device_id, v_sess.requesting_device_fingerprint, 1, v_req_key_id,
        v_sess.requesting_pub_jwk, v_sess.requesting_key_fingerprint, 'active'
      )
      on conflict (user_id, key_id) do update
      set device_id = excluded.device_id, status = 'active';
    end if;
  end if;

  update public.device_link_sessions
     set status = 'approved',
         approving_device_id = v_approver.id,
         encrypted_key_sync_bundle = coalesce(p_encrypted_key_sync_bundle, encrypted_key_sync_bundle),
         updated_at = now()
   where id = v_sess.id
   returning * into v_sess;

  insert into public.security_audit_events (user_id, event_type, summary, device_label, metadata)
  values (
    uid,
    'device_linked_approved',
    'Linked device approved by trusted device' ||
      case when p_encrypted_key_sync_bundle is not null then ' with ECDH encrypted history key sync.' else '.' end,
    v_sess.requesting_device_name,
    jsonb_build_object(
      'approved_device_id', v_sess.requesting_device_id,
      'approving_device_id', v_approver.id,
      'has_history_sync', p_encrypted_key_sync_bundle is not null
    )
  );

  return v_sess;
end;
$$;

-- 7. Authorize device after cryptographically verified client-side Recovery Backup restore
--    Server verifies the restored key fingerprint matches the user's stored user_key_backups.key_fingerprints
create or replace function public.authorize_device_via_recovery_backup(
  p_device_id uuid,
  p_restored_pub_jwk jsonb,
  p_restored_key_fingerprint text,
  p_make_primary boolean default false
)
returns public.user_devices
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_backup public.user_key_backups;
  v_dev public.user_devices;
  v_key_id text;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  select * into v_backup
  from public.user_key_backups
  where user_id = uid
  limit 1;

  if v_backup.id is null then
    raise exception 'No encrypted key recovery backup found for this account.';
  end if;

  if p_restored_key_fingerprint is null
     or not (btrim(p_restored_key_fingerprint) = any(v_backup.key_fingerprints)) then
    raise exception 'FORBIDDEN: Restored key fingerprint does not match your encrypted key backup.';
  end if;

  select * into v_dev
  from public.user_devices
  where id = p_device_id and user_id = uid
  limit 1;

  if v_dev.id is null then
    raise exception 'Device not found.';
  end if;

  if p_restored_pub_jwk is not null
     and (p_restored_pub_jwk->>'x') is not null
     and (p_restored_pub_jwk->>'y') is not null then
    v_key_id := left(
      encode(
        pg_catalog.sha256(
          convert_to((p_restored_pub_jwk->>'x') || '.' || (p_restored_pub_jwk->>'y'), 'utf8')
        ),
        'hex'
      ),
      24
    );
  end if;

  if p_make_primary then
    update public.user_devices
       set is_primary = false
     where user_id = uid and id <> p_device_id and is_primary = true;
  end if;

  update public.user_devices
     set link_status = 'active',
         is_trusted = true,
         revoked_at = null,
         is_primary = case when p_make_primary then true else public.user_devices.is_primary end,
         device_type = case when p_make_primary then 'primary' else public.user_devices.device_type end,
         e2ee_identity_pub_jwk = coalesce(p_restored_pub_jwk, public.user_devices.e2ee_identity_pub_jwk),
         e2ee_key_fingerprint = btrim(p_restored_key_fingerprint),
         key_id = coalesce(v_key_id, public.user_devices.key_id),
         approved_at = now(),
         last_active_at = now()
   where id = p_device_id and user_id = uid
   returning * into v_dev;

  if p_restored_pub_jwk is not null and v_key_id is not null then
    insert into public.user_device_key_history (
      user_id, device_id, device_fingerprint, key_version, key_id,
      public_jwk, key_fingerprint, status
    )
    values (
      uid, v_dev.id, v_dev.device_fingerprint, coalesce(v_dev.key_version, 1), v_key_id,
      p_restored_pub_jwk, btrim(p_restored_key_fingerprint), 'active'
    )
    on conflict (user_id, key_id) do update
    set device_id = excluded.device_id, status = 'active';
  end if;

  insert into public.security_audit_events (user_id, event_type, summary, device_label, metadata)
  values (
    uid,
    'device_key_backup_restored',
    'Previous encryption keys restored from client-encrypted recovery backup.',
    v_dev.device_name,
    jsonb_build_object('device_id', v_dev.id, 'key_id', v_key_id, 'promoted_primary', p_make_primary)
  );

  return v_dev;
end;
$$;

-- 8. Hardened revoke_linked_device:
--    - Revokes device, sessions, FCM token, key history status
--    - Scrubs encrypted_key_sync_bundle on any link sessions targeting this device so revoked devices cannot pull keys!
--    - Writes sanitized audit event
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

  insert into public.security_audit_events (user_id, event_type, summary, device_label, metadata)
  values (
    uid,
    'device_revoked',
    'Linked device revoked; future E2EE messages, key bundles, and push alerts exclude this device.',
    v_target.device_name,
    jsonb_build_object('revoked_device_id', p_target_device_id, 'platform', v_target.platform)
  );

  return jsonb_build_object('ok', true, 'revoked_device_id', p_target_device_id);
end;
$$;

-- 9. Explicit least-privilege execute grants (NEVER expose to public or anon!)
revoke all on function public.get_conversation_key_directory(uuid) from public, anon;
grant execute on function public.get_conversation_key_directory(uuid) to authenticated;

revoke all on function public.register_current_device(text, text, text, jsonb, text) from public, anon;
grant execute on function public.register_current_device(text, text, text, jsonb, text) to authenticated;

revoke all on function public.approve_device_link_session(uuid, uuid, text, text, jsonb) from public, anon;
grant execute on function public.approve_device_link_session(uuid, uuid, text, text, jsonb) to authenticated;

revoke all on function public.authorize_device_via_recovery_backup(uuid, jsonb, text, boolean) from public, anon;
grant execute on function public.authorize_device_via_recovery_backup(uuid, jsonb, text, boolean) to authenticated;

revoke all on function public.revoke_linked_device(uuid) from public, anon;
grant execute on function public.revoke_linked_device(uuid) to authenticated;

-- 10. Enable Supabase Realtime on user_devices and device_link_sessions (idempotent)
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'user_devices'
  ) then
    alter publication supabase_realtime add table public.user_devices;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'device_link_sessions'
  ) then
    alter publication supabase_realtime add table public.device_link_sessions;
  end if;
end $$;
