import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { AppearanceSettings, AudioUserSettings, AuthUser } from '../../shared/types';
import { api, errorMessage, getToken, setToken } from '../lib/api';

export type UserSettings = { audio: AudioUserSettings; appearance: AppearanceSettings };
const DEFAULT_SETTINGS: UserSettings = {
  audio: { defaultVolume: 0.85, defaultCrossfadeSec: 0, preferredOutput: 'default' },
  appearance: { theme: 'dark', reduceMotion: false, compactSidebar: false },
};

type AuthResponse = { token: string; user: AuthUser; settings: UserSettings };

type AuthContextValue = {
  user: AuthUser | null;
  settings: UserSettings;
  loading: boolean;
  register: (input: { username: string; passcode?: string; avatarColor?: string; avatarEmoji?: string }) => Promise<void>;
  login: (userId: string, passcode?: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshMe: () => Promise<void>;
  updateProfile: (patch: Record<string, unknown>) => Promise<AuthUser>;
  changePasscode: (currentPasscode: string, newPasscode: string) => Promise<void>;
  updateSettings: (patch: { audio?: Partial<AudioUserSettings>; appearance?: Partial<AppearanceSettings> }) => Promise<void>;
  setLocalUser: (user: AuthUser) => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

function mergeSettings(base: UserSettings, incoming: Partial<UserSettings> | undefined): UserSettings {
  return {
    audio: { ...base.audio, ...(incoming?.audio || {}) },
    appearance: { ...base.appearance, ...(incoming?.appearance || {}) },
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);

  const clearAuth = useCallback(() => {
    setToken(null);
    setUser(null);
    setSettings(DEFAULT_SETTINGS);
  }, []);

  const refreshMe = useCallback(async () => {
    if (!getToken()) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const data = await api<{ user: AuthUser; settings: UserSettings }>('/api/auth/me');
      setUser(data.user);
      setSettings(mergeSettings(DEFAULT_SETTINGS, data.settings));
    } catch {
      clearAuth();
    } finally {
      setLoading(false);
    }
  }, [clearAuth]);

  useEffect(() => {
    void refreshMe();
  }, [refreshMe]);

  useEffect(() => {
    const onUnauthorized = () => {
      clearAuth();
      setLoading(false);
    };
    window.addEventListener('syncup:unauthorized', onUnauthorized);
    return () => window.removeEventListener('syncup:unauthorized', onUnauthorized);
  }, [clearAuth]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = settings.appearance.theme === 'light' ? 'light' : 'dark';
    root.classList.toggle('reduce-motion', Boolean(settings.appearance.reduceMotion));
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', settings.appearance.theme === 'light' ? '#F5F4FB' : '#09090F');
  }, [settings.appearance.theme, settings.appearance.reduceMotion]);

  const acceptAuth = useCallback((data: AuthResponse) => {
    setToken(data.token);
    setUser(data.user);
    setSettings(mergeSettings(DEFAULT_SETTINGS, data.settings));
  }, []);

  const register = useCallback<AuthContextValue['register']>(
    async (input) => {
      try {
        const data = await api<AuthResponse>('/api/auth/register', { method: 'POST', body: input, skipAuth: true });
        acceptAuth(data);
      } catch (error) {
        throw new Error(errorMessage(error));
      }
    },
    [acceptAuth],
  );

  const login = useCallback<AuthContextValue['login']>(
    async (userId, passcode) => {
      try {
        const data = await api<AuthResponse>('/api/auth/login', { method: 'POST', body: { userId, passcode: passcode || '' }, skipAuth: true });
        acceptAuth(data);
      } catch (error) {
        throw new Error(errorMessage(error));
      }
    },
    [acceptAuth],
  );

  const logout = useCallback(async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      // Even if the host is unreachable, clear the local session.
    }
    clearAuth();
  }, [clearAuth]);

  const updateProfile = useCallback(async (patch: Record<string, unknown>) => {
    const data = await api<{ user: AuthUser; settings: UserSettings }>('/api/auth/profile', { method: 'PATCH', body: patch });
    setUser(data.user);
    return data.user;
  }, []);

  const changePasscode = useCallback(async (currentPasscode: string, newPasscode: string) => {
    await api('/api/auth/passcode', { method: 'POST', body: { currentPasscode, newPasscode } });
    setUser((prev) => (prev ? { ...prev, hasPasscode: newPasscode.length > 0 } : prev));
  }, []);

  const updateSettings = useCallback<AuthContextValue['updateSettings']>(
    async (patch) => {
      const previous = settings;
      const optimistic: UserSettings = {
        audio: { ...settings.audio, ...(patch.audio || {}) },
        appearance: { ...settings.appearance, ...(patch.appearance || {}) },
      };
      setSettings(optimistic);
      try {
        const data = await api<UserSettings>('/api/settings', { method: 'PATCH', body: patch });
        setSettings(mergeSettings(DEFAULT_SETTINGS, data));
      } catch (error) {
        setSettings(previous);
        throw new Error(errorMessage(error));
      }
    },
    [settings],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      settings,
      loading,
      register,
      login,
      logout,
      refreshMe,
      updateProfile,
      changePasscode,
      updateSettings,
      setLocalUser: setUser,
    }),
    [user, settings, loading, register, login, logout, refreshMe, updateProfile, changePasscode, updateSettings],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
