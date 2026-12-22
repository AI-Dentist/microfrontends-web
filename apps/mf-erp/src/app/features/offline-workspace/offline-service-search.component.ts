import { Component, DestroyRef, inject, input, signal } from '@angular/core';
import { LocalAiService } from '../../core/ai-local/local-ai.service';
import { NetworkStatusService } from '../../core/offline/network-status.service';

export interface OfflineServiceSearchScope {
  generation: number;
  isCurrent(): boolean;
  verify(): Promise<boolean>;
  readNames(): Promise<string[]>;
}

// The offline projection has no descriptions. Compare Spanish word families
// only within the model's results, preserving its order for equal overlap.
function wordFamilies(text: string) {
  const words = text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[a-z]+/g) ?? [];
  return new Set(words.map(word => word
    .replace(/qu(?=[ei])/g, 'c')
    .replace(/(?:eamientos?|amientos?|imientos?|ear|ar|[oa]s?)$/, '')
  ).filter(root => root.length >= 5));
}

@Component({
  selector: 'erp-offline-service-search',
  standalone: true,
  providers: [
    LocalAiService,
    { provide: NetworkStatusService, useValue: { isOnline: () => false, onReconnect: () => () => {} } },
  ],
  template: `
    <section class="ws-card" aria-labelledby="offline-service-search-heading">
      <h2 id="offline-service-search-heading">Búsqueda de servicios con IA local</h2>
      <p id="offline-service-search-help">Busca solo por nombre en los servicios guardados. Escribí términos de servicios, sin datos de pacientes, identificadores ni información financiera. Requiere modelos ya guardados en este navegador.</p>
      <form (submit)="search($event)" autocomplete="off">
        <label for="offline-service-search-query">¿Qué servicio buscás?</label>
        <input id="offline-service-search-query" type="search" aria-describedby="offline-service-search-help"
          maxlength="160" [value]="query()" [readOnly]="busy()" (input)="updateQuery($event)" />
        <button id="offline-service-search-submit" type="submit" [disabled]="busy() || !query().trim()">Buscar con IA local</button>
      </form>
      <div role="status" aria-live="polite">
        @if (busy()) { <p>Buscando en este dispositivo…</p> }
        @if (notice()) { <p>{{ notice() }}</p> }
        @if (results().length) {
          <ul id="offline-service-search-results" aria-label="Servicios encontrados">
            @for (name of results(); track name) { <li>{{ name }}</li> }
          </ul>
        }
      </div>
      @if (error()) { <p role="alert">{{ error() }}</p> }
    </section>
  `,
})
export class OfflineServiceSearchComponent {
  private readonly ai = inject(LocalAiService);
  private readonly destroy = inject(DestroyRef);
  readonly scope = input.required<OfflineServiceSearchScope>();
  readonly query = signal('');
  readonly busy = signal(false);
  readonly results = signal<string[]>([]);
  readonly notice = signal('');
  readonly error = signal('');

  updateQuery(event: Event) {
    this.query.set((event.target as HTMLInputElement).value);
    this.clearOutput();
  }

  async search(event: Event) {
    event.preventDefault();
    const query = this.query().trim();
    const scope = this.scope();
    const current = () => !this.destroy.destroyed && scope.isCurrent();
    if (this.busy() || !query || query.length > 160 || !current()) return;
    this.clearOutput();
    this.busy.set(true);
    let failure = 'No se pudieron leer los nombres de los servicios guardados.';
    try {
      const names = await scope.readNames();
      if (!current()) return;
      if (!names.length) { this.notice.set('No hay servicios guardados para buscar.'); return; }
      failure = 'No se pudo iniciar la IA local con los modelos guardados. No se realizó la búsqueda.';
      await this.ai.start();
      if (!current() || !await scope.verify() || !current()) return;
      if (!this.ai.ready()) { this.error.set(failure); return; }
      failure = 'No se pudo completar la búsqueda con IA local.';
      // The bridge requires a correlation key per item. Never use any persisted identifier.
      const items = names.map((text, index) => ({ id: String(index), text }));
      const byKey = new Map(items.map(({ id, text }) => [id, text]));
      // Expand before cosine filtering: a related noun can otherwise miss
      // the cutoff entirely. Only draw words from this authorized snapshot.
      const terms = wordFamilies(query);
      const related = new Map<string, string>();
      for (const name of names) {
        for (const word of name.match(/\p{L}+/gu) ?? []) {
          const [root] = wordFamilies(word);
          if (root && terms.has(root) && !query.toLowerCase().includes(word.toLowerCase())) {
            related.set(root, word);
          }
        }
      }
      const expanded = [query, ...related.values()].join(' ').slice(0, 320);
      const ranked = await this.ai.semanticSearch(expanded, items);
      if (!current() || !await scope.verify() || !current()) return;
      const results = [...new Set(ranked.flatMap(({ id }) => byKey.has(id) ? [byKey.get(id)!] : []))];
      const overlap = (name: string) => [...wordFamilies(name)].filter(term => terms.has(term)).length;
      this.results.set(results.sort((a, b) => overlap(b) - overlap(a)));
      if (!results.length) this.notice.set('No se encontraron servicios relacionados.');
    } catch {
      if (current() && await scope.verify() && current()) this.error.set(failure);
    } finally {
      if (current()) this.busy.set(false);
    }
  }

  private clearOutput() {
    this.results.set([]);
    this.notice.set('');
    this.error.set('');
  }
}
