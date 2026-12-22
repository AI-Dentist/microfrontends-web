import type { AuthSession } from './auth-session.mjs';
export interface OfflineOnlineContext {
  token: string;
  identityIssuer: string;
  identitySubject: string;
  epoch: string;
  /** Tab-local; never persist it. */
  sessionGeneration?: number;
}
export function createOfflineSession(
  session: Pick<AuthSession, 'getAccessToken' | 'snapshot' | 'subscribe'>,
  issuer: string | null,
): {
  getOnlineContext(): OfflineOnlineContext | null;
  subscribeSessionChange(listener: () => void): () => void;
};
