import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OFFLINE_ENTRY, OfflineWorkspacePage } from './offline-workspace.component';

const unavailable = 'No se pudo abrir el almacenamiento local.';

async function mount(expiry = Date.now() + 60_000, expireDuringRead = false, failStatus = false) {
  const locked = { status: 'locked', capabilities: [] as string[], actorVerified: false };
  let current = { ...locked, status: 'unlocked', capabilities: ['PATIENTS'], expiresAtMs: expiry };
  let invalidate = () => {};
  const unsubscribe = vi.fn();
  const store = {
    status: vi.fn(async () => { if (failStatus) throw Error('synthetic storage'); return current; }),
    subscribe: () => () => {},
    lock: vi.fn(() => current = { ...current, ...locked }),
    listCachedRecords: vi.fn(async () => {
      if (expireDuringRead) current = { ...current, ...locked };
      return [{ id: 'fixture', value: { nombres: 'NombreSintético' }, cachedAtMs: Date.now() }];
    }),
  };
  TestBed.configureTestingModule({ providers: [{ provide: OFFLINE_ENTRY, useValue: {
    endpoint: 'https://erp.invalid/graphql', getOnlineContext: () => null,
    subscribeSessionChange: (callback: () => void) => { invalidate = callback; return unsubscribe; },
  } }] });
  const fixture = TestBed.createComponent(OfflineWorkspacePage);
  Object.assign(fixture.componentInstance, { engine: async () => store, workspace: store });
  const text = () => { fixture.detectChanges(); return fixture.nativeElement.textContent as string; };
  fixture.detectChanges();
  await vi.waitFor(() => expect(failStatus ? store.status : store.listCachedRecords).toHaveBeenCalled());
  await fixture.whenStable();
  return { fixture, invalidate, unsubscribe, text, store };
}

afterEach(() => { TestBed.resetTestingModule(); vi.useRealTimers(); });

describe('lifetime of decrypted consultation rows', () => {
  it('explains a local storage failure at startup', async () => {
    const { text } = await mount(undefined, false, true);
    await vi.waitFor(() => expect(text()).toContain(unavailable));
  });

  it('explains a later storage failure while hiding rows, until a status read succeeds', async () => {
    const { text, store } = await mount();
    expect(text()).toContain('NombreSintético');
    store.status.mockRejectedValueOnce(Error('synthetic storage'));
    window.dispatchEvent(new Event('pageshow'));
    await vi.waitFor(() => expect(text()).toContain(unavailable));
    expect(text()).not.toContain('NombreSintético');
    window.dispatchEvent(new Event('pageshow'));
    await vi.waitFor(() => expect(text()).not.toContain(unavailable));
  });

  it('hides decrypted rows even when retirement fails', async () => {
    const { fixture, store, text } = await mount();
    expect(text()).toContain('NombreSintético');
    const retire = vi.fn(async () => { store.lock(); throw Error('synthetic storage'); });
    Object.assign(store, { retire });
    fixture.componentInstance.retire();
    await vi.waitFor(() => expect(fixture.componentInstance.busy()).toBe(false));
    expect(retire).toHaveBeenCalledOnce();
    expect(text()).not.toContain('NombreSintético');
  });

  it('does not render a read completed after authorization ended', async () => {
    const { text } = await mount(undefined, true);
    expect(text()).not.toContain('NombreSintético');
  });

  it('clears data synchronously on session invalidation and unsubscribes on destruction', async () => {
    const { fixture, invalidate, unsubscribe, text } = await mount();
    expect(text()).toContain('NombreSintético');
    invalidate();
    expect(text()).not.toContain('NombreSintético');
    fixture.destroy();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('removes rows at the deadline without waiting for the next status poll', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const { text } = await mount(Date.now() + 1000);
    expect(text()).toContain('NombreSintético');
    vi.advanceTimersByTime(1000);
    expect(text()).not.toContain('NombreSintético');
  });

  it('hides stale data on pagehide and does not restore it on pageshow after revocation', async () => {
    const { text, store, fixture } = await mount();
    expect(text()).toContain('NombreSintético');
    window.dispatchEvent(new Event('pagehide'));
    expect(text()).not.toContain('NombreSintético');
    store.lock();
    window.dispatchEvent(new Event('pageshow'));
    await fixture.whenStable();
    expect(text()).not.toContain('NombreSintético');
  });
});
