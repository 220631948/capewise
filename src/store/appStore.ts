import { create } from 'zustand';
import { User } from 'firebase/auth';

export type Theme = 'light' | 'dark' | 'system';

interface AppState {
  user: User | null;
  isAuthenticated: boolean;
  authLoading: boolean;
  googleAccessToken: string | null;
  theme: Theme;
  isMapFullscreen: boolean;
  
  // Actions
  setAuth: (user: User | null, googleAccessToken?: string | null) => void;
  setAuthLoading: (loading: boolean) => void;
  setTheme: (theme: Theme) => void;
  setIsMapFullscreen: (fullscreen: boolean) => void;
  logout: () => void;
}

export const useAppStore = create<AppState>((set) => ({
  user: null,
  isAuthenticated: false,
  authLoading: true,
  googleAccessToken: null,
  theme: (localStorage.getItem('vite-ui-theme') as Theme) || 'system',
  isMapFullscreen: false,

  setAuth: (user, googleAccessToken = null) => set({
    user,
    isAuthenticated: !!user,
    googleAccessToken,
    authLoading: false,
  }),
  setAuthLoading: (loading) => set({ authLoading: loading }),
  setTheme: (theme) => {
    localStorage.setItem('vite-ui-theme', theme);
    set({ theme });
  },
  setIsMapFullscreen: (fullscreen) => set({ isMapFullscreen: fullscreen }),
  logout: () => set({
    user: null,
    isAuthenticated: false,
    googleAccessToken: null,
  }),
}));
