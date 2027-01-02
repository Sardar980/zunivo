import React, { Suspense, lazy, useEffect, useRef } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ThemeProvider } from './contexts/ThemeContext';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { CallProvider } from './contexts/CallContext';
import { AppShell } from './components/AppShell';
import { GlobalCallOverlay } from './components/GlobalCallOverlay';
import { SplashScreen } from './components/BrandMark';
import { LoadingBlock } from './components/StatusViews';
import { bindMobileKeyboardClass, listenAndroidBackButton, minimizeOrExitAndroidApp } from './lib/nativeBridge';
import { getSavedLastRoute, saveLastRoute } from './lib/sessionPersistence';
import { HomeFeedPage } from './pages/HomeFeedPage';
import { AuthPage } from './pages/AuthPage';
import { AuthCallbackPage } from './pages/AuthCallbackPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { OnboardingPage } from './pages/OnboardingPage';

// Code-split heavy routes for fast cold start & low-RAM Android device memory efficiency
const FriendsPage = lazy(() => import('./pages/FriendsPage').then((m) => ({ default: m.FriendsPage })));
const BlockedUsersPage = lazy(() => import('./pages/BlockedUsersPage').then((m) => ({ default: m.BlockedUsersPage })));
const PublicProfilePage = lazy(() => import('./pages/PublicProfilePage').then((m) => ({ default: m.PublicProfilePage })));
const ChatsPage = lazy(() => import('./pages/ChatsPage').then((m) => ({ default: m.ChatsPage })));
const CallsPage = lazy(() => import('./pages/CallsPage').then((m) => ({ default: m.CallsPage })));
const ChannelsPage = lazy(() => import('./pages/ChannelsPage').then((m) => ({ default: m.ChannelsPage })));
const EcosystemHubPage = lazy(() => import('./pages/EcosystemHubPage').then((m) => ({ default: m.EcosystemHubPage })));
const InnovationStudioPage = lazy(() => import('./pages/InnovationStudioPage').then((m) => ({ default: m.InnovationStudioPage })));
const ClipsPage = lazy(() => import('./pages/ClipsPage').then((m) => ({ default: m.ClipsPage })));
const StoriesPage = lazy(() => import('./pages/StoriesPage').then((m) => ({ default: m.StoriesPage })));
const LivePage = lazy(() => import('./pages/LivePage').then((m) => ({ default: m.LivePage })));
const CommunitiesPage = lazy(() => import('./pages/CommunitiesPage').then((m) => ({ default: m.CommunitiesPage })));
const ShareStudioPage = lazy(() => import('./pages/ShareStudioPage').then((m) => ({ default: m.ShareStudioPage })));
const AiAssistantPage = lazy(() => import('./pages/AiAssistantPage').then((m) => ({ default: m.AiAssistantPage })));
const CreatorHubPage = lazy(() => import('./pages/CreatorHubPage').then((m) => ({ default: m.CreatorHubPage })));
const ProfileSettingsPage = lazy(() => import('./pages/ProfileSettingsPage').then((m) => ({ default: m.ProfileSettingsPage })));
const AdminDashboardPage = lazy(() => import('./pages/AdminDashboardPage').then((m) => ({ default: m.AdminDashboardPage })));

const RouteFallback: React.FC = () => (
  <div style={{ maxWidth: 920, margin: '0 auto', padding: 12 }}>
    <LoadingBlock rows={3} />
  </div>
);

