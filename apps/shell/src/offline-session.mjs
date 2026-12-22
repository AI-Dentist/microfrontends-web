/** Ephemeral consultation lifecycle over the tab's auth session; nothing is persisted. */
export function createOfflineSession(session, issuer) {
  const listeners = new Set();
  let principal = null, generation = 0;
  // Read the live state: a delivered one can be stale when a listener signs out mid-notification.
  session.subscribe(() => {
    const { status, subject } = session.snapshot();
    const next = status === 'authenticated' ? subject : null;
    if (next === principal) return;
    principal = next;
    generation++;
    for (const listener of listeners) {
      // A failing page must not interrupt revocation or the other listeners.
      try { listener(); } catch { /* Ignored. */ }
    }
  });
  return Object.freeze({
    getOnlineContext() {
      const token = session.getAccessToken();
      const snapshot = session.snapshot();
      if (!issuer || snapshot.status !== 'authenticated' || !snapshot.subject || !token) return null;
      // epoch stays the subject: persisted owner binding and PIN access depend on it.
      return { token, identityIssuer: issuer, identitySubject: snapshot.subject, epoch: snapshot.subject, sessionGeneration: generation };
    },
    subscribeSessionChange(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  });
}
