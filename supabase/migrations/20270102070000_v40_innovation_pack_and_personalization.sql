-- ZUNIVO v4.0.0 — Personalization (AMOLED, Font Scale, Digital Identity Card) &
-- Exclusive Innovation Feature Pack (AI Memory, Collaboration Canvas, Time Capsule 2.0,
-- AI Meeting Intelligence, Live Social Events RSVP/Q&A, Life Timeline, Universal Share Hub,
-- Privacy Control Room Audit Log, Personal Reminders).
-- Strictly additive & backward-compatible. Preserves all existing production tables and data.

-- 1. Profiles personalization & opt-in columns
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_theme_preference_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_theme_preference_check
  CHECK (theme_preference IN ('dark', 'light', 'amoled', 'system'));

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS font_scale text NOT NULL DEFAULT 'md' CHECK (font_scale IN ('sm', 'md', 'lg')),
  ADD COLUMN IF NOT EXISTS preferred_language text NOT NULL DEFAULT 'en',
  ADD COLUMN IF NOT EXISTS ai_memory_opt_in boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS digital_card_config jsonb NOT NULL DEFAULT '{"showBio":true,"showUid":true,"showVerified":true,"accent":"cobalt","tagline":""}'::jsonb;

-- 2. ZUNIVO AI Memory (strictly opt-in, owner-only inspect/edit/delete)
CREATE TABLE IF NOT EXISTS public.ai_memory_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category text NOT NULL DEFAULT 'preference' CHECK (category IN ('preference', 'project', 'contact_note', 'goal', 'other')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  content text NOT NULL CHECK (char_length(btrim(content)) BETWEEN 1 AND 1500),
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'assistant_confirmed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_memory_entries_user ON public.ai_memory_entries(user_id, updated_at DESC);
ALTER TABLE public.ai_memory_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_memory_entries_owner_all ON public.ai_memory_entries;
CREATE POLICY ai_memory_entries_owner_all ON public.ai_memory_entries
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

-- 3. Live Collaboration Canvas (shapes, freehand strokes, sticky notes, comments on collab_boards)
CREATE TABLE IF NOT EXISTS public.collab_canvas_strokes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id uuid NOT NULL REFERENCES public.collab_boards(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'stroke' CHECK (kind IN ('stroke', 'rect', 'circle', 'sticky', 'comment')),
  color text NOT NULL DEFAULT '#60a5fa',
  stroke_width integer NOT NULL DEFAULT 3 CHECK (stroke_width BETWEEN 1 AND 24),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_collab_canvas_strokes_board ON public.collab_canvas_strokes(board_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_collab_canvas_strokes_author ON public.collab_canvas_strokes(author_id);
ALTER TABLE public.collab_canvas_strokes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS collab_canvas_strokes_select ON public.collab_canvas_strokes;
CREATE POLICY collab_canvas_strokes_select ON public.collab_canvas_strokes
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.collab_boards b
      WHERE b.id = collab_canvas_strokes.board_id
        AND (b.owner_id = (SELECT auth.uid()) OR (SELECT auth.uid()) = ANY(b.collaborator_ids))
    )
  );

DROP POLICY IF EXISTS collab_canvas_strokes_insert ON public.collab_canvas_strokes;
CREATE POLICY collab_canvas_strokes_insert ON public.collab_canvas_strokes
  FOR INSERT TO authenticated
  WITH CHECK (
    author_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.collab_boards b
      WHERE b.id = collab_canvas_strokes.board_id
        AND (b.owner_id = (SELECT auth.uid()) OR (SELECT auth.uid()) = ANY(b.collaborator_ids))
    )
  );

DROP POLICY IF EXISTS collab_canvas_strokes_delete ON public.collab_canvas_strokes;
CREATE POLICY collab_canvas_strokes_delete ON public.collab_canvas_strokes
  FOR DELETE TO authenticated
  USING (
    author_id = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.collab_boards b
      WHERE b.id = collab_canvas_strokes.board_id
        AND b.owner_id = (SELECT auth.uid())
    )
  );

-- 4. Time Capsule 2.0 extensions on scheduled_messages (personal notes + media + timezone)
ALTER TABLE public.scheduled_messages ALTER COLUMN conversation_id DROP NOT NULL;
ALTER TABLE public.scheduled_messages
  ADD COLUMN IF NOT EXISTS recipient_mode text NOT NULL DEFAULT 'conversation' CHECK (recipient_mode IN ('conversation', 'self_note')),
  ADD COLUMN IF NOT EXISTS title text,
  ADD COLUMN IF NOT EXISTS timezone_name text NOT NULL DEFAULT 'UTC',
  ADD COLUMN IF NOT EXISTS media_url text,
  ADD COLUMN IF NOT EXISTS media_type text;

-- 5. AI Meeting Intelligence (consent-gated notes, transcripts, summaries, action items & decisions)
CREATE TABLE IF NOT EXISTS public.meeting_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id uuid REFERENCES public.calls(id) ON DELETE SET NULL,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
  participant_consent_confirmed boolean NOT NULL DEFAULT false,
  transcript text NOT NULL DEFAULT '',
  summary text NOT NULL DEFAULT '',
  action_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  decisions jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT meeting_notes_require_consent_for_transcript
    CHECK (participant_consent_confirmed = true OR char_length(btrim(transcript)) = 0)
);

