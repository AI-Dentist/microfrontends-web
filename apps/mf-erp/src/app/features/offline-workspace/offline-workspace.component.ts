import { Component, InjectionToken, ViewEncapsulation, inject, signal } from '@angular/core';

export interface OfflineEntryConfig {
  /** Public ERP endpoint used only for explicit online activation. */
  endpoint: string;
  /** Live host session snapshot; null when the shell has no authenticated session. */
  getOnlineContext: () => { token: string; identityIssuer: string; identitySubject: string; epoch: string | number } | null;
}
export const OFFLINE_ENTRY = new InjectionToken<OfflineEntryConfig>('OFFLINE_ENTRY');

type State = { status: string; capabilities: readonly string[]; actorVerified: boolean; reason?: string | null };
type Workspace = {
  status(): Promise<State>;
  reactivate(pin: string): Promise<State>;
  renew(pin: string): Promise<State>;
  purge(): Promise<State>; activate(pin: string): Promise<State>; unlock(pin: string): Promise<State>;
  lock(): State; retire(): Promise<State>; subscribe(fn: (s: State) => void): () => void;
};

/**
 * Private local workspace entry. It never renders hosted ERP routes or calls
 * business APIs; the signed grant authorises local unlock only.
 */
@Component({
  selector: 'erp-offline-workspace',
  standalone: true,
  encapsulation: ViewEncapsulation.None,
  styleUrls: ['../../erp-styles.css', './offline-workspace.component.css'],
  template: `
    <section class="offline-workspace ws-erp" aria-labelledby="offline-title" [attr.data-state]="state().status" [attr.data-actor-verified]="state().actorVerified">
      <header class="ws-page-heading"><div><p class="ws-breadcrumb">Espacio de trabajo / Sin conexión</p><h1 id="offline-title">Jornada offline</h1><p>Acceso local cifrado de este dispositivo, independiente de la sesión del servidor.</p></div></header>
      <p role="status">{{ statusText() }}</p>
      @if (message()) { <p role="alert">{{ message() }}</p> }
      @if (state().status === 'unconfigured') {
        <p>Este dispositivo todavía no tiene una jornada offline habilitada.</p>
        @if (online()) {
          <form (submit)="activate($event)">
            <label for="offline-pin-new">PIN de 6 dígitos</label>
            <input id="offline-pin-new" name="pin" inputmode="numeric" autocomplete="new-password" />
            <button type="submit" [disabled]="busy()">Habilitar jornada offline</button>
          </form>
        } @else {
          <p>Habilitarla exige iniciar sesión con conexión. Sin sesión solo puede abrirse una jornada ya habilitada.</p>
        }
      }
      @if (state().status === 'retired') {
        <p>La jornada offline está cerrada, pero los datos cifrados siguen en este dispositivo.</p>
        @if (online()) {
          <form (submit)="recover($event)">
            <label for="offline-pin-recover">PIN para recuperar</label>
            <input id="offline-pin-recover" name="pin" type="password" inputmode="numeric" autocomplete="current-password" />
            <button type="submit" [disabled]="busy()">Recuperar jornada</button>
          </form>
        } @else {
          <p>Para recuperarla, vuelva a iniciar sesión con conexión.</p>
        }
        <button type="button" (click)="purge()">Eliminar datos cifrados de este dispositivo</button>
      }
      @if (state().status === 'locked') {
        @if (expired()) {
          <p>La jornada venció. Con conexión puede renovarla sin perder los datos de este dispositivo.</p>
        }
        @if (online()) {
          <form (submit)="renew($event)">
            <label for="offline-pin-renew">PIN para renovar</label>
            <input id="offline-pin-renew" name="pin" type="password" inputmode="numeric" autocomplete="current-password" />
            <button type="submit" [disabled]="busy()">Renovar jornada</button>
          </form>
        } @else if (expired()) {
          <p>Para renovarla, vuelva a iniciar sesión con conexión.</p>
        }
        <form (submit)="unlock($event)">
          <label for="offline-pin">PIN</label>
          <input id="offline-pin" name="pin" type="password" inputmode="numeric" autocomplete="current-password" />
          <button type="submit" [disabled]="busy()">Desbloquear</button>
        </form>
      }
      @if (state().status === 'locked') {
        <button type="button" (click)="purge()">Eliminar datos cifrados de este dispositivo</button>
      }
      @if (state().status === 'unlocked') {
        <p>Capacidades locales: {{ state().capabilities.join(', ') || 'ninguna' }}</p>
        <p>Esta pantalla solo desbloquea el espacio local cifrado. Todavía no registra operaciones pendientes ni confirma nada en el servidor.</p>
        <button type="button" (click)="lock()">Bloquear</button>
        <button type="button" (click)="retire()">Cerrar jornada offline</button>
      }
      <p class="offline-limits">
        El límite de 8 horas depende de que el reloj del dispositivo avance de forma
        aproximadamente real; renovar la jornada exige autenticarse online.
        Un PIN local no sustituye la autenticación del servidor. La revocación remota no se puede comprobar sin conexión;
        el reloj del dispositivo, el software del navegador y el almacenamiento local quedan bajo su control.
      </p>
    </section>
  `,
})
export class OfflineWorkspacePage {
  private readonly config = inject(OFFLINE_ENTRY);
  readonly state = signal<State>({ status: 'locked', capabilities: [], actorVerified: false });
  readonly pin = signal('');
  readonly busy = signal(false);
  readonly message = signal('');
  readonly online = signal(this.config.getOnlineContext() !== null);
  private workspace: Workspace | null = null;
  private loading: Promise<Workspace> | null = null;

