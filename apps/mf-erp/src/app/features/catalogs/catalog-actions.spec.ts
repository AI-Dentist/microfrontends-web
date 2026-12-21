import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Apollo } from 'apollo-angular';
import { of } from 'rxjs';
import { MessageService } from 'primeng/api';
import { AuthContextService } from '../../core/auth/auth-context.service';
import { NetworkStatusService } from '../../core/offline/network-status.service';
import { CriticalMutationService } from '../../core/offline/critical-mutation.service';
import { LocalAiService } from '../../core/ai-local/local-ai.service';
import { DoctorsCatalog } from './doctors-catalog.component';
import { PatientsCatalog } from './patients-catalog.component';
import { ServicesTariff } from './services-tariff.component';
import { CompanySecurity } from './company-security.component';

const patient = { id: 'p', ciNit: '1', nombres: 'Ana', apellidos: 'Rojas', telefonoWhatsapp: '70000000', email: null, direccion: null, fechaNacimiento: null, genero: null, activo: true };
const specialty = { id: 's', codigo: 'S', nombre: 'Especialidad', descripcion: null, activo: true };
const doctor = { id: 'd', ci: '1', nombres: 'Ana', apellidos: 'Rojas', matriculaProfesional: '1', especialidades: [], telefono: '', email: null, porcentajeComision: 0, activo: true };
const room = { id: 'r', codigo: 'R', nombre: 'Sala', ubicacion: null, estado: 'DISPONIBLE' };
const service = { id: 's', codigo: 'S', nombre: 'Servicio', descripcion: null, precioBaseBs: 10, especialidad: null, activo: true };
const cases = [
  { kind: 'patient', entity: 'paciente', edit: 'openEdit', remove: 'confirmDelete' },
  { kind: 'odontologos', entity: 'odontólogo', edit: 'openDoctor', remove: 'confirmDeleteDoctor' },
  { kind: 'especialidades', entity: 'especialidad', edit: 'openSpecialty', remove: 'confirmDeleteSpecialty' },
  { kind: 'consultorios', entity: 'consultorio', edit: 'openRoom', remove: 'confirmDeleteRoom' },
  { kind: 'service', entity: 'servicio', edit: 'openDialog', remove: 'confirmDelete' },
] as const;

