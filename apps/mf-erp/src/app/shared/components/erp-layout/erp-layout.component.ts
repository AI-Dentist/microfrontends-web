import { ChangeDetectionStrategy, Component, OnInit, ViewEncapsulation, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ToastModule } from 'primeng/toast';
import { LocalAiService } from '../../../core/ai-local/local-ai.service';
import { ERP_RUNTIME } from '../../../core/runtime/erp-runtime-context';
import { OfflineSyncService } from '../../../core/offline/offline-sync.service';
import { NetworkAiStatusBar } from '../network-ai-status-bar/network-ai-status-bar.component';

export interface ErpNavItem {
  path: string;
  label: string;
}

// Relative links so they work both standalone (/erp/...) and inside the shell.
export const ERP_NAV_ITEMS: ErpNavItem[] = [
  { path: 'dashboard', label: 'Resumen' },
  { path: 'kpis', label: 'KPIs' },
  { path: 'billing', label: 'Cobros' },
  { path: 'agent-console', label: 'Agente y reportes' },
  { path: 'supervisor', label: 'Supervisor de negocio' },
  { path: 'catalogs', label: 'Catálogos' },
];

/** Single shared frame for standalone and federated route trees. */
@Component({
  selector: 'erp-layout',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, ToastModule, NetworkAiStatusBar],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Global on purpose: carries the Tailwind utilities when the shell hosts this remote.
  encapsulation: ViewEncapsulation.None,
  styleUrl: '../../../erp-styles.css',
  template: `
    <div class="ws-erp flex min-h-screen flex-col">
      <header><erp-network-ai-status-bar /></header>
      <div class="flex flex-1 flex-col md:flex-row">
      @if (!hosted) {
        <!-- Standalone only: inside the Shell the workspace sidebar already links every ERP page. -->
        <aside class="ws-sidebar flex w-full shrink-0 flex-col gap-6 p-4 md:w-62 md:py-6" aria-label="Navegación ERP">
          <span class="flex items-center gap-3 px-2 text-lg font-semibold">
            <span class="ws-brand-mark grid size-10 place-items-center" aria-hidden="true">✚</span>Clínica dental
          </span>
          <nav class="flex flex-wrap gap-1.5 text-sm md:flex-col">
            @for (item of navItems; track item.path) {
              <a [routerLink]="item.path" routerLinkActive="ws-active" ariaCurrentWhenActive="page"
                class="flex min-h-11 items-center rounded-[10px] px-3 font-medium">{{ item.label }}</a>
            }
          </nav>
        </aside>
      }
      <!-- Hosted inside the Shell's <main>: a second main landmark would be ambiguous. -->
      <div [attr.role]="hosted ? null : 'main'" class="mx-auto w-full min-w-0 max-w-[1200px] flex-1 px-4 py-5 md:px-5 md:py-6">
        <router-outlet />
      </div>
      </div>
      <p-toast position="bottom-right" />
    </div>
  `,
})
export class ErpLayout implements OnInit {
  private readonly ai = inject(LocalAiService);
  private readonly runtime = inject(ERP_RUNTIME);
  // Instantiated here so the outbox starts listening for reconnection as soon as the ERP opens.
  private readonly offlineSync = inject(OfflineSyncService);
  protected readonly navItems = ERP_NAV_ITEMS;
  protected readonly hosted = this.runtime.hosted;

  ngOnInit(): void {
    // Hosted scopes stay online-only and never start the local model (worker + external download).
    if (!this.runtime.hosted) void this.ai.start();
  }
}
