-- ============================================================================
-- ZUNIVO Migration 027: v3.0.0 Ultimate Master Upgrade
-- - WhatsApp-style Status Privacy (My Contacts / Except / Only Share With) + Storage RLS
-- - Rich Message Types (contact, location, live_location, poll) + metadata
-- - Independent Meeting Rooms & Zoom-Style Host Controls
-- - Telegram-Style Broadcast Channels (public & private)
-- - Next-Gen Ecosystem: Digital Vault, Message Time Capsule, Live Collaboration,
--   ZUNIVO Spaces, Play Together Leaderboard, Bubble Style & Chat Dimming
-- Strictly additive: preserves all existing users, auth, messages, and migrations.
-- ============================================================================

-- 1. Rich Chat Message Types & Personalization Columns
alter table public.messages
  add column if not exists metadata jsonb not null default '{}'::jsonb;

alter table public.messages drop constraint if exists messages_message_type_check;
alter table public.messages
  add constraint messages_message_type_check
  check (message_type = any (array[
    'text'::text, 'voice'::text, 'image'::text, 'video'::text, 'document'::text,
    'system'::text, 'call_log'::text, 'contact'::text, 'location'::text,
    'live_location'::text, 'poll'::text
  ]));

alter table public.profiles
  add column if not exists bubble_style text not null default 'modern',
  add column if not exists chat_bg_dim numeric(3,2) not null default 0.35;

-- 2. WhatsApp-Style Status / Stories Privacy (Database + Storage Enforcement)
alter table public.stories
  add column if not exists allowed_viewer_ids uuid[] not null default '{}'::uuid[],
  add column if not exists excluded_viewer_ids uuid[] not null default '{}'::uuid[],
  add column if not exists media_storage_path text;

alter table public.stories drop constraint if exists stories_privacy_check;
alter table public.stories
  add constraint stories_privacy_check
  check (privacy = any (array[
    'everyone'::text, 'followers'::text, 'close_friends'::text,
    'contacts'::text, 'contacts_except'::text, 'only_share_with'::text
  ]));

create table if not exists public.status_privacy_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  default_mode text not null default 'contacts'
    check (default_mode in ('contacts', 'contacts_except', 'only_share_with')),
  excluded_user_ids uuid[] not null default '{}'::uuid[],
  included_user_ids uuid[] not null default '{}'::uuid[],
  muted_author_ids uuid[] not null default '{}'::uuid[],
  updated_at timestamptz not null default now()
);

alter table public.status_privacy_settings enable row level security;

