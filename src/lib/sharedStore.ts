/**
 * Loja partilhada com contagem de referências.
 *
 * Várias instâncias do mesmo hook (ex.: TopBarGlobal + Gabinete) pedem a mesma
 * coleção em tempo real. Sem isto, cada chamada abria o seu próprio onSnapshot.
 * Aqui a primeira subscrição arranca a fonte (1 listener) e as seguintes
 * recebem imediatamente o último valor conhecido; quando a última sai, a
 * fonte é cancelada.
 */
export interface SharedStore<T> {
  subscribe(start: (emit: (value: T) => void) => () => void, listener: (value: T) => void): () => void;
  /** Número de subscritores ativos (diagnóstico/testes). */
  size(): number;
}

export function createSharedStore<T>(): SharedStore<T> {
  const listeners = new Set<(value: T) => void>();
  let active = false;
  let hasValue = false;
  let last: T | undefined;
  let stop: (() => void) | null = null;

  return {
    subscribe(start, listener) {
      listeners.add(listener);
      if (!active) {
        active = true;
        hasValue = false;
        last = undefined;
        const emit = (value: T) => {
          last = value;
          hasValue = true;
          for (const l of [...listeners]) {
            try { l(value); } catch { /* um subscritor partido não afeta os outros */ }
          }
        };
        try {
          stop = start(emit);
        } catch {
          active = false;
          stop = null;
        }
      } else if (hasValue) {
        // Tardio: recebe já o último valor sem abrir outra subscrição.
        try { listener(last as T); } catch { /* idem */ }
      }

      let removed = false;
      return () => {
        if (removed) return;
        removed = true;
        listeners.delete(listener);
        if (listeners.size === 0 && active) {
          active = false;
          hasValue = false;
          last = undefined;
          const s = stop;
          stop = null;
          try { s?.(); } catch { /* cancelamento nunca parte a UI */ }
        }
      };
    },
    size() { return listeners.size; },
  };
}
