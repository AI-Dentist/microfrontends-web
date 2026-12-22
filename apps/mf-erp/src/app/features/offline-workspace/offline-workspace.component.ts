import { Component, InjectionToken, ViewEncapsulation, computed, inject, signal } from '@angular/core';
import { consultationCategories, populateConsultation } from '../../core/offline-workspace/consultation-population.mjs';
import { OfflineServiceSearchComponent, type OfflineServiceSearchScope } from './offline-service-search.component';

export interface OfflineEntryConfig {
  /** Public ERP endpoint for explicit activation and capability-gated consultation reads. */
  endpoint: string;
  subscribeSessionChange?: (invalidate: () => void) => () => void;
  /** Live host session snapshot; null when the shell has no authenticated session. */
  getOnlineContext: () => { token: string; identityIssuer: string; identitySubject: string; epoch: string | number } | null;
}
export const OFFLINE_ENTRY = new InjectionToken<OfflineEntryConfig>('OFFLINE_ENTRY');

type State = { expiresAtMs?: number | null; status: string; capabilities: readonly string[]; actorVerified: boolean; reason?: string | null };
type CachedRow = { id: string; value: Record<string, unknown>; cachedAtMs: number | null };
type CacheGroup = { id: string; label: string; rows: CachedRow[] };
type Workspace = {
  listCachedRecords(category: string): Promise<CachedRow[]>;
  putCachedRecords(records: readonly { category: string; id: string; value: unknown }[], guard?: () => void): Promise<void>;
  status(): Promise<State>;
  reactivate(pin: string): Promise<State>;
  renew(pin: string): Promise<State>;
  purge(): Promise<State>; activate(pin: string): Promise<State>; unlock(pin: string): Promise<State>;
  lock(): State; retire(): Promise<State>; subscribe(fn: (s: State) => void): () => void;
};

function canSearchServices(state: State) {
  return state.status === 'unlocked' && state.capabilities.includes('MANUAL_ORDERS');
}
function sameAccess(a: State, b: State) {
  return a.status === b.status && a.capabilities.length === b.capabilities.length &&
    a.capabilities.every(capability => b.capabilities.includes(capability));
}

/**
 * Private local consultation entry. It never renders hosted business routes.
 * Signed grants unlock local ciphertext; explicit reads still use live transient JWT auth.
 */
