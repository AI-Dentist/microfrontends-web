import { afterNextRender, Component, computed, DestroyRef, ElementRef, HostListener, inject, InjectionToken, Injector, signal, ViewChild } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { NavigationStart, provideRouter, Router, RouterLink, RouterOutlet, Routes, withNavigationErrorHandler } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { loadRemoteModule } from '@angular-architects/native-federation';
import type { PlatformConfigV1 } from '../../../packages/mfe-contract/index.js';
import { bounded } from './remote-runtime.mjs';
import { AUTH_SESSION, initializeAuthentication, NavigationStatus, PLATFORM_CONFIG } from './platform';
import { AuthService } from './auth.service';
import type { AuthSession } from './auth-session.mjs';
import { ModulePage } from './module-page';
import { activeLink, groups } from './workspace-nav.mjs';
import { createOfflineSession } from './offline-session.mjs';

@Component({ standalone: true, imports: [RouterLink], template: `
  <div class="page-heading"><div><h1>Espacio de trabajo</h1><p>Gestión, operaciones y atención clínica de la clínica en un solo lugar.</p></div></div>
  <ul class="module-cards">
    <li class="state-card"><h2><a routerLink="/erp">Gestión ERP</a></h2><p>Resumen, indicadores, cobros, catálogos y agente de reportes.</p></li>
    <li class="state-card"><h2><a routerLink="/operations">Operaciones</a></h2><p>Agenda de citas, horarios e inventario.</p></li>
    <li class="state-card"><h2><a routerLink="/clinical">Clínica</a></h2><p>Atención clínica, historias, odontograma y estudios.</p></li></ul>
  @if (!auth.authenticated()) {
    <p><a routerLink="/offline/erp">Trabajo sin conexión</a></p>
  }` })
class Home { readonly auth = inject(AuthService); }
@Component({ standalone: true, imports: [RouterLink], template: '<section class="state-card"><h1>Página no encontrada</h1><p>Esta dirección no está disponible.</p><a routerLink="/">Volver al inicio</a></section>' })
class Missing {}

@Component({ standalone: true, imports: [RouterLink], template: `
  <div class="login-layout">
    <section class="login-story"><div class="brand"><span class="brand-mark" aria-hidden="true">✚</span><strong>Clínica dental</strong></div>
      <div><h2>Tu clínica, conectada.<br>Tu jornada, más clara.</h2><p>Gestión, agenda y atención clínica con tu cuenta de la organización.</p></div></section>
    <section class="login-form"><h1>Iniciar sesión</h1>
      @if (auth.state().status === 'unconfigured') {
        <p role="status">La autenticación no está configurada. Las aplicaciones no están disponibles.</p>
      } @else {
        <p>Usa tu cuenta de la organización para abrir las aplicaciones.</p>
        @if (auth.busy()) { <p role="status">Abriendo el inicio de sesión…</p> }
        <button class="primary" type="button" (click)="auth.login()" [disabled]="auth.busy()">Iniciar sesión</button>
      }
      @if (auth.error()) { <p role="alert">{{auth.error()}}</p> }
      <p class="login-offline"><a routerLink="/offline/erp">Trabajo sin conexión</a></p>
    </section>
  </div>
` })
class Login {
  readonly auth = inject(AuthService);
  constructor() {
    if (this.auth.authenticated()) void inject(Router).navigateByUrl('/', { replaceUrl: true });
    else if (this.auth.state().status === 'unauthenticated') void this.auth.autoLogin();
  }
}

@Component({ standalone: true, template: '<h1>Completing sign in</h1><p role="status">Checking your session…</p>' })
class Callback {
  constructor() { void inject(AuthService).callback(location.href); }
}

