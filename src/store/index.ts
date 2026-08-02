import { create } from 'zustand';

interface AppState {
  isAuthLoading: boolean;
  setAuthLoading: (isLoading: boolean) => void;
  theme: 'light' | 'dark' | 'system';
  setTheme: (theme: 'light' | 'dark' | 'system') => void;
}

export const useAppStore = create<AppState>((set) => ({
  isAuthLoading: true,
  setAuthLoading: (isLoading) => set({ isAuthLoading: isLoading }),
  theme: 'system',
  setTheme: (theme) => set({ theme }),
}));