CREATE INDEX IF NOT EXISTS idx_meeting_notes_owner ON public.meeting_notes(owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_meeting_notes_call ON public.meeting_notes(call_id);
ALTER TABLE public.meeting_notes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS meeting_notes_select ON public.meeting_notes;
CREATE POLICY meeting_notes_select ON public.meeting_notes
  FOR SELECT TO authenticated
  USING (
    owner_id = (SELECT auth.uid())
    OR (
      call_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.call_participants cp
        WHERE cp.call_id = meeting_notes.call_id
          AND cp.user_id = (SELECT auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS meeting_notes_owner_write ON public.meeting_notes;
CREATE POLICY meeting_notes_owner_write ON public.meeting_notes
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS meeting_notes_owner_update ON public.meeting_notes;
CREATE POLICY meeting_notes_owner_update ON public.meeting_notes
  FOR UPDATE TO authenticated
  USING (owner_id = (SELECT auth.uid()))
  WITH CHECK (owner_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS meeting_notes_owner_delete ON public.meeting_notes;
CREATE POLICY meeting_notes_owner_delete ON public.meeting_notes
  FOR DELETE TO authenticated
  USING (owner_id = (SELECT auth.uid()));

-- 6. Live Social Events (RSVP & Live Q&A on community_events)
CREATE TABLE IF NOT EXISTS public.event_rsvps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.community_events(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'going' CHECK (status IN ('going', 'interested', 'not_going')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_event_rsvps_event ON public.event_rsvps(event_id);
CREATE INDEX IF NOT EXISTS idx_event_rsvps_user ON public.event_rsvps(user_id);
ALTER TABLE public.event_rsvps ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS event_rsvps_select ON public.event_rsvps;
CREATE POLICY event_rsvps_select ON public.event_rsvps
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS event_rsvps_write ON public.event_rsvps;
CREATE POLICY event_rsvps_write ON public.event_rsvps
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS event_rsvps_update ON public.event_rsvps;
CREATE POLICY event_rsvps_update ON public.event_rsvps
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS event_rsvps_delete ON public.event_rsvps;
CREATE POLICY event_rsvps_delete ON public.event_rsvps
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE TABLE IF NOT EXISTS public.event_qa (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.community_events(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  question text NOT NULL CHECK (char_length(btrim(question)) BETWEEN 2 AND 500),
  answer text,
  upvotes integer NOT NULL DEFAULT 0 CHECK (upvotes >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_event_qa_event ON public.event_qa(event_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_event_qa_author ON public.event_qa(author_id);
ALTER TABLE public.event_qa ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS event_qa_select ON public.event_qa;
CREATE POLICY event_qa_select ON public.event_qa
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS event_qa_insert ON public.event_qa;
CREATE POLICY event_qa_insert ON public.event_qa
  FOR INSERT TO authenticated
  WITH CHECK (author_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS event_qa_delete ON public.event_qa;
CREATE POLICY event_qa_delete ON public.event_qa
  FOR DELETE TO authenticated
  USING (author_id = (SELECT auth.uid()));

-- 7. Life Timeline (strictly private personal memories & milestones)
CREATE TABLE IF NOT EXISTS public.life_timeline_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 140),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 4000),
  milestone_date date NOT NULL DEFAULT CURRENT_DATE,
  category text NOT NULL DEFAULT 'milestone' CHECK (category IN ('milestone', 'memory', 'photo', 'note', 'achievement')),
  media_url text,
  mood text,
  is_pinned boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_life_timeline_user_date ON public.life_timeline_entries(user_id, milestone_date DESC, created_at DESC);
ALTER TABLE public.life_timeline_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS life_timeline_owner_all ON public.life_timeline_entries;
CREATE POLICY life_timeline_owner_all ON public.life_timeline_entries
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

-- 8. Universal Share Hub (cross-device drops strictly between user's own linked devices)
CREATE TABLE IF NOT EXISTS public.device_share_drops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source_device_id uuid REFERENCES public.user_devices(id) ON DELETE SET NULL,
  target_device_id uuid REFERENCES public.user_devices(id) ON DELETE SET NULL,
  item_type text NOT NULL DEFAULT 'note' CHECK (item_type IN ('text', 'link', 'note', 'file')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
  content text,
  file_url text,
  mime_type text,
  size_bytes bigint,
  is_consumed boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_device_share_drops_user ON public.device_share_drops(user_id, created_at DESC);
ALTER TABLE public.device_share_drops ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS device_share_drops_owner_all ON public.device_share_drops;
CREATE POLICY device_share_drops_owner_all ON public.device_share_drops
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

-- 9. Privacy Control Room Security Audit Events (owner-only history)
CREATE TABLE IF NOT EXISTS public.security_audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (char_length(btrim(event_type)) BETWEEN 2 AND 60),
  summary text NOT NULL CHECK (char_length(btrim(summary)) BETWEEN 2 AND 300),
  device_label text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_security_audit_events_user ON public.security_audit_events(user_id, created_at DESC);
ALTER TABLE public.security_audit_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS security_audit_events_select ON public.security_audit_events;
CREATE POLICY security_audit_events_select ON public.security_audit_events
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS security_audit_events_insert ON public.security_audit_events;
CREATE POLICY security_audit_events_insert ON public.security_audit_events
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));

-- 10. Personal Productivity Reminders (owner-only)
CREATE TABLE IF NOT EXISTS public.personal_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
  notes text,
  due_at timestamptz,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'dismissed')),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_personal_reminders_user ON public.personal_reminders(user_id, status, due_at ASC NULLS LAST);
ALTER TABLE public.personal_reminders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS personal_reminders_owner_all ON public.personal_reminders;
CREATE POLICY personal_reminders_owner_all ON public.personal_reminders
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

-- Enable Supabase Realtime on cross-device share hub and live collaboration canvas
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'collab_canvas_strokes'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.collab_canvas_strokes;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'device_share_drops'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.device_share_drops;
  END IF;
END $$;
