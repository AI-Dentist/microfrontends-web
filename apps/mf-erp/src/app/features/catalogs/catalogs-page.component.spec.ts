import { Component, input } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TabsModule } from 'primeng/tabs';
import { CatalogsPage } from './catalogs-page.component';

@Component({ selector: 'erp-patients-catalog', template: '@if (asPage()) { <h1>Pacientes</h1> } @else { <h2>Pacientes</h2> }' })
class PatientStub { readonly asPage = input(true); }
@Component({ selector: 'erp-doctors-catalog', template: '@if (asPage()) { <h1>{{ initialTab() }}</h1> } @else { <h2>{{ initialTab() }}</h2> }' })
class DoctorStub { readonly initialTab = input('odontologos'); readonly asPage = input(true); }
@Component({ selector: 'erp-company-security', template: '@if (asPage()) { <h1>Empresa</h1> } @else { <h2>Empresa</h2> }' })
class CompanyStub { readonly asPage = input(true); }
@Component({ selector: 'erp-services-tariff', template: '@if (asPage()) { <h1>Arancel semántico</h1> } @else { <h2>Arancel semántico</h2> }' })
class TariffStub { readonly asPage = input(true); }

it('composes exactly five catalog tabs and mounts only the selected existing module', async () => {
  await TestBed.configureTestingModule({ imports: [CatalogsPage] })
    .overrideComponent(CatalogsPage, { set: { imports: [TabsModule, PatientStub, DoctorStub, CompanyStub, TariffStub] } })
    .compileComponents();
  const fixture = TestBed.createComponent(CatalogsPage); await fixture.whenStable();
  const tabs = [...fixture.nativeElement.querySelectorAll('[role="tab"]')] as HTMLElement[];
  expect(tabs.map(t => t.textContent?.trim())).toEqual([
    'Pacientes', 'Odontólogos', 'Consultorios', 'Configuración de Empresa', 'Arancel de Servicios',
  ]);
  const panels = ['erp-patients-catalog', 'erp-doctors-catalog', 'erp-company-security', 'erp-services-tariff'].join(',');
  const element: HTMLElement = fixture.nativeElement;
  const expectPanel = (selector: string, heading: string) => {
    const mounted = [...element.querySelectorAll(panels)];
    expect(mounted).toHaveLength(1);
    expect(mounted[0].matches(selector)).toBe(true);
    expect([...element.querySelectorAll('h1')].map(h => h.textContent)).toEqual(['Catálogos maestros']);
    expect(mounted[0].querySelector('h2')?.textContent).toBe(heading);
  };
  expectPanel('erp-patients-catalog', 'Pacientes');
  for (const [index, selector, heading] of [
    [1, 'erp-doctors-catalog', 'odontologos'],
    [2, 'erp-doctors-catalog', 'consultorios'],
    [3, 'erp-company-security', 'Empresa'],
    [4, 'erp-services-tariff', 'Arancel semántico'],
  ] as const) {
    tabs[index].click(); await fixture.whenStable();
    expectPanel(selector, heading);
  }
});

// JSDOM has no layout observer; real-browser resize remains part of T8.
beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }));
afterEach(() => vi.unstubAllGlobals());