  private async engine(): Promise<Workspace> {
    if (this.workspace) return this.workspace;
    this.loading ??= (async () => {
      const { createOfflineWorkspace } = await import('../../core/offline-workspace/workspace.mjs' as string) as {
        createOfflineWorkspace(options: Record<string, unknown>): Workspace;
      };
      const workspace = createOfflineWorkspace({ endpoint: this.config.endpoint, getOnlineContext: this.config.getOnlineContext });
      this.workspace = workspace;
      return workspace;
    })();
    return this.loading;
  }
  value(event: Event) { return (event.target as HTMLInputElement).value; }
  statusText() {
    const status = this.state().status;
    if (status === 'unlocked') return 'Jornada offline desbloqueada en este dispositivo.';
    if (status === 'locked') return 'Jornada offline bloqueada.';
    return 'Jornada offline no habilitada.';
  }
  private timer?: ReturnType<typeof setInterval>;
  private unsubscribe?: () => void;
  ngAfterViewInit() {
    void this.engine().then(async workspace => {
      this.state.set(await workspace.status());
      this.unsubscribe = workspace.subscribe(next => this.state.set(next));
      // Re-evaluate state periodically so an unlocked screen locks at the deadline.
      this.timer = setInterval(() => { void workspace.status().then(next => this.state.set(next)).catch(() => {}); }, 15000);
    }).catch(() => this.message.set('No se pudo abrir el almacenamiento local.'));
  }
  ngOnDestroy() { if (this.timer) clearInterval(this.timer); this.unsubscribe?.(); }
  private async run(action: (workspace: Workspace) => Promise<State>) {
    this.busy.set(true); this.message.set(''); this.online.set(this.config.getOnlineContext() !== null);
    try { this.state.set(await action(await this.engine())); }
    catch (error) {
      // Opt-in diagnostics: a harness flag enables a local, non-secret cause trail.
      const diagnostics = (globalThis as { __erpOfflineDiagnostics?: boolean }).__erpOfflineDiagnostics;
      if (diagnostics) {
        const chain: string[] = [];
        for (let cause = error as { code?: string; message?: string; cause?: unknown }; cause; cause = cause.cause as never) chain.push(String(cause.code ?? '') + ':' + String(cause.message ?? cause));
        (globalThis as unknown as { __erpOfflineErrors?: string[] }).__erpOfflineErrors = [...((globalThis as unknown as { __erpOfflineErrors?: string[] }).__erpOfflineErrors ?? []), chain.join(' <- ')];
      }
      this.message.set(message(error));
    }
    finally { this.busy.set(false); this.pin.set(''); }
  }
  /** Read the PIN from the submitted form, never from a possibly stale signal. */
  private submittedPin(event: Event) {
    const form = event.target as HTMLFormElement | null;
    const input = form?.querySelector?.('input') as HTMLInputElement | null | undefined;
    const value = input?.value ?? '';
    if (input) input.value = '';
    this.pin.set('');
    return value;
  }
  activate(event: Event) {
    event.preventDefault();
    const value = this.submittedPin(event);
    void this.run(async workspace => {
      if (!/^\d{6}$/u.test(value)) throw Object.assign(Error('PinInvalid'), { code: 'OFFLINE_PIN_INVALID' });
      return workspace.activate(value);
    });
  }
  unlock(event: Event) {
    event.preventDefault();
    const value = this.submittedPin(event);
    void this.run(async workspace => {
      if (!/^\d{6}$/u.test(value)) throw Object.assign(Error('PinInvalid'), { code: 'OFFLINE_PIN_INVALID' });
      return workspace.unlock(value);
    });
  }
  /** True when the current warning is the signed window, not a wrong PIN. */
  expired() { return this.state().reason === 'OFFLINE_LOCKED'; }
  renew(event: Event) {
    event.preventDefault();
    const value = this.submittedPin(event);
    void this.run(async workspace => {
      if (!/^\d{6}$/u.test(value)) throw Object.assign(Error('PinInvalid'), { code: 'OFFLINE_PIN_INVALID' });
      return workspace.renew(value);
    });
  }
  recover(event: Event) {
    event.preventDefault();
    const value = this.submittedPin(event);
    void this.run(async workspace => {
      if (!/^\d{6}$/u.test(value)) throw Object.assign(Error('PinInvalid'), { code: 'OFFLINE_PIN_INVALID' });
      return workspace.reactivate(value);
    });
  }
  /** Deliberate destruction: the only path that deletes encrypted records. */
  purge() {
    if (!globalThis.confirm('Se eliminarán los datos cifrados de este dispositivo. ¿Continuar?')) return;
    void this.run(workspace => workspace.purge());
  }
  lock() { const state = this.workspace?.lock(); if (state) this.state.set(state); }
  retire() { void this.run(workspace => workspace.retire()); }
}
function message(error: unknown) {
  const code = (error as { code?: string })?.code ?? '';
  if (code === 'OFFLINE_PIN_INVALID') return 'El PIN debe tener exactamente 6 dígitos.';
  if (code === 'OFFLINE_ACTIVATION_REQUIRED') return 'Habilitar la jornada requiere una sesión online activa.';
  if (code === 'OFFLINE_UNCONFIGURED') return 'Este dispositivo no tiene una jornada habilitada.';
  if (code === 'OFFLINE_RETIRED') return 'La jornada se cerró; vuelva a autenticarse para recuperarla.';
  if (code === 'OFFLINE_UNLOCK_BACKOFF') return 'Demasiados intentos fallidos; espere antes de reintentar.';
  if (code === 'OFFLINE_CLOCK_ROLLBACK') return 'El reloj del dispositivo no avanzó de forma coherente; la jornada se bloqueó.';
  if (code === 'OFFLINE_GRANT_INVALID') return 'La activación no corresponde a este usuario o dispositivo.';
  if (code === 'OFFLINE_GRANT_EXPIRED') return 'La autorización de la jornada venció; renuévela con conexión.';
  if (code === 'OFFLINE_ACTIVATION_FAILED') return 'El servidor no autorizó la jornada offline en este momento.';
  if (code === 'OFFLINE_STORAGE_FAILED') return 'El almacenamiento local no está disponible; no se guardó nada.';
  if (code === 'OFFLINE_LOCKED') return 'La jornada se bloqueó por vencimiento o por un reloj incoherente.';
  return 'No se pudo completar la operación con el PIN indicado.';
}
