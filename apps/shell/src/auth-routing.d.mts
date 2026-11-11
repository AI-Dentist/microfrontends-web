import type { AuthSession } from './auth-session.mjs';
export function createAuthRouting(options: {
  session: AuthSession;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  pageUrl?: string;
  navigate: (path: string) => Promise<unknown>;
}): {
  protectedRoute(target: string): Promise<boolean | string>;
  login(): Promise<void>;
  callback(href: string): Promise<boolean>;
  logout(): Promise<void>;
};
