import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AUTH_SESSION } from './platform';
import { createAuthRouting } from './auth-routing.mjs';

@Injectable({ providedIn: 'root' })
export class AuthService {
  readonly session = inject(AUTH_SESSION);
  private readonly router = inject(Router);
  readonly routing = createAuthRouting({ session: this.session, navigate: path => this.router.navigateByUrl(path, { replaceUrl: true }) });
  readonly state = signal(this.session.snapshot());
  readonly authenticated = computed(() => this.state().status === 'authenticated');
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  constructor() {
    const unsubscribe = this.session.subscribe(next => this.state.set(next));
    inject(DestroyRef).onDestroy(unsubscribe);
  }
  async login() {
    if (this.busy()) return;
    this.busy.set(true); this.error.set(null);
    try { await this.routing.login(); }
    catch { this.error.set('Sign in unavailable. Please try again.'); }
    finally { this.busy.set(false); }
  }
  /** Goes straight to the sign-in form when allowed; otherwise the login page offers the button. */
  async autoLogin() {
    if (this.busy() || this.error()) return;
    this.busy.set(true);
    try { if (!await this.routing.autoLogin()) this.busy.set(false); }
    catch { this.busy.set(false); this.error.set('El inicio de sesión no está disponible. Intenta de nuevo.'); }
  }
  async callback(href: string) {
    this.busy.set(true); this.error.set(null);
    try {
      if (!await this.routing.callback(href)) this.error.set('Sign in failed. Please sign in again.');
    } finally { this.busy.set(false); }
  }
  async logout() {
    this.error.set(null);
    try { await this.routing.logout(); }
    catch { this.error.set('Signed out locally. Identity provider logout unavailable.'); }
  }
}
