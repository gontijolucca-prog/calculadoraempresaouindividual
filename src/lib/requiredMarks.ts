/**
 * Marca automaticamente os campos obrigatórios de toda a aplicação.
 * Um só observador: qualquer input/select/textarea com `required` ganha um
 * asterisco no rótulo associado; campos inválidos ficam com contorno.
 */
const STAR = 'campo-obrigatorio';

export type VizinhoRotulo = { tipo: 'elemento' | 'texto'; contemCampo: boolean; temTexto: boolean };
export type DestinoMarca =
  | { onde: 'elemento'; indice: number }
  | { onde: 'depoisDoTexto'; indice: number }
  | { onde: 'fim' };

/**
 * Onde colocar o asterisco dentro do <label>.
 * - Rótulo externo (`for=`) ou irmão antes do campo: no fim do label, como sempre.
 * - Rótulo que envolve o campo (ex.: AuthView): junto ao texto do rótulo.
 *   No fim do label ficaria depois da caixa do input, ou seja, por baixo dela.
 */
export function destinoDaMarca(envolveCampo: boolean, vizinhos: VizinhoRotulo[]): DestinoMarca {
  if (!envolveCampo) return { onde: 'fim' };
  for (let i = 0; i < vizinhos.length; i++) {
    const v = vizinhos[i];
    if (v.contemCampo || !v.temTexto) continue;
    if (v.tipo === 'elemento') return { onde: 'elemento', indice: i };
    return { onde: 'depoisDoTexto', indice: i };
  }
  return { onde: 'fim' };
}

function inserirMarca(label: HTMLLabelElement, el: HTMLElement, span: HTMLElement) {
  const filhos = Array.from(label.childNodes);
  const vizinhos: VizinhoRotulo[] = filhos.map((n) => {
    const texto = (n.textContent || '').trim().length > 0;
    if (n instanceof HTMLElement) {
      return { tipo: 'elemento', contemCampo: n === el || n.contains(el), temTexto: texto };
    }
    return { tipo: 'texto', contemCampo: false, temTexto: texto };
  });
  const destino = destinoDaMarca(el.closest('label') === label, vizinhos);
  if (destino.onde === 'elemento') {
    (filhos[destino.indice] as HTMLElement).appendChild(span);
  } else if (destino.onde === 'depoisDoTexto') {
    label.insertBefore(span, filhos[destino.indice].nextSibling);
  } else {
    label.appendChild(span);
  }
}

function labelDe(el: HTMLElement): HTMLLabelElement | null {
  const dentro = el.closest('label');
  if (dentro) return dentro as HTMLLabelElement;
  const id = el.getAttribute('id');
  if (id) {
    const fora = document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(id)}"]`);
    if (fora) return fora;
  }
  // Formulários do perfil/cofre/definições usam <label> irmã antes do campo,
  // sem `for` nem wrapper — sem este fallback o asterisco nunca aparecia.
  const anterior = el.previousElementSibling;
  if (anterior instanceof HTMLLabelElement) return anterior;
  return null;
}

function marcar(el: HTMLElement) {
  const obrigatorio = el.hasAttribute('required') || el.getAttribute('aria-required') === 'true';
  if (!obrigatorio) return;
  el.setAttribute('aria-required', 'true');
  const label = labelDe(el);
  if (!label) return;
  // Rótulos que já escrevem "*" à mão não ganham segundo asterisco.
  if ((label.textContent || '').includes('*')) return;
  if (label.querySelector(`.${STAR}`)) return;
  const span = document.createElement('span');
  span.className = STAR;
  span.textContent = ' *';
  span.setAttribute('aria-hidden', 'true');
  span.style.color = '#E11D48';
  span.style.fontWeight = '700';
  inserirMarca(label, el, span);
}

function varrer() {
  document.querySelectorAll<HTMLElement>('input[required], select[required], textarea[required], [aria-required="true"]').forEach(marcar);
}

export function instalarMarcasObrigatorias(): () => void {
  if (typeof document === 'undefined') return () => {};
  varrer();
  const obs = new MutationObserver(() => varrer());
  obs.observe(document.body, { childList: true, subtree: true });
  return () => obs.disconnect();
}
