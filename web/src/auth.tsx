import { createContext, useContext } from 'react';
import type { AuthMeResponse } from '@ai-roleplay/shared';

export interface OpenAuthOptions {
  mode?: 'login' | 'register';
  message?: string;
  onSuccess?: () => void;
}

export interface AuthContextValue {
  user: AuthMeResponse | null;
  isGuest: boolean;
  loading: boolean;
  /** 로그인/로그아웃 때 증가 — 화면 key로 써서 이전 사용자 캐시를 즉시 초기화 */
  epoch: number;
  openAuth: (opts?: OpenAuthOptions) => void;
  closeAuth: () => void;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('AuthContext is not provided');
  return ctx;
}
