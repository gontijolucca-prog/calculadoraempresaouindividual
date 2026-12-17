import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  getCatalogo, getMapaControloPilares, getMapaRHPilares, getObrigacoesAtivas, getPilaresCliente,
  type GabineteCliente, type Obrigacao, type ObrigacaoTipo,
} from '../../lib/gabinete';
import {
  construirIndiceCelulas, construirObrigacaoDaCelula, chaveCelula, estadoCelula,
  mesPermitidoNaCelula, proximoEstado, resolverPilarLegado,
  type CellKey, type CelulaStatus, type MapaCelula, type PilarRef,
} from '../../lib/mapaCelulas';
import { estadosPorChave, chaveDaCelula } from '../../lib/obrigacaoIdentidade';
import { marcarObrigacaoEmTodoLado } from '../../lib/obrigacaoEstado';
import { CabecalhoFiltros, idsDuplicadosCelula, imprimirMapa } from './mapaShared';
import { loadFromStorage, saveToStorage } from '../../lib/storage';
import { logAudit } from '../../lib/audit';
import { toast as notificar } from '../../lib/toast';

/**
 * Mapa Geral — UMA tabela por mês (sem os 3 mapas empilhados):
 * as obrigações escolhidas do mês (Fiscal + Contabilidade + RH) vão para as
 * colunas do topo e os clientes para a 1ª coluna. Células, estados
 * (— → ✓ → ⊘) e gravação são os mesmos das tabs separadas (mesma chave de
 * célula, mesma obrigação em Firestore) — editar aqui edita lá.
 */

interface ColunaDef {
  chave: string; // `${mapa}:${refId}`
  mapa: MapaCelula;
  refId: string;
  label: string;
  labelFull?: string;
  tipos: ObrigacaoTipo[];
}

const AREAS: Array<{ mapa: MapaCelula; titulo: string; cabeca: string }> = [
  { mapa: 'quadro', titulo: 'Fiscal', cabeca: 'bg-blue-100 text-blue-900' },
  { mapa: 'controlo', titulo: 'Contabilidade', cabeca: 'bg-amber-100 text-amber-900' },
  { mapa: 'rh', titulo: 'RH', cabeca: 'bg-emerald-100 text-emerald-900' },
];

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const MESES_CURTO = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];

const renderIcon = (s: CelulaStatus) => {
  if (s === 'concluido') return <span title="Concluído" className="inline-flex w-6 h-6 items-center justify-center font-bold text-[13px] leading-none rounded bg-emerald-600 text-white">✓</span>;
  if (s === 'sem_dados') return <span title="Sem registo — clica para registar" className="inline-flex w-6 h-6 items-center justify-center font-bold text-[13px] leading-none rounded bg-white text-zinc-400 border border-zinc-300">—</span>;
  return <span title="Não se aplica" className="inline-flex w-6 h-6 items-center justify-center font-bold text-[13px] leading-none rounded bg-zinc-200 text-zinc-500">⊘</span>;
};