// Retiring the outlet also destroys native-federation route components on expiry/logout.
@Component({ standalone: true, imports: [RouterOutlet], template: `
  @if (auth.authenticated()) { <router-outlet /> }
  @else { <p role="status">Tu sesión terminó. Inicia sesión para continuar.</p> }
` })
class AuthenticatedWorkspace { readonly auth = inject(AuthService); }
const authenticated = () => {
  const auth = inject(AuthService), router = inject(Router);
  const target = router.getCurrentNavigation()?.extractedUrl.toString() ?? router.url;
  return auth.routing.protectedRoute(target).then(result =>
    typeof result === 'string' ? router.parseUrl(result) : result);
};
/** Builds a fresh route tree; a new login needs new lazy ERP injectors and a new host lease. */
const ROUTE_FACTORY = new InjectionToken<() => Routes>('platform route factory');
@Component({
  selector: 'platform-shell', standalone: true,
  imports: [RouterLink, RouterOutlet],
  template: `
    <a class="skip-link" href="#main" [attr.inert]="drawerOpen() ? '' : null">Skip to content</a>
    <div class="shell" [class.nav-closed]="!navOpen()" [class.signed-out]="!auth.authenticated()">
      @if (auth.authenticated()) {
        @if (drawerOpen()) { <div class="scrim" aria-hidden="true" (click)="closeNav()"></div> }
        <aside #sidebar class="sidebar" id="workspace-sidebar" [attr.inert]="navOpen() ? null : ''"
            [attr.role]="drawerOpen() ? 'dialog' : null" [attr.aria-modal]="drawerOpen() ? 'true' : null"
            [attr.aria-label]="drawerOpen() ? 'Menú' : null" (keydown)="onDrawerKeydown($event)">
          <div class="sidebar-heading">
            @if (mobile()) {
              <button #drawerClose class="drawer-close" type="button" aria-label="Cerrar menú" (click)="closeNav()">×</button>
            }
            <a class="brand" routerLink="/" (click)="closeMobileNav()"><span class="brand-mark" aria-hidden="true">✚</span><strong>Clínica dental</strong></a>
          </div>
          <nav aria-label="Aplicaciones">
            @for (group of groups; track group.label) {
              <section><h2 class="nav-label">{{group.label}}</h2>
                @for (link of group.links; track link.path) {
                  @if (link.path !== '/erp/supervisor' || auth.state().roles.includes('ADMIN')) {
                    <a [routerLink]="link.path" [attr.aria-current]="current()?.path === link.path ? 'page' : null" (click)="closeMobileNav()">
                      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="link.icon" /></svg>{{link.label}}
                    </a>
                  }
                }
              </section>
            }
          </nav>
          <div class="sidebar-footer"><strong>Sesión iniciada</strong><p>{{auth.state().roles.join(' · ') || 'Sin roles asignados'}}</p></div>
        </aside>
        <header class="topbar" [attr.inert]="drawerOpen() ? '' : null"><div class="header-start"><button #menuToggle class="menu-toggle" type="button" aria-label="Menú" aria-controls="workspace-sidebar" [attr.aria-expanded]="navOpen()" (click)="toggleNav()">☰</button>
          <div><strong>{{current()?.label || 'Inicio'}}</strong><p class="breadcrumb">Espacio de trabajo / {{current()?.label || 'Inicio'}}</p></div></div>
          <div class="header-end"><span class="avatar" aria-hidden="true">{{initials()}}</span><span class="session-roles">{{auth.state().roles.join(' · ')}}</span><button type="button" (click)="auth.logout()">Cerrar sesión</button></div>
        </header>
      } @else if (!onLoginPage()) {
        <header class="topbar"><a class="brand" routerLink="/">Clínica dental</a><a routerLink="/login">Iniciar sesión</a></header>
      }
      <main id="main" tabindex="-1" [attr.inert]="drawerOpen() ? '' : null" [class.login-screen]="!auth.authenticated() && onLoginPage()">
        @if (status.loading()) { <p class="state-card" role="status">Cargando aplicación…</p> }
        @if (status.failedUrl()) {
          <section class="state-card" role="alert"><h1>Aplicación no disponible</h1><p>No se pudo abrir la aplicación. Puedes seguir usando las demás.</p>
            <button type="button" (click)="retry()">Reintentar la dirección original</button></section>
        }
        <router-outlet />
      </main>
    </div>`,
})
class Shell {
  readonly auth = inject(AuthService);
  readonly status = inject(NavigationStatus);
  readonly groups = groups;
  private readonly mobileMedia = typeof window === 'undefined' ? null : window.matchMedia('(max-width: 759px)');
  readonly mobile = signal(this.mobileMedia?.matches ?? false);
  readonly navOpen = signal(!this.mobile());
  readonly drawerOpen = computed(() => this.auth.authenticated() && this.mobile() && this.navOpen());
  private readonly injector = inject(Injector);
  @ViewChild('menuToggle') menuToggle?: ElementRef<HTMLButtonElement>;
  @ViewChild('sidebar') sidebar?: ElementRef<HTMLElement>;
  @ViewChild('drawerClose') drawerClose?: ElementRef<HTMLButtonElement>;
  current() { return activeLink(this.router.url); }
  onLoginPage() {
    return this.router.isActive('/login', { paths: 'exact', queryParams: 'ignored', matrixParams: 'ignored', fragment: 'ignored' });
  }
  /** Role initials only: the verified subject is an opaque identifier and is never displayed. */
  initials() { return (this.auth.state().roles[0] ?? 'U').slice(0, 2).toUpperCase(); }
  toggleNav() {
    if (this.navOpen()) return this.closeNav();
    this.navOpen.set(true);
    if (this.drawerOpen()) afterNextRender(() => {
      if (this.drawerOpen()) this.drawerClose?.nativeElement.focus();
    }, { injector: this.injector });
  }
  closeNav() {
    this.navOpen.set(false);
    this.focusMenuToggle();
  }
  closeMobileNav() { if (this.drawerOpen()) this.closeNav(); }
  @HostListener('document:keydown.escape', ['$event']) onEscape(event: Event) {
    if (!this.drawerOpen()) return;
    event.preventDefault();
    this.closeNav();
  }
  onDrawerKeydown(event: KeyboardEvent) {
    const sidebar = this.sidebar?.nativeElement;
    if (!sidebar || !this.drawerOpen() || event.key !== 'Tab' || event.defaultPrevented) return;
    const stops = sidebar.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]');
    const first = stops[0], last = stops[stops.length - 1];
    const active = sidebar.ownerDocument.activeElement;
    if (event.shiftKey ? active === first : active === last) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  }
  @HostListener('window:resize') onResize() {
    const mobile = this.mobileMedia?.matches ?? false;
    if (mobile === this.mobile()) return;
    const sidebar = this.sidebar?.nativeElement;
    const active = sidebar?.ownerDocument.activeElement ?? null;
    const losesFocus = mobile ? sidebar?.contains(active) : active === this.drawerClose?.nativeElement;
    this.mobile.set(mobile);
    this.navOpen.set(!mobile);
    if (losesFocus) this.focusMenuToggle();
  }
  private focusMenuToggle() {
    // Angular must remove inert from the header before returning focus to it.
    afterNextRender(() => {
      if (!this.drawerOpen()) this.menuToggle?.nativeElement.focus();
    }, { injector: this.injector });
  }
  private readonly router = inject(Router);
  private readonly routes = inject(ROUTE_FACTORY);
  constructor() {
    // Lazy route injectors are cached by the router. When the session ends, replace the tree so a
    // later login mounts a new ERP bound to a new lease instead of reusing a retired injector.
    let wasAuthenticated = this.auth.authenticated();
    const unsubscribe = this.auth.session.subscribe(next => {
      const now = next.status === 'authenticated';
      if (wasAuthenticated && !now) this.router.resetConfig(this.routes());
      wasAuthenticated = now;
    });
    inject(DestroyRef).onDestroy(unsubscribe);
    this.router.events.pipe(takeUntilDestroyed()).subscribe(event => {
      if (event instanceof NavigationStart) this.status.failedUrl.set(null);
    });
  }
  retry() { const url = this.status.failedUrl(); if (url) void this.router.navigateByUrl(url).catch(() => {}); }
}

