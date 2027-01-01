import React, { Suspense, lazy, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ThemeProvider } from './contexts/ThemeContext';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { AppShell } from './components/AppShell';
import { SplashScreen } from './components/BrandMark';
import { LoadingBlock } from './components/StatusViews';
import { HomeFeedPage } from './pages/HomeFeedPage';
import { AuthPage } from './pages/AuthPage';

// Code-split heavy routes for fast cold start & low-RAM Android device memory efficiency
const ChatsPage = lazy(() => import('./pages/ChatsPage').then((m) => ({ default: m.ChatsPage })));
const CallsPage = lazy(() => import('./pages/CallsPage').then((m) => ({ default: m.CallsPage })));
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
  const { loading } = useAuth();
  const [splashDone, setSplashDone] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setSplashDone(true), 260);
    return () => clearTimeout(t);
  }, []);

  if (loading || !splashDone) {
    return <SplashScreen />;
  }

  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/auth" element={<AuthPage />} />
        <Route path="/" element={<AppShell><HomeFeedPage /></AppShell>} />
        <Route path="/explore" element={<AppShell><HomeFeedPage exploreMode /></AppShell>} />
        <Route path="/chats" element={<AppShell noPad><ChatsPage /></AppShell>} />
        <Route path="/calls" element={<AppShell><CallsPage /></AppShell>} />
        <Route path="/clips" element={<AppShell><ClipsPage /></AppShell>} />
        <Route path="/stories" element={<AppShell><StoriesPage /></AppShell>} />
        <Route path="/live" element={<AppShell><LivePage /></AppShell>} />
        <Route path="/communities" element={<AppShell><CommunitiesPage /></AppShell>} />
        <Route path="/share-studio" element={<AppShell><ShareStudioPage /></AppShell>} />
        <Route path="/ai" element={<AppShell><AiAssistantPage /></AppShell>} />
        <Route path="/creator" element={<AppShell><CreatorHubPage /></AppShell>} />
        <Route path="/profile" element={<AppShell><ProfileSettingsPage initialTab="profile" /></AppShell>} />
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
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AuthProvider>
  </ThemeProvider>
);

export default App;
