import React, { useCallback, useEffect, useState } from 'react';
import { BarChart3, Calendar, Hash, Lock, Megaphone, Plus, Search, Users, Volume2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { EmptyState, LoadingBlock } from '../components/StatusViews';
import type { Community } from '../types/database';

interface Channel {
  id: string;
  name: string;
  channel_type: 'announcement' | 'topic' | 'voice';
  description: string;
}

interface Poll {
  id: string;
  question: string;
  options: string[];
}

interface CommunityEvent {
  id: string;
  title: string;
  description: string | null;
  starts_at: string;
  location_or_link: string | null;
}

export const CommunitiesPage: React.FC = () => {
  const { user } = useAuth();
  const [communities, setCommunities] = useState<Community[]>([]);
  const [selected, setSelected] = useState<Community | null>(null);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [polls, setPolls] = useState<Poll[]>([]);
  const [events, setEvents] = useState<CommunityEvent[]>([]);
  const [membershipStatus, setMembershipStatus] = useState<'none' | 'pending' | 'approved'>('none');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Technology');
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOpts, setPollOpts] = useState('Yes,No');
  const [eventTitle, setEventTitle] = useState('');
  const [eventStartsAt, setEventStartsAt] = useState('');
  const [eventLocation, setEventLocation] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const loadCommunities = useCallback(async () => {
    setLoading(true);
    let q = supabase.from('communities').select('*').order('created_at', { ascending: false }).limit(30);
    if (search.trim()) q = q.ilike('name', `%${search.trim()}%`);
    const { data } = await q;
    setCommunities((data ?? []) as Community[]);
    setLoading(false);
  }, [search]);

  useEffect(() => {
    loadCommunities();
  }, [loadCommunities]);

  const loadCommunityDetails = useCallback(
    async (comm: Community) => {
      setSelected(comm);
      const [{ data: chData }, { data: pollData }, { data: evtData }, memRes] = await Promise.all([
        supabase.from('community_channels').select('*').eq('community_id', comm.id),
        supabase.from('community_polls').select('*').eq('community_id', comm.id).order('created_at', { ascending: false }),
        supabase.from('community_events').select('id,title,description,starts_at,location_or_link').eq('community_id', comm.id).order('starts_at', { ascending: true }).limit(15),
        user?.id
          ? supabase.from('community_members').select('status').eq('community_id', comm.id).eq('user_id', user.id).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);
      setChannels((chData ?? []) as Channel[]);
      setPolls((pollData ?? []) as Poll[]);
      setEvents((evtData ?? []) as CommunityEvent[]);
      const st = (memRes?.data as { status?: string } | null)?.status;
      setMembershipStatus(st === 'approved' ? 'approved' : st === 'pending' ? 'pending' : 'none');
    },
    [user?.id],
  );

  const handleCreateCommunity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || name.trim().length < 2) return;
    const slug = `${name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30)}-${Date.now().toString(36).slice(-4)}`;
    const { data, error } = await supabase
      .from('communities')
      .insert({
        slug,
        name: name.trim(),
        description: description.trim(),
        category,
        visibility,
        requires_approval: visibility === 'private',
        owner_id: user.id,
      })
      .select('*')
      .single();

    if (error || !data) {
      setNotice(error?.message ?? 'Could not create community.');
      return;
    }

    await supabase.from('community_members').insert({ community_id: data.id, user_id: user.id, role: 'owner', status: 'approved' });
    await supabase.from('community_channels').insert([
      { community_id: data.id, name: 'announcements', channel_type: 'announcement', description: 'Official updates' },
      { community_id: data.id, name: 'general-discussion', channel_type: 'topic', description: 'Community discussion' },
      { community_id: data.id, name: 'voice-lounge', channel_type: 'voice', description: 'Community voice room' },
    ]);

    setName('');
    setDescription('');
    setNotice(`Community "${data.name}" created with Announcement, Topic, and Voice channels.`);
    loadCommunities();
    void loadCommunityDetails(data as Community);
  };

  const handleJoin = async (comm: Community) => {
    if (!user?.id) return;
    const nextStatus = comm.requires_approval ? 'pending' : 'approved';
    const { error } = await supabase.from('community_members').upsert({
      community_id: comm.id,
      user_id: user.id,
      role: 'member',
      status: nextStatus,
    });
    if (error) {
      setNotice(error.message);
      return;
    }
    setMembershipStatus(nextStatus);
    setNotice(comm.requires_approval ? 'Membership request submitted for moderator approval.' : `Joined ${comm.name}!`);
  };

  const handleCreatePoll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || !selected || !pollQuestion.trim()) return;
    const options = pollOpts.split(',').map((o) => o.trim()).filter(Boolean);
    if (options.length < 2) return;
    await supabase.from('community_polls').insert({
      community_id: selected.id,
      author_id: user.id,
      question: pollQuestion.trim(),
      options,
    });
    setPollQuestion('');
    void loadCommunityDetails(selected);
  };

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || !selected || !eventTitle.trim() || !eventStartsAt) return;
    const dt = new Date(eventStartsAt);
    if (Number.isNaN(dt.getTime())) {
      setNotice('Please select a valid event date & time.');
      return;
    }
    const { error } = await supabase.from('community_events').insert({
      community_id: selected.id,
      creator_id: user.id,
      title: eventTitle.trim(),
      starts_at: dt.toISOString(),
      location_or_link: eventLocation.trim() || null,
    });
    if (error) {
      setNotice(error.message);
      return;
    }
    setEventTitle('');
    setEventStartsAt('');
    setEventLocation('');
    setNotice('Community event scheduled!');
    void loadCommunityDetails(selected);
  };

  return (
    <div style={{ maxWidth: 1120, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', flex: 1, minWidth: 200 }}>
          <Search size={15} style={{ position: 'absolute', left: 10, top: 11, color: 'var(--text-muted)' }} />
          <input className="z-input" style={{ paddingLeft: 32 }} placeholder="Search communities..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>

      {notice && <div className="z-alert info" style={{ fontSize: 'var(--text-xs)' }}>{notice}</div>}

      <div className="z-grid-2">
        {user && (
          <form onSubmit={handleCreateCommunity} className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h2 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Users size={18} style={{ color: 'var(--brand-cobalt-bright)' }} /> Create Community
            </h2>
            <input className="z-input" required placeholder="Community Name" value={name} onChange={(e) => setName(e.target.value)} />
            <textarea className="z-textarea" rows={2} placeholder="Mission and guidelines..." value={description} onChange={(e) => setDescription(e.target.value)} />
            <div className="z-grid-2" style={{ gap: 8 }}>
              <select className="z-select" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="Technology">Technology</option>
                <option value="Creators">Creators</option>
                <option value="Education">Education</option>
                <option value="Business">Business</option>
                <option value="Global Culture">Global Culture</option>
              </select>
              <select className="z-select" value={visibility} onChange={(e) => setVisibility(e.target.value as 'public' | 'private')}>
                <option value="public">Public Community</option>
                <option value="private">Private (Approval Required)</option>
              </select>
            </div>
            <button type="submit" className="z-btn z-btn-primary"><Plus size={15} /> Create Community &amp; Channels</button>
          </form>
        )}

        {/* Selected Community Workspace */}
        <div className="z-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {selected ? (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div>
                  <h3 className="font-display" style={{ fontSize: 'var(--text-lg)', fontWeight: 700 }}>{selected.name}</h3>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{selected.category} • {selected.visibility}</div>
                </div>
                {user && (
                  membershipStatus === 'approved' ? (
                    <span className="z-pill success">Joined</span>
                  ) : membershipStatus === 'pending' ? (
                    <span className="z-pill warning">Request Pending</span>
                  ) : (
                    <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={() => handleJoin(selected)}>
                      {selected.requires_approval ? 'Request Join' : 'Join Community'}
                    </button>
                  )
                )}
              </div>
              <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>{selected.description}</p>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700 }}>Channels</div>
                {channels.map((ch) => (
                  <div key={ch.id} className="z-card-elevated" style={{ padding: 8, display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-xs)' }}>
                    {ch.channel_type === 'announcement' ? <Megaphone size={14} /> : ch.channel_type === 'voice' ? <Volume2 size={14} /> : <Hash size={14} />}
                    <strong>{ch.name}</strong>
                    <span className="z-pill" style={{ marginLeft: 'auto', fontSize: 10 }}>{ch.channel_type}</span>
                  </div>
                ))}
              </div>

              {/* Community Events */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Calendar size={14} /> Community Events ({events.length})
                </div>
                {events.map((ev) => (
                  <div key={ev.id} className="z-card-elevated" style={{ padding: 8, fontSize: 'var(--text-xs)' }}>
                    <strong>{ev.title}</strong>
                    <div style={{ color: 'var(--text-muted)', marginTop: 2 }}>
                      {new Date(ev.starts_at).toLocaleString()} {ev.location_or_link ? `• ${ev.location_or_link}` : ''}
                    </div>
                  </div>
                ))}
                {user && (
                  <form onSubmit={handleCreateEvent} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <input className="z-input" placeholder="Schedule event title..." value={eventTitle} onChange={(e) => setEventTitle(e.target.value)} />
                    <div className="z-grid-2" style={{ gap: 6 }}>
                      <input type="datetime-local" className="z-input" value={eventStartsAt} onChange={(e) => setEventStartsAt(e.target.value)} />
                      <input className="z-input" placeholder="Location or Meeting Room link" value={eventLocation} onChange={(e) => setEventLocation(e.target.value)} />
                    </div>
                    <button type="submit" className="z-btn z-btn-secondary z-btn-sm">Schedule Event</button>
                  </form>
                )}
              </div>

              {user && (
                <form onSubmit={handleCreatePoll} style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                  <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <BarChart3 size={14} /> Community Poll
                  </div>
                  <input className="z-input" placeholder="Ask members a question..." value={pollQuestion} onChange={(e) => setPollQuestion(e.target.value)} />
                  <input className="z-input" placeholder="Comma-separated options (e.g. Option A, Option B)" value={pollOpts} onChange={(e) => setPollOpts(e.target.value)} />
                  <button type="submit" className="z-btn z-btn-secondary z-btn-sm">Post Poll</button>
                </form>
              )}

              {polls.map((pl) => (
                <div key={pl.id} className="z-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ fontWeight: 600, fontSize: 'var(--text-xs)' }}>{pl.question}</div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {(Array.isArray(pl.options) ? pl.options : []).map((opt, idx) => (
                      <button
                        key={idx}
                        type="button"
                        className="z-btn z-btn-secondary z-btn-sm"
                        onClick={async () => {
                          if (!user) return;
                          await supabase.from('community_poll_votes').upsert({ poll_id: pl.id, user_id: user.id, option_index: idx });
                          setNotice(`Voted for "${opt}".`);
                        }}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </>
          ) : (
            <EmptyState
              icon={<Calendar size={28} />}
              title="Select a Community"
              description="Inspect announcement channels, topic threads, voice rooms, polls, and community events."
            />
          )}
        </div>
      </div>

      <div className="z-card">
        <h3 className="font-display" style={{ fontSize: 'var(--text-base)', fontWeight: 700, marginBottom: 12 }}>Discover Communities</h3>
        {loading ? (
          <LoadingBlock rows={2} />
        ) : communities.length === 0 ? (
          <EmptyState title="No communities yet" description="Create the first ZUNIVO community above." />
        ) : (
          <div className="z-grid-3">
            {communities.map((c) => (
              <button key={c.id} type="button" className="z-card-elevated" onClick={() => loadCommunityDetails(c)} style={{ textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="z-pill">{c.category}</span>
                  {c.visibility === 'private' && <Lock size={13} />}
                </div>
                <div style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>{c.name}</div>
                <div className="truncate" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{c.description || 'No description'}</div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
