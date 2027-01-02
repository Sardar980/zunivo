import React, { useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Ban,
  Bell,
  CircleDot,
  Clapperboard,
  Compass,
  Home,
  Laptop,
  LayoutGrid,
  Megaphone,
  Menu,
  MessageSquare,
  Moon,
  Palette,
  PhoneCall,
  Radio,
  Settings,
  Share2,
  Shield,
  Sparkles,
  Sun,
  User,
  UserCheck,
  Users,
  Vault,
  Video,
  X,
} from 'lucide-react';
import { BrandMark } from './BrandMark';
import { OfflineBanner, UserAvatar } from './StatusViews';
import { WallpaperPickerModal } from './WallpaperPickerModal';
import { NotificationRealtimeOverlay } from './NotificationRealtimeOverlay';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { getWallpaperSurfaceStyle } from '../lib/wallpapers';
import { supabase } from '../lib/supabase';

type NavGroup = 'core' | 'rooms' | 'social' | 'tools' | 'account';

interface NavEntry {
  to: string;
  label: string;
  icon: React.ReactNode;
  group: NavGroup;
  adminOnly?: boolean;
}

export const AppShell: React.FC<{ children: React.ReactNode; noPad?: boolean }> = ({ children, noPad = false }) => {
  const { profile, user, isOnline } = useAuth();
  const { resolved, toggle, appearance, hydrateFromProfile } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [wallpaperModalOpen, setWallpaperModalOpen] = useState(false);
  const [unreadNotifs, setUnreadNotifs] = useState(0);
  const [incomingFriendReqs, setIncomingFriendReqs] = useState(0);

  const isAdmin = profile?.role === 'super_admin' || profile?.role === 'moderator';

  // Hydrate user's persistent cloud appearance preferences once profile loads
  useEffect(() => {
    if (!profile) return;
    hydrateFromProfile({
      theme_preference: profile.theme_preference,
      dashboard_wallpaper: profile.dashboard_wallpaper,
      chat_wallpaper: profile.chat_wallpaper,
      chat_wallpaper_opacity:
        profile.chat_wallpaper_opacity !== undefined ? Number(profile.chat_wallpaper_opacity) : null,
      accent_theme: profile.accent_theme,
      bubble_style: profile.bubble_style ?? null,
      chat_bg_dim: profile.chat_bg_dim !== undefined ? Number(profile.chat_bg_dim) : null,
      font_scale: profile.font_scale ?? null,
    });
  }, [
    profile?.id,
    profile?.theme_preference,
    profile?.dashboard_wallpaper,
    profile?.chat_wallpaper,
    profile?.chat_wallpaper_opacity,
    profile?.accent_theme,
    profile?.bubble_style,
    profile?.chat_bg_dim,
    profile?.font_scale,
    hydrateFromProfile,
  ]);

  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!user?.id) {
      setUnreadNotifs(0);
      setIncomingFriendReqs(0);
      return;
    }
    const loadCounts = async () => {
      const [{ count: notifCount }, { count: reqCount }] = await Promise.all([
        supabase
          .from('notifications')
          .select('id', { count: 'exact', head: true })
          .eq('recipient_id', user.id)
          .eq('is_read', false),
        supabase
          .from('friend_requests')
          .select('id', { count: 'exact', head: true })
          .eq('recipient_id', user.id)
          .eq('status', 'pending'),
      ]);
      setUnreadNotifs(notifCount ?? 0);
      setIncomingFriendReqs(reqCount ?? 0);
    };
    loadCounts();
    const ch = supabase
      .channel(`shell-badges:${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `recipient_id=eq.${user.id}` }, loadCounts)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friend_requests', filter: `recipient_id=eq.${user.id}` }, loadCounts)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [user?.id]);

  const navItems: NavEntry[] = [
    { to: '/', label: 'Home', icon: <Home size={20} />, group: 'core' },
    { to: '/friends', label: 'Friends', icon: <UserCheck size={20} />, group: 'core' },
    { to: '/chats', label: 'Chats', icon: <MessageSquare size={20} />, group: 'core' },
    { to: '/calls', label: 'Calls', icon: <PhoneCall size={20} />, group: 'core' },
    { to: '/meetings', label: 'Meeting Rooms', icon: <Video size={20} />, group: 'rooms' },
    { to: '/live', label: 'Live & Audio Rooms', icon: <Radio size={20} />, group: 'rooms' },
    { to: '/channels', label: 'Broadcast Channels', icon: <Megaphone size={20} />, group: 'rooms' },
    { to: '/communities', label: 'Communities', icon: <Users size={20} />, group: 'social' },
    { to: '/stories', label: 'Status & Stories', icon: <CircleDot size={20} />, group: 'social' },
    { to: '/clips', label: 'Clips', icon: <Clapperboard size={20} />, group: 'social' },
    { to: '/explore', label: 'Explore', icon: <Compass size={20} />, group: 'social' },
    { to: '/innovation', label: 'Innovation Studio', icon: <Sparkles size={20} />, group: 'tools' },
    { to: '/ecosystem', label: 'ZUNIVO Hub & Vault', icon: <Vault size={20} />, group: 'tools' },
    { to: '/ai', label: 'ZUNIVO AI', icon: <Sparkles size={20} />, group: 'tools' },
    { to: '/share-studio', label: 'Share Studio', icon: <Share2 size={20} />, group: 'tools' },
    { to: '/creator', label: 'Creator Hub', icon: <LayoutGrid size={20} />, group: 'tools' },
    { to: '/devices', label: 'Linked Devices', icon: <Laptop size={20} />, group: 'account' },
    { to: '/privacy-room', label: 'Privacy Control Room', icon: <Shield size={20} />, group: 'account' },
    { to: '/profile', label: 'Profile', icon: <User size={20} />, group: 'account' },
    { to: '/settings', label: 'Settings', icon: <Settings size={20} />, group: 'account' },
    { to: '/blocked', label: 'Blocked & Privacy', icon: <Ban size={20} />, group: 'account' },
    { to: '/admin', label: 'Admin Center', icon: <Shield size={20} />, group: 'account', adminOnly: false },
  ];

  const drawerSections: Array<{ id: NavGroup; title: string }> = [
    { id: 'rooms', title: 'Rooms, Channels & Live' },
    { id: 'social', title: 'Social, Stories & Communities' },
    { id: 'tools', title: 'Innovation Studio, AI & Vault' },
    { id: 'account', title: 'Account, Linked Devices & Privacy' },
  ];

  const mobileTabs = [
    { to: '/', label: 'Home', icon: <Home size={20} /> },
    { to: '/friends', label: 'Friends', icon: <UserCheck size={20} /> },
    { to: '/chats', label: 'Chats', icon: <MessageSquare size={20} /> },
    { to: '/calls', label: 'Calls', icon: <PhoneCall size={20} /> },
  ];

  const currentTitle =
    location.pathname.startsWith('/u/')
      ? 'Public Profile'
      : location.pathname === '/notifications'
        ? 'Notifications'
        : navItems.find((n) => n.to === location.pathname)?.label ?? 'ZUNIVO';

  const hasDashboardWp = !noPad && appearance.dashboardWallpaper !== 'default';
  const mainBackdropStyle = hasDashboardWp
    ? getWallpaperSurfaceStyle(appearance.dashboardWallpaper, resolved, appearance.chatWallpaperOpacity)
    : undefined;

  return (
    <div className="z-shell">
      {/* Adaptive Tablet Rail / Desktop Sidebar */}
      <aside className="z-sidebar" aria-label="Primary Navigation">
        <div style={{ padding: '4px 4px 10px', borderBottom: '1px solid var(--border-subtle)' }}>
          <BrandMark variant="horizontal" size={36} showTagline />
        </div>

        <nav className="z-nav-list">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) => `z-nav-item ${isActive ? 'active' : ''}`}
              title={item.label}
            >
              {item.icon}
              <span className="nav-label truncate">{item.label}</span>
              {item.to === '/friends' && incomingFriendReqs > 0 && (
                <span className="nav-label z-pill info" style={{ marginLeft: 'auto', fontSize: 10, padding: '2px 6px' }}>
                  {incomingFriendReqs}
                </span>
              )}
              {item.to === '/admin' && isAdmin && (
                <span className="nav-label z-pill info" style={{ marginLeft: 'auto', fontSize: 10, padding: '2px 6px' }}>
                  RBAC
                </span>
              )}
            </NavLink>
          ))}
        </nav>

        <div
          className="sidebar-footer-credit"
          style={{
            marginTop: 12,
            paddingTop: 12,
            borderTop: '1px solid var(--border-subtle)',
            flexDirection: 'column',
            gap: 6,
            fontSize: '0.66rem',
            color: 'var(--text-muted)',
          }}
        >
          <span style={{ fontWeight: 700, letterSpacing: '0.08em' }}>ZUNIVO v4.0.0</span>
          <span>Sardar Mobeen • Mobeen Digital Solutions</span>
        </div>
      </aside>

      <NotificationRealtimeOverlay />

      {/* Main Content Area */}
      <div className={`z-main-wrap ${hasDashboardWp ? 'z-has-wallpaper' : ''}`} style={mainBackdropStyle}>
        <header className="z-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center' }} className="topbar-brand-mobile">
              <BrandMark variant="icon" size={30} />
            </div>
            <h1 className="font-display truncate" style={{ fontSize: 'var(--text-lg)', fontWeight: 800 }}>
              {currentTitle}
            </h1>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
            <button
              type="button"
              className="z-btn-icon"
              onClick={() => setWallpaperModalOpen(true)}
              aria-label="Customize wallpaper and theme"
              title="Wallpapers & Theme Studio"
            >
              <Palette size={18} />
            </button>

            <button
              type="button"
              className="z-btn-icon"
              onClick={toggle}
              aria-label={`Switch to ${resolved === 'dark' ? 'light' : 'dark'} theme`}
              title="Toggle theme"
            >
              {resolved === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            </button>

            <button
              type="button"
              className="z-btn-icon"
              onClick={() => navigate('/notifications')}
              aria-label="Notifications"
              title="Notifications"
              style={{ position: 'relative' }}
            >
              <Bell size={18} />
              {unreadNotifs > 0 && (
                <span
                  style={{
                    position: 'absolute',
                    top: 5,
                    right: 5,
                    minWidth: 15,
                    height: 15,
                    borderRadius: '999px',
                    background: 'var(--status-danger)',
                    color: '#fff',
                    fontSize: 9.5,
                    fontWeight: 700,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '0 3px',
                  }}
                >
                  {unreadNotifs > 9 ? '9+' : unreadNotifs}
                </span>
              )}
            </button>

            {user ? (
              <button
                type="button"
                onClick={() => navigate('/profile')}
                aria-label="Open profile"
                style={{ padding: 2, borderRadius: '999px' }}
              >
                <UserAvatar
                  name={profile?.display_name || user.email || 'Z'}
                  src={profile?.avatar_url}
                  size={32}
                  online={profile?.is_online}
                />
              </button>
            ) : (
              <button
                type="button"
                className="z-btn z-btn-primary z-btn-sm"
                onClick={() => navigate('/auth')}
              >
                Sign In
              </button>
            )}
          </div>
        </header>

        {!isOnline && <OfflineBanner />}

        <main className={`z-content ${noPad ? 'no-pad' : ''}`} id="main-content">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation (< 640px) */}
      <nav className="z-bottombar" aria-label="Mobile Navigation">
        {mobileTabs.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            end={tab.to === '/'}
            className={({ isActive }) => `z-bottom-tab ${isActive ? 'active' : ''}`}
          >
            {tab.icon}
            <span>{tab.label}</span>
          </NavLink>
        ))}
        <button
          type="button"
          className={`z-bottom-tab ${drawerOpen ? 'active' : ''}`}
          onClick={() => setDrawerOpen((v) => !v)}
          aria-label="More ZUNIVO modules"
          aria-expanded={drawerOpen}
        >
          {drawerOpen ? <X size={20} /> : <Menu size={20} />}
          <span>More</span>
        </button>
      </nav>

      {/* Mobile Full Module Drawer */}
      {drawerOpen && (
        <div
          className="z-modal-backdrop"
          onClick={() => setDrawerOpen(false)}
          style={{ alignItems: 'flex-end', padding: 10 }}
          role="dialog"
          aria-modal="true"
          aria-label="ZUNIVO Navigation Menu"
        >
          <div
            className="z-modal"
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: 480,
              maxHeight: '78dvh',
              overflowY: 'auto',
              borderRadius: 20,
              marginBottom: 'calc(var(--bottombar-h) + var(--safe-bottom))',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <BrandMark variant="horizontal" size={32} showTagline />
              <button type="button" className="z-btn-icon" onClick={() => setDrawerOpen(false)} aria-label="Close menu">
                <X size={18} />
              </button>
            </div>
            {drawerSections.map((sec) => {
              const items = navItems.filter((n) => n.group === sec.id);
              return (
                <div key={sec.id}>
                  <div className="z-drawer-section-label">{sec.title}</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
                    {items.map((item) => (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        className={({ isActive }) => `z-nav-item ${isActive ? 'active' : ''}`}
                        style={{
                          minHeight: 44,
                          padding: '10px 12px',
                          background: 'var(--bg-elevated)',
                          border: '1px solid var(--border-subtle)',
                        }}
                      >
                        {item.icon}
                        <span className="truncate">{item.label}</span>
                      </NavLink>
                    ))}
                  </div>
                </div>
              );
            })}
            <div style={{ marginTop: 14, textAlign: 'center', fontSize: '0.68rem', color: 'var(--text-muted)' }}>
              ZUNIVO v4.0.0 • DESIGNED &amp; DEVELOPED BY SARDAR MOBEEN • MOBEEN DIGITAL SOLUTIONS
            </div>
          </div>
        </div>
      )}

      {/* Global Appearance & Wallpaper Studio Modal */}
      <WallpaperPickerModal
        open={wallpaperModalOpen}
        initialScope={location.pathname === '/chats' ? 'all_chats' : 'dashboard'}
        onClose={() => setWallpaperModalOpen(false)}
      />
    </div>
  );
};
