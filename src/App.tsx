import React, { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ThemeProvider } from './contexts/ThemeContext';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { AppShell } from './components/AppShell';
import { SplashScreen } from './components/BrandMark';
import { AuthPage } from './pages/AuthPage';
import { HomeFeedPage } from './pages/HomeFeedPage';
import { ChatsPage } from './pages/ChatsPage';
import { CallsPage } from './pages/CallsPage';
import { ClipsPage } from './pages/ClipsPage';
import { StoriesPage } from './pages/StoriesPage';
import { LivePage } from './pages/LivePage';
import { CommunitiesPage } from './pages/CommunitiesPage';
import { ShareStudioPage } from './pages/ShareStudioPage';
import { AiAssistantPage } from './pages/AiAssistantPage';
import { CreatorHubPage } from './pages/CreatorHubPage';
import { ProfileSettingsPage } from './pages/ProfileSettingsPage';
import { AdminDashboardPage } from './pages/AdminDashboardPage';

const AppRoutes: React.FC = () => {
  const { loading } = useAuth();
  const [splashDone, setSplashDone] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setSplashDone(true), 750);
    return () => clearTimeout(t);
  }, []);

  if (loading || !splashDone) {
    return <SplashScreen />;
  }

  return (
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
