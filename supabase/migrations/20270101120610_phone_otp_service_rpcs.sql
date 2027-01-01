-- Migration: 20270101120610_phone_otp_service_rpcs.sql
-- Purpose: Resolve Migration 014 service_role/private.phone_otp_challenges blocker cleanly via
--          hardened, service_role-only SECURITY DEFINER RPCs without exposing schema `private`
--          to PostgREST or weakening RLS / granting broad access to anon or authenticated.

-- 1. Re-affirm defense-in-depth lockdown on private.phone_otp_challenges
alter table private.phone_otp_challenges enable row level security;
revoke all on table private.phone_otp_challenges from public, anon, authenticated;

-- Restrict cleanup helper strictly to service_role
revoke all on function private.cleanup_expired_phone_otps() from public, anon, authenticated;
grant execute on function private.cleanup_expired_phone_otps() to service_role;

-- 2. Internal role assertion helper (defense-in-depth even beyond GRANT/REVOKE)
create or replace function private.assert_phone_otp_service_role()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_jwt_role text;
begin
  v_jwt_role := coalesce(
    nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
    nullif((nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'), ''),
    ''
  );

  if v_jwt_role <> 'service_role' and session_user not in ('postgres', 'supabase_admin') then
    raise exception 'FORBIDDEN_ROLE: service_role required'
      using errcode = '42501';
  end if;
end;
$$;

revoke all on function private.assert_phone_otp_service_role() from public, anon, authenticated;

-- 3. Internal E.164 + Pakistan (+92) mobile validation helper
create or replace function private.assert_valid_otp_phone_e164(p_phone_e164 text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_phone text := pg_catalog.btrim(coalesce(p_phone_e164, ''));
begin
  if v_phone !~ '^\+[1-9][0-9]{6,14}$' then
    raise exception 'INVALID_PHONE: must be valid E.164'
      using errcode = '22023';
  end if;
  -- Pakistan mobile numbers must be +923XXXXXXXXX (10 digits starting with 3 after +92)
  if pg_catalog.left(v_phone, 3) = '+92' and v_phone !~ '^\+923[0-9]{9}$' then
    raise exception 'INVALID_PHONE: Pakistan mobile numbers must match +923XXXXXXXXX'
      using errcode = '22023';
  end if;
  return v_phone;
end;
$$;

revoke all on function private.assert_valid_otp_phone_e164(text) from public, anon, authenticated;

-- 4. RPC: Check per-phone resend cooldown + per-phone & per-IP hourly abuse caps
create or replace function public.phone_otp_check_send_limits(
  p_phone_e164 text,
  p_ip_hash text,
  p_cooldown_sec integer default 60,
  p_max_per_phone_hour integer default 5,
  p_max_per_ip_hour integer default 15
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text;
  v_ip_hash text := pg_catalog.btrim(coalesce(p_ip_hash, ''));
  v_cooldown integer := pg_catalog.greatest(10, pg_catalog.least(600, coalesce(p_cooldown_sec, 60)));
  v_max_phone integer := pg_catalog.greatest(1, pg_catalog.least(20, coalesce(p_max_per_phone_hour, 5)));
  v_max_ip integer := pg_catalog.greatest(1, pg_catalog.least(100, coalesce(p_max_per_ip_hour, 15)));
  v_recent_created_at timestamptz;
  v_elapsed integer;
  v_retry_after integer;
  v_phone_hour_count integer;
  v_ip_hour_count integer;
begin
  perform private.assert_phone_otp_service_role();
  v_phone := private.assert_valid_otp_phone_e164(p_phone_e164);

  if pg_catalog.char_length(v_ip_hash) < 16 or pg_catalog.char_length(v_ip_hash) > 128 then
    raise exception 'INVALID_IP_HASH' using errcode = '22023';
  end if;

  select c.created_at
    into v_recent_created_at
  from private.phone_otp_challenges c
  where c.phone_e164 = v_phone
    and c.created_at > pg_catalog.now() - pg_catalog.make_interval(secs => v_cooldown)
  order by c.created_at desc
  limit 1;

  if v_recent_created_at is not null then
    v_elapsed := pg_catalog.floor(extract(epoch from (pg_catalog.now() - v_recent_created_at)))::integer;
    v_retry_after := pg_catalog.greatest(1, v_cooldown - v_elapsed);
    return pg_catalog.jsonb_build_object(
      'allowed', false,
      'error', 'COOLDOWN_ACTIVE',
      'retry_after_sec', v_retry_after
    );
  end if;

  select count(*)::integer
    into v_phone_hour_count
  from private.phone_otp_challenges c
  where c.phone_e164 = v_phone
    and c.created_at > pg_catalog.now() - interval '1 hour';

  select count(*)::integer
    into v_ip_hour_count
  from private.phone_otp_challenges c
  where c.ip_hash = v_ip_hash
    and c.created_at > pg_catalog.now() - interval '1 hour';

  if v_phone_hour_count >= v_max_phone or v_ip_hour_count >= v_max_ip then
    return pg_catalog.jsonb_build_object(
      'allowed', false,
      'error', 'RATE_LIMITED',
      'retry_after_sec', 300,
      'phone_hour_count', v_phone_hour_count,
      'ip_hour_count', v_ip_hour_count
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'allowed', true,
    'retry_after_sec', 0,
    'phone_hour_count', v_phone_hour_count,
    'ip_hour_count', v_ip_hour_count
  );
end;
$$;

-- 5. RPC: Atomically invalidate prior unconsumed challenges and store new hashed OTP challenge
create or replace function public.phone_otp_create_challenge(
  p_phone_e164 text,
  p_code_hash text,
  p_provider text,
  p_purpose text default 'auth',
  p_user_id uuid default null,
  p_ip_hash text default null,
  p_max_attempts integer default 5,
  p_expiry_sec integer default 300
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text;
  v_code_hash text := pg_catalog.btrim(coalesce(p_code_hash, ''));
  v_provider text := pg_catalog.btrim(coalesce(p_provider, ''));
  v_purpose text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_purpose, 'auth')));
  v_ip_hash text := nullif(pg_catalog.btrim(coalesce(p_ip_hash, '')), '');
  v_max_attempts integer := pg_catalog.greatest(1, pg_catalog.least(10, coalesce(p_max_attempts, 5)));
  v_expiry_sec integer := pg_catalog.greatest(60, pg_catalog.least(900, coalesce(p_expiry_sec, 300)));
  v_id uuid;
  v_expires_at timestamptz := pg_catalog.now() + pg_catalog.make_interval(secs => v_expiry_sec);
begin
  perform private.assert_phone_otp_service_role();
  v_phone := private.assert_valid_otp_phone_e164(p_phone_e164);

  if pg_catalog.char_length(v_code_hash) < 16 or pg_catalog.char_length(v_code_hash) > 256 then
    raise exception 'INVALID_CODE_HASH' using errcode = '22023';
  end if;

  if pg_catalog.char_length(v_provider) < 2 or pg_catalog.char_length(v_provider) > 64 then
    raise exception 'INVALID_PROVIDER' using errcode = '22023';
  end if;

  if v_purpose not in ('auth', 'verify_phone', 'change_phone') then
    raise exception 'INVALID_PURPOSE' using errcode = '22023';
  end if;

  if v_purpose in ('verify_phone', 'change_phone') and p_user_id is null then
    raise exception 'USER_ID_REQUIRED_FOR_PURPOSE' using errcode = '22023';
  end if;

  -- Serialize concurrent writes per phone number
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('zunivo_phone_otp:' || v_phone));

  -- Opportunistic cleanup of stale >24h rows for this phone
  delete from private.phone_otp_challenges
  where phone_e164 = v_phone
    and created_at < pg_catalog.now() - interval '24 hours';

  -- Invalidate any prior active unconsumed OTPs for this phone (anti-replay)
  update private.phone_otp_challenges
     set invalidated_at = pg_catalog.now()
   where phone_e164 = v_phone
     and consumed_at is null
     and invalidated_at is null;

  insert into private.phone_otp_challenges (
    phone_e164,
    code_hash,
    provider,
    purpose,
    user_id,
    ip_hash,
    max_attempts,
    expires_at
  )
  values (
    v_phone,
    v_code_hash,
    v_provider,
    v_purpose,
    p_user_id,
    v_ip_hash,
    v_max_attempts,
    v_expires_at
  )
  returning id into v_id;

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'id', v_id,
    'expires_at', v_expires_at
  );
