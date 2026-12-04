// Duplicadas no registry de empresas — deteção e fusão.
//
// Duplicados nascem de importações repetidas do mesmo SAF-T (cada import criava
// um registo novo com o mesmo NIF). A sincronização já colapsa NIFs ao ler a
// cloud, mas a lista local pode mostrar os dois e apagar um deles à mão perdia
// o SAF-T, o histórico de simulações e o link para a ficha do gabinete.
//
// Regra: mesmo NIF de 9 dígitos (o checksum pode estar errado) ou, sem NIF,
// mesmo email/telefone/nome. Grupos só com o nome ficam marcados como fracos
// e o utilizador confirma antes de fundir.
import type { EmpresaRecord } from './empresas';
import { nifDigitos, nifAgrupavel } from './nif';
import { normalizarNome } from './mapaClientes';

export interface GrupoDuplicadas {
  /** Chave estável do grupo (para a UI e para a fusão). */
  chave: string;
  /** NIF do grupo; '' quando o grupo é por nome/contacto. */
  nif: string;
  motivo: 'nif' | 'contacto' | 'nome';
  /** true = só o nome em comum, sem NIF nem contacto. */
  fraco: boolean;
  /** true = mesmo nome de empresa mas NIFs diferentes. */
  conflitoNif?: boolean;
  nifs?: string[];
  empresas: EmpresaRecord[];
}

const emailNorm = (e?: string): string => (e || '').trim().toLowerCase();
const telNorm = (t?: string): string => {
  const d = (t || '').replace(/\D/g, '');
  return d.length >= 9 ? d.slice(-9) : '';
};
const contacto = (e: EmpresaRecord): { email: string; tel: string; nome: string } => {
  const p = (e.profile ?? {}) as Record<string, unknown>;
  return {
    email: emailNorm(typeof p.email === 'string' ? p.email : ''),
    tel: telNorm(typeof p.telefone === 'string' ? p.telefone : ''),
    nome: normalizarNome(e.nome),
  };
};
const genericos = new Set(['cliente', 'clientes', 'sem nome', 'consumidor final', 'desconhecido', 'empresa']);
const nomeServe = (n: string): boolean => n.length >= 3 && !genericos.has(n);

/**
 * Grupos de 2+ empresas que são o mesmo cliente:
 *  - mesmo NIF de 9 dígitos (sem exigir checksum — um erro no dígito de
 *    controlo não pode fazer o cliente aparecer duas vezes);
 *  - sem NIF, mesma ficha ligada por email/telefone;
 *  - sem NIF, mesmo nome (marcado como fraco, para confirmação).
 */
