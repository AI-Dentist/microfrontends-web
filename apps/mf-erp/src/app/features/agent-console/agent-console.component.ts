import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Apollo } from 'apollo-angular';
import { firstValueFrom } from 'rxjs';
import { LucideMic, LucideMicOff, LucideSend } from '@lucide/angular';
import { ButtonModule } from 'primeng/button';
import { TextareaModule } from 'primeng/textarea';
import { AgenteInteraccionResponse, McpServerStatus } from '../../core/graphql/models';
import { EJECUTAR_AGENTE_ERP } from '../../core/graphql/mutations.graphql';
import { LISTAR_HISTORIAL_AGENTE, OBTENER_ESTADO_SERVIDOR_MCP } from '../../core/graphql/queries.graphql';
import { AuthContextService } from '../../core/auth/auth-context.service';
import { NetworkStatusService } from '../../core/offline/network-status.service';
import { describeError } from '../../core/offline/mutation-errors';
import { DynamicReportViewer } from '../generative-reports/dynamic-report-viewer.component';
import { ManualReportBuilderComponent } from '../generative-reports/manual-report-builder.component';
import { SpeechRecognitionService } from '../generative-reports/speech-recognition.service';

export const HISTORY_LIMIT = 20;
type Command = Readonly<{
  variables: Readonly<{ instruccion: string; modoAutonomoMonitoreo: boolean }>;
  context: Readonly<{ idempotencyKey: string; ownerPrincipal: string }>;
}>;