drop policy if exists status_privacy_own_all on public.status_privacy_settings;
create policy status_privacy_own_all
  on public.status_privacy_settings
  for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create or replace function private.can_view_story(p_story_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  s record;
begin
  if uid is null or p_story_id is null then
    return false;
  end if;

  select id, author_id, privacy, allowed_viewer_ids, excluded_viewer_ids, expires_at, is_archived
  into s
  from public.stories
  where id = p_story_id;

  if s.id is null then
    return false;
  end if;

  if s.author_id = uid then
    return true;
  end if;

  if s.is_archived or s.expires_at <= now() then
    return false;
  end if;

  if (select private.is_blocked(s.author_id)) then
    return false;
  end if;

  if s.privacy = 'contacts' then
    return (select private.are_friends(uid, s.author_id));
  elsif s.privacy = 'contacts_except' then
    return (select private.are_friends(uid, s.author_id))
       and not (uid = any(coalesce(s.excluded_viewer_ids, '{}'::uuid[])));
  elsif s.privacy = 'only_share_with' then
    return uid = any(coalesce(s.allowed_viewer_ids, '{}'::uuid[]));
  elsif s.privacy = 'close_friends' then
    return exists (
      select 1 from public.close_friends cf
      where cf.user_id = s.author_id and cf.friend_id = uid
    ) or uid = any(coalesce(s.allowed_viewer_ids, '{}'::uuid[]));
  elsif s.privacy = 'followers' then
    return (select private.are_friends(uid, s.author_id))
      or exists (
        select 1 from public.follows f
        where f.follower_id = uid and f.following_id = s.author_id and f.status = 'accepted'
      );
  end if;

  return true;
end;
$$;

grant execute on function private.can_view_story(uuid) to authenticated;

drop policy if exists stories_select_visible on public.stories;
drop policy if exists stories_select on public.stories;
create policy stories_select_visible
  on public.stories
  for select
  to authenticated
  using ((select private.can_view_story(stories.id)));

-- Enforce story privacy at Supabase Storage level for protected status media
create or replace function private.can_view_story_media(object_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  parts text[];
  matched_story_id uuid;
begin
  if uid is null or object_name is null then
    return false;
  end if;
  parts := string_to_array(object_name, '/');
  if array_length(parts, 1) >= 1 and parts[1] = uid::text then
    return true;
  end if;
  select id into matched_story_id
  from public.stories
  where media_storage_path = object_name
  order by created_at desc
  limit 1;
  if matched_story_id is null then
    return false;
  end if;
  return (select private.can_view_story(matched_story_id));
end;
$$;

grant execute on function private.can_view_story_media(text) to authenticated;

drop policy if exists stories_storage_select_private on storage.objects;
create policy stories_storage_select_private
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'stories'
    and (select private.can_view_story_media(name))
  );

-- 3. Independent Meeting Rooms & Zoom-Style Host Controls
alter table public.calls
  add column if not exists is_locked boolean not null default false,
  add column if not exists allow_participant_unmute boolean not null default true,
  add column if not exists allow_participant_camera boolean not null default true,
  add column if not exists screen_sharer_id uuid references auth.users(id) on delete set null,
  add column if not exists room_avatar_url text,
  add column if not exists is_reusable_room boolean not null default false;

alter table public.call_participants
  add column if not exists unmute_requested boolean not null default false,
  add column if not exists camera_requested boolean not null default false;

create or replace function public.create_meeting_room(
  p_title text,
  p_call_type text default 'group_video',
  p_max_participants integer default 50,
  p_waiting_room boolean default true,
  p_scheduled_at timestamptz default null,
  p_is_reusable boolean default true
)
returns public.calls
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_type text := case when p_call_type in ('group_voice', 'group_video', 'audio_room') then p_call_type else 'group_video' end;
  v_cap integer := greatest(2, least(coalesce(p_max_participants, 50), 100));
  v_room public.calls;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  insert into public.calls (
    host_id, title, call_type, max_participants, waiting_room_enabled,
    scheduled_at, status, is_reusable_room
  )
  values (
    uid,
    coalesce(nullif(left(btrim(p_title), 120), ''), 'ZUNIVO Meeting Room'),
    v_type,
    v_cap,
    coalesce(p_waiting_room, true),
    p_scheduled_at,
    case when p_scheduled_at is not null then 'scheduled' else 'active' end,
    coalesce(p_is_reusable, true)
  )
  returning * into v_room;

  insert into public.call_participants (call_id, user_id, role, status, joined_at)
  values (v_room.id, uid, 'host', 'joined', now())
  on conflict (call_id, user_id) do update set role = 'host', status = 'joined', joined_at = now();

  return v_room;
end;
$$;

create or replace function public.host_manage_meeting(
  p_call_id uuid,
  p_action text,
  p_target_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_call public.calls;
  v_is_host boolean := false;
  v_act text := lower(btrim(coalesce(p_action, '')));
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;

  select * into v_call from public.calls where id = p_call_id;
  if v_call.id is null then
    raise exception 'Meeting room not found.';
  end if;

  v_is_host := (v_call.host_id = uid or uid = any(coalesce(v_call.co_host_ids, '{}'::uuid[])));

  -- Participant self-service actions (consent-safe)
  if v_act in ('raise_hand', 'lower_hand', 'request_unmute', 'request_camera') then
    update public.call_participants
       set is_hand_raised = case when v_act = 'raise_hand' then true when v_act = 'lower_hand' then false else is_hand_raised end,
           unmute_requested = case when v_act = 'request_unmute' then true else unmute_requested end,
           camera_requested = case when v_act = 'request_camera' then true else camera_requested end
     where call_id = p_call_id and user_id = uid;
    return jsonb_build_object('ok', true, 'action', v_act);
  end if;

  if not v_is_host then
    raise exception 'FORBIDDEN: Host or co-host permission required.';
  end if;

  if v_act = 'mute_all' then
    update public.call_participants set is_muted = true where call_id = p_call_id and user_id <> uid;
  elsif v_act = 'lock_meeting' then
    update public.calls set is_locked = true where id = p_call_id;
  elsif v_act = 'unlock_meeting' then
    update public.calls set is_locked = false where id = p_call_id;
  elsif v_act = 'toggle_unmute_perm' then
    update public.calls set allow_participant_unmute = not allow_participant_unmute where id = p_call_id;
  elsif v_act = 'toggle_camera_perm' then
    update public.calls set allow_participant_camera = not allow_participant_camera where id = p_call_id;
  elsif v_act = 'mute_participant' and p_target_id is not null then
    update public.call_participants set is_muted = true, unmute_requested = false where call_id = p_call_id and user_id = p_target_id;
  elsif v_act = 'disable_camera' and p_target_id is not null then
    update public.call_participants set is_camera_off = true, camera_requested = false where call_id = p_call_id and user_id = p_target_id;
  elsif v_act = 'admit_participant' and p_target_id is not null then
    update public.call_participants set status = 'joined', joined_at = now() where call_id = p_call_id and user_id = p_target_id;
  elsif v_act = 'reject_participant' and p_target_id is not null then
    update public.call_participants set status = 'removed', left_at = now() where call_id = p_call_id and user_id = p_target_id;
  elsif v_act = 'remove_participant' and p_target_id is not null then
    update public.call_participants set status = 'removed', left_at = now() where call_id = p_call_id and user_id = p_target_id;
  elsif v_act = 'promote_cohost' and p_target_id is not null then
    update public.calls
       set co_host_ids = array(select distinct unnest(coalesce(co_host_ids, '{}'::uuid[]) || p_target_id))
     where id = p_call_id;
    update public.call_participants set role = 'co_host' where call_id = p_call_id and user_id = p_target_id;
  elsif v_act = 'transfer_host' and p_target_id is not null and v_call.host_id = uid then
    update public.calls set host_id = p_target_id where id = p_call_id;
    update public.call_participants set role = 'co_host' where call_id = p_call_id and user_id = uid;
    update public.call_participants set role = 'host' where call_id = p_call_id and user_id = p_target_id;
  elsif v_act = 'end_for_everyone' then
    update public.call_participants set status = 'left', left_at = coalesce(left_at, now()) where call_id = p_call_id and status in ('joined', 'waiting', 'invited');
    update public.calls set status = 'ended', ended_at = now(), screen_sharer_id = null where id = p_call_id;
  else
    raise exception 'Unsupported meeting action: %', v_act;
  end if;

  return jsonb_build_object('ok', true, 'call_id', p_call_id, 'action', v_act);
end;
$$;

-- 4. Telegram-Style Broadcast Channels (Separate from Personal & Group Chats)
create table if not exists public.broadcast_channels (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_]{3,32}$'),
  name text not null check (length(btrim(name)) between 2 and 100),
  description text not null default '',
  avatar_url text,
  cover_url text,
  is_public boolean not null default true,
  invite_code text not null default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  subscriber_count integer not null default 1,
  allow_comments boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.channel_members (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.broadcast_channels(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'subscriber' check (role in ('owner', 'admin', 'subscriber')),
  is_muted boolean not null default false,
  joined_at timestamptz not null default now(),
  unique (channel_id, user_id)
);

create table if not exists public.channel_posts (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.broadcast_channels(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  body text not null default '',
  media_url text,
  media_type text check (media_type in ('image', 'video', 'document')),
  media_filename text,
  is_pinned boolean not null default false,
  views_count integer not null default 1,
  created_at timestamptz not null default now()
);

create table if not exists public.channel_post_reactions (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.channel_posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  emoji text not null,
  created_at timestamptz not null default now(),
  unique (post_id, user_id, emoji)
);

create index if not exists channel_members_user_idx on public.channel_members (user_id, channel_id);
create index if not exists channel_posts_channel_created_idx on public.channel_posts (channel_id, created_at desc);

alter table public.broadcast_channels enable row level security;
alter table public.channel_members enable row level security;
alter table public.channel_posts enable row level security;
alter table public.channel_post_reactions enable row level security;

create or replace function private.is_channel_member(p_channel_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.channel_members cm
    where cm.channel_id = p_channel_id and cm.user_id = (select auth.uid())
  );
$$;

create or replace function private.is_channel_admin(p_channel_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.channel_members cm
    where cm.channel_id = p_channel_id
      and cm.user_id = (select auth.uid())
      and cm.role in ('owner', 'admin')
  );
$$;

grant execute on function private.is_channel_member(uuid) to authenticated;
grant execute on function private.is_channel_admin(uuid) to authenticated;

drop policy if exists broadcast_channels_select on public.broadcast_channels;
create policy broadcast_channels_select on public.broadcast_channels
  for select to authenticated
  using (is_public = true or owner_id = (select auth.uid()) or (select private.is_channel_member(id)));

drop policy if exists broadcast_channels_insert on public.broadcast_channels;
create policy broadcast_channels_insert on public.broadcast_channels
  for insert to authenticated
  with check (owner_id = (select auth.uid()));

drop policy if exists broadcast_channels_update on public.broadcast_channels;
create policy broadcast_channels_update on public.broadcast_channels
  for update to authenticated
  using ((select private.is_channel_admin(id)));

drop policy if exists channel_members_select on public.channel_members;
create policy channel_members_select on public.channel_members
  for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_channel_admin(channel_id)));

drop policy if exists channel_members_insert on public.channel_members;
create policy channel_members_insert on public.channel_members
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and (
      role = 'subscriber'
      or exists (select 1 from public.broadcast_channels bc where bc.id = channel_id and bc.owner_id = (select auth.uid()))
    )
  );

drop policy if exists channel_members_update on public.channel_members;
create policy channel_members_update on public.channel_members
  for update to authenticated
  using (user_id = (select auth.uid()) or (select private.is_channel_admin(channel_id)));

drop policy if exists channel_members_delete on public.channel_members;
create policy channel_members_delete on public.channel_members
  for delete to authenticated
  using (user_id = (select auth.uid()) or (select private.is_channel_admin(channel_id)));

drop policy if exists channel_posts_select on public.channel_posts;
create policy channel_posts_select on public.channel_posts
  for select to authenticated
  using (
    exists (select 1 from public.broadcast_channels bc where bc.id = channel_id and bc.is_public = true)
    or (select private.is_channel_member(channel_id))
  );

drop policy if exists channel_posts_insert on public.channel_posts;
create policy channel_posts_insert on public.channel_posts
  for insert to authenticated
  with check (author_id = (select auth.uid()) and (select private.is_channel_admin(channel_id)));

drop policy if exists channel_posts_update on public.channel_posts;
create policy channel_posts_update on public.channel_posts
  for update to authenticated
  using ((select private.is_channel_admin(channel_id)));

drop policy if exists channel_posts_delete on public.channel_posts;
create policy channel_posts_delete on public.channel_posts
  for delete to authenticated
  using ((select private.is_channel_admin(channel_id)));

drop policy if exists channel_post_reactions_all on public.channel_post_reactions;
create policy channel_post_reactions_all on public.channel_post_reactions
  for all to authenticated
  using (true)
  with check (user_id = (select auth.uid()));

create or replace function private.sync_channel_subscriber_count()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  cid uuid := coalesce(new.channel_id, old.channel_id);
begin
  update public.broadcast_channels
     set subscriber_count = (select count(*) from public.channel_members where channel_id = cid)
   where id = cid;
  return null;
end;
$$;

drop trigger if exists trg_channel_subscriber_count on public.channel_members;
create trigger trg_channel_subscriber_count
  after insert or delete on public.channel_members
  for each row execute function private.sync_channel_subscriber_count();

-- 5. Exclusive Next-Gen ZUNIVO Ecosystem Tables (Strict Owner/Member RLS)

-- 5a. Message Time Capsule (Scheduled Messages & Reminders)
create table if not exists public.scheduled_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (length(btrim(body)) between 1 and 4000),
  scheduled_for timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'sent', 'cancelled')),
  delivered_message_id uuid references public.messages(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists scheduled_messages_due_idx on public.scheduled_messages (sender_id, status, scheduled_for);
alter table public.scheduled_messages enable row level security;

drop policy if exists scheduled_messages_own_all on public.scheduled_messages;
create policy scheduled_messages_own_all on public.scheduled_messages
  for all to authenticated
  using (sender_id = (select auth.uid()))
  with check (sender_id = (select auth.uid()) and (select private.is_conversation_member(conversation_id)));

create or replace function public.deliver_due_scheduled_messages()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  rec record;
  v_msg_id uuid;
  v_count integer := 0;
begin
  if uid is null then
    raise exception 'Authentication required';
  end if;
  for rec in
    select * from public.scheduled_messages
    where sender_id = uid and status = 'pending' and scheduled_for <= now()
    order by scheduled_for asc
    limit 20
  loop
    if (select private.is_conversation_member(rec.conversation_id))
       and not (select private.is_conversation_blocked(rec.conversation_id)) then
      insert into public.messages (conversation_id, sender_id, message_type, body, is_e2ee)
      values (rec.conversation_id, uid, 'text', rec.body, false)
      returning id into v_msg_id;

      update public.conversations set last_message_at = now() where id = rec.conversation_id;
      update public.scheduled_messages
         set status = 'sent', delivered_message_id = v_msg_id
       where id = rec.id;
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

-- 5b. ZUNIVO Digital Vault (Private Encrypted Personal Storage — Never Public URLs)
create table if not exists public.vault_items (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 140),
  folder text not null default 'Personal',
  storage_path text,
  mime_type text,
  size_bytes bigint not null default 0,
  notes text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists vault_items_owner_idx on public.vault_items (owner_id, created_at desc);
alter table public.vault_items enable row level security;

drop policy if exists vault_items_own_all on public.vault_items;
create policy vault_items_own_all on public.vault_items
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

-- 5c. Live Collaboration (Shared Notes, Checklists & Task Boards)
create table if not exists public.collab_boards (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 120),
  board_type text not null default 'checklist' check (board_type in ('note', 'checklist', 'tasks')),
  content text not null default '',
  collaborator_ids uuid[] not null default '{}'::uuid[],
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table if not exists public.collab_items (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references public.collab_boards(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  label text not null check (length(btrim(label)) between 1 and 400),
  is_done boolean not null default false,
  status text not null default 'todo' check (status in ('todo', 'doing', 'done')),
  created_at timestamptz not null default now()
);

create index if not exists collab_items_board_idx on public.collab_items (board_id, created_at asc);
alter table public.collab_boards enable row level security;
alter table public.collab_items enable row level security;

drop policy if exists collab_boards_access on public.collab_boards;
create policy collab_boards_access on public.collab_boards
  for all to authenticated
  using (owner_id = (select auth.uid()) or (select auth.uid()) = any(collaborator_ids))
  with check (owner_id = (select auth.uid()) or (select auth.uid()) = any(collaborator_ids));

drop policy if exists collab_items_access on public.collab_items;
create policy collab_items_access on public.collab_items
  for all to authenticated
  using (
    exists (
      select 1 from public.collab_boards b
      where b.id = collab_items.board_id
        and (b.owner_id = (select auth.uid()) or (select auth.uid()) = any(b.collaborator_ids))
    )
  )
  with check (
    author_id = (select auth.uid())
    and exists (
      select 1 from public.collab_boards b
      where b.id = collab_items.board_id
        and (b.owner_id = (select auth.uid()) or (select auth.uid()) = any(b.collaborator_ids))
    )
  );

-- 5d. ZUNIVO Spaces (Unified Hubs for Friends, Family & Teams)
create table if not exists public.zunivo_spaces (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(btrim(name)) between 2 and 100),
  description text not null default '',
  theme_accent text not null default 'cobalt',
  is_private boolean not null default true,
  member_ids uuid[] not null default '{}'::uuid[],
  created_at timestamptz not null default now()
);

alter table public.zunivo_spaces enable row level security;

drop policy if exists zunivo_spaces_access on public.zunivo_spaces;
create policy zunivo_spaces_access on public.zunivo_spaces
  for all to authenticated
  using (not is_private or owner_id = (select auth.uid()) or (select auth.uid()) = any(member_ids))
  with check (owner_id = (select auth.uid()));

-- 5e. Play Together (Friendly Trivia & Puzzle Leaderboard — Zero Gambling)
create table if not exists public.game_scores (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  game_key text not null check (game_key in ('global_trivia', 'word_sprint', 'memory_pulse')),
  score integer not null check (score >= 0 and score <= 100000),
  accuracy_pct integer not null default 100 check (accuracy_pct between 0 and 100),
  created_at timestamptz not null default now()
);

create index if not exists game_scores_board_idx on public.game_scores (game_key, score desc, created_at desc);
alter table public.game_scores enable row level security;

drop policy if exists game_scores_select on public.game_scores;
create policy game_scores_select on public.game_scores
  for select to authenticated
  using (true);

drop policy if exists game_scores_insert on public.game_scores;
create policy game_scores_insert on public.game_scores
  for insert to authenticated
  with check (user_id = (select auth.uid()));

-- 6. Strict EXECUTE Permissions
revoke all on function public.create_meeting_room(text, text, integer, boolean, timestamptz, boolean) from public, anon;
grant execute on function public.create_meeting_room(text, text, integer, boolean, timestamptz, boolean) to authenticated;

revoke all on function public.host_manage_meeting(uuid, text, uuid) from public, anon;
grant execute on function public.host_manage_meeting(uuid, text, uuid) to authenticated;

revoke all on function public.deliver_due_scheduled_messages() from public, anon;
grant execute on function public.deliver_due_scheduled_messages() to authenticated;
