'use client';

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
} from 'react';
import { apiFetch } from '@/lib/api';
import type { User } from '@/types/cineverse';

interface AuthContextValue {
  user: User | null;
  isLoading: boolean;
  isAuthModalOpen: boolean;
  authPrompt: string | null;
  openAuthModal: (prompt?: string, onAuthenticated?: () => void) => void;
  closeAuthModal: () => void;
  login: (email: string, password: string) => Promise<void>;
  signup: (payload: {
    name: string;
    email: string;
    phone?: string;
    password: string;
  }) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authPrompt, setAuthPrompt] = useState<string | null>(null);
  const onSuccessCallbackRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const token = localStorage.getItem('cineverse_token');
    if (!token) {
      setIsLoading(false);
      return;
    }

    apiFetch<{ user: User }>('/auth/me')
      .then((data) => setUser(data.user))
      .catch(() => {
        localStorage.removeItem('cineverse_token');
        setUser(null);
      })
      .finally(() => setIsLoading(false));
  }, []);

  const openAuthModal = useCallback((prompt?: string, onAuthenticated?: () => void) => {
    setAuthPrompt(prompt || null);
    onSuccessCallbackRef.current = onAuthenticated || null;
    setIsAuthModalOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    setIsAuthModalOpen(false);
    setAuthPrompt(null);
    onSuccessCallbackRef.current = null;
  }, []);

  const handleAuthSuccess = (loggedInUser: User, token: string) => {
    localStorage.setItem('cineverse_token', token);
    setUser(loggedInUser);
    setIsAuthModalOpen(false);
    setAuthPrompt(null);

    const callback = onSuccessCallbackRef.current;
    onSuccessCallbackRef.current = null;
    if (callback) {
      callback();
    }
  };

  const login = async (email: string, password: string) => {
    const data = await apiFetch<{ user: User; token: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    handleAuthSuccess(data.user, data.token);
  };

  const signup = async (payload: {
    name: string;
    email: string;
    phone?: string;
    password: string;
  }) => {
    const data = await apiFetch<{ user: User; token: string }>('/auth/signup', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    handleAuthSuccess(data.user, data.token);
  };

  const logout = () => {
    localStorage.removeItem('cineverse_token');
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        isAuthModalOpen,
        authPrompt,
        openAuthModal,
        closeAuthModal,
        login,
        signup,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}