/**
 * Fusão de duas fichas de cliente — lógica pura (sem Firebase), para testes.
 *
 * Regras (as mesmas que a app já usava ao fundir duplicados):
 *  - campos vazios da ficha que fica são preenchidos com os das cópias;
 *  - nunca se sobrepõe um valor já preenchido;
 *  - `tags`, `projectos` e `gerentes` são unidos (sem repetir);
 *  - `contactos` e `situacaoAtual` concatenam (são listas de itens);
 *  - `empresaId` só é herdado se estiver vazio;
 *  - `createdAt` fica com o mais antigo (histórico real do cliente).
 */

const VAZIO = (v: unknown): boolean =>
  v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

export function fundirFichas<T extends { id: string }>(manter: T, outros: T[]): T {
  const m = manter as unknown as Record<string, unknown>;
  const listaOutros = outros.map(o => o as unknown as Record<string, unknown>);
  const merged: Record<string, unknown> = { ...m };

  for (const o of listaOutros) {
    for (const [k, v] of Object.entries(o)) {
      if (k === 'id' || k === 'obrigacoesAtivas' || k === 'mapas') continue;
      if (VAZIO(merged[k]) && !VAZIO(v)) merged[k] = v;
    }
  }

  const unir = (campo: string) => {
    const set = new Set([...(m[campo] as unknown[] ?? []), ...listaOutros.flatMap(o => (o[campo] as unknown[] ?? []))]);
    if (set.size) merged[campo] = [...set];
  };
  unir('tags'); unir('projectos'); unir('gerentes');

  const concatenar = (campo: string) => {
    const lista = [...(m[campo] as unknown[] ?? []), ...listaOutros.flatMap(o => (o[campo] as unknown[] ?? []))];
    if (lista.length) merged[campo] = lista;
  };
  concatenar('contactos'); concatenar('situacaoAtual');

  // Obrigações ativas: se as duas fichas têm lista explícita, une (senão o
  // histórico da que sai ficava invisível no Quadro). Se uma não tem lista,
  // vale "todas" — não se pode herdar uma lista restritiva.
  const ativasM = m.obrigacoesAtivas as string[] | undefined;
  const ativasOutras = listaOutros.map(o => o.obrigacoesAtivas as string[] | undefined);
  if (Array.isArray(ativasM) && ativasOutras.every(Array.isArray)) {
    merged.obrigacoesAtivas = [...new Set([...ativasM, ...ativasOutras.flatMap(a => a ?? [])])];
  } else {
    delete merged.obrigacoesAtivas; // ausente = todas
  }

  // Pilares próprios: só quando a ficha que fica já tem configuração própria;
  // sem ela usa o catálogo global e adotar a lista de outra esconderia pilares.
  const mapasM = m.mapas as Record<string, { id?: string }[] | undefined> | undefined;
  if (mapasM && typeof mapasM === 'object') {
    const mapas: Record<string, unknown> = { ...mapasM };
    for (const chave of ['controlo', 'rh']) {
      const base = Array.isArray(mapas[chave]) ? [...(mapas[chave] as { id?: string }[])] : null;
      if (!base) continue;
      const ids = new Set(base.map(p => p?.id).filter(Boolean));
      for (const o of listaOutros) {
        const lista = (o.mapas as Record<string, { id?: string }[] | undefined> | undefined)?.[chave];
        if (!Array.isArray(lista)) continue;
        for (const p of lista) {
          if (p?.id && !ids.has(p.id)) { base.push(p); ids.add(p.id); }
        }
      }
      mapas[chave] = base;
    }
    merged.mapas = mapas;
  }

  // NIFs diferentes entre cópias: guardar todos e deixar nota para confirmação.
  // A ficha que fica mantém o NIF dela; os outros não podem desaparecer sem rasto.
  const nifs = [...new Set(
    [m, ...listaOutros].map(x => String(x.nif ?? '').replace(/\D/g, '')).filter(Boolean),
  )];
  if (nifs.length > 1) {
    merged.nifsAlternativos = nifs.sort();
    const nota = `NIF alternativo encontrado na fusão: ${nifs.filter(n => n !== String(m.nif ?? '').replace(/\D/g, '')).join(', ') || nifs.join(', ')}. Confirmar qual é o NIF correto.`;
    const atual = typeof merged.orientacoes === 'string' ? merged.orientacoes.trim() : '';
    if (!atual.includes('NIF alternativo encontrado na fusão')) {
      merged.orientacoes = atual ? `${atual}\n${nota}` : nota;
    }
  }

  // Mantém o id da ficha que fica, sempre.
  merged.id = manter.id;
  merged.empresaId = m.empresaId ?? listaOutros.find(o => o.empresaId)?.empresaId;

  const datas = [m.createdAt, ...listaOutros.map(o => o.createdAt)].filter((d): d is number => typeof d === 'number');
  if (datas.length) merged.createdAt = Math.min(...datas);

  return merged as unknown as T;
}