describe('catalog row action presentation', () => {
  const online = signal(true), roles = signal(['ADMIN']);
  const mutate = vi.fn(), run = vi.fn();
  let host: HTMLElement;
  beforeEach(() => {
    online.set(true); roles.set(['ADMIN']); mutate.mockReset(); run.mockReset();
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    TestBed.configureTestingModule({ imports: [PatientsCatalog, DoctorsCatalog, ServicesTariff, CompanySecurity], providers: [
      MessageService,
      { provide: AuthContextService, useValue: { roles, refresh: () => null, principalKey: () => 'fixture' } },
      { provide: NetworkStatusService, useValue: { online, isOnline: () => online() } },
      { provide: CriticalMutationService, useValue: { run } },
      { provide: LocalAiService, useValue: {} },
      { provide: Apollo, useValue: { query: () => of({ data: { obtenerPacientePorId: patient } }), mutate } },
    ] });
  });
  afterEach(() => { host?.remove(); vi.unstubAllGlobals(); });

  async function render(kind: typeof cases[number]['kind']) {
    const fixture = kind === 'patient' ? TestBed.createComponent(PatientsCatalog)
      : kind === 'service' ? TestBed.createComponent(ServicesTariff) : TestBed.createComponent(DoctorsCatalog);
    const component = fixture.componentInstance;
    if (component instanceof PatientsCatalog) { vi.spyOn(component, 'load').mockResolvedValue(); component.patients.set([patient]); }
    else if (component instanceof ServicesTariff) { vi.spyOn(component, 'load').mockResolvedValue(); component.services.set([service]); }
    else { vi.spyOn(component, 'loadAll').mockResolvedValue(); component.doctors.set([doctor]); component.specialties.set([specialty]); component.rooms.set([room]); fixture.componentRef.setInput('initialTab', kind); }
    host = fixture.nativeElement; document.body.appendChild(host);
    fixture.detectChanges(); await fixture.whenStable();
    return { fixture, component };
  }
  function button(entity: string, action: string) { return host.querySelector(`button[aria-label="${action} ${entity}"]`) as HTMLButtonElement; }
  function tooltip() { return document.querySelector('[role="tooltip"]')?.textContent ?? ''; }

  it.each([
    ['Pacientes', PatientsCatalog, 'Pacientes'],
    ['Odontólogos, especialidades y consultorios', DoctorsCatalog, 'Odontólogos, especialidades y consultorios'],
    ['Arancel de Servicios Odontológicos', ServicesTariff, 'Arancel de Servicios Odontológicos'],
    ['Empresa y seguridad', CompanySecurity, 'Datos de la Clínica'],
  ] as const)('%s has a page h1 by default and an h2 when embedded', async (pageHeading, catalog, panelHeading) => {
    const fixture = TestBed.createComponent<PatientsCatalog | DoctorsCatalog | ServicesTariff | CompanySecurity>(catalog);
    const component = fixture.componentInstance;
    if (component instanceof PatientsCatalog || component instanceof ServicesTariff) vi.spyOn(component, 'load').mockResolvedValue();
    else vi.spyOn(component, 'loadAll').mockResolvedValue();
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect([...element.querySelectorAll('h1')].map(h => h.textContent)).toEqual([pageHeading]);
    fixture.componentRef.setInput('asPage', false);
    fixture.detectChanges();
    expect(element.querySelector('h1')).toBeNull();
    expect(element.querySelector('h2')?.textContent).toBe(panelHeading);
  });

  it.each(cases)('$entity actions have real glyphs and hover/focus labels', async ({ kind, entity }) => {
    await render(kind);
    for (const action of ['Editar', 'Desactivar']) {
      const element = button(entity, action); expect(element).toBeTruthy();
      expect(element.disabled).toBe(false);
      expect(element.querySelector('svg[aria-hidden="true"] path')).toBeTruthy();
      expect(element.classList.contains('p-button-icon-only')).toBe(true);
      const wrapper = element.closest('span.ws-catalog-row-action')!;
      wrapper.dispatchEvent(new MouseEvent('mouseenter'));
      await vi.waitFor(() => expect(tooltip()).toBe(`${action} ${entity}`));
      wrapper.dispatchEvent(new MouseEvent('mouseleave'));
      await vi.waitFor(() => expect(tooltip()).toBe(''));
      element.focus();
      expect(document.activeElement).toBe(element);
      await vi.waitFor(() => expect(tooltip()).toBe(`${action} ${entity}`));
      element.blur();
      await vi.waitFor(() => expect(tooltip()).toBe(''));
    }
  });
  it.each(cases)('$entity keeps offline and role controls disabled', async ({ kind, entity }) => {
    const { fixture } = await render(kind);
    online.set(false); fixture.detectChanges();
    for (const action of ['Editar', 'Desactivar']) expect(button(entity, action).disabled).toBe(true);
    button(entity, 'Editar').closest('span.inline-flex')!.dispatchEvent(new MouseEvent('mouseenter'));
    await vi.waitFor(() => expect(tooltip()).toContain('Requiere conexión'));
    button(entity, 'Editar').closest('span.inline-flex')!.dispatchEvent(new MouseEvent('mouseleave'));
    online.set(true); roles.set(['CAJERO']); fixture.detectChanges();
    for (const action of ['Editar', 'Desactivar']) { const element = button(entity, action); expect(element.disabled).toBe(true); element.click(); }
    expect(mutate).not.toHaveBeenCalled(); expect(run).not.toHaveBeenCalled();
  });
  it.each(cases)('$entity retains a single edit and confirmation handler without writes', async ({ kind, entity, edit, remove }) => {
    const { component } = await render(kind);
    const editSpy = vi.spyOn(component as any, edit);
    const removeSpy = vi.spyOn(component as any, remove);
    button(entity, 'Editar').click();
    expect(editSpy).toHaveBeenCalledTimes(1);
    button(entity, 'Desactivar').click();
    expect(removeSpy).toHaveBeenCalledTimes(1);
    expect(mutate).not.toHaveBeenCalled(); expect(run).not.toHaveBeenCalled();
  });
  it('keeps inactive room actions disabled', async () => {
    const { fixture, component } = await render('consultorios');
    (component as DoctorsCatalog).rooms.set([{ ...room, estado: 'INACTIVO' }]); fixture.detectChanges();
    expect(button('consultorio', 'Editar').disabled).toBe(true);
    expect(button('consultorio', 'Desactivar').disabled).toBe(true);
  });
});
