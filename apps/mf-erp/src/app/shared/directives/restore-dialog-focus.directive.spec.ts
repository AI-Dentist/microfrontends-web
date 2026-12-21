import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Apollo } from 'apollo-angular';
import { MessageService } from 'primeng/api';
import { of } from 'rxjs';
import { AuthContextService } from '../../core/auth/auth-context.service';
import { NetworkStatusService } from '../../core/offline/network-status.service';
import { LocalAiService } from '../../core/ai-local/local-ai.service';
import { CriticalMutationService } from '../../core/offline/critical-mutation.service';
import { DoctorsCatalog } from '../../features/catalogs/doctors-catalog.component';
import { PatientsCatalog } from '../../features/catalogs/patients-catalog.component';
import { ServicesTariff } from '../../features/catalogs/services-tariff.component';

const cases = [
  ['odontologos', 'Nuevo odontólogo', 'Escape'],
  ['especialidades', 'Nueva especialidad', 'close button'],
  ['consultorios', 'Nuevo consultorio', 'close button'],
  ['pacientes', 'Nuevo paciente', 'Escape'],
  ['arancel', 'Nuevo servicio', 'close button'],
] as const;

describe('catalog dialog focus return', () => {
  let host: HTMLElement;
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    TestBed.configureTestingModule({ imports: [DoctorsCatalog, PatientsCatalog, ServicesTariff], providers: [
      MessageService,
      { provide: AuthContextService, useValue: { roles: () => ['ADMIN'] } },
      { provide: NetworkStatusService, useValue: { online: signal(true), isOnline: () => true } },
      { provide: Apollo, useValue: { query: () => of({ data: {} }), mutate: vi.fn() } },
      { provide: LocalAiService, useValue: {} },
      { provide: CriticalMutationService, useValue: {} },
    ] });
  });
  afterEach(() => { host?.remove(); vi.unstubAllGlobals(); });

  async function open(tab: typeof cases[number][0], label: string) {
    const fixture = tab === 'pacientes' ? TestBed.createComponent(PatientsCatalog)
      : tab === 'arancel' ? TestBed.createComponent(ServicesTariff) : TestBed.createComponent(DoctorsCatalog);
    const catalog = fixture.componentInstance;
    if (catalog instanceof DoctorsCatalog) {
      vi.spyOn(catalog, 'loadAll').mockResolvedValue();
      fixture.componentRef.setInput('initialTab', tab);
    } else {
      vi.spyOn(catalog, 'load').mockResolvedValue();
    }
    host = fixture.nativeElement;
    document.body.appendChild(host);
    fixture.detectChanges();
    await fixture.whenStable();
    const opener = [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === label)!;
    opener.focus();
    expect(document.activeElement).toBe(opener);
    opener.click();
    fixture.detectChanges();
    await fixture.whenStable();
    const dialog = host.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.textContent).toContain(label);
    const close = dialog.querySelector<HTMLButtonElement>('.p-dialog-close-button')!;
    // JSDOM has no geometry for PrimeNG's autofocus checks.
    close.focus();
    expect(document.activeElement).toBe(close);
    return { fixture, opener, close };
  }

  it.each(cases)('restores focus in %s to %s after PrimeNG dismisses via %s', async (tab, label, dismissal) => {
    const { fixture, opener, close } = await open(tab, label);
    if (dismissal === 'Escape') close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    else close.click();
    fixture.detectChanges();
    await vi.waitFor(() => expect(host.querySelector('[role="dialog"]')).toBeNull());
    await vi.waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('does not try to focus an opener that was removed while the dialog was open', async () => {
    const { fixture, opener, close } = await open('odontologos', 'Nuevo odontólogo');
    const focus = vi.spyOn(opener, 'focus');
    opener.remove();
    close.click();
    fixture.detectChanges();
    await vi.waitFor(() => expect(host.querySelector('[role="dialog"]')).toBeNull());
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(focus).not.toHaveBeenCalled();
  });
});