@Component({
  selector: 'erp-offline-workspace',
  standalone: true,
  imports: [OfflineServiceSearchComponent],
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
        <p>Consulta de datos guardados: no registra operaciones ni confirma movimientos en el servidor.</p>
        <section class="ws-card consultation-panel" aria-labelledby="consultation-heading">
          <h2 id="consultation-heading">Datos guardados para consulta</h2>
          <p role="status">{{ online() ? 'Con sesión online: podés actualizar la copia cifrada.' : 'Sin conexión o sin sesión online: solo lectura de la copia local.' }}</p>
          <p>La fecha de captura es la del dispositivo y no garantiza que los datos sigan vigentes en el servidor.</p>
          <p>Los movimientos corresponden a los últimos 30 días de la captura; no representan saldo actual ni caja abierta.</p>
          @if (!state().actorVerified) { <p>La identidad y los permisos no se pueden volver a comprobar sin conexión.</p> }
          @if (online()) { <button type="button" (click)="saveConsultation()" [disabled]="busy()">Guardar datos para consulta</button> }
          @if (cacheMessage()) { <p role="status">{{ cacheMessage() }}</p> }
          @for (group of cached(); track group.id) {
            <h3>{{ group.label }}</h3>
            @if (group.rows.length) {
              <div class="consultation-table-wrap"><table>
                <thead><tr><th>Datos guardados</th><th>Capturado (reloj del dispositivo)</th></tr></thead>
                <tbody>@for (row of group.rows; track row.id) {
                  <tr><td><dl>@for (field of displayFields(row.value); track field.key) {
                    <div><dt>{{ field.label }}</dt><dd>{{ field.value }}</dd></div>
                  }</dl></td><td>{{ capturedAt(row.cachedAtMs) }}</td></tr>
                }</tbody>
              </table></div>
            } @else { <p>No hay datos guardados en esta categoría.</p> }
          }
        </section>
        @if (searchStatusError()) { <p role="alert">No se pudo comprobar el acceso a los servicios guardados.</p> }
        @for (scope of searchScopes(); track scope.generation) {
          <erp-offline-service-search [scope]="scope" />
        }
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
  readonly cached = signal<CacheGroup[]>([]);
  readonly cacheMessage = signal('');
  readonly searchStatusError = signal(false);
  private readonly searchGeneration = signal(0);
  readonly searchScopes = computed<OfflineServiceSearchScope[]>(() =>
    canSearchServices(this.state()) && !this.busy() && !this.searchStatusError()
      ? [this.searchScope(this.searchGeneration())] : []);
  private viewGeneration = 0;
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
  private unsubscribeSession?: () => void;
  private deadline?: ReturnType<typeof setTimeout>;
  private destroyed = false;
  private readonly hide = () => this.lock();
  private readonly visibility = () => {
    if (document.hidden) this.hide();
    else void this.refresh();
  };
  private readonly resume = () => { void this.refresh(); };
  private async refresh() {
    const generation = this.viewGeneration;
    try {
      const next = await (await this.engine()).status();
      if (generation !== this.viewGeneration || this.destroyed) return;
      if (this.message() === storageUnavailable) this.message.set('');
      await this.acceptState(next);
    } catch {
      if (generation !== this.viewGeneration || this.destroyed) return;
      this.lock();
      this.message.set(storageUnavailable);
    }
  }
  ngAfterViewInit() {
    this.unsubscribeSession = this.config.subscribeSessionChange?.(this.hide);
    window.addEventListener('pagehide', this.hide);
    window.addEventListener('pageshow', this.resume);
    document.addEventListener('visibilitychange', this.visibility);
    void this.engine().then(workspace => {
      if (this.destroyed) return;
      this.unsubscribe = workspace.subscribe(next => {
        this.invalidateSearch();
        void this.acceptState(next);
      });
      this.timer = setInterval(this.resume, 15000);
      void this.refresh();
    }).catch(() => this.message.set(storageUnavailable));
  }
  ngOnDestroy() {
    this.destroyed = true;
    this.unsubscribe?.();
    this.unsubscribeSession?.();
    window.removeEventListener('pagehide', this.hide);
    window.removeEventListener('pageshow', this.resume);
    document.removeEventListener('visibilitychange', this.visibility);
    clearInterval(this.timer);
    this.lock();
  }
  private async run(action: (workspace: Workspace) => Promise<State>) {
    this.busy.set(true); this.message.set(''); this.online.set(this.config.getOnlineContext() !== null);
    try { await this.acceptState(await action(await this.engine())); }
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
  private connected() { try { return globalThis.navigator?.onLine !== false && this.config.getOnlineContext() !== null; } catch { return false; } }
  private async acceptState(next: State) {
    if (this.destroyed) return;
    clearTimeout(this.deadline);
    if (next.status === 'unlocked') {
      if (document.hidden) { this.lock(); return; }
      if (next.expiresAtMs != null) {
        const remaining = next.expiresAtMs - Date.now();
        if (!Number.isFinite(remaining) || remaining <= 0) { this.lock(); return; }
        this.deadline = setTimeout(this.hide, remaining);
      }
    }
    if (!sameAccess(this.state(), next)) this.invalidateSearch();
    this.searchStatusError.set(false);
    this.state.set(next); this.online.set(this.connected());
    const generation = ++this.viewGeneration;
    // Remove decrypted projections before asynchronous reads or permission changes.
    this.cached.set([]);
    if (next.status !== 'unlocked') { this.cacheMessage.set(''); return; }
    try {
      const workspace = await this.engine();
      const groups: CacheGroup[] = [];
      for (const category of consultationCategories(next.capabilities)) groups.push({ ...category, rows: await workspace.listCachedRecords(category.id) });
      if (generation !== this.viewGeneration) return;
      const current = await workspace.status();
      if (generation !== this.viewGeneration) return;
      if (!sameAccess(next, current) || document.hidden ||
          (current.expiresAtMs != null && Date.now() >= current.expiresAtMs)) {
        this.lock();
        return;
      }
      this.cached.set(groups);
    } catch {
      if (generation === this.viewGeneration) this.cacheMessage.set('No se pudo leer la copia cifrada; no se muestran datos sin autorización.');
    }
  }
  private invalidateSearch() { this.searchGeneration.update(n => n + 1); }
  private searchStatusFailed(generation: number) {
    if (generation === this.searchGeneration() && canSearchServices(this.state())) {
      this.invalidateSearch();
      this.searchStatusError.set(true);
    }
  }
  private searchScope(generation: number): OfflineServiceSearchScope {
    const isCurrent = () => generation === this.searchGeneration() && canSearchServices(this.state()) &&
      !this.busy() && !this.searchStatusError();
    const verifyWorkspace = async () => {
      if (!isCurrent() || !this.workspace) return null;
      const workspace = this.workspace;
      try {
        const next = await workspace.status();
        if (!isCurrent()) return null;
        if (!sameAccess(this.state(), next)) { void this.acceptState(next); return null; }
        return workspace;
      } catch {
        this.searchStatusFailed(generation);
        return null;
      }
    };
    return {
      generation,
      isCurrent,
      verify: async () => !!await verifyWorkspace(),
      readNames: async () => {
        const workspace = await verifyWorkspace();
        if (!workspace || !isCurrent()) return [];
        const rows = await workspace.listCachedRecords('SERVICES');
        if (!isCurrent()) return [];
        const names = rows.map(({ value }) => typeof value['nombre'] === 'string' ? value['nombre'].trim() : '');
        return [...new Set(names.filter(Boolean))];
      },
    };
  }
  async saveConsultation() {
    if (this.busy()) return;
    this.invalidateSearch();
    this.busy.set(true); this.cacheMessage.set('');
    try {
      if (!this.connected()) throw Error('OnlineRequired');
      const workspace = await this.engine();
      const to = new Date(), from = new Date(to.getTime() - 30 * 86400000);
      const result = await populateConsultation({ workspace, endpoint: this.config.endpoint, getOnlineContext: this.config.getOnlineContext, from: from.toISOString(), to: to.toISOString() });
      await this.acceptState(await workspace.status());
      this.cacheMessage.set(`Se guardaron ${result.saved} registros cifrados para consulta local.`);
    } catch {
      this.cacheMessage.set('No se completó la actualización. La copia previa puede conservarse con su fecha de captura; no se registró ninguna operación.');
      try { await this.acceptState(await (await this.engine()).status()); } catch { this.cached.set([]); }
    } finally { this.busy.set(false); }
  }
  capturedAt(value: number | null) { return value === null ? 'Fecha de captura desconocida' : new Date(value).toLocaleString('es'); }
  displayFields(value: Record<string, unknown>) {
    const labels: Record<string, string> = { id: 'Referencia', label: 'Paciente', ciNit: 'CI/NIT', nombres: 'Nombres', apellidos: 'Apellidos', telefonoWhatsapp: 'Teléfono', activo: 'Activo', nombre: 'Nombre', precioBaseBs: 'Precio (Bs)', pacienteId: 'Paciente (referencia)', estado: 'Estado', saldoPendienteBs: 'Saldo guardado (Bs)', ordenId: 'Orden (referencia)', numeroCuota: 'Cuota', montoCuotaBs: 'Importe de cuota (Bs)', tipoMovimiento: 'Movimiento', categoria: 'Categoría', metodoPago: 'Método', montoBs: 'Importe (Bs)', descripcion: 'Descripción', fechaMovimiento: 'Fecha del movimiento' };
    return Object.entries(value).filter(([key]) => Object.hasOwn(labels, key)).map(([key, v]) => ({ key, label: labels[key], value: typeof v === 'boolean' ? (v ? 'Sí' : 'No') : String(v ?? '') }));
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
  lock() { clearTimeout(this.deadline); this.invalidateSearch(); this.viewGeneration++; this.cached.set([]); this.cacheMessage.set(''); const state = this.workspace?.lock(); if (state) this.state.set(state); }
  retire() { this.lock(); void this.run(workspace => workspace.retire()); }
}
const storageUnavailable = 'No se pudo abrir el almacenamiento local.';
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