/** One backend entry point; no SQL/CRUD interpretation or autonomous loop in the browser. */
@Component({
  selector: 'erp-agent-console',
  imports: [FormsModule, ButtonModule, TextareaModule, DynamicReportViewer, ManualReportBuilderComponent, LucideMic, LucideMicOff, LucideSend],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="flex flex-col gap-6">
      <header class="ws-page-heading items-start">
        <div class="max-w-3xl">
          <h1>Agente y reportes</h1>
          <p>Pide reportes, consultas o acciones en lenguaje natural, o arma un reporte con el constructor manual.</p>
          <p class="text-sm text-slate-600">Las instrucciones se envían a MS1 con tu identidad y permisos.
            Las instrucciones pueden ejecutar acciones: revisa el texto antes de enviarlo.
            El dictado depende del navegador y puede requerir conexión y su proveedor de voz.</p>
          <p class="text-sm text-slate-600">El monitoreo no ejecuta CRUD, pero puede enviar alertas n8n según la configuración de MS1.</p>
        </div>
        @if (isAdmin()) {
          @if (mode() === 'agent') {
            <p-button
              type="button"
              label="Constructor manual"
              severity="secondary"
              [disabled]="loading() || pending() !== null"
              (onClick)="openManualMode()"
            />
          } @else {
            <p-button
              type="button"
              label="Volver al agente"
              severity="secondary"
              (onClick)="returnToAgentMode()"
            />
          }
        }
      </header>
      @if (mode() === 'manual' && isAdmin()) {
        <erp-manual-report-builder />
      } @else {
      @if (!canExecute()) { <p role="alert">Tu rol permite consultar el historial, no ejecutar instrucciones.</p> }
      <form class="ws-card flex flex-col gap-4" (submit)="$event.preventDefault(); submit()">
        <label class="font-medium">Instrucción para el agente
          <textarea pTextarea name="instruccion" aria-label="Instrucción para el agente" rows="3"
            class="mt-1 w-full" placeholder="Escribe o dicta una instrucción..."
            [ngModel]="question()" (ngModelChange)="question.set($event)"></textarea>
        </label>
        <div class="flex flex-wrap gap-2">
          <p-button type="submit" label="Enviar instrucción" [loading]="loading()"
            [disabled]="loading() || !canExecute() || !question().trim()">
            <ng-template #icon><svg lucideSend class="size-4"></svg></ng-template>
          </p-button>
          <p-button type="button" label="Notificar cobro pendiente por WhatsApp, Telegram y Gmail" severity="secondary"
            [disabled]="loading() || !canExecute()" (onClick)="notifyChannels()" />
          <p-button type="button" label="Monitorea mi negocio" title="[Auditar Negocio Ahora (Autónomo)]" severity="secondary"
            [disabled]="loading() || !canMonitor()" (onClick)="monitor()" />
          <p-button type="button" [label]="speech.listening() ? 'Detener dictado' : 'Dictar instrucción'"
            [disabled]="!speech.supported() || !canExecute()" (onClick)="toggleMic()">
            <ng-template #icon>
              @if (speech.supported()) { <svg lucideMic class="size-4 motion-reduce:animate-none" [class.animate-pulse]="speech.listening()"></svg> }
              @else { <svg lucideMicOff class="size-4"></svg> }
            </ng-template>
          </p-button>
        </div>
      </form>
      @if (!speech.supported()) { <p class="text-sm">Tu navegador no soporta reconocimiento de voz.</p> }
      @if (speech.listening()) { <p role="status">Escuchando… revisa el texto antes de enviarlo.</p> }
      @if (speech.error(); as message) { <p role="alert">{{ message }}</p> }
      @if (!network.online()) { <p role="alert">Sin conexión: el agente requiere internet. Las instrucciones no se encolan.</p> }
      @if (errorMessage(); as message) { <p role="alert" class="rounded bg-red-50 p-3 text-red-800">{{ message }}</p> }
      @if (pending() && !loading()) {
        <div class="rounded border border-amber-300 bg-amber-50 p-3">
          <p>La acción pudo haberse aplicado. Revisa el historial antes de iniciar otra.
            El reintento conserva la instrucción, identidad y clave originales.</p>
          <p-button label="Reintentar misma acción" (onClick)="retry()" />
          <p-button label="Descartar reintento" severity="secondary" (onClick)="discard()" />
        </div>
      }
      <div class="flex flex-wrap items-center gap-3 text-sm">
        <p-button type="button" label="Actualizar historial" severity="secondary" (onClick)="refreshHistory()" />
        @if (mcp(); as status) {
          <span>MCP: {{ status.activo ? 'activo' : 'inactivo' }} · {{ status.protocolVersion }}</span>
          <span>{{ status.toolsRegistradas.length }} herramientas registradas</span>
        } @else { <span>Estado MCP: {{ isAdmin() ? 'no disponible' : 'solo ADMIN' }}</span> }
      </div>
      @if (historyError(); as message) { <p role="alert">{{ message }}</p> }
      @if (mcpError(); as message) { <p role="alert">{{ message }}</p> }
      <div class="grid gap-4 lg:grid-cols-[18rem_1fr]">
        <aside class="ws-card flex flex-col gap-2" aria-label="Historial del agente">
          <h2 class="font-semibold">Historial del agente</h2>
          @for (entry of history(); track entry.interaccionId) {
            <button type="button" class="rounded border p-2 text-left text-sm hover:bg-slate-50"
              data-testid="history-entry" (click)="select(entry)">
              <strong>{{ entry.instruccionOriginal }}</strong>
              <span class="block">{{ entry.respuestaNaturalAgente }}</span>
            </button>
          } @empty { <p class="text-sm text-slate-500">Sin interacciones.</p> }
        </aside>
        <div class="min-w-0" aria-live="polite">
          @if (response(); as current) {
            <article class="ws-card flex flex-col gap-3">
              <h2 class="font-semibold">{{ current.instruccionOriginal }}</h2>
              <p class="whitespace-pre-wrap rounded bg-sky-50 p-3">{{ current.respuestaNaturalAgente }}</p>
              <div class="grid gap-2 sm:grid-cols-2" aria-label="Herramientas MCP invocadas">
                @for (tool of current.toolsMcpInvocadas; track $index) {
                  <article data-testid="mcp-tool-card" class="rounded border border-sky-200 bg-sky-50 p-3"><strong>{{ tool }}</strong></article>
                } @empty { <p>Herramientas: ninguna</p> }
              </div>
              @if (notificationTrace(); as trace) {
                <section data-testid="multichannel-trace" class="rounded border border-slate-300 p-3" aria-label="Notificación multicanal MCP">
                  <h3 class="font-semibold">Notificación multicanal</h3>
                  <span class="rounded bg-slate-100 px-2 py-1" data-testid="notification-mode">{{ trace.mode }}</span>
                  <div class="mt-3 grid gap-2 sm:grid-cols-3">
                    @for (channel of trace.channels; track channel.canal) {
                      <article [attr.data-channel]="channel.canal" class="rounded border p-3">
                        <strong>{{ channel.label }}</strong>
                        <p>{{ channel.destino }}</p>
                        <small>{{ channel.proveedor }}</small>
                        <span data-status class="block rounded px-2 py-1" [class.bg-amber-100]="channel.status === 'SIMULADO'"
                          [class.bg-green-100]="channel.status === 'ENVIADO'">{{ channel.status }}</span>
                      </article>
                    }
                  </div>
                </section>
              }
              @if (current.accionCrudEjecutada) { <p>Acción: {{ current.accionCrudEjecutada }}</p> }
              @if (!current.notificacionMulticanal) { <p>n8n: {{ current.notificacionN8nEnviada ? 'sí' : 'no' }}</p> }
              @if (!current.notificacionMulticanal && current.notificacionN8nEnviada && (current.toolsMcpInvocadas.includes('dispararAlertaCobranzaWhatsapp') || current.toolsMcpInvocadas.includes('dispararAlertaCobranzaN8nTool'))) {
                <p role="status" data-testid="whatsapp-confirmation" class="rounded border border-green-300 bg-green-50 p-3 text-green-900">Alerta de cobranza WhatsApp enviada mediante n8n.</p>
              }
              @if (current.reporteGenerado; as report) { <erp-dynamic-report-viewer [report]="report" /> }
            </article>
          }
        </div>
      </div>
      }
    </section>
  `,
})
export class AgentConsoleComponent {
  private readonly apollo = inject(Apollo);
  private readonly auth = inject(AuthContextService);
  protected readonly network = inject(NetworkStatusService);
  protected readonly speech = inject(SpeechRecognitionService);
  protected readonly question = signal('');
  protected readonly loading = signal(false);
  protected readonly errorMessage = signal<string | null>(null);
  protected readonly historyError = signal<string | null>(null);
  protected readonly mcpError = signal<string | null>(null);
  protected readonly response = signal<AgenteInteraccionResponse | null>(null);
  protected readonly notificationTrace = computed(() => {
    const current = this.response();
    const payload = current?.notificacionMulticanal;
    if (!current || (!payload && !current.toolsMcpInvocadas.some(tool =>
      ['dispararNotificacionMulticanal', 'dispararAlertaCobranzaWhatsapp', 'dispararAlertaCobranzaN8nTool'].includes(tool)))) return null;
    return {
      mode: payload?.modoEjecucion ?? 'SIN_CONFIRMACION',
      channels: [
        { canal: 'WHATSAPP', label: 'WhatsApp (Meta Test API)' },
        { canal: 'TELEGRAM', label: 'Telegram Bot' },
        { canal: 'GMAIL', label: 'Gmail' },
      ].map(channel => {
        const result = payload?.resultadosPorCanal.find(item => item.canal === channel.canal);
        return { ...channel, destino: result?.destino ?? 'Destino no informado', proveedor: result?.proveedor ?? '',
          status: !result ? 'SIN_CONFIRMACION' : result.estado === 'SIMULADO_OK' || payload?.modoEjecucion === 'SIMULADO_SIN_N8N'
            ? 'SIMULADO' : result.estado };
      }),
    };
  });
  protected readonly history = signal<AgenteInteraccionResponse[]>([]);
  protected readonly mcp = signal<McpServerStatus | null>(null);
  protected readonly pending = signal<Command | null>(null);
  protected readonly mode = signal<'agent' | 'manual'>('agent');
  protected readonly isAdmin = computed(() => this.auth.roles().includes('ADMIN'));
  protected readonly canExecute = computed(() => !!this.auth.principalKey() &&
    this.auth.roles().some((role) => ['ADMIN', 'CAJERO', 'RECEPCIONISTA'].includes(role)));
  protected readonly canMonitor = computed(() => !!this.auth.principalKey() &&
    this.auth.roles().some((role) => ['ADMIN', 'CAJERO'].includes(role)));
  // Stable primitive stamp avoids refresh() object-identity changes causing an effect loop.
  private readonly identity = computed(() => JSON.stringify([this.auth.principalKey(), this.auth.roles()]));
  private session = 0;
  private read = 0;
  private lastCompletedVoiceId = 0;

  constructor() {
    effect(() => {
      this.identity();
      untracked(() => {
        this.session++;
        this.lastCompletedVoiceId = this.speech.completed?.()?.id ?? 0;
        this.mode.set('agent');
        this.loading.set(false); this.pending.set(null); this.question.set('');
        this.response.set(null); this.history.set([]); this.mcp.set(null);
        this.errorMessage.set(null); this.historyError.set(null); this.mcpError.set(null);
        this.speech.cancel?.();
        this.speech.transcript.set('');
        this.refreshHistory();
      });
    });
    effect(() => {
      const text = this.speech.transcript();
      if (text) this.question.set(text); // Keep final text even if onend already set listening=false.
    });
    effect(() => {
      const completion = this.speech.completed?.();
      if (!completion || completion.id === this.lastCompletedVoiceId) return;
      this.lastCompletedVoiceId = completion.id;
      untracked(() => {
        if (this.mode() !== 'agent') return;
        if (completion.text) {
          this.question.set(completion.text);
        }
        if (this.canExecute()) {
          void this.run(completion.text, false);
        }
      });
    });
  }

  protected openManualMode(): void {
    if (this.loading() || this.pending() !== null || !this.isAdmin()) return;
    this.mode.set('manual');
  }

  protected returnToAgentMode(): void {
    this.mode.set('agent');
  }

  protected toggleMic(): void { if (this.speech.listening()) this.speech.stop(); else this.speech.start(); }
  protected submit(): void { void this.run(this.question(), false); }
  protected notifyChannels(): void { void this.run('Notificar cobro pendiente por WhatsApp, Telegram y Gmail', false); }
  protected monitor(): void { void this.run('Monitorea mi negocio', true); }
  protected select(entry: AgenteInteraccionResponse): void { this.response.set(entry); }
  protected retry(): void { const command = this.pending(); if (command) void this.send(command); }
  protected discard(): void {
    if (confirm('La acción pudo haberse aplicado. Descartar el reintento no cancela operaciones en MS1. ¿Revisaste el historial y querés iniciar otra acción?')) {
      this.pending.set(null);
    }
  }

  protected async run(text: string, autonomous: boolean): Promise<void> {
    if (this.loading()) return;
    try {
      this.auth.refresh();
      if (!this.canExecute() || (autonomous && !this.canMonitor())) return;
      if (this.pending()) throw new Error('Resuelva la acción pendiente: reintente con su clave original o revise el historial.');
      if (!text.trim()) return;
      if (!this.network.isOnline()) throw new Error('Sin conexión: el agente requiere internet.');
      const ownerPrincipal = this.auth.principalKey()!;
      const command: Command = Object.freeze({
        variables: Object.freeze({ instruccion: text.trim(), modoAutonomoMonitoreo: autonomous }),
        context: Object.freeze({ idempotencyKey: crypto.randomUUID(), ownerPrincipal }),
      });
      this.pending.set(command);
      await this.send(command);
    } catch (error) { this.errorMessage.set(describeError(error)); }
  }

  private async send(command: Command): Promise<void> {
    if (this.loading()) return;
    const session = this.session;
    const owner = command.context.ownerPrincipal;
    try {
      this.auth.refresh();
      if (!this.canExecute() || (command.variables.modoAutonomoMonitoreo && !this.canMonitor()) ||
          owner !== this.auth.principalKey()) throw new Error('La sesión o los permisos cambiaron.');
      if (!this.network.isOnline()) throw new Error('Sin conexión: el agente requiere internet.');
      this.loading.set(true); this.errorMessage.set(null); this.response.set(null);
      const result = await firstValueFrom(this.apollo.mutate({
        mutation: EJECUTAR_AGENTE_ERP, variables: command.variables, context: command.context, fetchPolicy: 'no-cache',
      }));
      if (!this.current(session, owner)) return;
      const reply = result.data?.ejecutarAgenteErp;
      if (!reply) throw new Error('No se recibió confirmación del agente.');
      this.response.set(reply);
      this.history.update((rows) => [reply, ...rows.filter((row) => row.interaccionId !== reply.interaccionId)].slice(0, HISTORY_LIMIT));
      this.pending.set(null);
    } catch (error) {
      if (this.current(session, owner)) this.errorMessage.set(describeError(error));
    } finally { if (this.current(session, owner)) this.loading.set(false); }
  }

  private current(session: number, owner: string): boolean {
    try { this.auth.refresh(); } catch { return false; }
    return session === this.session && owner === this.auth.principalKey();
  }

  protected refreshHistory(): void {
    const read = ++this.read;
    const session = this.session;
    let owner: string | null;
    try { this.auth.refresh(); owner = this.auth.principalKey(); }
    catch (error) { this.historyError.set(describeError(error)); return; }
    if (!owner || !this.auth.roles().some((r) => ['ADMIN', 'CAJERO', 'RECEPCIONISTA', 'ODONTOLOGO'].includes(r))) return;
    const context = { ownerPrincipal: owner };
    const current = () => this.current(session, owner!) && read === this.read;
    this.historyError.set(null);
    void firstValueFrom(this.apollo.query({
      query: LISTAR_HISTORIAL_AGENTE, variables: { limite: HISTORY_LIMIT }, context, fetchPolicy: 'no-cache',
    })).then((r) => { if (current()) this.history.set(r.data?.listarHistorialAgente ?? []); })
      .catch((e) => { if (current()) this.historyError.set(describeError(e)); });
    if (this.isAdmin()) {
      this.mcpError.set(null);
      void firstValueFrom(this.apollo.query({ query: OBTENER_ESTADO_SERVIDOR_MCP, context, fetchPolicy: 'no-cache' }))
        .then((r) => { if (current()) this.mcp.set(r.data?.obtenerEstadoServidorMcp ?? null); })
        .catch((e) => { if (current()) this.mcpError.set(describeError(e)); });
    }
  }
}