export function MapaGeralView({ clientes, obrigacoes, canEdit = true }: { clientes: GabineteCliente[]; obrigacoes: Obrigacao[]; canEdit?: boolean }) {
  const hoje = new Date();
  const [ano, setAno] = useState(hoje.getFullYear());
  const [mes, setMes] = useState(hoje.getMonth() + 1);
  const [filtrosAbertos, setFiltrosAbertos] = useState(false);
  const [pending, setPending] = useState<Set<string>>(() => new Set());

  // Catálogos vivos (mesmos eventos dos mapas separados)
  const [catalogo, setCatalogo] = useState(() => getCatalogo());
  const [pilaresControlo, setPilaresControlo] = useState(() => getMapaControloPilares());
  const [pilaresRh, setPilaresRh] = useState(() => getMapaRHPilares());
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent).detail as { items?: unknown[] } | undefined;
      const nome = (e.type || '').includes('mapa-rh') ? 'rh' : (e.type || '').includes('mapa-controlo') ? 'controlo' : 'catalogo';
      if (nome === 'rh') setPilaresRh((d?.items as typeof pilaresRh) || getMapaRHPilares());
      else if (nome === 'controlo') setPilaresControlo((d?.items as typeof pilaresControlo) || getMapaControloPilares());
      else setCatalogo((d?.items as typeof catalogo) || getCatalogo());
    };
    window.addEventListener('estudo360:catalogo-updated', h as EventListener);
    window.addEventListener('estudo360:mapa-controlo-updated', h as EventListener);
    window.addEventListener('estudo360:mapa-rh-updated', h as EventListener);
    return () => {
      window.removeEventListener('estudo360:catalogo-updated', h as EventListener);
      window.removeEventListener('estudo360:mapa-controlo-updated', h as EventListener);
      window.removeEventListener('estudo360:mapa-rh-updated', h as EventListener);
    };
  }, []);

  const todasColunas: ColunaDef[] = useMemo(() => [
    ...catalogo.map(c => ({ chave: `quadro:${c.id}`, mapa: 'quadro' as const, refId: c.id, label: c.label, tipos: c.tipos })),
    ...pilaresControlo.map(p => ({ chave: `controlo:${p.id}`, mapa: 'controlo' as const, refId: p.id, label: p.labelShort, labelFull: p.labelFull, tipos: p.tipos })),
    ...pilaresRh.map(p => ({ chave: `rh:${p.id}`, mapa: 'rh' as const, refId: p.id, label: p.labelShort, labelFull: p.labelFull, tipos: p.tipos })),
  ], [catalogo, pilaresControlo, pilaresRh]);

  // Escolha de colunas persistida; null = todas
  const [escolha, setEscolha] = useState<string[] | null>(() => loadFromStorage<string[] | null>('mapaGeralColunas', null));
  const colunas = useMemo(() => {
    if (!escolha) return todasColunas;
    const conjunto = new Set(escolha);
    return todasColunas.filter(c => conjunto.has(c.chave));
  }, [todasColunas, escolha]);

  const alternarColuna = (chave: string) => {
    const atual = new Set(colunas.map(c => c.chave));
    if (atual.has(chave)) atual.delete(chave); else atual.add(chave);
    const next = todasColunas.filter(c => atual.has(c.chave)).map(c => c.chave);
    setEscolha(next);
    saveToStorage('mapaGeralColunas', next);
  };
  const escolherArea = (mapa: MapaCelula, todas: boolean) => {
    const daArea = todasColunas.filter(c => c.mapa === mapa).map(c => c.chave);
    const atual = new Set(colunas.map(c => c.chave));
    for (const c of daArea) { if (todas) atual.add(c); else atual.delete(c); }
    const next = todasColunas.filter(c => atual.has(c.chave)).map(c => c.chave);
    setEscolha(next);
    saveToStorage('mapaGeralColunas', next);
  };

  // Legado resolvido 1× por cliente/mapa + índices (mesma lógica das tabs separadas)
  const legadoQuadroPorCliente = useMemo(() => {
    const out = new Map<string, Map<string, string>>();
    for (const cli of clientes) {
      const ativas = new Set(getObrigacoesAtivas(cli));
      const defs = catalogo.filter(c => ativas.has(c.id)).map(c => ({ id: c.id, label: c.label, tipos: c.tipos })) as PilarRef[];
      const base = defs.length ? defs : catalogo.map(c => ({ id: c.id, label: c.label, tipos: c.tipos })) as PilarRef[];
      out.set(cli.id, resolverPilarLegado(obrigacoes.filter(o => o.clienteId === cli.id), base));
    }
    return out;
  }, [obrigacoes, catalogo, clientes]);

  const legadoMapaPorCliente = (mapa: 'controlo' | 'rh') => {
    const out = new Map<string, Map<string, string>>();
    for (const cli of clientes) {
      out.set(cli.id, resolverPilarLegado(
        obrigacoes.filter(o => o.clienteId === cli.id),
        getPilaresCliente(cli, mapa).map(p => ({ id: p.id, label: p.labelShort, labelFull: p.labelFull, tipos: p.tipos })),
      ));
    }
    return out;
  };
  const legadoControloPorCliente = useMemo(() => legadoMapaPorCliente('controlo'), [obrigacoes, clientes, pilaresControlo]);
  const legadoRhPorCliente = useMemo(() => legadoMapaPorCliente('rh'), [obrigacoes, clientes, pilaresRh]);

  const refDe = (col: ColunaDef): PilarRef => ({ id: col.refId, label: col.label, labelFull: col.labelFull, tipos: col.tipos });

  const indiceQuadro = useMemo(
    () => construirIndiceCelulas(obrigacoes, 'quadro', catalogo.map(c => ({ id: c.id, label: c.label, tipos: c.tipos })), legadoQuadroPorCliente),
    [obrigacoes, catalogo, legadoQuadroPorCliente],
  );
  const indiceControlo = useMemo(
    () => construirIndiceCelulas(obrigacoes, 'controlo', pilaresControlo.map(p => ({ id: p.id, label: p.labelShort, labelFull: p.labelFull, tipos: p.tipos })), legadoControloPorCliente),
    [obrigacoes, pilaresControlo, legadoControloPorCliente],
  );
  const indiceRh = useMemo(
    () => construirIndiceCelulas(obrigacoes, 'rh', pilaresRh.map(p => ({ id: p.id, label: p.labelShort, labelFull: p.labelFull, tipos: p.tipos })), legadoRhPorCliente),
    [obrigacoes, pilaresRh, legadoRhPorCliente],
  );
  const estadosChave = useMemo(() => estadosPorChave(obrigacoes), [obrigacoes]);

  // A obrigação aplica-se a este cliente? (ativas no Fiscal; pilar ativo nos mapas)
  const aplicaPorCliente = useMemo(() => {
    const m = new Map<string, Map<string, boolean>>();
    for (const cli of clientes) {
      const mapa = new Map<string, boolean>();
      for (const id of getObrigacoesAtivas(cli)) mapa.set(`quadro:${id}`, true);
      for (const p of getPilaresCliente(cli, 'controlo')) mapa.set(`controlo:${p.id}`, p.ativo !== false);
      for (const p of getPilaresCliente(cli, 'rh')) mapa.set(`rh:${p.id}`, p.ativo !== false);
      m.set(cli.id, mapa);
    }
    return m;
  }, [clientes, pilaresControlo, pilaresRh]);

  const aplica = (cli: GabineteCliente, col: ColunaDef): boolean => aplicaPorCliente.get(cli.id)?.get(col.chave) === true;

  const indiceDa = (col: ColunaDef) => (col.mapa === 'quadro' ? indiceQuadro : col.mapa === 'controlo' ? indiceControlo : indiceRh);

  const statusCelula = (cli: GabineteCliente, col: ColunaDef): CelulaStatus => {
    const k = chaveDaCelula(cli.id, refDe(col), ano, mes);
    if (k && estadosChave.get(k) === 'entregue') return 'concluido';
    return estadoCelula(indiceDa(col).get(chaveCelula({ clienteId: cli.id, mapa: col.mapa, refId: col.refId, ano, mes })));
  };

  const toggle = async (cli: GabineteCliente, col: ColunaDef) => {
    if (!canEdit) { notificar('O seu cargo não permite editar obrigações.', 'erro'); return; }
    const key: CellKey = { clienteId: cli.id, mapa: col.mapa, refId: col.refId, ano, mes };
    const k = chaveCelula(key);
    if (pending.has(k)) return;
    setPending(prev => new Set(prev).add(k));
    try {
      const legado = col.mapa === 'quadro' ? legadoQuadroPorCliente.get(cli.id) : col.mapa === 'controlo' ? legadoControloPorCliente.get(cli.id) : legadoRhPorCliente.get(cli.id);
      const existing = indiceDa(col).get(k);
      const payload = construirObrigacaoDaCelula(key, refDe(col), { id: cli.id, nome: cli.nome }, existing);
      // O estado seguinte sai do estado visível (inclui o atalho da obrigação
      // automática já entregue), não só do registo da célula.
      payload.estado = proximoEstado(statusCelula(cli, col));
      const apagarIds = idsDuplicadosCelula(key, col.tipos, legado, payload.id);
      await marcarObrigacaoEmTodoLado(payload, payload.estado, { apagarIds });
      logAudit('save_obrigacao_celula', `${col.labelFull || col.label} ${MESES_CURTO[mes - 1]}/${ano} — ${cli.nome}`, {
        mapa: col.mapa, refId: col.refId, ano, mes, antes: existing?.estado ?? null, depois: payload.estado,
      }, cli.id);
      notificar(`✓ ${col.label} ${MESES_CURTO[mes - 1]}/${ano} — gravado`);
    } catch (e) {
      notificar(`Não gravou: ${e instanceof Error ? e.message : String(e)}`, 'erro');
    } finally {
      setPending(prev => { const n = new Set(prev); n.delete(k); return n; });
    }
  };

  const mudarMes = (delta: number) => {
    const d = new Date(ano, mes - 1 + delta, 1);
    setAno(d.getFullYear());
    setMes(d.getMonth() + 1);
  };

  const gruposColunas = AREAS
    .map(a => ({ ...a, cols: colunas.filter(c => c.mapa === a.mapa) }))
    .filter(g => g.cols.length > 0);

  return (
    <div data-print-scope className="space-y-3">
      {/* Mês + escolha de obrigações + impressão */}
      <div className="bg-white rounded-xl border border-zinc-200 shadow-sm p-3 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => mudarMes(-1)} aria-label="Mês anterior" className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <label className="inline-flex items-center gap-1.5 text-[12px] font-[700] text-zinc-600">
            Mês
            <select value={String(mes)} onChange={e => setMes(parseInt(e.target.value) || 1)} aria-label="Mês" className="h-[34px] px-2 rounded-lg border border-zinc-300 bg-white text-sm font-medium text-zinc-800">
              {MESES.map((m, i) => <option key={m} value={String(i + 1)}>{m}</option>)}
            </select>
          </label>
          <input
            type="number" value={ano} aria-label="Ano"
            onChange={e => setAno(parseInt(e.target.value) || new Date().getFullYear())}
            className="h-[34px] w-[84px] px-2 rounded-lg border border-zinc-300 bg-white text-sm font-medium text-zinc-800"
          />
          <button type="button" onClick={() => mudarMes(1)} aria-label="Mês seguinte" className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50">
            <ChevronRight className="h-4 w-4" />
          </button>
          <span className="text-[13px] font-[700] text-[#0B1D2D]">{MESES[mes - 1]} de {ano}</span>
          <span className="ml-auto inline-flex items-center gap-2">
            <CabecalhoFiltros aberto={filtrosAbertos} onToggle={() => setFiltrosAbertos(v => !v)} ativos={colunas.length === todasColunas.length ? 0 : todasColunas.length - colunas.length} />
            <button type="button" onClick={e => imprimirMapa(e, `Mapa Geral — ${MESES[mes - 1]} ${ano}`)} className="h-[34px] px-3 rounded-lg border border-zinc-300 bg-white text-xs font-semibold text-zinc-700 hover:bg-zinc-50">
              Imprimir
            </button>
          </span>
        </div>

        <div className={filtrosAbertos ? 'space-y-3 pt-1' : 'hidden'}>
          <p className="text-[11px] text-zinc-500">Obrigações que aparecem como colunas neste mês. A escolha fica gravada neste browser.</p>
          {AREAS.map(area => {
            const colsArea = todasColunas.filter(c => c.mapa === area.mapa);
            if (!colsArea.length) return null;
            const escolhidas = new Set(colunas.map(c => c.chave));
            return (
              <div key={area.mapa}>
                <div className="flex items-center gap-2 mb-1.5">
                  <span className={`px-2 py-0.5 rounded text-[10px] font-[800] uppercase tracking-[0.8px] ${area.cabeca}`}>{area.titulo}</span>
                  <button type="button" onClick={() => escolherArea(area.mapa, true)} className="text-[11px] font-[700] text-[var(--accent)] hover:underline">Todas</button>
                  <button type="button" onClick={() => escolherArea(area.mapa, false)} className="text-[11px] font-[700] text-zinc-500 hover:underline">Nenhuma</button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {colsArea.map(col => {
                    const on = escolhidas.has(col.chave);
                    return (
                      <label key={col.chave} className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border text-xs cursor-pointer transition-colors ${on ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-white border-zinc-200 text-zinc-400 line-through'}`}>
                        <input type="checkbox" checked={on} onChange={() => alternarColuna(col.chave)} className="w-3.5 h-3.5 accent-emerald-600" />
                        {col.labelFull || col.label}
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Tabela do mês: obrigações no topo, clientes na 1ª coluna */}
      <div data-print-map className="bg-white rounded-[10px] overflow-hidden border border-zinc-200">
        <div className="overflow-auto max-h-[62vh] print:max-h-none print:overflow-visible">
          {clientes.length === 0 ? (
            <div className="p-6 text-center text-sm text-zinc-500">Sem clientes para mostrar.</div>
          ) : colunas.length === 0 ? (
            <div className="p-6 text-center text-sm text-zinc-500">Nenhuma obrigação escolhida — abre os Filtros e escolhe as obrigações deste mês.</div>
          ) : (
            <table className="w-full text-[13px] border-collapse">
              <thead className="sticky top-0 z-10">
                <tr className="text-[10px] font-[800] uppercase tracking-[0.8px]">
                  <th className="text-left px-3 py-2 sticky left-0 z-20 bg-[#0B1D2D] text-white border-r border-[#2A3F55] min-w-[220px] w-[260px]">
                    Cliente — {MESES_CURTO[mes - 1]}/{ano}
                  </th>
                  {gruposColunas.map(g => (
                    <th key={g.mapa} colSpan={g.cols.length} className={`text-center px-2 py-1.5 border-l border-zinc-200 ${g.cabeca}`}>{g.titulo}</th>
                  ))}
                </tr>
                <tr className="bg-[#F8FAFC] text-[11px] text-zinc-700">
                  <th className="sticky left-0 z-20 bg-[#F8FAFC] border-r border-zinc-200 px-3 py-1.5 text-left font-semibold">Obrigação</th>
                  {gruposColunas.flatMap(g => g.cols.map(col => (
                    <th key={col.chave} title={col.labelFull || col.label} className="text-center font-semibold px-1 py-1.5 w-[56px] min-w-[48px] border-l border-zinc-200">{col.label}</th>
                  )))}
                </tr>
              </thead>
              <tbody>
                {clientes.map(cli => (
                  <tr key={cli.id} className="border-t border-zinc-200 hover:bg-zinc-50/70">
                    <td className="px-3 py-1.5 sticky left-0 bg-white z-[5] border-r border-zinc-200">
                      <span className="block truncate font-medium text-zinc-800">{cli.nome}</span>
                      {cli.nif && <span className="block text-[11px] text-zinc-400">{cli.nif}</span>}
                    </td>
                    {colunas.map(col => {
                      const st = statusCelula(cli, col);
                      const cellBg = st === 'concluido' ? 'bg-emerald-50' : st === 'nao_aplica' ? 'bg-zinc-50' : '';
                      const onTrimestral = !mesPermitidoNaCelula(refDe(col), mes);
                      const naoAplicaCliente = !aplica(cli, col);
                      return (
                        <td key={col.chave} className={`text-center border-l border-zinc-200 py-0.5 ${cellBg}`}>
                          {naoAplicaCliente || onTrimestral ? (
                            <span className="inline-flex items-center justify-center py-1 text-zinc-300" title={naoAplicaCliente ? 'Não se aplica a este cliente' : 'Não se aplica — obrigação trimestral: só mar, jun, set e dez'}>⊘</span>
                          ) : (
                            <button type="button" onClick={() => toggle(cli, col)} className="w-full h-full flex items-center justify-center hover:brightness-95 rounded py-1" aria-label={`${col.labelFull || col.label} ${MESES_CURTO[mes - 1]} — ${cli.nome}`}>
                              {renderIcon(st)}
                            </button>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div data-print-toolbar className="flex flex-wrap items-center gap-2 px-3 py-2.5 bg-[#F1F1F1] border-t border-zinc-300 text-xs print:bg-white">
          <span className="text-zinc-500">Clica numa célula para alternar: — → ✓ → ⊘ → —. Grava logo e fica igual nos mapas separados.</span>
          <div className="ml-auto flex flex-wrap items-center gap-4 text-[12px] text-zinc-700">
            <span className="inline-flex items-center gap-1.5"><span className="text-emerald-600 font-bold">✓</span> Concluído</span>
            <span className="inline-flex items-center gap-1.5"><span className="text-zinc-500 font-bold">⊘</span> Não se aplica</span>
            <span className="inline-flex items-center gap-1.5"><span className="text-zinc-400 font-bold">—</span> Sem registo</span>
          </div>
        </div>
      </div>
    </div>
  );
}
