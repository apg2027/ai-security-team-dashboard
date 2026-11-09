"use client";

import { createContext, useContext, type ReactNode } from 'react';

interface AuthContextValue {
  token: string | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  user: { name?: string; email?: string; picture?: string } | null;
  setToken: (token: string) => void;
  clearToken: () => void;
  getToken: () => Promise<string>;
  login: (turnstileToken?: string, options?: { connection?: string; screenHint?: 'login' | 'signup' }) => void;
  adminLogin: (turnstileToken?: string, options?: { connection?: string; screenHint?: 'login' | 'signup' }) => void;
  logout: () => void;
}

const noop = () => {};

// This copy runs inside a dashboard one person uses on their own Mac, so there is no
// sign-in: the app always opens as that person. The interface stays so callers don't change.
const LOCAL_AUTH: AuthContextValue = {
  token: null, isLoading: false, isAuthenticated: true, user: { name: 'You' },
  setToken: noop, clearToken: noop, getToken: async () => '',
  login: noop, adminLogin: noop, logout: noop,
};

const Context = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  return <Context.Provider value={LOCAL_AUTH}>{children}</Context.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(Context);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