export function gruposDuplicadas(list: EmpresaRecord[]): GrupoDuplicadas[] {
  const porNif = new Map<string, EmpresaRecord[]>();
  for (const e of list) {
    const nif = nifAgrupavel(e.nif);
    if (!nif) continue;
    const g = porNif.get(nif);
    if (g) g.push(e); else porNif.set(nif, [e]);
  }

  type Grupo = { nif: string; membros: EmpresaRecord[] };
  let gruposNif: Grupo[] = [...porNif.entries()].map(([nif, membros]) => ({ nif, membros }));

  // Mesmo nome de empresa com NIFs diferentes = o mesmo cliente (não podem
  // existir duas sociedades com o mesmo nome). Marca o conflito para revisão.
  const sufixo = /\b(lda|limitada|unipessoal|sociedade|cooperativa|eirl|sa)\b/;
  const porNomeEmpresa = new Map<string, number[]>();
  gruposNif.forEach((g, i) => {
    const nome = normalizarNome(g.membros[0]?.nome);
    if (!sufixo.test(nome)) return;
    const a = porNomeEmpresa.get(nome);
    if (a) a.push(i); else porNomeEmpresa.set(nome, [i]);
  });
  const absorvidos = new Set<number>();
  const combinados: { nome: string; nifs: string[]; membros: EmpresaRecord[] }[] = [];
  for (const [nome, idxs] of porNomeEmpresa) {
    if (idxs.length < 2) continue;
    const nifs = [...new Set(idxs.map(i => gruposNif[i].nif))];
    if (nifs.length < 2) continue;
    combinados.push({ nome, nifs, membros: idxs.flatMap(i => gruposNif[i].membros) });
    idxs.forEach(i => absorvidos.add(i));
  }
  gruposNif = gruposNif.filter((_, i) => !absorvidos.has(i));
  for (const c of combinados) gruposNif.push({ nif: c.nifs[0], membros: c.membros });
  const porEmail = new Map<string, Grupo[]>();
  const porTel = new Map<string, Grupo[]>();
  const porNome = new Map<string, Grupo[]>();
  const push = <V>(m: Map<string, V[]>, k: string, v: V) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
  for (const g of gruposNif) {
    for (const e of g.membros) {
      const c = contacto(e);
      if (c.email) push(porEmail, c.email, g);
      if (c.tel) push(porTel, c.tel, g);
      if (c.nome) push(porNome, c.nome, g);
    }
  }

  const pendentes: EmpresaRecord[] = [];
  for (const e of list) {
    if (nifAgrupavel(e.nif)) continue;
    const c = contacto(e);
    let alvo: Grupo | undefined;
    if (c.email && porEmail.get(c.email)?.length === 1) alvo = porEmail.get(c.email)![0];
    else if (c.tel && porTel.get(c.tel)?.length === 1) alvo = porTel.get(c.tel)![0];
    else if (!c.email && !c.tel && nomeServe(c.nome) && porNome.get(c.nome)?.length === 1) alvo = porNome.get(c.nome)![0];
    if (alvo) alvo.membros.push(e);
    else pendentes.push(e);
  }

  const fracos = new Map<string, EmpresaRecord[]>();
  for (const e of pendentes) {
    const c = contacto(e);
    if (!nomeServe(c.nome)) continue;
    const chave = c.email ? `nome:${c.nome}|email:${c.email}` : c.tel ? `nome:${c.nome}|tel:${c.tel}` : `nome:${c.nome}`;
    push(fracos, chave, e);
  }

  const grupos: GrupoDuplicadas[] = [];
  for (const g of gruposNif) {
    if (g.membros.length < 2) continue;
    const combo = combinados.find(c => c.membros === g.membros);
    const nomeCombo = combo ? normalizarNome(combo.membros[0]?.nome) : '';
    grupos.push({
      chave: combo ? `nome:${nomeCombo}` : `nif:${g.nif}`,
      nif: combo ? (nifAgrupavel(combo.membros[0]?.nif) || g.nif) : g.nif,
      motivo: combo ? 'nome' : 'nif', fraco: false,
      conflitoNif: !!combo, nifs: combo?.nifs,
      empresas: [...g.membros].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)),
    });
  }
  for (const [chave, membros] of fracos) {
    if (membros.length < 2) continue;
    const c = contacto(membros[0]);
    const temContacto = !!c.email || !!c.tel;
    grupos.push({
      chave, nif: '', motivo: temContacto ? 'contacto' : 'nome', fraco: !temContacto,
      empresas: [...membros].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)),
    });
  }
  return grupos.sort((a, b) => (a.empresas[0].createdAt || 0) - (b.empresas[0].createdAt || 0));
}

/** Lista para seletores: um registo por cliente (o mais recente do grupo). */
export function empresasUnicas(list: EmpresaRecord[]): EmpresaRecord[] {
  const ocultos = new Set<string>();
  for (const g of gruposDuplicadas(list)) {
    const manter = [...g.empresas].sort((a, b) => b.updatedAt - a.updatedAt)[0];
    for (const e of g.empresas) if (e.id !== manter.id) ocultos.add(e.id);
  }
  return list.filter((e) => !ocultos.has(e.id));
}

const vazio = (v: unknown) =>
  v === undefined || v === null || v === '' || (typeof v === 'string' && v.trim() === '');

/** Junta os dados dos duplicados no registo que fica: preenche vazios, une
 *  simulações por id (mais recente ganha) e preserva o SAF-T original. */
