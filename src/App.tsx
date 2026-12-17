import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Logo, Spinner } from './components/ui';
import { Shell } from './components/Shell';
import { CreateRoom, DJStudio, Friends, History, Home, JoinRoom, Library, ListeningRoom, Playlists, PlaylistDetail, Profile, RoomLayout, Rooms, Settings, Welcome } from './routes';
import { AuthProvider, useAuth } from './state/auth';
import { PlayerProvider } from './state/player';
import { SocketProvider } from './state/socket';
import { ToastProvider } from './state/toast';

function FullScreenLoader() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] text-[var(--text)]">
      <div className="flex flex-col items-center gap-4">
        <Logo size="lg" />
        <Spinner size={22} className="text-violet-400" />
      </div>
    </div>
  );
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <FullScreenLoader />;
  if (!user) {
    const next = `${location.pathname}${location.search}`;
    return <Navigate to={next && next !== '/' ? `/welcome?next=${encodeURIComponent(next)}` : '/welcome'} replace />;
  }
  return <>{children}</>;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/welcome" element={<Welcome />} />

      {/* App chrome: sidebar / mobile tabs / MiniPlayer */}
      <Route
        element={
          <RequireAuth>
            <Shell />
          </RequireAuth>
        }
      >
        <Route path="/" element={<Home />} />
        <Route path="/library" element={<Library />} />
        <Route path="/playlists" element={<Playlists />} />
        <Route path="/playlists/:id" element={<PlaylistDetail />} />
        <Route path="/create-room" element={<CreateRoom />} />
        <Route path="/join" element={<JoinRoom />} />
        <Route path="/rooms" element={<Rooms />} />
        <Route path="/friends" element={<Friends />} />
        <Route path="/profile" element={<Profile />} />
        <Route path="/history" element={<History />} />
        <Route path="/settings" element={<Settings />} />
      </Route>

      {/* Immersive room: no app chrome. Index = Listening Room, /dj = DJ Studio */}
      <Route
        path="/room/:code"
        element={
          <RequireAuth>
            <RoomLayout />
          </RequireAuth>
        }
      >
        <Route index element={<ListeningRoom />} />
        <Route path="dj" element={<DJStudio />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <SocketProvider>
            <PlayerProvider>
              <AppRoutes />
            </PlayerProvider>
          </SocketProvider>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
