-- Migration: 20270101121556_fix_phone_otp_rpc_builtins.sql
-- Purpose: Replace schema-qualified pg_catalog.greatest/pg_catalog.least with built-in SQL
--          GREATEST/LEAST expressions (Postgres built-in syntax, not pg_catalog functions)
--          while preserving strict search_path = '' and service_role-only EXECUTE grants.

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
  v_cooldown integer := greatest(10, least(600, coalesce(p_cooldown_sec, 60)));
  v_max_phone integer := greatest(1, least(20, coalesce(p_max_per_phone_hour, 5)));
  v_max_ip integer := greatest(1, least(100, coalesce(p_max_per_ip_hour, 15)));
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
    v_retry_after := greatest(1, v_cooldown - v_elapsed);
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
  v_max_attempts integer := greatest(1, least(10, coalesce(p_max_attempts, 5)));
  v_expiry_sec integer := greatest(60, least(900, coalesce(p_expiry_sec, 300)));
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

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('zunivo_phone_otp:' || v_phone));

  delete from private.phone_otp_challenges
  where phone_e164 = v_phone
    and created_at < pg_catalog.now() - interval '24 hours';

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

  v_remaining := greatest(0, v_max_attempts - v_attempts);

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'attempts', v_attempts,
    'max_attempts', v_max_attempts,
    'attempts_remaining', v_remaining,
    'invalidated', (v_invalidated_at is not null)
  );
end;
$$;

revoke all on function public.phone_otp_check_send_limits(text, text, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.phone_otp_check_send_limits(text, text, integer, integer, integer) to service_role;

revoke all on function public.phone_otp_create_challenge(text, text, text, text, uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.phone_otp_create_challenge(text, text, text, text, uuid, text, integer, integer) to service_role;

revoke all on function public.phone_otp_record_failed_attempt(uuid) from public, anon, authenticated;
grant execute on function public.phone_otp_record_failed_attempt(uuid) to service_role;