export function juntarEmpresas(manter: EmpresaRecord, outros: EmpresaRecord[]): EmpresaRecord {
  const merged: EmpresaRecord = { ...manter, profile: { ...manter.profile } };
  const perfil = merged.profile as unknown as Record<string, unknown>;

  // NIFs divergentes entre registos: guardar todos para não perder o rasto.
  const nifs = [...new Set([manter, ...outros].map(e => nifDigitos(e.nif)).filter(Boolean))];
  if (nifs.length > 1) merged.nifsAlternativos = nifs.sort();

  for (const o of outros) {
    const perfilOutro = (o.profile ?? {}) as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(perfilOutro)) {
      if (vazio(perfil[k]) && !vazio(v)) perfil[k] = v;
    }
  }

  // Histórico de simulações: união por id; a mais recente de cada id fica.
  const sims = new Map<string, NonNullable<EmpresaRecord['simulacoes']>[number]>();
  for (const e of [manter, ...outros]) {
    for (const s of e.simulacoes ?? []) {
      if (!s?.id) continue;
      const ex = sims.get(s.id);
      if (!ex || (s.createdAt ?? 0) > (ex.createdAt ?? 0)) sims.set(s.id, s);
    }
  }
  if (sims.size) merged.simulacoes = [...sims.values()].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));

  // Estado por simulador: o que fica manda; chaves em falta vêm dos outros.
  if (merged.sims || outros.some(o => o.sims)) {
    merged.sims = { ...(outros.find(o => o.sims)?.sims ?? {}), ...(merged.sims ?? {}) };
    for (const o of outros) {
      for (const [k, v] of Object.entries(o.sims ?? {})) {
        if (vazio((merged.sims as Record<string, unknown>)[k]) && !vazio(v)) {
          (merged.sims as Record<string, unknown>)[k] = v;
        }
      }
    }
  }

  if (vazio(merged.previsa)) {
    const comPrevisa = outros.find(o => !vazio(o.previsa));
    if (comPrevisa) merged.previsa = comPrevisa.previsa;
  }
  if (vazio(merged.toc)) {
    const comToc = outros.find(o => !vazio(o.toc));
    if (comToc) merged.toc = comToc.toc;
  }

  // SAF-T: guarda o XML mais completo (o que permite re-exportar e re-processar).
  const comSaft = [manter, ...outros].filter(e => !vazio(e.saftXml));
  if (comSaft.length) {
    const melhor = comSaft.reduce((a, b) => ((b.saftXml?.length ?? 0) > (a.saftXml?.length ?? 0) ? b : a));
    merged.saftXml = melhor.saftXml;
    merged.saftFileName = melhor.saftFileName ?? merged.saftFileName;
    merged.saftImportedAt = Math.max(...comSaft.map(e => e.saftImportedAt ?? 0)) || merged.saftImportedAt;
    merged.saftReparseRev = comSaft.reduce((m, e) => Math.max(m, e.saftReparseRev ?? 0), 0) || undefined;
    merged.saftReprocessadoEm = Math.max(...comSaft.map(e => e.saftReprocessadoEm ?? 0)) || undefined;
  }

  merged.createdAt = Math.min(manter.createdAt || Infinity, ...outros.map(o => o.createdAt || Infinity));
  if (!Number.isFinite(merged.createdAt)) merged.createdAt = manter.createdAt;
  return merged;
}

/** Números para a pré-visualização: o que se ganha/perde ao escolher `manterId`. */
export function resumoFusao(grupo: GrupoDuplicadas, manterId: string) {
  const manter = grupo.empresas.find(e => e.id === manterId) ?? grupo.empresas[0];
  const outros = grupo.empresas.filter(e => e.id !== manter.id);
  const merged = juntarEmpresas(manter, outros);
  return {
    manter,
    apagadas: outros.length,
    simulacoes: merged.simulacoes?.length ?? 0,
    simulacoesGanhas: (merged.simulacoes?.length ?? 0) - (manter.simulacoes?.length ?? 0),
    temSaft: !!merged.saftXml,
    saftSoNosOutros: !manter.saftXml && outros.some(o => !!o.saftXml),
  };
}
