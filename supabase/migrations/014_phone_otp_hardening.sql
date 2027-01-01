-- Migration 014: Hardened Phone SMS OTP Challenge Storage & Abuse Protection
-- NOTE: Apply via Supabase migration when deploying auth-phone-otp v4.

alter table private.phone_otp_challenges enable row level security;

-- Defense in depth: revoke all direct access from public/anon/authenticated roles (service_role only)
revoke all on table private.phone_otp_challenges from public, anon, authenticated;

alter table private.phone_otp_challenges
  add column if not exists purpose text not null default 'auth'
    check (purpose in ('auth', 'verify_phone', 'change_phone')),
  add column if not exists user_id uuid references auth.users(id) on delete cascade,
  add column if not exists ip_hash text,
  add column if not exists max_attempts integer not null default 5
    check (max_attempts between 1 and 10),
  add column if not exists invalidated_at timestamptz;

create index if not exists phone_otp_challenges_ip_idx
  on private.phone_otp_challenges (ip_hash, created_at desc)
  where ip_hash is not null;

create index if not exists phone_otp_challenges_active_idx
  on private.phone_otp_challenges (phone_e164, created_at desc)
  where consumed_at is null and invalidated_at is null;

-- Cleanup helper to remove expired/consumed OTP challenge records older than 24h
create or replace function private.cleanup_expired_phone_otps()
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  deleted_count integer;
begin
  delete from private.phone_otp_challenges
  where created_at < now() - interval '24 hours';
  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;
