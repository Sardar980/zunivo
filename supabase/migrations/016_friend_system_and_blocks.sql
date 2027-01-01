-- Migration 016: Canonical Friendships, Friend Requests State Machine,
-- Block Cleanup, Safe People Search, and Hardened Real-Time Notifications

-- 1. Canonical normalized friendships table (prevents duplicate friendships structurally)
create table if not exists public.friendships (
  id uuid primary key default gen_random_uuid(),
  user_low_id uuid not null references public.profiles(id) on delete cascade,
  user_high_id uuid not null references public.profiles(id) on delete cascade,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  check (user_low_id < user_high_id),
  unique (user_low_id, user_high_id)
);

create index if not exists friendships_low_idx on public.friendships (user_low_id, created_at desc);
create index if not exists friendships_high_idx on public.friendships (user_high_id, created_at desc);

alter table public.friendships enable row level security;

drop policy if exists friendships_select_involved on public.friendships;
create policy friendships_select_involved on public.friendships
  for select
  using (
    user_low_id = (select auth.uid())
    or user_high_id = (select auth.uid())
    or (select private.is_admin())
  );

-- Direct client writes disabled: all friendship changes go through transactional server RPCs
revoke insert, update, delete on table public.friendships from anon, authenticated;

create or replace function private.are_friends(user_a uuid, user_b uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (
    select 1 from public.friendships
    where user_low_id = least(user_a, user_b)
      and user_high_id = greatest(user_a, user_b)
  );
$$;

grant execute on function private.are_friends(uuid, uuid) to authenticated;

-- 2. Harden friend_requests: add cancelled/withdrawn statuses, pair-unique pending index & lock direct writes
alter table public.friend_requests drop constraint if exists friend_requests_status_check;
alter table public.friend_requests
  add constraint friend_requests_status_check
  check (status in ('pending', 'accepted', 'declined', 'cancelled', 'withdrawn'));

-- Replace directional unique constraint with pair-normalized unique index on active pending requests
-- (allows re-requesting after cancel/decline cooldown while strictly preventing A->B + B->A reverse duplicates!)
alter table public.friend_requests drop constraint if exists friend_requests_sender_id_recipient_id_key;

create unique index if not exists friend_requests_active_pair_uidx
  on public.friend_requests (least(sender_id, recipient_id), greatest(sender_id, recipient_id))
  where status = 'pending';

create index if not exists friend_requests_sender_status_idx
  on public.friend_requests (sender_id, status, created_at desc);

create index if not exists friend_requests_recipient_status_idx
  on public.friend_requests (recipient_id, status, created_at desc);

drop policy if exists friend_requests_insert_sender on public.friend_requests;
drop policy if exists friend_requests_update_recipient on public.friend_requests;
drop policy if exists friend_requests_delete_involved on public.friend_requests;
-- Keep friend_requests_select_involved intact; enforce RPC-only writes for strict state machine & anti-abuse
revoke insert, update, delete on table public.friend_requests from anon, authenticated;

-- 3. Lock down notifications against spoofing (clients cannot forge notifications to other users)
drop policy if exists notifications_insert_auth on public.notifications;
revoke insert on table public.notifications from anon, authenticated;

drop policy if exists notifications_delete_own on public.notifications;
create policy notifications_delete_own on public.notifications
  for delete
  using (recipient_id = (select auth.uid()));

-- 4. Lock down user_blocks direct mutations so block/unblock always runs cascade cleanup atomically
drop policy if exists user_blocks_insert_own on public.user_blocks;
drop policy if exists user_blocks_delete_own on public.user_blocks;
revoke insert, update, delete on table public.user_blocks from anon, authenticated;

-- 5. Add friend_requests and friendships to Realtime publication idempotently
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'friend_requests'
  ) then
    alter publication supabase_realtime add table public.friend_requests;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'friendships'
  ) then
    alter publication supabase_realtime add table public.friendships;
  end if;
end $$;

