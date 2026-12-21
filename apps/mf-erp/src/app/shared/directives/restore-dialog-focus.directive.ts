import { DOCUMENT, DestroyRef, Directive, effect, inject } from '@angular/core';
import { Dialog } from 'primeng/dialog';

@Directive({ selector: 'p-dialog', standalone: true })
export class RestoreDialogFocus {
  constructor() {
    const dialog = inject(Dialog, { self: true });
    const document = inject(DOCUMENT);
    let opener: HTMLElement | null = null;
    let restoreTimer: ReturnType<typeof setTimeout> | undefined;

    // PrimeNG has already moved focus inside by the time onShow fires.
    effect(() => {
      if (!dialog.visible()) return;
      const active = document.activeElement;
      opener = document.defaultView && active instanceof document.defaultView.HTMLElement
        && active !== document.body && !active.closest('[role="dialog"]') ? active : null;
    });

    const hidden = dialog.onHide.subscribe(() => {
      const target = opener;
      opener = null;
      if (!target) return;
      clearTimeout(restoreTimer);
      // Wait for PrimeNG to remove the overlay, then recheck that the opener still exists.
      restoreTimer = setTimeout(() => {
        if (!dialog.visible() && target.isConnected) target.focus();
      }, 0);
    });
    inject(DestroyRef).onDestroy(() => {
      hidden.unsubscribe();
      clearTimeout(restoreTimer);
    });
  }
}
