import { createEnvironmentInjector, EnvironmentInjector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideErp } from './erp.providers';
import { PrimeNG } from 'primeng/config';
import { WorkspacePreset } from './theme/workspace-preset';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { Apollo, gql } from 'apollo-angular';
import { firstValueFrom } from 'rxjs';
import { CriticalMutationService } from './offline/critical-mutation.service';
import { NetworkStatusService } from './offline/network-status.service';
import { OfflineSyncService } from './offline/offline-sync.service';
import { ReceiptPdfService } from '../shared/components/receipt-preview-modal/receipt-pdf.service';
import { FinancialIdentityService } from './auth/financial-identity.service';
import { ReportExportService } from '../features/generative-reports/report-export.service';
import { KpiAgendaService } from '../features/kpis/kpi-agenda.service';
import { KpiDataLoaderService } from '../features/kpis/kpi-data-loader.service';
import { EMPTY_KPIS_AGENDA_ENVELOPE_FIXTURE } from '../features/kpis/kpi-fixtures';

describe('federated ERP route providers', () => {
  for (const mode of ['standalone', 'hosted'] as const) {
    it(`configures the ${mode} theme once across route injectors without reactive reapplication`, () => {
      const theme = signal<unknown>(undefined);
      const prime = { theme, setConfig: vi.fn((config: { theme: unknown }) => theme.set(config.theme)) };
      TestBed.configureTestingModule({ providers: [{ provide: PrimeNG, useValue: prime }] });
      const parent = TestBed.inject(EnvironmentInjector);
      const config = mode === 'hosted'
        ? { mode: 'hosted' as const, graphqlUrl: 'https://host.example/graphql', getAccessToken: () => null }
        : {};
      const first = createEnvironmentInjector(provideErp(config), parent);
      const second = createEnvironmentInjector(provideErp(config), parent);
      try {
        expect(prime.setConfig).toHaveBeenCalledTimes(1);
        expect(theme()).toEqual(expect.objectContaining({ preset: WorkspacePreset }));
        theme.set(undefined);
        TestBed.tick();
        expect(prime.setConfig).toHaveBeenCalledTimes(1);
      } finally { second.destroy(); first.destroy(); }
    });
  }

  it('applies the workspace PrimeNG theme when created as a hosted route injector', () => {
    TestBed.configureTestingModule({ providers: [] });
    const route = createEnvironmentInjector([
      ...provideErp({ mode: 'hosted', graphqlUrl: 'https://host.example/erp/graphql', getAccessToken: () => null }),
      provideHttpClientTesting(),
    ], TestBed.inject(EnvironmentInjector));
    try {
      // App initializers never run for a lazily created route injector, so the theme must be applied here.
      expect(route.get(PrimeNG).theme()).toEqual(expect.objectContaining({ preset: WorkspacePreset }));
    } finally { route.destroy(); }
  });

  it('resolves financial identity and export in the hosted route, never from the root', async () => {
    const rootIdentity = {}, rootExport = {};
    TestBed.configureTestingModule({ providers: [
      { provide: FinancialIdentityService, useValue: rootIdentity },
      { provide: ReportExportService, useValue: rootExport },
    ] });
    const token = `e30.${btoa(JSON.stringify({ iss: 'https://issuer.example', sub: 'cashier', realm_access: { roles: ['ADMIN'] } }))}.signature`;
    const route = createEnvironmentInjector([
      ...provideErp({ mode: 'hosted', graphqlUrl: 'https://host.example/custom/graphql', getAccessToken: () => token }),
      provideHttpClientTesting(),
    ], TestBed.inject(EnvironmentInjector));
    try {
      const identity = route.get(FinancialIdentityService);
      expect(identity).not.toBe(rootIdentity);
      expect(route.get(ReportExportService)).not.toBe(rootExport);
      const pending = identity.resolve();
      for (let n = 0; n < 30; n++) await Promise.resolve();
      const http = route.get(HttpTestingController);
      const request = http.expectOne('https://host.example/custom/graphql');
      expect(request.request.body.query).toContain('obtenerMiUsuarioId');
      expect(request.request.body.variables).toEqual({});
      request.flush({ data: { obtenerMiUsuarioId: '11111111-1111-4111-8111-111111111111' } });
      await expect(pending).resolves.toBe('11111111-1111-4111-8111-111111111111');
      http.verify();
    } finally { route.destroy(); }
  });
  it('resolves KPI services in the hosted route so MS3 reads use the host token and gateway', async () => {
    const rootAgenda = {}, rootLoader = {};
    TestBed.configureTestingModule({ providers: [
      { provide: KpiAgendaService, useValue: rootAgenda },
      { provide: KpiDataLoaderService, useValue: rootLoader },
    ] });
    const token = `e30.${btoa(JSON.stringify({ iss: 'https://issuer.example', sub: 'admin', realm_access: { roles: ['ADMIN'] } }))}.signature`;
    const route = createEnvironmentInjector([
      ...provideErp({ mode: 'hosted', graphqlUrl: 'https://host.example/api/erp/graphql', getAccessToken: () => token }),
      provideHttpClientTesting(),
    ], TestBed.inject(EnvironmentInjector));
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(EMPTY_KPIS_AGENDA_ENVELOPE_FIXTURE), { status: 200, headers: { 'content-type': 'application/json' } }));
    try {
      const agenda = route.get(KpiAgendaService);
      expect(agenda).not.toBe(rootAgenda);
      expect(route.get(KpiDataLoaderService)).not.toBe(rootLoader);
      await agenda.load({ desde: '2026-11-01', hasta: '2026-11-30' });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://host.example/api/agendamiento/kpis?desde=2026-11-01&hasta=2026-11-30');
      expect((init.headers as Record<string, string>)['Authorization']).toBe(`Bearer ${token}`);
      expect(init.method ?? 'GET').toBe('GET');
      expect(init.body).toBeUndefined();
    } finally { fetchSpy.mockRestore(); route.destroy(); }
  });
  it('passes a per-route endpoint without changing standalone defaults', async () => {
    TestBed.configureTestingModule({});
    const route = createEnvironmentInjector([
      ...provideErp({ graphqlUrl: 'https://shell.example/api/erp/graphql' }), provideHttpClientTesting(),
    ], TestBed.inject(EnvironmentInjector));
    try {
      const done = firstValueFrom(route.get(Apollo).query({ query: gql`query EndpointProbe { probe }` }));
      for (let n = 0; n < 30; n++) await Promise.resolve();
      const http = route.get(HttpTestingController);
      const request = http.expectOne('https://shell.example/api/erp/graphql');
      request.flush({ data: { probe: true } });
      expect((await done).data).toEqual({ probe: true });
      http.verify();
    } finally { route.destroy(); }
  });
  it('resolves ERP services with no Apollo or HttpClient installed in the host root', () => {
    TestBed.configureTestingModule({ providers: [
      { provide: NetworkStatusService, useValue: { isOnline: () => false, onReconnect: () => () => undefined } },
    ] });
    const route = createEnvironmentInjector(provideErp(), TestBed.inject(EnvironmentInjector));
    try {
      expect(() => route.get(OfflineSyncService)).not.toThrow();
      expect(() => route.get(CriticalMutationService)).not.toThrow();
      expect(() => route.get(ReceiptPdfService)).not.toThrow();
    } finally { route.destroy(); }
  });
});