const AppRoutes: React.FC = () => {
  const { loading, user, profile } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const restoredOnceRef = useRef(false);

  // Persist current route + query string (e.g. /chats?c=...) so Android OS process restarts resume smoothly
  useEffect(() => {
    if (!user?.id) return;
    const full = `${location.pathname}${location.search}`;
    saveLastRoute(full);
  }, [user?.id, location.pathname, location.search]);

  // WhatsApp-style cold-restart restoration: if the OS restarted the app at '/' with an active session, return to last open screen
  useEffect(() => {
    if (loading || restoredOnceRef.current) return;
    restoredOnceRef.current = true;
    if (!user?.id) return;
    if (location.pathname === '/' && !location.search) {
      const saved = getSavedLastRoute();
      if (saved && saved !== '/' && !saved.startsWith('/auth')) {
        navigate(saved, { replace: true });
      }
    }
  }, [loading, user?.id, location.pathname, location.search, navigate]);

  // Track mobile soft keyboard state so chat layout keeps the composer visible above the keyboard
  useEffect(() => bindMobileKeyboardClass(), []);

  // Android hardware / gesture Back button: dismiss open dialog -> navigate back -> minimize on root
  useEffect(() => {
    let dispose: (() => void) | undefined;
    void listenAndroidBackButton((canGoBack) => {
      const openDialog = document.querySelector('[role="dialog"]');
      if (openDialog) {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        return;
      }
      const isRootRoute = location.pathname === '/' || location.pathname === '/auth';
      if (!isRootRoute) {
        if (canGoBack && window.history.length > 1) {
          navigate(-1);
        } else {
          navigate('/', { replace: true });
        }
        return;
      }
      void minimizeOrExitAndroidApp();
    }).then((cleanup) => {
      dispose = cleanup;
    });
    return () => {
      dispose?.();
    };
  }, [location.pathname, navigate]);

  // Keep route transitions crisp by resetting content scroll on non-chat route changes
  useEffect(() => {
    if (location.pathname.startsWith('/chats')) return;
    const scroller = document.querySelector('.z-content');
    if (scroller) scroller.scrollTop = 0;
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [location.pathname]);

  if (loading) {
    return <SplashScreen />;
  }

  // Mandatory username onboarding gate for new Google OAuth / Email users and existing auto-generated zunivo_* accounts
  const bypassOnboarding =
    location.pathname === '/onboarding' ||
    location.pathname.startsWith('/auth');
  if (user && profile && profile.username_confirmed === false && !bypassOnboarding) {
    return <Navigate to="/onboarding" replace />;
  }

  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/auth" element={<AuthPage />} />
        <Route path="/auth/callback" element={<AuthCallbackPage />} />
        <Route path="/auth/reset-password" element={<ResetPasswordPage />} />
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route path="/" element={<AppShell><HomeFeedPage /></AppShell>} />
        <Route path="/explore" element={<AppShell><HomeFeedPage exploreMode /></AppShell>} />
        <Route path="/friends" element={<AppShell><FriendsPage /></AppShell>} />
        <Route path="/blocked" element={<AppShell><BlockedUsersPage /></AppShell>} />
        <Route path="/u/:identifier" element={<AppShell><PublicProfilePage /></AppShell>} />
        <Route path="/chats" element={<AppShell noPad><ChatsPage /></AppShell>} />
        <Route path="/calls" element={<AppShell><CallsPage /></AppShell>} />
        <Route path="/meetings" element={<AppShell><CallsPage initialTab="meetings" /></AppShell>} />
        <Route path="/channels" element={<AppShell><ChannelsPage /></AppShell>} />
        <Route path="/ecosystem" element={<AppShell><EcosystemHubPage /></AppShell>} />
        <Route path="/vault" element={<AppShell><EcosystemHubPage initialTab="vault" /></AppShell>} />
        <Route path="/innovation" element={<AppShell><InnovationStudioPage /></AppShell>} />
        <Route path="/language-bridge" element={<AppShell><InnovationStudioPage initialTab="language" /></AppShell>} />
        <Route path="/privacy-room" element={<AppShell><InnovationStudioPage initialTab="privacy" /></AppShell>} />
        <Route path="/timeline" element={<AppShell><InnovationStudioPage initialTab="timeline" /></AppShell>} />
        <Route path="/share-hub" element={<AppShell><InnovationStudioPage initialTab="sharehub" /></AppShell>} />
        <Route path="/clips" element={<AppShell><ClipsPage /></AppShell>} />
        <Route path="/stories" element={<AppShell><StoriesPage /></AppShell>} />
        <Route path="/live" element={<AppShell><LivePage /></AppShell>} />
        <Route path="/communities" element={<AppShell><CommunitiesPage /></AppShell>} />
        <Route path="/share-studio" element={<AppShell><ShareStudioPage /></AppShell>} />
        <Route path="/ai" element={<AppShell><AiAssistantPage /></AppShell>} />
        <Route path="/creator" element={<AppShell><CreatorHubPage /></AppShell>} />
        <Route path="/profile" element={<AppShell><ProfileSettingsPage initialTab="profile" /></AppShell>} />
        <Route path="/devices" element={<AppShell><ProfileSettingsPage initialTab="devices" /></AppShell>} />
        <Route path="/settings" element={<AppShell><ProfileSettingsPage initialTab="settings" /></AppShell>} />
        <Route path="/notifications" element={<AppShell><ProfileSettingsPage initialTab="notifications" /></AppShell>} />
        <Route path="/admin" element={<AppShell><AdminDashboardPage /></AppShell>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
};

export const App: React.FC = () => (
  <ThemeProvider>
    <AuthProvider>
      <CallProvider>
        <BrowserRouter>
          <AppRoutes />
          <GlobalCallOverlay />
        </BrowserRouter>
      </CallProvider>
    </AuthProvider>
  </ThemeProvider>
);

export default App;