end;
$$;

-- 6. RPC: Retrieve active unexpired OTP challenge with strict user_id binding & attempt enforcement
create or replace function public.phone_otp_get_active_challenge(
  p_phone_e164 text,
  p_user_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text;
  v_row private.phone_otp_challenges%rowtype;
begin
  perform private.assert_phone_otp_service_role();
  v_phone := private.assert_valid_otp_phone_e164(p_phone_e164);

  select *
    into v_row
  from private.phone_otp_challenges c
  where c.phone_e164 = v_phone
    and c.consumed_at is null
    and c.invalidated_at is null
    and c.expires_at > pg_catalog.now()
  order by c.created_at desc
  limit 1;

  if not found then
    return pg_catalog.jsonb_build_object(
      'found', false,
      'error', 'OTP_EXPIRED_OR_NOT_FOUND'
    );
  end if;

  -- Enforce strict account binding when challenge was created for an authenticated user
  if v_row.user_id is not null and (p_user_id is null or v_row.user_id <> p_user_id) then
    return pg_catalog.jsonb_build_object(
      'found', false,
      'error', 'CHALLENGE_MISMATCH'
    );
  end if;

  if v_row.attempts >= v_row.max_attempts then
    update private.phone_otp_challenges
       set invalidated_at = pg_catalog.now()
     where id = v_row.id
       and invalidated_at is null;
    return pg_catalog.jsonb_build_object(
      'found', false,
      'error', 'OTP_MAX_ATTEMPTS',
      'attempts_remaining', 0
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'found', true,
    'id', v_row.id,
    'code_hash', v_row.code_hash,
    'attempts', v_row.attempts,
    'max_attempts', v_row.max_attempts,
    'purpose', v_row.purpose,
    'user_id', v_row.user_id,
    'provider', v_row.provider,
    'expires_at', v_row.expires_at
  );
end;
$$;

-- 7. RPC: Atomically increment failed verification attempt & invalidate at max_attempts
create or replace function public.phone_otp_record_failed_attempt(
  p_challenge_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempts integer;
  v_max_attempts integer;
  v_invalidated_at timestamptz;
  v_remaining integer;
begin
  perform private.assert_phone_otp_service_role();

  if p_challenge_id is null then
    raise exception 'INVALID_CHALLENGE_ID' using errcode = '22023';
  end if;

  update private.phone_otp_challenges
     set attempts = attempts + 1,
         invalidated_at = case
           when attempts + 1 >= max_attempts then pg_catalog.now()
           else invalidated_at
         end
   where id = p_challenge_id
     and consumed_at is null
     and invalidated_at is null
  returning attempts, max_attempts, invalidated_at
       into v_attempts, v_max_attempts, v_invalidated_at;

  if not found then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'attempts_remaining', 0,
      'invalidated', true
    );
  end if;

  v_remaining := pg_catalog.greatest(0, v_max_attempts - v_attempts);

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'attempts', v_attempts,
    'max_attempts', v_max_attempts,
    'attempts_remaining', v_remaining,
    'invalidated', (v_invalidated_at is not null)
  );
