import { EnvironmentProviders, Provider, inject, provideEnvironmentInitializer } from '@angular/core';
import { provideEchartsCore } from 'ngx-echarts';
import { MessageService } from 'primeng/api';
import { PrimeNG, providePrimeNG } from 'primeng/config';
import { WorkspacePreset } from './theme/workspace-preset';
import { provideErpGraphql, ErpGraphqlConfig } from './graphql/graphql.provider';
import { HttpLink } from 'apollo-angular/http';
import { CriticalMutationService } from './offline/critical-mutation.service';
import { OfflineSyncService } from './offline/offline-sync.service';
import { ReceiptPdfService } from '../shared/components/receipt-preview-modal/receipt-pdf.service';
import { FinancialIdentityService } from './auth/financial-identity.service';
import { ReportExportService } from '../features/generative-reports/report-export.service';
import { KpiAgendaService } from '../features/kpis/kpi-agenda.service';
import { KpiDataLoaderService } from '../features/kpis/kpi-data-loader.service';

/**
 * Everything the ERP needs, provided on the federated route so the Application Shell
 * gets Apollo, PrimeNG and ECharts without configuring them itself.
 */
const PRIME_CONFIG = {
  ripple: true,
  theme: {
    preset: WorkspacePreset,
    options: { darkModeSelector: '.erp-dark', cssLayer: { name: 'primeng', order: 'theme, base, primeng' } },
  },
};

export function provideErp(config: ErpGraphqlConfig = {}): (Provider | EnvironmentProviders)[] {
  return [
    ...provideErpGraphql(config),
    // These services consume route-provided Apollo/HttpClient. Root instances cannot see
    // child-route providers when the ERP is hosted by an otherwise unconfigured shell.
    HttpLink,
    OfflineSyncService,
    CriticalMutationService,
    ReceiptPdfService,
    FinancialIdentityService,
    ReportExportService,
    // KPI reads use the route's runtime, host token and Apollo; the loader state is shared
    // by the KPI grid and drill-down within one ERP mount.
    KpiAgendaService,
    KpiDataLoaderService,
    providePrimeNG(PRIME_CONFIG),
    // providePrimeNG applies its config in an app initializer, which never runs for the lazily
    // created route injector the Shell uses. Apply it when this environment is created instead.
    provideEnvironmentInitializer(() => {
      const prime = inject(PrimeNG);
      if (!prime.theme()) prime.setConfig(PRIME_CONFIG);
    }),
    provideEchartsCore({ echarts: () => import('echarts') }),
    MessageService,
  ];
}
