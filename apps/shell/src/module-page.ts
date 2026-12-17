import { AfterViewInit, Component, ElementRef, OnDestroy, ViewChild, inject, signal } from '@angular/core';
import { ActivatedRoute, NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import type { RemoteContextV1, RemoteModuleV1 } from '../../../packages/mfe-contract/index.js';
import { AUTH_SESSION, PLATFORM_CONFIG, getAccessToken } from './platform';
import { confinedPath, createRemoteSession, loadStyles } from './remote-runtime.mjs';

type PatientSegmentationListener = (allowed: boolean) => void;
type OperationsContext = RemoteContextV1 & {
  subscribePatientSegmentation?: (listener: PatientSegmentationListener) => () => void;
};
type MountLease = {
  revoked: boolean;
  getAccessToken: () => string | null;
  patientSegmentation?: {
    allowed: boolean;
    listeners: Set<PatientSegmentationListener>;
    subscribe: NonNullable<OperationsContext['subscribePatientSegmentation']>;
  };
};
const canSegmentPatients = (roles: readonly string[]) => roles.includes('ADMIN') || roles.includes('ODONTOLOGO');

@Component({
  standalone: true,
  template: `
    <h1 class="visually-hidden">{{ remote.label }}</h1>
    @if (state() === 'loading') { <p class="state-card" role="status">Cargando aplicación…</p> }
    @if (state() === 'error') {
      <section class="state-card" role="alert"><p>No se pudo cargar esta aplicación. La plataforma sigue disponible.</p>
        <button type="button" (click)="retry()">Reintentar</button>
        <p>Si el reintento falla, recarga la página cuando el despliegue esté disponible.</p></section>
    }
    <div #surface [hidden]="state() !== 'ready'"></div>
  `,
})
export class ModulePage implements AfterViewInit, OnDestroy {
  private readonly auth = inject(AUTH_SESSION);
  private readonly principal = this.auth.snapshot().subject;
  private unsubscribeAuth?: () => void;
  private retired = false;
  private lease?: MountLease;
  private allowed(lease = this.lease) {
    const token = getAccessToken();
    return !this.retired && !!lease && !lease.revoked && lease === this.lease && token !== null && this.auth.snapshot().subject === this.principal;
  }
  private updatePatientSegmentation(allowed: boolean) {
    const permission = this.lease?.patientSegmentation;
    if (!permission || permission.allowed === allowed) return;
    permission.allowed = allowed;
    for (const listener of permission.listeners) {
      try { listener(allowed); } catch { /* A remote cannot interrupt session notifications. */ }
    }
  }
  private retireMount() {
    // Revoke synchronously, before asynchronous teardown or a replacement mount.
    if (this.lease) this.lease.revoked = true;
    this.updatePatientSegmentation(false);
    this.lease?.patientSegmentation?.listeners.clear();
    this.lease = undefined;
    void this.session?.destroy();
    this.container?.remove();
  }
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly remote = inject(PLATFORM_CONFIG).remotes.find(r => r.id === this.route.snapshot.data['remoteId'])!;
  readonly state = signal<'loading' | 'ready' | 'error'>('loading');
  @ViewChild('surface', { static: true }) surface!: ElementRef<HTMLElement>;
  private session?: ReturnType<typeof createRemoteSession>;
  private readonly navigation = this.router.events.pipe(filter(e => e instanceof NavigationEnd)).subscribe(() => {
    if (this.allowed()) void this.session?.update(this.context(this.lease!));
  });
  private context(lease: MountLease): OperationsContext {
    const services = this.remote.serviceBaseUrls;
    return {
      contractVersion: 1, basePath: this.remote.basePath, path: this.router.url.split('#')[0], apiBaseUrl: this.remote.apiBaseUrl,
      ...(services ? { serviceBaseUrls: Object.freeze({ ...services }) } : {}),
      ...(lease.patientSegmentation ? { subscribePatientSegmentation: lease.patientSegmentation.subscribe } : {}),
      getAccessToken: lease.getAccessToken,
      onNavigate: (path: string) => {
        if (!this.allowed(lease)) return;
        const target = confinedPath(path, this.remote.basePath, location.origin);
        if (target) void this.router.navigateByUrl(target).catch(() => {
          if (this.allowed(lease)) this.state.set('error');
        });
      },
    };
  }
  private root?: ShadowRoot;
  private container?: HTMLElement;
  ngAfterViewInit() {
    this.root = this.surface.nativeElement.attachShadow({ mode: 'open' });
    this.unsubscribeAuth = this.auth.subscribe(next => {
      if (next.status !== 'authenticated' || next.subject !== this.principal) {
        this.retired = true;
        this.retireMount();
        this.state.set('error');
      } else {
        this.updatePatientSegmentation(canSegmentPatients(next.roles));
      }
    });
    this.retry();
  }
  retry() {
    if (!this.root || this.retired || getAccessToken() === null || this.auth.snapshot().subject !== this.principal) return;
    this.retireMount();
    // One capability per mount: route updates retain local remote state, while
    // retry/logout still retire the captured lease permanently.
    const lease: MountLease = {
      revoked: false,
      getAccessToken: () => this.allowed(lease) ? getAccessToken() : null,
    };
    if (this.remote.id === 'operations') {
      const listeners = new Set<PatientSegmentationListener>();
      const permission: NonNullable<MountLease['patientSegmentation']> = {
        allowed: canSegmentPatients(this.auth.snapshot().roles),
        listeners,
        subscribe: listener => {
          const live = this.allowed(lease);
          listener(live && permission.allowed);
          if (live && !lease.revoked) listeners.add(listener);
          return () => { listeners.delete(listener); };
        },
      };
      lease.patientSegmentation = permission;
    }
    this.lease = lease;
    const root = this.root;
    const container = document.createElement('div'); root.append(container);
    this.container = container;
    this.session = createRemoteSession({
      container,
      loadModule: () => import(/* @vite-ignore */ this.remote.entry) as Promise<RemoteModuleV1>,
      loadStyle: () => loadStyles(root, this.remote.styles!),
      onState: state => { if (this.allowed(lease)) this.state.set(state); },
    });
    void this.session.start(this.context(lease));
  }
  ngOnDestroy() {
    this.retired = true;
    this.retireMount();
    this.unsubscribeAuth?.();
    this.navigation.unsubscribe();
  }
}
