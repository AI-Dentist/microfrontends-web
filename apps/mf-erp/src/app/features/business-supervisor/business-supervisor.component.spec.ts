import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Apollo } from 'apollo-angular';
import { CombinedGraphQLErrors } from '@apollo/client/errors';
import { Observable, of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthContextService } from '../../core/auth/auth-context.service';
import { NetworkStatusService } from '../../core/offline/network-status.service';
import { BusinessSupervisorComponent, SUPERVISOR_EXAMPLE } from './business-supervisor.component';

const EXAMPLE =
  'Monitorea mi negocio cada 15 minutos y avisame por Telegram si detectás deudas vencidas, disminución de ingresos o falta de insumos.';

const active = {
  id: '11111111-1111-4111-8111-111111111111', estado: 'ACTIVE', frecuenciaMinutos: 15,
  senales: ['OVERDUE_DEBT', 'FALLING_INCOME', 'STOCK_SHORTAGE'], proximaEjecucion: '2026-12-21T10:15:00Z',
};
const paused = { ...active, id: '22222222-2222-4222-8222-222222222222', estado: 'PAUSED', proximaEjecucion: null };
const cancelled = { ...active, id: '33333333-3333-4333-8333-333333333333', estado: 'CANCELLED', proximaEjecucion: null };

const execution = {
  eventoId: 'e1', vencimiento: '2026-12-21T10:00:00Z', evaluadaEn: '2026-12-21T10:00:05Z', estado: 'COMPLETED',
  hallazgos: [
    { senal: 'OVERDUE_DEBT', estado: 'DETECTED', mensaje: 'Hay 3 cuotas vencidas.', recomendacion: 'Contactar a los deudores.' },
    { senal: 'FALLING_INCOME', estado: 'NOT_DETECTED', mensaje: 'Ingresos estables.', recomendacion: null },
    { senal: 'STOCK_SHORTAGE', estado: 'UNAVAILABLE', mensaje: 'Sin inventario conectado.', recomendacion: null },
  ],
  notificacion: { resultado: 'WEBHOOK_ACCEPTED', aceptadaPorN8n: true, entregaConfirmada: false },
};

type Handlers = Record<string, (variables: any) => any>;

async function setup(opts: { roles?: string[]; online?: boolean; handlers?: Handlers } = {}) {
  const principalKey = signal<string | null>('owner-a');
  const roles = signal(opts.roles ?? ['ADMIN']);
  const online = signal(opts.online ?? true);
  const handlers: Handlers = {
    ListarMonitoreosNegocio: () => ({ listarMonitoreosNegocio: [active, paused, cancelled] }),
    ListarEjecucionesMonitoreo: () => ({ listarEjecucionesMonitoreo: [execution] }),
    CrearMonitoreoNegocio: () => ({ crearMonitoreoNegocio: active }),
    PausarMonitoreoNegocio: (v) => ({ pausarMonitoreoNegocio: { ...active, id: v.monitoreoId, estado: 'PAUSED' } }),
    ReanudarMonitoreoNegocio: (v) => ({ reanudarMonitoreoNegocio: { ...paused, id: v.monitoreoId, estado: 'ACTIVE' } }),
    CancelarMonitoreoNegocio: (v) => ({ cancelarMonitoreoNegocio: { ...active, id: v.monitoreoId, estado: 'CANCELLED' } }),
    ...opts.handlers,
  };
  const run = (options: any, key: 'query' | 'mutation') => {
    const name = options[key].definitions[0].name.value as string;
    const result = handlers[name](options.variables);
    return result instanceof Observable ? result : of({ data: result });
  };
  const query = vi.fn((options: any): any => run(options, 'query'));
  const mutate = vi.fn((options: any): any => {
    const out = (() => { try { return run(options, 'mutation'); } catch (e) { return new Observable((s) => s.error(e)); } })();
    return out;
  });

  TestBed.resetTestingModule();
  await TestBed.configureTestingModule({
    imports: [BusinessSupervisorComponent],
    providers: [
      { provide: Apollo, useValue: { query, mutate } },
      { provide: AuthContextService, useValue: { roles, principalKey, refresh: () => principalKey(), devUserHeader: () => null } },
      { provide: NetworkStatusService, useValue: { online, isOnline: () => online() } },
    ],
  }).compileComponents();

  const fixture = TestBed.createComponent(BusinessSupervisorComponent);
  const settle = async () => { fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };
  await settle();
  const el = fixture.nativeElement as HTMLElement;
  const button = (prefix: string): HTMLButtonElement | null =>
    ([...el.querySelectorAll('button')] as HTMLButtonElement[]).find(
      (b) => (b.getAttribute('aria-label') ?? b.textContent?.trim() ?? '').startsWith(prefix)) ?? null;
  const names = (key: 'query' | 'mutate') =>
    (key === 'query' ? query : mutate).mock.calls.map((c: any[]) => c[0][key === 'query' ? 'query' : 'mutation'].definitions[0].name.value);
  return { fixture, el, settle, button, query, mutate, names, roles, online, principalKey };
}

