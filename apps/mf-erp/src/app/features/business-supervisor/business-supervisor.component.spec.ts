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
  const settle = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  };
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

function deferred() {
  let release!: (data: unknown) => void;
  let fail!: (message: string) => void;
  const response = new Observable<any>((sub) => {
    release = (data) => { sub.next({ data }); sub.complete(); };
    fail = (message) => sub.error(new CombinedGraphQLErrors({ errors: [{ message }] }));
  });
  return { response, release: (data: unknown) => release(data), fail: (message: string) => fail(message) };
}

/** Answers each call with the next step; the last one repeats. */
function sequence(...steps: (() => unknown)[]) {
  let call = 0;
  return () => steps[Math.min(call++, steps.length - 1)]();
}

const rows = (...monitors: unknown[]) => () => ({ listarMonitoreosNegocio: monitors });
const rejected = (message: string) => () => { throw new CombinedGraphQLErrors({ errors: [{ message }] }); };
const failedRead = (message: string) => () =>
  new Observable((sub) => sub.error(new CombinedGraphQLErrors({ errors: [{ message }] })));
const states = (el: HTMLElement) =>
  [...el.querySelectorAll('li[data-monitor]')].map((li) => li.getAttribute('data-state'));
const alerts = (el: HTMLElement) => [...el.querySelectorAll('[role="alert"]')].map((a) => a.textContent!.trim());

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

  for (const [name, prefix, before, after] of [
    ['pause', 'Pausar monitoreo 1', active, 'PAUSED'],
    ['resume', 'Reanudar monitoreo 1', paused, 'ACTIVE'],
    ['cancel', 'Cancelar monitoreo 1', active, 'CANCELLED'],
  ] as const) {
    it(`a list read started before a ${name} does not overwrite its result and is read again`, async () => {
      vi.spyOn(globalThis, 'confirm').mockReturnValue(true);
      const stale = deferred();
      const fresh = deferred();
      const s = await setup({
        handlers: { ListarMonitoreosNegocio: sequence(rows(before), () => stale.response, () => fresh.response) },
      });
      s.button('Actualizar lista')!.click();
      s.button(prefix)!.click();
      await s.settle();
      stale.release({ listarMonitoreosNegocio: [before] });
      await s.settle();
      expect(states(s.el)).toEqual([after]);
      expect(s.names('query').length).toBe(3);
      fresh.release({ listarMonitoreosNegocio: [{ ...before, estado: after }] });
      await s.settle();
      expect(states(s.el)).toEqual([after]);
      expect(s.button('Actualizar lista')!.disabled).toBe(false);
    });
  }

  it('a first list read started before a create does not drop the created monitor', async () => {
    const stale = deferred();
    const s = await setup({
      handlers: { ListarMonitoreosNegocio: sequence(() => stale.response, rows(active, paused)) },
    });
    s.button('Crear monitoreo')!.click();
    await s.settle();
    stale.release({ listarMonitoreosNegocio: [] });
    await s.settle();
    expect(states(s.el)).toEqual(['ACTIVE', 'PAUSED']);
    expect(s.button('Actualizar lista')!.disabled).toBe(false);
  });

  it('a mutation settling offline drops the older list read without staying loading, and reloads on reconnect', async () => {
    const stale = deferred();
    const change = deferred();
    const s = await setup({
      handlers: {
        ListarMonitoreosNegocio: sequence(rows(active), () => stale.response, rows({ ...active, estado: 'PAUSED' })),
        PausarMonitoreoNegocio: () => change.response,
      },
    });
    s.button('Actualizar lista')!.click();
    s.button('Pausar monitoreo 1')!.click();
    s.online.set(false);
    await s.settle();
    change.release({ pausarMonitoreoNegocio: { ...active, estado: 'PAUSED' } });
    await s.settle();
    stale.release({ listarMonitoreosNegocio: [active] });
    await s.settle();
    expect(states(s.el)).toEqual(['PAUSED']);
    expect(s.names('query').length).toBe(2);
    s.online.set(true);
    await s.settle();
    expect(s.names('query').length).toBe(3);
    expect(s.button('Actualizar lista')!.disabled).toBe(false);
  });

  it('does not assert an empty list when the response arrives offline', async () => {
    const pending = deferred();
    const s = await setup({ handlers: { ListarMonitoreosNegocio: () => pending.response } });
    s.online.set(false);
    await s.settle();
    pending.release({ listarMonitoreosNegocio: [] });
    await s.settle();
    expect(s.el.textContent).toContain('Sin conexión');
    expect(s.el.textContent).not.toContain('Sin monitoreos.');
  });

  it('does not assert empty history after disconnecting', async () => {
    const s = await setup({ handlers: { ListarEjecucionesMonitoreo: () => ({ listarEjecucionesMonitoreo: [] }) } });
    s.button('Ver ejecuciones del monitoreo 1')!.click();
    await s.settle();
    expect(s.el.textContent).toContain('Sin ejecuciones registradas.');
    s.online.set(false);
    await s.settle();
    expect(s.el.textContent).toContain('Sin conexión');
    expect(s.el.textContent).not.toContain('Sin ejecuciones registradas.');
  });

  it('monitor list: empty text only after a successful load with zero rows', async () => {
    const first = deferred();
    const s = await setup({
      handlers: { ListarMonitoreosNegocio: sequence(() => first.response, failedRead('Fallo de lectura.')) },
    });
    expect(s.el.textContent).toContain('Cargando monitoreos');
    expect(s.el.textContent).not.toContain('Sin monitoreos.');
    first.release({ listarMonitoreosNegocio: [] });
    await s.settle();
    expect(s.el.textContent).toContain('Sin monitoreos.');
    expect(s.el.textContent).not.toContain('Cargando monitoreos');
    s.button('Actualizar lista')!.click();
    await s.settle();
    expect(s.el.textContent).not.toContain('Sin monitoreos.');
    expect(s.el.textContent).toContain('No se conoce la lista de monitoreos.');
  });

  it('monitor list: offline before the first load is unknown, and reconnecting performs the deferred load', async () => {
    const s = await setup({ online: false, handlers: { ListarMonitoreosNegocio: rows() } });
    expect(s.el.textContent).not.toContain('Sin monitoreos.');
    expect(s.el.textContent).toContain('todavía no se han cargado los monitoreos');
    s.online.set(true);
    await s.settle();
    expect(s.names('query')).toEqual(['ListarMonitoreosNegocio']);
    expect(s.el.textContent).toContain('Sin monitoreos.');
  });

  it('executions: empty text only after a successful load with zero rows', async () => {
    const first = deferred();
    const s = await setup({
      handlers: {
        ListarEjecucionesMonitoreo: sequence(() => first.response, failedRead('Fallo de ejecuciones.')),
      },
    });
    s.button('Ver ejecuciones del monitoreo 1')!.click();
    await s.settle();
    expect(s.el.textContent).toContain('Cargando ejecuciones');
    expect(s.el.textContent).not.toContain('Sin ejecuciones registradas.');
    first.release({ listarEjecucionesMonitoreo: [] });
    await s.settle();
    expect(s.el.textContent).toContain('Sin ejecuciones registradas.');
    s.button('Ver ejecuciones del monitoreo 2')!.click();
    await s.settle();
    expect(alerts(s.el)).toEqual(['Fallo de ejecuciones.']);
    expect(s.el.textContent).not.toContain('Sin ejecuciones registradas.');
    expect(s.el.textContent).toContain('No se conocen las ejecuciones de este monitoreo.');
  });

  it('a list-load error clears when a new read starts and stays cleared when it succeeds', async () => {
    const retry = deferred();
    const s = await setup({
      handlers: { ListarMonitoreosNegocio: sequence(failedRead('Fallo de lectura.'), () => retry.response) },
    });
    expect(alerts(s.el)).toEqual(['Fallo de lectura.']);
    s.button('Actualizar lista')!.click();
    await s.settle();
    expect(alerts(s.el)).toEqual([]);
    retry.release({ listarMonitoreosNegocio: [active] });
    await s.settle();
    expect(alerts(s.el)).toEqual([]);
  });

  it('a new list read does not erase a mutation error', async () => {
    const s = await setup({ handlers: { PausarMonitoreoNegocio: rejected('No se pudo pausar.') } });
    s.button('Pausar monitoreo 1')!.click();
    await s.settle();
    s.button('Actualizar lista')!.click();
    await s.settle();
    expect(alerts(s.el)).toEqual(['No se pudo pausar.']);
  });

  it('switching between ADMIN principals discards the late list response of the first one', async () => {
    const late = deferred();
    const s = await setup({ handlers: { ListarMonitoreosNegocio: sequence(() => late.response, rows(paused)) } });
    s.principalKey.set('owner-b');
    await s.settle();
    late.release({ listarMonitoreosNegocio: [active] });
    await s.settle();
    expect(states(s.el)).toEqual(['PAUSED']);
  });

  for (const [name, switches] of [['another ADMIN', ['owner-b']], ['another ADMIN and back', ['owner-b', 'owner-a']]] as const) {
    it(`discards a late mutation response after switching to ${name}`, async () => {
      const late = deferred();
      const s = await setup({ handlers: { PausarMonitoreoNegocio: () => late.response } });
      s.button('Pausar monitoreo 1')!.click();
      for (const principal of switches) {
        s.principalKey.set(principal);
        await s.settle();
      }
      late.release({ pausarMonitoreoNegocio: { ...active, estado: 'PAUSED' } });
      await s.settle();
      expect(states(s.el)).toEqual(['ACTIVE', 'PAUSED', 'CANCELLED']);
    });
  }

  it('offline after loading: actions stay visible and disabled, and a deferred load runs on reconnect', async () => {
    const s = await setup();
    s.online.set(false);
    await s.settle();
    for (const prefix of ['Pausar monitoreo 1', 'Cancelar monitoreo 1', 'Reanudar monitoreo 2']) {
      const b = s.button(prefix);
      expect(b, prefix).not.toBeNull();
      expect(b!.disabled, prefix).toBe(true);
      b!.click();
    }
    await s.settle();
    expect(s.mutate).not.toHaveBeenCalled();
    s.principalKey.set('owner-b');
    await s.settle();
    expect(s.names('query').length).toBe(1);
    s.online.set(true);
    await s.settle();
    expect(s.names('query')).toEqual(['ListarMonitoreosNegocio', 'ListarMonitoreosNegocio']);
    expect(s.query.mock.calls[1][0].context).toEqual({ ownerPrincipal: 'owner-b' });
    expect(s.button('Pausar monitoreo 1')!.disabled).toBe(false);
    expect(s.mutate).not.toHaveBeenCalled();
  });
});
