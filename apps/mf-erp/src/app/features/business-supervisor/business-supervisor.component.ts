import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Apollo } from 'apollo-angular';
import { firstValueFrom } from 'rxjs';
import { TextareaModule } from 'primeng/textarea';
import { AuthContextService } from '../../core/auth/auth-context.service';
import { describeError } from '../../core/offline/mutation-errors';
import { NetworkStatusService } from '../../core/offline/network-status.service';
import {
  CANCELAR_MONITOREO_NEGOCIO, CREAR_MONITOREO_NEGOCIO, EjecucionMonitoreo, EstadoEjecucionMonitoreo,
  EstadoHallazgoMonitoreo, EstadoMonitoreoNegocio, LISTAR_EJECUCIONES_MONITOREO, LISTAR_MONITOREOS_NEGOCIO,
  MonitoreoNegocio, PAUSAR_MONITOREO_NEGOCIO, REANUDAR_MONITOREO_NEGOCIO, ResultadoNotificacionMonitoreo,
  SenalMonitoreoNegocio,
} from '../../core/graphql/supervisor.graphql';

/** Agreed example instruction (prefilled, editable). */
export const SUPERVISOR_EXAMPLE =
  'Monitorea mi negocio cada 15 minutos y avisame por Telegram si detectás deudas vencidas, disminución de ingresos o falta de insumos.';
export const EXECUTIONS_LIMIT = 20;

const STATE_LABEL: Record<EstadoMonitoreoNegocio, string> = { ACTIVE: 'Activo', PAUSED: 'Pausado', CANCELLED: 'Cancelado' };
const SIGNAL_LABEL: Record<SenalMonitoreoNegocio, string> = {
  OVERDUE_DEBT: 'Deudas vencidas', FALLING_INCOME: 'Disminución de ingresos', STOCK_SHORTAGE: 'Falta de insumos',
};
const FINDING_LABEL: Record<EstadoHallazgoMonitoreo, string> = {
  DETECTED: 'Detectado', NOT_DETECTED: 'No detectado', UNAVAILABLE: 'Sin datos suficientes',
};
const EXECUTION_LABEL: Record<EstadoEjecucionMonitoreo, string> = {
  EVALUATING: 'Evaluando', COMPLETED: 'Completada', SUPERSEDED: 'Reemplazada', ABANDONED: 'Abandonada', FAILED: 'Fallida',
};
const NOTIFICATION_LABEL: Record<ResultadoNotificacionMonitoreo, string> = {
  NOT_ATTEMPTED: 'No intentada', SUPPRESSED_UNCHANGED: 'Omitida: sin cambios', NO_DETECTION: 'Sin detecciones que avisar',
  DISABLED: 'Notificaciones deshabilitadas', NOT_CONFIGURED: 'Notificación no configurada',
  INVALID_DECISION: 'Decisión inválida', WEBHOOK_ACCEPTED: 'Aceptada por n8n', WEBHOOK_REJECTED: 'Rechazada por n8n',
  UNCONFIRMED: 'Sin confirmar',
};

type Action = 'pause' | 'resume' | 'cancel';
/** 'unknown': never read, deferred or failed, so an empty list proves nothing. */
type ReadState = 'unknown' | 'loading' | 'loaded';

/**
 * ADMIN-only, online-only scheduled monitoring. Separate from the one-shot agent console:
 * mutations are never queued offline and responses from a previous session/role are discarded.
 */