afterEach(() => vi.restoreAllMocks());

describe('BusinessSupervisorComponent', () => {
  it('ADMIN online: loads the list and shows state, cadence, Spanish signals and next run', async () => {
    const s = await setup();
    expect(s.names('query')).toEqual(['ListarMonitoreosNegocio']);
    expect(s.el.querySelector('h1')?.textContent).toContain('Supervisor de negocio');
    expect(s.el.querySelectorAll('h2').length).toBeGreaterThan(0);
    const text = s.el.textContent!;
    expect(text).toContain('Activo');
    expect(text).toContain('Pausado');
    expect(text).toContain('Cancelado');
    expect(text).toContain('Cada 15 minutos');
    expect(text).toContain('Deudas vencidas');
    expect(text).toContain('Disminución de ingresos');
    expect(text).toContain('Falta de insumos');
    expect(text).toContain('Próxima ejecución');
  });

  it('prefills the single textarea with the agreed example and creates a monitor', async () => {
    const s = await setup({ handlers: { ListarMonitoreosNegocio: () => ({ listarMonitoreosNegocio: [] }) } });
    expect(SUPERVISOR_EXAMPLE).toBe(EXAMPLE);
    const areas = s.el.querySelectorAll('textarea');
    expect(areas.length).toBe(1);
    expect((areas[0] as HTMLTextAreaElement).value).toBe(EXAMPLE);
    expect(areas[0].labels?.length ?? 0).toBeGreaterThan(0);
    s.button('Crear monitoreo')!.click();
    await s.settle();
    expect(s.names('mutate')).toEqual(['CrearMonitoreoNegocio']);
    expect(s.mutate.mock.calls[0][0].variables).toEqual({ instruccion: EXAMPLE });
    expect(s.el.textContent).toContain('Cada 15 minutos');
  });

  it('shows the backend rejection message verbatim', async () => {
    const message = 'Instrucción no soportada: solo se admiten deudas vencidas, disminución de ingresos o falta de insumos.';
    const s = await setup({
      handlers: { CrearMonitoreoNegocio: () => { throw new CombinedGraphQLErrors({ errors: [{ message }] }); } },
    });
    s.button('Crear monitoreo')!.click();
    await s.settle();
    const alert = s.el.querySelector('[role="alert"]');
    expect(alert?.textContent?.trim()).toBe(message);
  });

  it('non-ADMIN sees a notice and sends ZERO GraphQL requests', async () => {
    const s = await setup({ roles: ['CAJERO'] });
    expect(s.el.textContent).toContain('requiere el rol ADMIN');
    expect(s.el.querySelector('textarea')).toBeNull();
    expect(s.query).not.toHaveBeenCalled();
    expect(s.mutate).not.toHaveBeenCalled();
  });

  it('discards a stale list response after a role change', async () => {
    let release!: (v: any) => void;
    const pendingList = new Observable<any>((sub) => { release = (v) => { sub.next({ data: v }); sub.complete(); }; });
    const s = await setup({ handlers: { ListarMonitoreosNegocio: () => pendingList } });
    s.roles.set(['CAJERO']);
    await s.settle();
    release({ listarMonitoreosNegocio: [active] });
    await s.settle();
    expect(s.el.textContent).toContain('requiere el rol ADMIN');
    expect(s.el.textContent).not.toContain('Cada 15 minutos');
  });

  it('offline: shows a notice, disables every action and never calls the network', async () => {
    const s = await setup({ online: false });
    expect(s.el.textContent).toContain('Sin conexión');
    expect(s.query).not.toHaveBeenCalled();
    for (const prefix of ['Crear monitoreo', 'Pausar', 'Cancelar', 'Reanudar']) {
      const b = s.button(prefix);
      if (b) expect(b.disabled, prefix).toBe(true);
    }
    s.button('Crear monitoreo')!.click();
    await s.settle();
    expect(s.mutate).not.toHaveBeenCalled();
  });

  it('offers only the actions valid for each state', async () => {
    const s = await setup();
    const labels = ([...s.el.querySelectorAll('li[data-monitor] button')] as HTMLButtonElement[])
      .map((b) => `${b.closest('li')!.getAttribute('data-state')}:${b.textContent!.trim()}`);
    expect(labels).toContain('ACTIVE:Pausar');
    expect(labels).toContain('ACTIVE:Cancelar');
    expect(labels).not.toContain('ACTIVE:Reanudar');
    expect(labels).toContain('PAUSED:Reanudar');
    expect(labels).toContain('PAUSED:Cancelar');
    expect(labels).not.toContain('PAUSED:Pausar');
    expect(labels.filter((l) => l.startsWith('CANCELLED:') && l !== 'CANCELLED:Ver ejecuciones')).toEqual([]);
  });

  it('pauses and resumes through the matching mutations', async () => {
    const s = await setup();
    s.button('Pausar monitoreo 1')!.click();
    await s.settle();
    expect(s.names('mutate')).toEqual(['PausarMonitoreoNegocio']);
    expect(s.mutate.mock.calls[0][0].variables).toEqual({ monitoreoId: active.id });
    s.button('Reanudar monitoreo 2')!.click();
    await s.settle();
    expect(s.names('mutate')).toEqual(['PausarMonitoreoNegocio', 'ReanudarMonitoreoNegocio']);
  });

  it('requires confirmation before cancelling', async () => {
    const confirmSpy = vi.spyOn(globalThis, 'confirm').mockReturnValue(false);
    const s = await setup();
    s.button('Cancelar monitoreo 1')!.click();
    await s.settle();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(s.mutate).not.toHaveBeenCalled();
    confirmSpy.mockReturnValue(true);
    s.button('Cancelar monitoreo 1')!.click();
    await s.settle();
    expect(s.names('mutate')).toEqual(['CancelarMonitoreoNegocio']);
    expect(s.mutate.mock.calls[0][0].variables).toEqual({ monitoreoId: active.id });
  });

  it('shows executions with findings, recommendation and n8n acceptance without claiming delivery', async () => {
    const s = await setup();
    s.button('Ver ejecuciones del monitoreo 1')!.click();
    await s.settle();
    expect(s.names('query')).toEqual(['ListarMonitoreosNegocio', 'ListarEjecucionesMonitoreo']);
    expect(s.query.mock.calls[1][0].variables).toEqual({ monitoreoId: active.id, limite: 20 });
    const text = s.el.textContent!;
    expect(text).toContain('Detectado');
    expect(text).toContain('No detectado');
    expect(text).toContain('Sin datos suficientes');
    expect(text).toContain('Hay 3 cuotas vencidas.');
    expect(text).toContain('Contactar a los deudores.');
    expect(text).toContain('Completada');
    expect(text).toContain('Aceptada por n8n');
    expect(text).not.toMatch(/entregad/i);
    expect(text).toContain('no confirmada');
  });
});