-- 6. Safe Public Profile Lookup by @username or exact ZNV-... ZUNIVO ID (Zero PII!)
create or replace function public.get_public_profile_by_identifier(p_identifier text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  viewer uuid := (select auth.uid());
  raw_id text := trim(coalesce(p_identifier, ''));
  clean_handle text := lower(regexp_replace(raw_id, '^@+', ''));
  clean_uid text := upper(raw_id);
  prof public.public_profiles;
  rel_status text := 'none';
  req_id uuid := null;
  is_following boolean := false;
  friends_count integer := 0;
  followers_count integer := 0;
begin
  if raw_id = '' then
    return null;
  end if;

  if clean_uid ~ '^ZNV-[A-Z0-9]{6,16}$' then
    select * into prof from public.public_profiles where zunivo_uid = clean_uid and is_suspended = false limit 1;
  else
    select * into prof from public.public_profiles where lower(username) = clean_handle and is_suspended = false limit 1;
  end if;

  if prof.id is null then
    return null;
  end if;

  -- Never expose blocked profiles in either direction
  if viewer is not null and viewer <> prof.id and (select private.is_blocked(prof.id)) then
    return null;
  end if;

  if viewer is not null then
    if viewer = prof.id then
      rel_status := 'self';
    elsif (select private.are_friends(viewer, prof.id)) then
      rel_status := 'friends';
    else
      select id into req_id from public.friend_requests
      where sender_id = viewer and recipient_id = prof.id and status = 'pending' limit 1;
      if req_id is not null then
        rel_status := 'outgoing_pending';
      else
        select id into req_id from public.friend_requests
        where sender_id = prof.id and recipient_id = viewer and status = 'pending' limit 1;
        if req_id is not null then
          rel_status := 'incoming_pending';
        end if;
      end if;
    end if;

    select exists (
      select 1 from public.follows
      where follower_id = viewer and following_id = prof.id and status = 'accepted'
    ) into is_following;
  end if;

  select count(*) into friends_count from public.friendships
  where user_low_id = prof.id or user_high_id = prof.id;

  select count(*) into followers_count from public.follows
  where following_id = prof.id and status = 'accepted';

  return jsonb_build_object(
    'id', prof.id,
    'zunivo_uid', prof.zunivo_uid,
    'username', prof.username,
    'display_name', prof.display_name,
    'bio', prof.bio,
    'avatar_url', prof.avatar_url,
    'cover_url', prof.cover_url,
    'is_verified', prof.is_verified,
    'is_private', prof.is_private,
    'is_online', prof.is_online,
    'last_seen_at', prof.last_seen_at,
    'created_at', prof.created_at,
    'relationship_status', rel_status,
    'request_id', req_id,
    'is_following', is_following,
    'friends_count', friends_count,
    'followers_count', followers_count
  );
end;
$$;

revoke all on function public.get_public_profile_by_identifier(text) from public;
grant execute on function public.get_public_profile_by_identifier(text) to anon, authenticated;

-- 7. Safe People Search RPC (exact @username, partial username, exact ZNV-... ID; excludes blocked users; zero PII)
create or replace function public.search_users_directory(p_query text, p_limit integer default 15)
returns table (
  id uuid,
  zunivo_uid text,
  username text,
  display_name text,
  avatar_url text,
  bio text,
  is_verified boolean,
  is_private boolean,
  is_online boolean,
  relationship_status text,
  request_id uuid
)
language plpgsql
security definer
set search_path to ''
as $$
declare
  viewer uuid := (select auth.uid());
  raw_q text := trim(coalesce(p_query, ''));
  clean_handle text := lower(regexp_replace(raw_q, '^@+', ''));
  clean_uid text := upper(raw_q);
  safe_like text;
  lim integer := least(greatest(coalesce(p_limit, 15), 1), 15);
begin
  if viewer is null then
    raise exception 'Authentication required';
  end if;

  if char_length(clean_handle) < 2 and clean_uid !~ '^ZNV-[A-Z0-9]{6,16}$' then
    return;
  end if;

  -- Escape LIKE wildcards to prevent wildcard scraping (% or _)
  safe_like := replace(replace(replace(clean_handle, '\', '\\'), '%', '\%'), '_', '\_');

  return query
  select
    pp.id,
    pp.zunivo_uid,
    pp.username,
    pp.display_name,
    pp.avatar_url,
    pp.bio,
    pp.is_verified,
    pp.is_private,
    pp.is_online,
    case
      when exists (
        select 1 from public.friendships f
        where f.user_low_id = least(viewer, pp.id) and f.user_high_id = greatest(viewer, pp.id)
      ) then 'friends'
      when exists (
        select 1 from public.friend_requests fr
        where fr.sender_id = viewer and fr.recipient_id = pp.id and fr.status = 'pending'
      ) then 'outgoing_pending'
      when exists (
        select 1 from public.friend_requests fr
        where fr.sender_id = pp.id and fr.recipient_id = viewer and fr.status = 'pending'
      ) then 'incoming_pending'
      else 'none'
    end as relationship_status,
    coalesce(
      (select fr.id from public.friend_requests fr
       where ((fr.sender_id = viewer and fr.recipient_id = pp.id) or (fr.sender_id = pp.id and fr.recipient_id = viewer))
         and fr.status = 'pending'
       limit 1),
      null
    ) as request_id
  from public.public_profiles pp
  where pp.id <> viewer
    and pp.is_suspended = false
    and not exists (
      select 1 from public.user_blocks b
      where (b.blocker_id = viewer and b.blocked_id = pp.id)
         or (b.blocker_id = pp.id and b.blocked_id = viewer)
    )
    and (
      pp.zunivo_uid = clean_uid
      or lower(pp.username) = clean_handle
      or (
        -- Partial username/display match only on non-private profiles or existing friends
        (pp.is_private = false or exists (
          select 1 from public.friendships f
          where f.user_low_id = least(viewer, pp.id) and f.user_high_id = greatest(viewer, pp.id)
        ))
        and (
          lower(pp.username) like safe_like || '%' escape '\'
          or lower(pp.username) like '%' || safe_like || '%' escape '\'
          or lower(pp.display_name) like '%' || safe_like || '%' escape '\'
        )
      )
    )
  order by
    case
      when pp.zunivo_uid = clean_uid then 0
      when lower(pp.username) = clean_handle then 1
      when lower(pp.username) like safe_like || '%' escape '\' then 2
      else 3
    end,
    pp.username asc
  limit lim;
end;
$$;

revoke all on function public.search_users_directory(text, integer) from public;
grant execute on function public.search_users_directory(text, integer) to authenticated;

-- 8. Transactional Friend Request & Block RPCs
create or replace function public.send_friend_request(p_target_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  uid uuid := (select auth.uid());
  sender_prof public.public_profiles;
  target_prof public.public_profiles;
  existing_rev uuid;
  existing_out uuid;
  recent_decline timestamptz;
  sent_24h integer;
  active_out integer;
  new_req_id uuid;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;
  if p_target_id is null or p_target_id = uid then
    raise exception 'You cannot send a friend request to yourself.';
  end if;

  select * into target_prof from public.public_profiles where id = p_target_id and is_suspended = false;
  if target_prof.id is null then
    raise exception 'User not found or unavailable.';
  end if;

  if (select private.is_blocked(p_target_id)) then
    raise exception 'Unable to send friend request to this user.';
  end if;

  if (select private.are_friends(uid, p_target_id)) then
    raise exception 'You are already friends with @%.', target_prof.username;
  end if;

  -- Prevent reverse duplicate request (target already sent a pending request to caller)
  select id into existing_rev from public.friend_requests
  where sender_id = p_target_id and recipient_id = uid and status = 'pending' limit 1;
  if existing_rev is not null then
    raise exception 'INCOMING_REQUEST_EXISTS: @% already sent you a friend request. Accept it in Incoming Requests.', target_prof.username;
  end if;

  -- Prevent duplicate outgoing pending request
  select id into existing_out from public.friend_requests
  where sender_id = uid and recipient_id = p_target_id and status = 'pending' limit 1;
  if existing_out is not null then
    raise exception 'ALREADY_PENDING: Friend request to @% is already pending.', target_prof.username;
  end if;

  -- Post-rejection 24-hour cooldown (anti-harassment)
  select updated_at into recent_decline from public.friend_requests
  where sender_id = uid and recipient_id = p_target_id and status = 'declined'
    and updated_at > now() - interval '24 hours'
  order by updated_at desc limit 1;
  if recent_decline is not null then
    raise exception 'COOLDOWN_ACTIVE: Please wait 24 hours before sending another request to this user.';
  end if;

  -- Anti-spam rate limits (max 25 requests/24h, max 50 active pending outbound)
  select count(*) into sent_24h from public.friend_requests
  where sender_id = uid and created_at > now() - interval '24 hours';
  if sent_24h >= 25 then
    raise exception 'RATE_LIMITED: Daily friend request limit (25/24h) reached. Try again later.';
  end if;

  select count(*) into active_out from public.friend_requests
  where sender_id = uid and status = 'pending';
  if active_out >= 50 then
    raise exception 'RATE_LIMITED: You have too many pending sent requests (max 50). Cancel old requests first.';
  end if;

  insert into public.friend_requests (sender_id, recipient_id, status)
  values (uid, p_target_id, 'pending')
  returning id into new_req_id;

  select * into sender_prof from public.public_profiles where id = uid;

  insert into public.notifications (recipient_id, actor_id, category, title, body, deep_link)
  values (
    p_target_id,
    uid,
    'friend_request',
    'New Friend Request',
    coalesce(sender_prof.display_name, 'A ZUNIVO user') || ' (@' || coalesce(sender_prof.username, 'user') || ') sent you a friend request.',
    '/friends?tab=incoming&request=' || new_req_id::text
  );

  return jsonb_build_object('ok', true, 'request_id', new_req_id, 'status', 'pending');
end;
$$;

revoke all on function public.send_friend_request(uuid) from public;
grant execute on function public.send_friend_request(uuid) to authenticated;

create or replace function public.accept_friend_request(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  uid uuid := (select auth.uid());
  req public.friend_requests;
  accepter_prof public.public_profiles;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  select * into req from public.friend_requests where id = p_request_id for update;
  if req.id is null or req.recipient_id <> uid then
    raise exception 'Friend request not found.';
  end if;
  if req.status <> 'pending' then
    raise exception 'This friend request is no longer pending (current status: %).', req.status;
  end if;
  if (select private.is_blocked(req.sender_id)) then
    raise exception 'Cannot accept a request from a blocked user.';
  end if;

  update public.friend_requests
  set status = 'accepted', updated_at = now()
  where id = req.id;

  insert into public.friendships (user_low_id, user_high_id, created_by)
  values (least(req.sender_id, req.recipient_id), greatest(req.sender_id, req.recipient_id), uid)
  on conflict (user_low_id, user_high_id) do nothing;

  select * into accepter_prof from public.public_profiles where id = uid;

  insert into public.notifications (recipient_id, actor_id, category, title, body, deep_link)
  values (
    req.sender_id,
    uid,
    'friend_request',
    'Friend Request Accepted',
    coalesce(accepter_prof.display_name, 'A ZUNIVO user') || ' (@' || coalesce(accepter_prof.username, 'user') || ') accepted your friend request.',
    '/friends?tab=friends'
  );

  -- Mark incoming friend request notifications from this sender as read
  update public.notifications
  set is_read = true
  where recipient_id = uid and actor_id = req.sender_id and category = 'friend_request' and is_read = false;

  return jsonb_build_object('ok', true, 'request_id', req.id, 'friend_id', req.sender_id, 'status', 'accepted');
end;
$$;

revoke all on function public.accept_friend_request(uuid) from public;
grant execute on function public.accept_friend_request(uuid) to authenticated;

create or replace function public.reject_friend_request(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  uid uuid := (select auth.uid());
  req public.friend_requests;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  select * into req from public.friend_requests where id = p_request_id for update;
  if req.id is null or req.recipient_id <> uid then
    raise exception 'Friend request not found.';
  end if;
  if req.status <> 'pending' then
    raise exception 'This friend request is no longer pending.';
  end if;

  update public.friend_requests
  set status = 'declined', updated_at = now()
  where id = req.id;

  update public.notifications
  set is_read = true
  where recipient_id = uid and actor_id = req.sender_id and category = 'friend_request' and is_read = false;

  return jsonb_build_object('ok', true, 'request_id', req.id, 'status', 'declined');
end;
$$;

revoke all on function public.reject_friend_request(uuid) from public;
grant execute on function public.reject_friend_request(uuid) to authenticated;

create or replace function public.cancel_friend_request(p_request_id uuid, p_mode text default 'cancelled')
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  uid uuid := (select auth.uid());
  req public.friend_requests;
  next_status text := case when lower(coalesce(p_mode, '')) = 'withdrawn' then 'withdrawn' else 'cancelled' end;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  select * into req from public.friend_requests where id = p_request_id for update;
  if req.id is null or req.sender_id <> uid then
    raise exception 'Sent friend request not found.';
  end if;
  if req.status <> 'pending' then
    raise exception 'Only pending sent requests can be cancelled or withdrawn.';
  end if;

  update public.friend_requests
  set status = next_status, updated_at = now()
  where id = req.id;

  return jsonb_build_object('ok', true, 'request_id', req.id, 'status', next_status);
end;
$$;

revoke all on function public.cancel_friend_request(uuid, text) from public;
grant execute on function public.cancel_friend_request(uuid, text) to authenticated;

create or replace function public.unfriend_user(p_target_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  uid uuid := (select auth.uid());
  deleted_count integer;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;
  if p_target_id is null or p_target_id = uid then
    raise exception 'Invalid target user.';
  end if;

  delete from public.friendships
  where user_low_id = least(uid, p_target_id)
    and user_high_id = greatest(uid, p_target_id);
  get diagnostics deleted_count = row_count;

  update public.friend_requests
  set status = 'withdrawn', updated_at = now()
  where status = 'accepted'
    and ((sender_id = uid and recipient_id = p_target_id) or (sender_id = p_target_id and recipient_id = uid));

  return jsonb_build_object('ok', true, 'removed', deleted_count > 0);
end;
$$;

revoke all on function public.unfriend_user(uuid) from public;
grant execute on function public.unfriend_user(uuid) to authenticated;

create or replace function public.block_user(p_target_id uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  uid uuid := (select auth.uid());
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;
  if p_target_id is null or p_target_id = uid then
    raise exception 'You cannot block yourself.';
  end if;

  insert into public.user_blocks (blocker_id, blocked_id, reason)
  values (uid, p_target_id, nullif(trim(coalesce(p_reason, '')), ''))
  on conflict (blocker_id, blocked_id) do update
    set reason = coalesce(excluded.reason, public.user_blocks.reason);

  -- Automatically cancel pending requests, remove friendship, and remove follows in both directions
  update public.friend_requests
  set status = 'cancelled', updated_at = now()
  where status = 'pending'
    and ((sender_id = uid and recipient_id = p_target_id) or (sender_id = p_target_id and recipient_id = uid));

  delete from public.friendships
  where user_low_id = least(uid, p_target_id)
    and user_high_id = greatest(uid, p_target_id);

  delete from public.follows
  where (follower_id = uid and following_id = p_target_id)
     or (follower_id = p_target_id and following_id = uid);

  return jsonb_build_object('ok', true, 'blocked_id', p_target_id);
end;
$$;

revoke all on function public.block_user(uuid, text) from public;
grant execute on function public.block_user(uuid, text) to authenticated;

create or replace function public.unblock_user(p_target_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  uid uuid := (select auth.uid());
  deleted_count integer;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  delete from public.user_blocks
  where blocker_id = uid and blocked_id = p_target_id;
  get diagnostics deleted_count = row_count;

  return jsonb_build_object('ok', true, 'unblocked', deleted_count > 0);
end;
$$;

revoke all on function public.unblock_user(uuid) from public;
grant execute on function public.unblock_user(uuid) to authenticated;

-- 9. Friends Hub Overview RPC (Friends, Incoming, Sent, Blocked, Recent Contacts — Zero PII!)
create or replace function public.get_friends_hub_data()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  uid uuid := (select auth.uid());
  friends_arr jsonb;
  incoming_arr jsonb;
  sent_arr jsonb;
  blocked_arr jsonb;
  recent_arr jsonb;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'friendship_id', f.id,
    'since', f.created_at,
    'profile', jsonb_build_object(
      'id', pp.id, 'zunivo_uid', pp.zunivo_uid, 'username', pp.username,
      'display_name', pp.display_name, 'avatar_url', pp.avatar_url,
      'bio', pp.bio, 'is_verified', pp.is_verified, 'is_online', pp.is_online,
      'last_seen_at', pp.last_seen_at
    )
  ) order by pp.is_online desc, pp.display_name asc), '[]'::jsonb)
  into friends_arr
  from public.friendships f
  join public.public_profiles pp
    on pp.id = case when f.user_low_id = uid then f.user_high_id else f.user_low_id end
  where (f.user_low_id = uid or f.user_high_id = uid)
    and pp.is_suspended = false;

  select coalesce(jsonb_agg(jsonb_build_object(
    'request_id', fr.id,
    'created_at', fr.created_at,
    'profile', jsonb_build_object(
      'id', pp.id, 'zunivo_uid', pp.zunivo_uid, 'username', pp.username,
      'display_name', pp.display_name, 'avatar_url', pp.avatar_url,
      'bio', pp.bio, 'is_verified', pp.is_verified, 'is_online', pp.is_online
    )
  ) order by fr.created_at desc), '[]'::jsonb)
  into incoming_arr
  from public.friend_requests fr
  join public.public_profiles pp on pp.id = fr.sender_id
  where fr.recipient_id = uid and fr.status = 'pending' and pp.is_suspended = false;

  select coalesce(jsonb_agg(jsonb_build_object(
    'request_id', fr.id,
    'created_at', fr.created_at,
    'profile', jsonb_build_object(
      'id', pp.id, 'zunivo_uid', pp.zunivo_uid, 'username', pp.username,
      'display_name', pp.display_name, 'avatar_url', pp.avatar_url,
      'bio', pp.bio, 'is_verified', pp.is_verified, 'is_online', pp.is_online
    )
  ) order by fr.created_at desc), '[]'::jsonb)
  into sent_arr
  from public.friend_requests fr
  join public.public_profiles pp on pp.id = fr.recipient_id
  where fr.sender_id = uid and fr.status = 'pending' and pp.is_suspended = false;

  select coalesce(jsonb_agg(jsonb_build_object(
    'block_id', ub.id,
    'blocked_at', ub.created_at,
    'reason', ub.reason,
    'profile', jsonb_build_object(
      'id', pp.id, 'zunivo_uid', pp.zunivo_uid, 'username', pp.username,
      'display_name', pp.display_name, 'avatar_url', pp.avatar_url
    )
  ) order by ub.created_at desc), '[]'::jsonb)
  into blocked_arr
  from public.user_blocks ub
  join public.public_profiles pp on pp.id = ub.blocked_id
  where ub.blocker_id = uid;

  with dm_contacts as (
    select
      other_cp.user_id as contact_id,
      max(c.last_message_at) as last_interacted_at,
      'chat'::text as source
    from public.conversation_participants my_cp
    join public.conversations c on c.id = my_cp.conversation_id and c.type = 'direct'
    join public.conversation_participants other_cp on other_cp.conversation_id = c.id and other_cp.user_id <> uid
    where my_cp.user_id = uid
    group by other_cp.user_id
  ),
  call_contacts as (
    select
      other_p.user_id as contact_id,
      max(cl.created_at) as last_interacted_at,
      'call'::text as source
    from public.call_participants my_p
    join public.calls cl on cl.id = my_p.call_id
    join public.call_participants other_p on other_p.call_id = cl.id and other_p.user_id <> uid
    where my_p.user_id = uid
    group by other_p.user_id
  ),
  merged as (
    select contact_id, max(last_interacted_at) as last_interacted_at, min(source) as source
    from (select * from dm_contacts union all select * from call_contacts) u
    group by contact_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'last_interacted_at', m.last_interacted_at,
    'source', m.source,
    'is_friend', (select private.are_friends(uid, pp.id)),
    'profile', jsonb_build_object(
      'id', pp.id, 'zunivo_uid', pp.zunivo_uid, 'username', pp.username,
      'display_name', pp.display_name, 'avatar_url', pp.avatar_url,
      'bio', pp.bio, 'is_verified', pp.is_verified, 'is_online', pp.is_online
    )
  ) order by m.last_interacted_at desc), '[]'::jsonb)
  into recent_arr
  from merged m
  join public.public_profiles pp on pp.id = m.contact_id
  where pp.is_suspended = false
    and not exists (
      select 1 from public.user_blocks b
      where (b.blocker_id = uid and b.blocked_id = pp.id)
         or (b.blocker_id = pp.id and b.blocked_id = uid)
    );

  return jsonb_build_object(
    'friends', friends_arr,
    'incoming', incoming_arr,
    'sent', sent_arr,
    'blocked', blocked_arr,
    'recent', recent_arr
  );
end;
$$;

revoke all on function public.get_friends_hub_data() from public;
grant execute on function public.get_friends_hub_data() to authenticated;