@Component({
  selector: 'erp-business-supervisor',
  imports: [FormsModule, TextareaModule, DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="flex flex-col gap-6">
      <header class="ws-page-heading items-start">
        <div class="max-w-3xl">
          <h1>Supervisor de negocio</h1>
          <p>Programa un monitoreo periódico de tu negocio. Se ejecuta en el servidor, sin necesidad de tener el navegador abierto.</p>
        </div>
      </header>
      @if (!isAdmin()) {
        <p role="status" class="ws-card">El Supervisor de negocio requiere el rol ADMIN.</p>
      } @else {
        @if (!online()) {
          <p role="status" class="rounded border border-amber-300 bg-amber-50 p-3">
            Sin conexión: el Supervisor de negocio requiere internet. Las acciones no se encolan.</p>
        }
        <form class="ws-card flex flex-col gap-3" (submit)="$event.preventDefault(); create()">
          <h2 class="font-semibold">Nuevo monitoreo</h2>
          <label class="font-medium">Instrucción de monitoreo
            <textarea pTextarea name="instruccion" rows="3" class="mt-1 w-full"
              [ngModel]="instruction()" (ngModelChange)="instruction.set($event)"></textarea>
          </label>
          <div>
            <button type="submit" class="rounded bg-sky-700 px-3 py-2 text-white disabled:opacity-50"
              [disabled]="!canAct() || !instruction().trim()">Crear monitoreo</button>
          </div>
        </form>
        @if (errorMessage(); as message) { <p role="alert" class="rounded bg-red-50 p-3 text-red-800">{{ message }}</p> }
        @if (listError(); as message) { <p role="alert" class="rounded bg-red-50 p-3 text-red-800">{{ message }}</p> }
        <section class="ws-card flex flex-col gap-3" aria-labelledby="supervisor-list-title">
          <div class="flex items-center justify-between">
            <h2 id="supervisor-list-title" class="font-semibold">Monitoreos</h2>
            <button type="button" class="rounded border px-3 py-1 disabled:opacity-50"
              [disabled]="!online() || listState() === 'loading'" (click)="refresh()">Actualizar lista</button>
          </div>
          <ul class="flex flex-col gap-2">
            @for (monitor of monitors(); track monitor.id; let i = $index) {
              <li data-monitor [attr.data-state]="monitor.estado" class="rounded border p-3 flex flex-col gap-2"
                [class.border-sky-500]="monitor.id === selectedId()">
                <p><strong>Monitoreo {{ i + 1 }}</strong> · Estado: {{ stateLabel(monitor.estado) }}</p>
                <p>Frecuencia: Cada {{ monitor.frecuenciaMinutos }} minutos</p>
                <p>Señales: {{ signalsLabel(monitor) }}</p>
                <p>Próxima ejecución: @if (monitor.proximaEjecucion) { {{ monitor.proximaEjecucion | date: 'dd/MM/yyyy HH:mm' }} } @else { —  }</p>
                <div class="flex flex-wrap gap-2">
                  <button type="button" class="rounded border px-3 py-1" [attr.aria-label]="'Ver ejecuciones del monitoreo ' + (i + 1)"
                    [disabled]="!online()" (click)="select(monitor)">Ver ejecuciones</button>
                  @if (monitor.estado === 'ACTIVE') {
                    <button type="button" class="rounded border px-3 py-1 disabled:opacity-50" [attr.aria-label]="'Pausar monitoreo ' + (i + 1)"
                      [disabled]="!canAct()" (click)="act('pause', monitor)">Pausar</button>
                  }
                  @if (monitor.estado === 'PAUSED') {
                    <button type="button" class="rounded border px-3 py-1 disabled:opacity-50" [attr.aria-label]="'Reanudar monitoreo ' + (i + 1)"
                      [disabled]="!canAct()" (click)="act('resume', monitor)">Reanudar</button>
                  }
                  @if (monitor.estado !== 'CANCELLED') {
                    <button type="button" class="rounded border border-red-400 px-3 py-1 text-red-800 disabled:opacity-50"
                      [attr.aria-label]="'Cancelar monitoreo ' + (i + 1)" [disabled]="!canAct()" (click)="act('cancel', monitor)">Cancelar</button>
                  }
                </div>
              </li>
            } @empty {
              <li class="text-sm text-slate-500">
                @if (listState() === 'loading') { Cargando monitoreos… }
                @else if (!online() && listState() === 'loaded') { Sin conexión: no se puede confirmar si hay monitoreos. }
                @else if (listState() === 'loaded') { Sin monitoreos. }
                @else if (!online()) { Sin conexión: todavía no se han cargado los monitoreos. }
                @else { No se conoce la lista de monitoreos. Usa «Actualizar lista». }
              </li>
            }
          </ul>
        </section>
        <section class="ws-card flex flex-col gap-3" aria-labelledby="supervisor-exec-title" aria-live="polite">
          <h2 id="supervisor-exec-title" class="font-semibold">Ejecuciones del monitoreo seleccionado</h2>
          @if (executionsError(); as message) { <p role="alert">{{ message }}</p> }
          @if (selectedId() === null) { <p class="text-sm text-slate-500">Selecciona un monitoreo para ver sus ejecuciones.</p> }
          @else {
            @for (run of executions(); track run.eventoId) {
              <article class="rounded border p-3 flex flex-col gap-2" data-execution>
                <h3 class="font-medium">Ejecución: {{ executionLabel(run) }}</h3>
                <p>Evaluada: @if (run.evaluadaEn) { {{ run.evaluadaEn | date: 'dd/MM/yyyy HH:mm:ss' }} } @else { pendiente }</p>
                <ul class="flex flex-col gap-1">
                  @for (finding of run.hallazgos; track finding.senal) {
                    <li data-finding>
                      <strong>{{ signalLabel(finding.senal) }}</strong>: {{ findingLabel(finding.estado) }}
                      <span class="block">{{ finding.mensaje }}</span>
                      @if (finding.recomendacion) { <span class="block">Recomendación: {{ finding.recomendacion }}</span> }
                    </li>
                  }
                </ul>
                <!-- Deliberate: the backend's entregaConfirmada is always false. -->
                <p data-notification>Notificación: {{ notificationLabel(run) }}.
                  Entrega a Telegram: no confirmada por el ERP.</p>
              </article>
            } @empty {
              <p class="text-sm text-slate-500">
                @if (executionsState() === 'loading') { Cargando ejecuciones… }
                @else if (!online()) { Sin conexión: no se puede confirmar si hay ejecuciones. }
                @else if (executionsState() === 'loaded') { Sin ejecuciones registradas. }
                @else { No se conocen las ejecuciones de este monitoreo. }
              </p>
            }
          }
        </section>
      }
    </section>
  `,
})
export class BusinessSupervisorComponent {
  private readonly apollo = inject(Apollo);
  private readonly auth = inject(AuthContextService);
  private readonly network = inject(NetworkStatusService);

  protected readonly instruction = signal(SUPERVISOR_EXAMPLE);
  protected readonly monitors = signal<MonitoreoNegocio[]>([]);
  protected readonly executions = signal<EjecucionMonitoreo[]>([]);
  protected readonly selectedId = signal<string | null>(null);
  protected readonly listState = signal<ReadState>('unknown');
  protected readonly executionsState = signal<ReadState>('unknown');
  protected readonly busy = signal(false);
  protected readonly errorMessage = signal<string | null>(null);
  protected readonly listError = signal<string | null>(null);
  protected readonly executionsError = signal<string | null>(null);

  protected readonly online = computed(() => this.network.online());
  protected readonly isAdmin = computed(() => this.auth.roles().includes('ADMIN'));
  protected readonly canAct = computed(() => this.isAdmin() && this.online() && !this.busy() && !!this.auth.principalKey());
  // Stable primitive stamp: refresh() returns new objects and must not retrigger the effect.
  private readonly identity = computed(() => JSON.stringify([this.auth.principalKey(), this.auth.roles()]));
  private session = 0;
  private listRead = 0;
  private execRead = 0;
  private needsLoad = false;

  constructor() {
    effect(() => {
      this.identity();
      untracked(() => {
        this.session++; this.listRead++; this.execRead++;
        this.monitors.set([]); this.executions.set([]); this.selectedId.set(null);
        this.listState.set('unknown'); this.executionsState.set('unknown'); this.busy.set(false);
        this.errorMessage.set(null); this.listError.set(null); this.executionsError.set(null);
        this.instruction.set(SUPERVISOR_EXAMPLE);
        this.needsLoad = false;
        this.refresh();
      });
    });
    effect(() => {
      if (this.network.online() && untracked(() => this.needsLoad)) untracked(() => this.refresh());
    });
  }

  protected stateLabel(state: EstadoMonitoreoNegocio): string { return STATE_LABEL[state] ?? state; }
  protected signalLabel(code: SenalMonitoreoNegocio): string { return SIGNAL_LABEL[code] ?? code; }
  protected signalsLabel(monitor: MonitoreoNegocio): string { return monitor.senales.map((s) => this.signalLabel(s)).join(', '); }
  protected findingLabel(state: EstadoHallazgoMonitoreo): string { return FINDING_LABEL[state] ?? state; }
  protected executionLabel(run: EjecucionMonitoreo): string { return EXECUTION_LABEL[run.estado] ?? run.estado; }
  protected notificationLabel(run: EjecucionMonitoreo): string {
    return NOTIFICATION_LABEL[run.notificacion.resultado] ?? run.notificacion.resultado;
  }

  private owner(): string | null {
    try { this.auth.refresh(); } catch { return null; }
    return this.isAdmin() ? this.auth.principalKey() : null;
  }

  private current(session: number, owner: string): boolean {
    return session === this.session && this.owner() === owner;
  }

  protected refresh(): void {
    const owner = this.owner();
    if (!owner) return;
    if (!this.network.isOnline()) {
      this.listRead++;
      this.listState.set('unknown');
      this.needsLoad = true;
      return;
    }
    this.needsLoad = false;
    const session = this.session;
    const read = ++this.listRead;
    const live = () => this.current(session, owner) && read === this.listRead;
    this.listState.set('loading');
    this.listError.set(null);
    void firstValueFrom(this.apollo.query({
      query: LISTAR_MONITOREOS_NEGOCIO, context: { ownerPrincipal: owner }, fetchPolicy: 'no-cache',
    })).then((r) => {
      if (!live()) return;
      this.monitors.set(r.data?.listarMonitoreosNegocio ?? []);
      this.listState.set('loaded');
    }).catch((e) => {
      if (!live()) return;
      this.listError.set(describeError(e));
      this.listState.set('unknown');
    });
  }

  protected select(monitor: MonitoreoNegocio): void {
    const owner = this.owner();
    if (!owner || !this.network.isOnline()) return;
    const session = this.session;
    const read = ++this.execRead;
    this.selectedId.set(monitor.id);
    this.executions.set([]);
    this.executionsError.set(null);
    this.executionsState.set('loading');
    const live = () => this.current(session, owner) && read === this.execRead;
    void firstValueFrom(this.apollo.query({
      query: LISTAR_EJECUCIONES_MONITOREO, variables: { monitoreoId: monitor.id, limite: EXECUTIONS_LIMIT },
      context: { ownerPrincipal: owner }, fetchPolicy: 'no-cache',
    })).then((r) => {
      if (!live()) return;
      this.executions.set(r.data?.listarEjecucionesMonitoreo ?? []);
      this.executionsState.set('loaded');
    }).catch((e) => {
      if (!live()) return;
      this.executionsError.set(describeError(e));
      this.executionsState.set('unknown');
    });
  }

  protected create(): void {
    const text = this.instruction().trim();
    if (!text) return;
    void this.mutate(
      () => ({ mutation: CREAR_MONITOREO_NEGOCIO, variables: { instruccion: text } }),
      (data) => (data as { crearMonitoreoNegocio?: MonitoreoNegocio }).crearMonitoreoNegocio,
      (created) => this.monitors.update((rows) => [created, ...rows.filter((m) => m.id !== created.id)]),
    );
  }

  protected act(action: Action, monitor: MonitoreoNegocio): void {
    if (action === 'cancel' &&
        !confirm('¿Cancelar este monitoreo? Dejará de ejecutarse y no se puede reanudar.')) return;
    const variables = { monitoreoId: monitor.id };
    const doc = { pause: PAUSAR_MONITOREO_NEGOCIO, resume: REANUDAR_MONITOREO_NEGOCIO, cancel: CANCELAR_MONITOREO_NEGOCIO }[action];
    const field = { pause: 'pausarMonitoreoNegocio', resume: 'reanudarMonitoreoNegocio', cancel: 'cancelarMonitoreoNegocio' }[action];
    void this.mutate(
      () => ({ mutation: doc, variables }),
      (data) => (data as Record<string, MonitoreoNegocio | undefined>)[field],
      (updated) => this.monitors.update((rows) => rows.map((m) => (m.id === updated.id ? updated : m))),
    );
  }

  private async mutate(
    build: () => { mutation: any; variables: any },
    pick: (data: unknown) => MonitoreoNegocio | undefined,
    apply: (monitor: MonitoreoNegocio) => void,
  ): Promise<void> {
    const owner = this.owner();
    // Online only: never queued and never sent offline.
    if (!owner || this.busy() || !this.network.isOnline()) return;
    const session = this.session;
    this.busy.set(true);
    this.errorMessage.set(null);
    try {
      const { mutation, variables } = build();
      const result = await firstValueFrom(this.apollo.mutate({
        mutation, variables, fetchPolicy: 'no-cache',
        context: { ownerPrincipal: owner, idempotencyKey: crypto.randomUUID() },
      }));
      if (!this.current(session, owner)) return;
      const monitor = pick(result.data);
      if (!monitor) throw new Error('No se recibió confirmación del servidor.');
      apply(monitor);
    } catch (error) {
      if (this.current(session, owner)) this.errorMessage.set(describeError(error));
    } finally {
      if (this.current(session, owner)) {
        this.busy.set(false);
        // A list read still in flight may predate this change: supersede it with a new one.
        if (this.listState() === 'loading') this.refresh();
      }
    }
  }
}