// <erp-host-capability>
/**
 * One lease per ERP mount. It dies for good once the session leaves the verified subject
 * (logout, expiry, refresh rejection or a different subject), so a retained getter cannot
 * revive after a same-subject login. The token is read synchronously per call.
 */
export function createErpHostCapability(session: Pick<AuthSession, 'getAccessToken' | 'snapshot' | 'subscribe'>) {
  const bound = session.snapshot();
  let revoked = bound.status !== 'authenticated' || !bound.subject;
  let unsubscribe: (() => void) | undefined;
  const check = (next: { status: string; subject: string | null }) => {
    if (next.status !== 'authenticated' || next.subject !== bound.subject) {
      revoked = true;
      unsubscribe?.();
    }
  };
  unsubscribe = session.subscribe(check);
  if (revoked) unsubscribe();
  return {
    getAccessToken(): string | null {
      if (revoked) return null;
      check(session.snapshot());
      return revoked ? null : session.getAccessToken();
    },
  };
}
// </erp-host-capability>

export function bootstrap(config: PlatformConfigV1) {
  const authSession = initializeAuthentication(config);
  // Created before any consumer so it observes every session transition of this tab.
  const offline = createOfflineSession(authSession, config.oidc?.issuer ?? null);
  const erp = config.remotes.find(r => r.id === 'erp')!;
  let styleReady: Promise<void> | undefined;
  function erpStyles(): Promise<void> {
    if (!erp.styles) return Promise.resolve();
    if (!styleReady) {
      styleReady = (async () => {
        const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = erp.styles!;
        const loaded = new Promise<void>((resolve, reject) => { link.onload = () => resolve(); link.onerror = () => reject(Error('Styles unavailable')); });
        document.head.append(link);
        try { await bounded(loaded); }
        catch (error) {
          link.remove();
          styleReady = undefined;
          console.warn('ERP stylesheet unavailable; continuing with component layout styles:', error);
        }
        finally { link.onload = null; link.onerror = null; }
      })();
    }
    return styleReady;
  }
  const buildRoutes = (): Routes => [
    { path: '', pathMatch: 'full', component: Home, canActivate: [authenticated] },
    { path: 'login', component: Login },
    { path: 'auth/callback', component: Callback },
    { path: 'erp', component: AuthenticatedWorkspace, canMatch: [authenticated], canActivateChild: [authenticated], children: [{ path: '', loadChildren: () => {
      const status = inject(NavigationStatus); status.loading.set(true); status.failedUrl.set(null);
      return bounded((async () => {
        // Public remoteEntry API initializes ERP only when this route is requested.
        const module = await loadRemoteModule({ remoteEntry: erp.entry, exposedModule: './Routes' });
        await erpStyles();
        // Hosted ERP: the configured endpoint plus this mount's lease. No storage/standalone fallback.
        if (typeof module.createErpRoutes !== 'function') throw Error('Invalid ERP routes');
        const children = module.createErpRoutes({
          mode: 'hosted', graphqlUrl: erp.apiBaseUrl, getAccessToken: createErpHostCapability(authSession).getAccessToken,
        });
        if (!Array.isArray(children)) throw Error('Invalid ERP routes');
        return [...children, { path: '**', component: Missing }];
      })()).finally(() => status.loading.set(false));
    } }] },
    ...['operations', 'clinical'].map(id => ({ path: id, component: AuthenticatedWorkspace, canMatch: [authenticated], canActivateChild: [authenticated], children: [{ path: '**', component: ModulePage, data: { remoteId: id } }] })),
    // Offline-only workspace: public route, no hosted capability, no revived lease.
    // Local ciphertext can be unlocked with its PIN; everything else still needs sign-in.
    { path: 'offline/erp', loadChildren: () => {
      const status = inject(NavigationStatus); status.loading.set(true); status.failedUrl.set(null);
      return bounded((async () => {
        const module = await loadRemoteModule({ remoteEntry: erp.entry, exposedModule: './OfflineRoutes' });
        await erpStyles();
        if (typeof module.createOfflineRoutes !== 'function') throw Error('Invalid offline routes');
        const children = module.createOfflineRoutes({
          endpoint: erp.apiBaseUrl,
          // Activation only uses a live session; the signed grant never becomes API auth.
          getOnlineContext: offline.getOnlineContext,
          subscribeSessionChange: offline.subscribeSessionChange,
        });
        if (!Array.isArray(children)) throw Error('Invalid offline routes');
        return [...children, { path: '**', component: Missing }];
      })()).finally(() => status.loading.set(false));
    } },
    { path: '**', component: Missing },
  ];
  return bootstrapApplication(Shell, { providers: [
    { provide: PLATFORM_CONFIG, useValue: config },
    { provide: AUTH_SESSION, useValue: authSession },
    { provide: ROUTE_FACTORY, useValue: buildRoutes },
    provideRouter(buildRoutes(), withNavigationErrorHandler(error => {
      const status = inject(NavigationStatus); status.loading.set(false); status.failedUrl.set(error.url);
    })),
  ] });
}
