// A non-secret, tab-local sign-out marker prevents an existing IdP session from
// silently signing a user back in after an explicit local sign-out.
const signedOutKey = 'platform.oidc.signed-out.v1';
export function createAuthRouting({ session, storage, navigate, pageUrl = globalThis.location?.href }) {
  let attempted = false;
  // Direct sign-in from /login: at most once per page, never after a failed callback.
  let autoUsed = false, callbackFailed = false;
  const store = () => storage === undefined ? globalThis.sessionStorage : storage;
  // This URL flag can only suppress restoration, never authenticate or redirect.
  try {
    const page = new URL(pageUrl);
    if (page.pathname === '/login' && page.searchParams.get('signed_out') === '1') {
      attempted = true;
      try { store().setItem(signedOutKey, '1'); } catch { /* Keep the flag in the address. */ }
    }
  } catch { /* No browser location in isolated callers. */ }
  session.subscribe(state => { if (state.status === 'authenticated') attempted = true; });
  // Automatic authorization requires a functioning logout marker, not just readable storage,
  // so an explicit sign-out can never be silently undone.
  const markerAllowsAutomatic = () => {
    try {
      const tab = store();
      if (tab.getItem(signedOutKey) !== null) return false;
      tab.setItem(signedOutKey, '1');
      if (tab.getItem(signedOutKey) !== '1') return false;
      tab.removeItem(signedOutKey);
      return tab.getItem(signedOutKey) === null;
    } catch { return false; }
  };
  return {
    async protectedRoute(target) {
      if (session.getAccessToken() !== null) { attempted = true; return true; }
      if (attempted || session.snapshot().status !== 'unauthenticated') return '/login';
      attempted = true;
      try {
        if (!markerAllowsAutomatic()) return '/login';
        await session.login(target);
        return false;
      } catch { return '/login'; }
    },
    /** Opens the identity provider sign-in form without an intermediate click, unless the user
     *  explicitly signed out (that choice must stick) or this page already failed a callback. */
    async autoLogin() {
      if (autoUsed || callbackFailed || attempted || session.snapshot().status !== 'unauthenticated') return false;
      autoUsed = true; attempted = true;
      if (!markerAllowsAutomatic()) return false;
      await session.login('/');
      return true;
    },
    async login() {
      // If storage is denied, PKCE itself fails closed; never bypass it.
      store().removeItem(signedOutKey);
      await session.login('/');
    },
    async callback(href) {
      attempted = true;
      try { await navigate(await session.callback(href)); return true; }
      catch { callbackFailed = true; await navigate('/login'); return false; }
    },
    async logout() {
      attempted = true;
      let saved = false;
      try {
        store().setItem(signedOutKey, '1');
        saved = store().getItem(signedOutKey) === '1';
      } catch { /* Local revocation must still run. */ }
      try {
        // Never replace an initiated IdP end-session navigation with a local route.
        if (await session.logout()) return;
      } catch {
        await navigate(saved ? '/' : '/login?signed_out=1');
        throw Error('Identity provider logout unavailable');
      }
      await navigate(saved ? '/' : '/login?signed_out=1');
      if (!saved) throw Error('Identity provider logout unavailable');
    },
  };
}