end;
$$;

-- 8. RPC: Atomic one-time consumption of verified OTP challenge (prevents concurrent replay races)
create or replace function public.phone_otp_consume_challenge(
  p_challenge_id uuid,
  p_phone_e164 text,
  p_user_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text;
  v_id uuid;
  v_purpose text;
  v_provider text;
begin
  perform private.assert_phone_otp_service_role();
  v_phone := private.assert_valid_otp_phone_e164(p_phone_e164);

  if p_challenge_id is null then
    raise exception 'INVALID_CHALLENGE_ID' using errcode = '22023';
  end if;

  update private.phone_otp_challenges
     set consumed_at = pg_catalog.now()
   where id = p_challenge_id
     and phone_e164 = v_phone
     and consumed_at is null
     and invalidated_at is null
     and expires_at > pg_catalog.now()
     and attempts < max_attempts
     and (user_id is null or user_id = p_user_id)
  returning id, purpose, provider
       into v_id, v_purpose, v_provider;

  if not found then
    return pg_catalog.jsonb_build_object(
      'consumed', false,
      'error', 'OTP_ALREADY_USED'
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'consumed', true,
    'id', v_id,
    'purpose', v_purpose,
    'provider', v_provider
  );
end;
$$;

-- 9. RPC: Consume active challenges by phone (for optional Twilio Verify branch)
create or replace function public.phone_otp_consume_by_phone(
  p_phone_e164 text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text;
  v_count integer;
begin
  perform private.assert_phone_otp_service_role();
  v_phone := private.assert_valid_otp_phone_e164(p_phone_e164);

  update private.phone_otp_challenges
     set consumed_at = pg_catalog.now()
   where phone_e164 = v_phone
     and consumed_at is null
     and invalidated_at is null;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- 10. Lock down EXECUTE strictly to service_role ONLY (revoke PUBLIC, anon, authenticated)
revoke all on function public.phone_otp_check_send_limits(text, text, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.phone_otp_check_send_limits(text, text, integer, integer, integer) to service_role;

revoke all on function public.phone_otp_create_challenge(text, text, text, text, uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.phone_otp_create_challenge(text, text, text, text, uuid, text, integer, integer) to service_role;

revoke all on function public.phone_otp_get_active_challenge(text, uuid) from public, anon, authenticated;
grant execute on function public.phone_otp_get_active_challenge(text, uuid) to service_role;

revoke all on function public.phone_otp_record_failed_attempt(uuid) from public, anon, authenticated;
grant execute on function public.phone_otp_record_failed_attempt(uuid) to service_role;

revoke all on function public.phone_otp_consume_challenge(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.phone_otp_consume_challenge(uuid, text, uuid) to service_role;

revoke all on function public.phone_otp_consume_by_phone(text) from public, anon, authenticated;
grant execute on function public.phone_otp_consume_by_phone(text) to service_role;
