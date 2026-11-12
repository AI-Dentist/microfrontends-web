import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto as crypto } from 'node:crypto';
import { createAuthSession } from '../src/auth-session.mjs';
import { createAuthRouting } from '../src/auth-routing.mjs';

const key = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...await crypto.subtle.exportKey('jwk', key.publicKey), kid: 'test', alg: 'RS256', use: 'sig' };
const oidc = { issuer: 'https://login.example/realm', clientId: 'mf-erp', redirectUri: 'https://shell.example/auth/callback', postLogoutRedirectUri: 'https://shell.example/', scopes: ['openid', 'profile'], apiAudiences: ['ms-erp', 'ms2-clinico-ia', 'ms3-agenda-stock'] };
const metadata = { issuer: oidc.issuer, authorization_endpoint: 'https://login.example/auth', token_endpoint: 'https://login.example/token', jwks_uri: 'https://login.example/certs', end_session_endpoint: 'https://login.example/logout' };
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
async function sign(claims, header = {}) {
  const data = `${encode({ alg: 'RS256', kid: 'test', ...header })}.${encode(claims)}`;
  return data + '.' + Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key.privateKey, new TextEncoder().encode(data))).toString('base64url');
}
function deferred() { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; }
function fixture(options = {}) {
  let time = 1_000_000, transaction, tokenCalls = 0;
  const stored = new Map(), requests = [], navigations = [], history = [], timers = new Map();
  let timerId = 0;
  const storage = { getItem: k => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v), removeItem: k => stored.delete(k) };
  const f = {
    stored, requests, navigations, history, timers, storage,
    now: () => time, advance: n => { time += n; },
    get tokenCalls() { return tokenCalls; }, get tx() { return transaction; },
    tokenResponse: undefined,
    async tokens({ sub = 'person', nonce = transaction?.nonce, roles = ['ODONTOLOGO', 'RECEPCIONISTA'], id = true, header = {}, ...changes } = {}) {
      const common = { iss: oidc.issuer, sub, iat: Math.floor(time / 1000), exp: Math.floor(time / 1000) + 120, ...changes };
      return { token_type: 'Bearer', access_token: await sign({ ...common, aud: oidc.apiAudiences, azp: oidc.clientId, realm_access: { roles } }), ...(id ? { id_token: await sign({ ...common, aud: oidc.clientId, nonce }, header) } : {}), refresh_token: 'synthetic-refresh-' + tokenCalls };
    },
  };
  const fetch = async (href, init) => {
    requests.push({ href, init });
    if (href.endsWith('/.well-known/openid-configuration')) return { ok: true, json: async () => options.metadata ?? metadata };
    if (href === metadata.jwks_uri) return { ok: true, json: async () => ({ keys: [jwk] }) };
    if (href === metadata.token_endpoint) { tokenCalls++; return { ok: true, json: async () => f.tokenResponse ? f.tokenResponse() : f.tokens() }; }
    throw Error('Unexpected protocol URL');
  };
  f.newSession = () => createAuthSession({ oidc: options.unconfigured ? undefined : oidc, pageUrl: 'https://shell.example/', storage, history: { replaceState: (_, __, href) => history.push(href) }, crypto, fetch, now: f.now,
    navigate: href => { navigations.push(href); const u = new URL(href); if (options.failLogout && u.pathname === '/logout') throw Error('Navigation unavailable'); if (u.pathname === '/auth') transaction = JSON.parse([...stored.values()][0]); },
    setTimer: (fn, ms) => { const id = ++timerId; timers.set(id, { fn, ms }); return id; }, clearTimer: id => timers.delete(id), timeoutMs: 5000 });
  f.session = f.newSession();
  f.login = async () => { await f.session.login('/clinical?tab=1'); return new URL(navigations.at(-1)); };
  f.callback = (extra = '') => f.session.callback(`${oidc.redirectUri}?code=synthetic-code&state=${transaction.state}${extra}`);
  f.authenticated = async () => { await f.login(); await f.callback(); };
  return f;
}
async function requested(f, count) {
  for (let i = 0; i < 100 && f.tokenCalls < count; i++) await Promise.resolve();
  assert.equal(f.tokenCalls, count, 'controlled token request must be in flight');
}
function closed(f) {
  assert.equal(f.session.getAccessToken(), null);
  assert.equal(f.session.snapshot().status === 'authenticated', false);
  assert.deepEqual(f.session.snapshot().roles, []);
  assert.equal(f.session.snapshot().subject, null);
  assert.equal(f.stored.size, 0);
}
for (const configured of [false, true]) test(`denied global storage getter allows ${configured ? 'configured' : 'unconfigured'} startup`, async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const requests = [], navigations = [], history = [];
  let reads = 0;
  try {
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get() {
      reads++;
      throw new DOMException('Storage denied', 'SecurityError');
    } });
    const session = createAuthSession({ oidc: configured ? oidc : undefined,
      pageUrl: 'https://shell.example/', crypto,
      fetch: async href => {
        requests.push(href);
        assert.equal(href, oidc.issuer + '/.well-known/openid-configuration');
        return { ok: true, json: async () => metadata };
      },
      navigate: href => navigations.push(href),
      history: { replaceState: (_, __, href) => history.push(href) },
    });
    const expected = { status: configured ? 'unauthenticated' : 'unconfigured', subject: null, roles: [] };
    assert.deepEqual(session.snapshot(), expected);
    assert.equal(session.getAccessToken(), null);
    assert.deepEqual(requests, []);
    assert.deepEqual(navigations, []);
    assert.equal(reads, 0, 'startup does not need storage');
    await assert.rejects(session.login('/erp'), { message: 'Authentication failed. Please sign in again.' });
    assert.deepEqual(session.snapshot(), expected);
    assert.equal(session.getAccessToken(), null);
    assert.deepEqual(requests, configured ? [oidc.issuer + '/.well-known/openid-configuration'] : []);
    assert.deepEqual(navigations, []);
    if (configured) {
      assert.ok(reads > 0, 'PKCE persistence encounters the denied getter');
      await assert.rejects(session.callback(oidc.redirectUri + '?code=synthetic&state=missing'));
      assert.deepEqual(history, ['/auth/callback']);
      assert.deepEqual(session.snapshot(), expected);
      assert.equal(session.getAccessToken(), null);
      assert.equal(requests.length, 1, 'no token exchange without persisted PKCE');
      assert.deepEqual(navigations, []);
    } else assert.equal(reads, 0);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'sessionStorage', descriptor);
    else delete globalThis.sessionStorage;
    assert.deepEqual(Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage'), descriptor);
  }
});
test('missing OIDC is unconfigured and never reads legacy storage or fetches', async () => {
  const f = fixture({ unconfigured: true });
  f.storage.getItem = () => { throw Error('No legacy reads'); };
  assert.equal(f.session.snapshot().status, 'unconfigured');
  assert.equal(f.session.getAccessToken(), null);
  await assert.rejects(f.session.login('/erp'));
  assert.equal(f.requests.length, 0);
});
test('PKCE S256, state/nonce and one short-lived transaction only; synchronous getter; replay rejected', async () => {
  const f = fixture(); const u = await f.login();
  assert.equal(u.searchParams.get('response_type'), 'code');
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(u.searchParams.get('scope'), 'openid profile');
  assert.equal(f.stored.size, 1);
  assert.ok(f.tx.state.length >= 32 && f.tx.nonce.length >= 32 && f.tx.verifier.length >= 43);
  const challenge = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(f.tx.verifier))).toString('base64url');
  assert.equal(u.searchParams.get('code_challenge') === challenge, true);
  assert.ok(f.tx.expiresAt - f.now() <= 300000);
  assert.deepEqual(Object.keys(f.tx).sort(), ['expiresAt', 'nonce', 'returnPath', 'state', 'verifier']);
  const path = await f.callback(); assert.equal(path, '/clinical?tab=1');
  assert.equal(f.session.snapshot().status, 'authenticated');
  assert.equal(typeof f.session.getAccessToken(), 'string');
  assert.deepEqual(f.session.snapshot().roles, ['ODONTOLOGO', 'RECEPCIONISTA']);
  assert.equal(f.stored.size, 0);
  const body = f.requests.find(r => r.init?.method === 'POST').init.body;
  assert.equal(body.get('grant_type'), 'authorization_code');
  assert.equal(body.get('redirect_uri'), oidc.redirectUri);
  assert.equal(body.get('code_verifier') === f.tx.verifier, true);
  await assert.rejects(f.callback()); closed(f);
  assert.equal(f.tokenCalls, 1);
  assert.ok(f.history.every(h => !/[?]/.test(h)));
});
for (const [name, url, advance] of [
  ['missing state', () => `${oidc.redirectUri}?code=c`],
  ['bad state', () => `${oidc.redirectUri}?code=c&state=bad`],
  ['duplicate state', tx => `${oidc.redirectUri}?code=c&state=${tx.state}&state=${tx.state}`],
  ['duplicate code', tx => `${oidc.redirectUri}?code=c&code=d&state=${tx.state}`],
  ['error plus code', tx => `${oidc.redirectUri}?code=c&error=denied&state=${tx.state}`],
  ['expired state', tx => `${oidc.redirectUri}?code=c&state=${tx.state}`, 300001],
  ['foreign callback', tx => `https://evil.example/auth/callback?code=c&state=${tx.state}`],
  ['fragment credentials', tx => `${oidc.redirectUri}?code=c&state=${tx.state}#code=d`],
]) test(`callback rejects ${name} before token exchange or UI privilege`, async () => {
  const f = fixture(); await f.login(); if (advance) f.advance(advance);
  const statuses = []; f.session.subscribe(s => statuses.push(s.status));
  await assert.rejects(f.session.callback(url(f.tx))); closed(f);
  assert.equal(f.tokenCalls, 0);
  assert.equal(statuses.includes('authenticated'), false);
  assert.equal(f.history.at(-1), '/auth/callback');
});
for (const [name, change] of [
  ['nonce', { nonce: 'other' }], ['expiry', { exp: 1000 }], ['signature algorithm', { header: { alg: 'none' } }], ['subject claim', { sub: '' }],
]) test(`invalid signed response (${name}) never creates a session or token storage`, async () => {
  const f = fixture(); await f.login(); f.tokenResponse = () => f.tokens(change);
  let privileged = false; f.session.subscribe(s => { privileged ||= s.status === 'authenticated'; });
  await assert.rejects(f.callback()); closed(f);
  assert.equal(privileged, false); assert.equal(f.tokenCalls, 1);
});
test('untrusted discovery fails before navigation, JWKS or token privileges', async () => {
  const f = fixture({ metadata: { ...metadata, jwks_uri: 'https://evil.example/jwks' } });
  await assert.rejects(f.login()); closed(f);
  assert.equal(f.requests.length, 1); assert.equal(f.navigations.length, 0);
});
test('unsafe return path never creates transaction or network traffic', async () => {
  for (const path of ['//evil.example', 'https://evil.example', '/\\evil', '/auth/callback?code=c']) {
    const f = fixture(); await assert.rejects(f.session.login(path)); closed(f); assert.equal(f.requests.length, 0);
  }
});
test('refresh single flight rotates in RAM; omitted refreshed ID/nonce allowed', async () => {
  const f = fixture(); await f.authenticated();
  const wait = deferred(); f.tokenResponse = () => wait.promise;
  const first = f.session.refresh(), second = f.session.refresh();
  assert.equal(first === second, true);
  wait.resolve(await f.tokens({ id: false })); await Promise.all([first, second]);
  assert.equal(f.tokenCalls, 2); assert.equal(f.stored.size, 0);
  assert.equal(f.session.snapshot().status, 'authenticated');
  f.tokenResponse = () => f.tokens({ nonce: undefined }); await f.session.refresh();
  const posts = f.requests.filter(r => r.init?.method === 'POST');
  assert.equal(posts[2].init.body.get('refresh_token') === 'synthetic-refresh-2', true, 'next exchange uses rotated refresh token');
  assert.equal(f.session.snapshot().status, 'authenticated');
});
test('logout clears gates before navigation; late refresh cannot resurrect principal', async () => {
  const f = fixture(); await f.authenticated(); const wait = deferred(); f.tokenResponse = () => wait.promise;
  const pending = f.session.refresh().catch(() => {}); await requested(f, 2);
  await f.session.logout(); closed(f);
  const u = new URL(f.navigations.at(-1));
  assert.equal(u.origin + u.pathname, metadata.end_session_endpoint);
  assert.equal(u.searchParams.get('post_logout_redirect_uri'), oidc.postLogoutRedirectUri);
  assert.equal(u.searchParams.get('client_id'), oidc.clientId);
  assert.equal(u.searchParams.has('id_token_hint'), true); assert.equal(u.searchParams.has('redirect_uri'), false);
  wait.resolve(await f.tokens()); await pending.catch(() => {}); closed(f);
});
test('late prior-principal refresh cannot clear or replace a new login', async () => {
  const f = fixture(); await f.authenticated(); const wait = deferred(); f.tokenResponse = () => wait.promise;
  const pending = f.session.refresh().catch(() => {}); await requested(f, 2);
  f.tokenResponse = () => f.tokens({ sub: 'new-person' }); await f.authenticated();
  wait.resolve(await f.tokens({ sub: 'person' })); await pending.catch(() => {});
  assert.equal(f.session.snapshot().subject, 'new-person'); assert.equal(f.stored.size, 0);
});
test('refresh principal change or rejection clears all grants', async () => {
  for (const response of [f => f.tokens({ sub: 'other' }), () => Promise.reject(Error('Rejected'))]) {
    const f = fixture(); await f.authenticated(); f.tokenResponse = () => response(f);
    await assert.rejects(f.session.refresh()); closed(f);
  }
});
test('expiry immediately clears synchronous getter, roles, and notifies mount owners', async () => {
  const f = fixture(); await f.authenticated(); const states = []; f.session.subscribe(s => states.push(s.status));
  f.advance(120000); closed(f); assert.equal(states.at(-1), 'unauthenticated');
});
test('storage removal failure cannot keep UI grants alive on logout', async () => {
  const f = fixture(); await f.authenticated();
  const states = []; f.session.subscribe(s => states.push(s.status));
  f.storage.removeItem = () => { throw Error('Storage denied'); };
  await f.session.logout().catch(() => {});
  assert.equal(f.session.getAccessToken(), null);
  assert.equal(states.at(-1), 'unauthenticated');
  assert.equal(f.session.snapshot().subject, null);
});
test('protected reload initiates one PKCE authorization and valid callback restores the original route', async () => {
  const f = fixture(); const destinations = [];
  await f.authenticated();
  assert.equal(f.session.snapshot().status, 'authenticated');
  assert.equal(f.stored.size, 0);
  f.session = f.newSession(); f.navigations.length = 0;
  const options = { session: f.session, storage: f.storage, navigate: async path => destinations.push(path) };
  const routing = createAuthRouting(options);
  assert.equal(f.session.getAccessToken(), null);
  assert.equal(await routing.protectedRoute('/clinical?tab=1'), false);
  assert.equal(f.navigations.length, 1);
  const authorization = new URL(f.navigations[0]);
  assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(authorization.searchParams.has('prompt'), false);
  assert.equal(authorization.searchParams.has('max_age'), false);
  assert.equal(await routing.protectedRoute('/clinical?tab=1'), '/login');
  assert.equal(f.navigations.length, 1);
  f.session = f.newSession();
  const callbackRouting = createAuthRouting({ ...options, session: f.session });
  await callbackRouting.callback(`${oidc.redirectUri}?code=synthetic-code&state=${f.tx.state}`);
  assert.deepEqual(destinations, ['/clinical?tab=1']);
  assert.equal(f.session.snapshot().status, 'authenticated');
  assert.equal(f.stored.size, 0);
  assert.equal(await callbackRouting.protectedRoute('/clinical'), true);
});
test('cancelled callback and failed discovery stop at login without another authorization', async () => {
  const f = fixture(); const destinations = [];
  const routing = createAuthRouting({ session: f.session, storage: f.storage, navigate: async path => destinations.push(path) });
  await routing.protectedRoute('/erp');
  await routing.callback(`${oidc.redirectUri}?error=access_denied&state=${f.tx.state}`);
  assert.deepEqual(destinations, ['/login']); assert.equal(f.tokenCalls, 0);
  assert.equal(await routing.protectedRoute('/erp'), '/login'); assert.equal(f.navigations.length, 1);
  const bad = fixture({ metadata: { ...metadata, jwks_uri: 'https://evil.example/jwks' } });
  const failed = createAuthRouting({ session: bad.session, storage: bad.storage, navigate: async () => {} });
  assert.equal(await failed.protectedRoute('/erp'), '/login');
  assert.equal(await failed.protectedRoute('/erp'), '/login'); assert.equal(bad.navigations.length, 0);
});
test('logout suppresses automatic restoration across reload; explicit sign in remains available', async () => {
  const f = fixture(); const destinations = [];
  const options = { session: f.session, storage: f.storage, navigate: async path => destinations.push(path) };
  const routing = createAuthRouting(options);
  await f.authenticated(); await routing.logout();
  const count = f.navigations.length;
  const reloaded = createAuthRouting(options);
  assert.equal(await reloaded.protectedRoute('/erp'), '/login'); assert.equal(f.navigations.length, count);
  await reloaded.login(); assert.equal(f.navigations.length, count + 1);
  await reloaded.callback(`${oidc.redirectUri}?code=synthetic-code&state=${f.tx.state}`);
  assert.equal(destinations.at(-1), '/'); assert.equal(f.session.snapshot().status, 'authenticated');
});
test('S8 independent: marker write failure must not skip federated Sign out', async () => {
  const f = fixture(); await f.authenticated(); f.navigations.length = 0;
  const set = f.storage.setItem;
  f.storage.setItem = (k, v) => { if (k === 'platform.oidc.signed-out.v1') throw Error('Transient denial'); return set(k, v); };
  const r = createAuthRouting({ session: f.session, storage: f.storage, navigate: async () => {} });
  await r.logout().catch(() => {});
  assert.equal(f.session.getAccessToken(), null);
  assert.deepEqual(f.navigations.map(h => new URL(h).origin + new URL(h).pathname), [metadata.end_session_endpoint]);
});
test('when IdP logout cannot start, transient marker failure falls back to a local suppression URL', async () => {
  const f = fixture({ failLogout: true }); await f.authenticated();
  const originalSet = f.storage.setItem, destinations = [];
  f.storage.setItem = (key, value) => {
    if (key === 'platform.oidc.signed-out.v1') throw Error('Transient denial');
    originalSet(key, value);
  };
  const options = { session: f.session, storage: f.storage, navigate: async path => destinations.push(path) };
  const routing = createAuthRouting(options);
  await routing.logout().catch(() => {});
  assert.equal(f.session.getAccessToken(), null);
  assert.equal(destinations.at(-1), '/login?signed_out=1');
  const count = f.navigations.length;
  f.storage.setItem = originalSet;
  f.session = f.newSession();
  const next = createAuthRouting({ ...options, session: f.session, pageUrl: 'https://shell.example' + destinations.at(-1) });
  assert.equal(await next.protectedRoute('/erp'), '/login');
  assert.equal(f.navigations.length, count);
  f.session = f.newSession();
  const later = createAuthRouting({ ...options, session: f.session, pageUrl: 'https://shell.example/erp' });
  assert.equal(await later.protectedRoute('/erp'), '/login');
  await later.login(); assert.equal(f.navigations.length, count + 1);
  await later.callback(`${oidc.redirectUri}?code=synthetic-code&state=${f.tx.state}`);
  assert.equal(destinations.at(-1), '/'); assert.equal(f.session.snapshot().status, 'authenticated');
});
test('storage rejecting the sign-out marker cannot trigger automatic SSO', async () => {
  const f = fixture(); await f.authenticated();
  const normalSet = f.storage.setItem;
  f.storage.setItem = (key, value) => {
    if (key === 'platform.oidc.signed-out.v1') throw Error('Marker denied');
    normalSet(key, value);
  };
  const options = { session: f.session, storage: f.storage, navigate: async () => {} };
  const routing = createAuthRouting(options);
  await routing.logout().catch(() => {});
  const count = f.navigations.length;
  f.session = f.newSession();
  const reloaded = createAuthRouting({ ...options, session: f.session });
  assert.equal(await reloaded.protectedRoute('/erp'), '/login');
  assert.equal(f.navigations.length, count);
  assert.equal(f.session.getAccessToken(), null);
  assert.equal(f.stored.size, 0);
  f.storage.setItem = normalSet;
});
test('unsafe automatic targets do not navigate or create a transaction', async () => {
  for (const target of ['//evil.example', 'https://evil.example', '/\\\\evil', '/auth/callback?code=x']) {
    const f = fixture();
    const routing = createAuthRouting({ session: f.session, storage: f.storage, navigate: async () => {} });
    assert.equal(await routing.protectedRoute(target), '/login');
    assert.equal(f.navigations.length, 0); assert.equal(f.stored.size, 0);
  }
});
test('bounded refresh clears grants and aborts even if network ignores cancellation', async () => {
  const f = fixture(); await f.authenticated(); const wait = deferred(); f.tokenResponse = () => wait.promise;
  const pending = f.session.refresh(); const rejection = assert.rejects(pending); await requested(f, 2);
  const timeout = [...f.timers.values()].find(t => t.ms === 5000);
  assert.ok(timeout); timeout.fn(); await rejection; closed(f);
  wait.resolve(await f.tokens()); await Promise.resolve(); closed(f);
});
test('direct sign-in: /login starts exactly one PKCE authorization when no session and no sign-out marker', async () => {
  const f = fixture();
  const routing = createAuthRouting({ session: f.session, storage: f.storage, navigate: async () => {} });
  assert.equal(await routing.autoLogin(), true);
  assert.equal(f.navigations.length, 1);
  const authorization = new URL(f.navigations[0]);
  assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(authorization.searchParams.has('prompt'), false);
  assert.equal(await routing.autoLogin(), false);
  assert.equal(f.navigations.length, 1, 'at most one automatic authorization per page');
});
test('direct sign-in never bypasses an explicit sign-out', async () => {
  const f = fixture();
  const options = { session: f.session, storage: f.storage, navigate: async () => {} };
  await f.authenticated(); await createAuthRouting(options).logout();
  const count = f.navigations.length;
  const reloaded = createAuthRouting(options);
  assert.equal(await reloaded.autoLogin(), false);
  assert.equal(f.navigations.length, count);
  assert.equal(await reloaded.protectedRoute('/'), '/login');
  assert.equal(f.navigations.length, count);
});
test('direct sign-in stops after a failed callback instead of looping', async () => {
  const f = fixture(); const destinations = [];
  const routing = createAuthRouting({ session: f.session, storage: f.storage, navigate: async path => destinations.push(path) });
  assert.equal(await routing.autoLogin(), true);
  await routing.callback(`${oidc.redirectUri}?error=access_denied&state=${f.tx.state}`);
  assert.deepEqual(destinations, ['/login']);
  assert.equal(await routing.autoLogin(), false);
  assert.equal(f.navigations.length, 1);
});
test('direct sign-in does nothing while already authenticated', async () => {
  const f = fixture(); await f.authenticated(); const count = f.navigations.length;
  const routing = createAuthRouting({ session: f.session, storage: f.storage, navigate: async () => {} });
  assert.equal(await routing.autoLogin(), false);
  assert.equal(f.navigations.length, count);
});
test('direct sign-in honours the signed_out address flag when the marker could not be stored', async () => {
  const f = fixture();
  const routing = createAuthRouting({ session: f.session, storage: f.storage, navigate: async () => {}, pageUrl: 'https://shell.example/login?signed_out=1' });
  assert.equal(await routing.autoLogin(), false);
  assert.equal(f.navigations.length, 0);
});
test('direct sign-in does not retry after protectedRoute already sent the user to /login on this page', async () => {
  const bad = fixture({ metadata: { ...metadata, jwks_uri: 'https://evil.example/jwks' } });
  const routing = createAuthRouting({ session: bad.session, storage: bad.storage, navigate: async () => {} });
  assert.equal(await routing.protectedRoute('/erp'), '/login');
  assert.equal(await routing.autoLogin(), false);
  assert.equal(bad.navigations.length, 0);
});
test('direct sign-in requires a working sign-out marker, like SSO restoration', async () => {
  const f = fixture();
  const storage = { getItem: () => null, setItem() { throw Error('denied'); }, removeItem() {} };
  const routing = createAuthRouting({ session: f.session, storage, navigate: async () => {} });
  assert.equal(await routing.autoLogin(), false);
  assert.equal(f.navigations.length, 0);
});
test('verifier repro: failed IdP logout + refused marker storage + /login?signed_out=1 issues no authorization', async () => {
  const f = fixture();
  const storage = { getItem: () => null, setItem() { throw Error('denied'); }, removeItem() {} };
  const routing = createAuthRouting({ session: f.session, storage, navigate: async () => {}, pageUrl: 'https://shell.example/login?signed_out=1' });
  assert.equal(await routing.protectedRoute('/'), '/login');
  assert.equal(await routing.autoLogin(), false);
  assert.equal(f.navigations.length, 0);
});
test('verifier regression: failed IdP logout plus rejected marker cannot restart automatic sign-in', async () => {
  const f = fixture({ failLogout: true });
  await f.authenticated();
  const set = f.storage.setItem;
  f.storage.setItem = (key, value) => {
    if (key === 'platform.oidc.signed-out.v1') throw Error('Marker denied');
    return set(key, value);
  };
  const destinations = [];
  const options = { session: f.session, storage: f.storage, navigate: async path => destinations.push(path) };
  await assert.rejects(createAuthRouting(options).logout(), { message: 'Identity provider logout unavailable' });
  assert.equal(destinations.at(-1), '/login?signed_out=1');
  const count = f.navigations.length;
  f.session = f.newSession();
  const next = createAuthRouting({ ...options, session: f.session, pageUrl: 'https://shell.example/login?signed_out=1' });
  assert.equal(await next.protectedRoute('/'), '/login');
  assert.equal(await next.autoLogin(), false);
  assert.equal(f.navigations.length, count);
});
test('verifier regression: callback failure suppresses autoLogin during failure navigation', async () => {
  const f = fixture();
  let duringNavigation;
  const routing = createAuthRouting({
    session: f.session, storage: f.storage,
    navigate: async path => { assert.equal(path, '/login'); duringNavigation = await routing.autoLogin(); },
  });
  assert.equal(await routing.callback(`${oidc.redirectUri}?error=access_denied&state=missing`), false);
  assert.equal(duringNavigation, false);
  assert.equal(f.navigations.length, 0);
});
