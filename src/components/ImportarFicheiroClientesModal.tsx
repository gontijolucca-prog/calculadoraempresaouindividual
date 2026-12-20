import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, CheckCircle, FileSpreadsheet, Loader2, Search, Upload, X,
} from 'lucide-react';
import type { TocCustomerDraft } from '../lib/toconline';
import {
  analisarFicheiroClientes,
  CAMPOS_IMPORTACAO,
  estadoClientesImportacao,
  mapearClientes,
  rotuloSoftware,
  SOFTWARES_IMPORTACAO,
  type AnaliseFicheiroClientes,
  type CampoImportacao,
  type EstadoClienteImportacao,
  type MapeamentoColunas,
  type SoftwareOrigem,
} from '../lib/importacaoClientes';

interface Props {
  onClose: () => void;
  /** Cria os clientes na carteira e devolve quantos criou. */
  onImport: (drafts: TocCustomerDraft[]) => number;
  existingNifs: Set<string>;
  existingNames?: Set<string>;
}

const ROTULO_ESTADO: Record<EstadoClienteImportacao, string> = {
  novo: 'novo',
  existe: 'já existe',
  repetido: 'repetido na lista',
  'sem-nome': 'sem nome',
};

const inputCls = 'w-full rounded-xl border border-[#E2E8F0] bg-[#F5F7FA] px-3 py-2.5 text-[13px] font-[500] text-[#0B1D2D] outline-none focus:border-[var(--accent)] focus:bg-white';

function normalizarBusca(s: string): string {
  return String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export default function ImportarFicheiroClientesModal({ onClose, onImport, existingNifs, existingNames }: Props) {
  const [software, setSoftware] = useState<SoftwareOrigem>('outro');
  const [analise, setAnalise] = useState<AnaliseFicheiroClientes | null>(null);
  const [mapeamento, setMapeamento] = useState<MapeamentoColunas>({});
  const [erro, setErro] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [mostrarMapeamento, setMostrarMapeamento] = useState(false);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [q, setQ] = useState('');
  const [soNovos, setSoNovos] = useState(true);
  const [done, setDone] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const nomesExistentes = useMemo(() => existingNames ?? new Set<string>(), [existingNames]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const analiseAtual = useMemo<AnaliseFicheiroClientes | null>(
    () => (analise ? { ...analise, software } : null),
    [analise, software],
  );
  const resultado = useMemo(
    () => (analiseAtual ? mapearClientes(analiseAtual, mapeamento) : null),
    [analiseAtual, mapeamento],
  );
  const estados = useMemo(
    () => estadoClientesImportacao(resultado?.clientes ?? [], existingNifs, nomesExistentes),
    [resultado, existingNifs, nomesExistentes],
  );
  const contagem = useMemo(() => {
    const c: Record<EstadoClienteImportacao, number> = { novo: 0, existe: 0, repetido: 0, 'sem-nome': 0 };
    for (const e of estados) c[e.estado]++;
    return c;
  }, [estados]);
  const assinaturaNovos = useMemo(
    () => estados.map((e) => (e.estado === 'novo' ? `${e.indice}:${e.chave}` : '')).join('|'),
    [estados],
  );
  // Sempre que o mapeamento muda, a seleção passa a ser só dos clientes importáveis.
  useEffect(() => {
    setSel(new Set(estados.filter((e) => e.estado === 'novo').map((e) => e.indice)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assinaturaNovos]);

  const visiveis = useMemo(() => {
    const termo = normalizarBusca(q.trim());
    return estados.filter(({ cliente, estado }) => {
      if (soNovos && estado !== 'novo') return false;
      if (!termo) return true;
      return normalizarBusca(`${cliente.nome} ${cliente.nif || ''} ${cliente.email || ''} ${cliente.localidade || ''}`).includes(termo);
    });
  }, [estados, q, soNovos]);

  const selecionados = [...sel].filter((i) => estados[i]?.estado === 'novo').length;
  const nomeMapeado = mapeamento.nome !== undefined;

  const lerFicheiro = async (file: File) => {
    setErro(null);
    setLoading(true);
    try {
      const nome = String(file.name || '').toLowerCase();
      if (!/\.(csv|tsv|txt|xlsx)$/.test(nome)) {
        setErro('Formato não suportado. Exporte a lista de clientes em CSV, TSV ou Excel (.xlsx).');
        return;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const r = analisarFicheiroClientes(file.name, bytes, software);
      if (!r.ok) {
        setErro('erro' in r ? r.erro : 'Não foi possível ler o ficheiro.');
        setAnalise(null);
        return;
      }
      setAnalise(r);
      setMapeamento(r.mapeamento);
      setMostrarMapeamento(r.mapeamento.nome === undefined);
      setQ('');
      setSoNovos(true);
      setDone(null);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível ler o ficheiro.');
    } finally {
      setLoading(false);
    }
  };

  const mudarMapeamento = (campo: CampoImportacao, valor: string) => {
    setMapeamento((prev) => {
      const next = { ...prev };
      if (valor === '') delete next[campo];
      else next[campo] = Number(valor);
      return next;
    });
  };

  const importar = () => {
    if (!resultado || !nomeMapeado) return;
    const escolhidos = [...sel]
      .filter((i) => estados[i]?.estado === 'novo')
      .map((i) => resultado.clientes[i])
      .filter(Boolean);
    if (escolhidos.length === 0) { setErro('Selecione pelo menos um cliente novo.'); return; }
    const n = onImport(escolhidos);
    setDone(n);
  };

  const repor = () => {
    setAnalise(null);
    setMapeamento({});
    setErro(null);
    setDone(null);
    setMostrarMapeamento(false);
    setSel(new Set());
    if (inputRef.current) inputRef.current.value = '';
  };

  const exemploMapeado = (campo: CampoImportacao) => mapeamento[campo] !== undefined;

  return (
    <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4 sm:p-6" role="dialog" aria-modal="true" aria-label="Importar clientes de outro software">
      <button type="button" aria-label="Fechar" onClick={onClose} className="absolute inset-0 bg-black/50 backdrop-blur-sm cursor-default" />
      <div className="relative bg-white rounded-[20px] shadow-2xl max-w-2xl w-full max-h-[88vh] overflow-y-auto">
        <div className="h-1.5 bg-gradient-to-r from-[var(--accent)] to-[#00C2FF] w-full rounded-t-[20px]" />
        <div className="p-6 sm:p-7">
          <div className="flex items-start justify-between mb-1">
            <div>
              <h2 className="flex items-center gap-2 text-[20px] font-[800] text-[#0B1D2D]">
                <FileSpreadsheet className="w-5 h-5 text-[var(--accent)]" aria-hidden="true" />
                Importar de outro software
              </h2>
              <p className="text-[12.5px] text-[#64748B] mt-0.5">
                Traga a lista de clientes de Primavera, Sage, PHC, Moloni, InvoiceXpress, Vendus, TOConline ou de qualquer ficheiro CSV/Excel.
              </p>
            </div>
            <button onClick={onClose} className="p-2 rounded-full hover:bg-zinc-100" aria-label="Fechar"><X className="w-4 h-4" /></button>
          </div>

          {erro && (
            <div role="alert" className="mt-3 flex gap-2 bg-red-50 border border-red-200 text-red-700 px-3 py-2.5 rounded-xl text-[13px]">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /><span>{erro}</span>
            </div>
          )}
          {done !== null && (
            <div role="status" className="mt-3 flex gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 px-3 py-2.5 rounded-xl text-[13px]">
              <CheckCircle className="w-4 h-4 mt-0.5 shrink-0" /><span>{done} cliente{done === 1 ? '' : 's'} importado{done === 1 ? '' : 's'} para a lista.</span>
            </div>
          )}

          {!analise && done === null && (
            <div className="mt-4 space-y-3">
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-[12.5px] text-[#475569] leading-relaxed">
                <p><strong className="text-[#0B1D2D]">Como fazer:</strong> no seu software de faturação ou contabilidade, abra a lista de clientes e exporte-a para <strong>CSV</strong> ou <strong>Excel (.xlsx)</strong>. Arraste o ficheiro para aqui.</p>
                <p className="mt-1.5">As colunas (nome, NIF, email, telefone, morada, localidade, código postal…) são reconhecidas automaticamente. Se alguma não for reconhecida, pode ajustá-la antes de importar. Nada é alterado no software de origem.</p>
              </div>

              <label className="block">
                <span className="text-[11px] font-[700] uppercase tracking-[1px] text-[#64748B]">Software de origem (fica registado no cliente)</span>
                <select value={software} onChange={(e) => setSoftware(e.target.value as SoftwareOrigem)} className={inputCls + ' mt-1'}>
                  {SOFTWARES_IMPORTACAO.map((s) => <option key={s.id} value={s.id}>{s.nome} — {s.nota}</option>)}
                </select>
              </label>

              <div
                onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) void lerFicheiro(f);
                }}
                className={`rounded-2xl border-2 border-dashed p-7 text-center transition-colors ${dragging ? 'border-[var(--accent)] bg-[var(--accent)]/5' : 'border-[#CBD5E1] bg-white hover:border-[var(--accent)]/60'}`}
              >
                <Upload className="w-7 h-7 mx-auto text-[var(--accent)]" aria-hidden="true" />
                <p className="mt-2 text-[14px] font-[700] text-[#0B1D2D]">Arraste o ficheiro de clientes para aqui</p>
                <p className="mt-1 text-[12px] text-[#64748B]">CSV, TSV, TXT ou Excel (.xlsx) · até 15 MB</p>
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  disabled={loading}
                  className="mt-3 inline-flex items-center gap-2 rounded-xl bg-[#0B1D2D] px-5 py-2.5 text-[13px] font-[700] text-white hover:bg-black disabled:opacity-60"
                >
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileSpreadsheet className="w-4 h-4" />}
                  {loading ? 'A ler o ficheiro…' : 'Escolher ficheiro'}
                </button>
                <input
                  ref={inputRef}
                  type="file"
                  accept=".csv,.tsv,.txt,.xlsx,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  className="hidden"
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) void lerFicheiro(f); e.target.value = ''; }}
                />
              </div>
              <p className="text-[11.5px] leading-relaxed text-[#94A3B8]">
                Formatos antigos .xls não são suportados diretamente: no Excel ou no software, guarde como .xlsx ou CSV. A importação não repete clientes que já tenham o mesmo NIF na carteira.
              </p>
            </div>
          )}

          {analiseAtual && resultado && done === null && (
            <div className="mt-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-[700] text-[#0B1D2D]">
                    {analiseAtual.linhas.length} linha{analiseAtual.linhas.length === 1 ? '' : 's'} lida{analiseAtual.linhas.length === 1 ? '' : 's'} · {analiseAtual.formato.toUpperCase()}
                  </p>
                  <p className="text-[11.5px] text-[#64748B]">Origem: {rotuloSoftware(software)} · {resultado.clientes.length} cliente(s) reconhecido(s)</p>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Software de origem"
                    value={software}
                    onChange={(e) => setSoftware(e.target.value as SoftwareOrigem)}
                    className="rounded-lg border border-[#E2E8F0] bg-white px-2 py-1.5 text-[11.5px] font-[600] text-[#334155]"
                  >
                    {SOFTWARES_IMPORTACAO.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
                  </select>
                  <button type="button" onClick={repor} className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-[11.5px] font-[700] text-[#475569] hover:bg-zinc-50">Trocar ficheiro</button>
                </div>
              </div>

              <div className="mt-3 rounded-xl border border-[#E2E8F0] bg-white p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[12px] font-[600] text-[#334155]">
                    <strong className="text-[#0B1D2D]">{contagem.novo}</strong> novo{contagem.novo === 1 ? '' : 's'}
                    {contagem.existe > 0 && <> · {contagem.existe} já na carteira</>}
                    {contagem.repetido > 0 && <> · {contagem.repetido} repetido{contagem.repetido === 1 ? '' : 's'}</>}
                    {contagem['sem-nome'] > 0 && <> · {contagem['sem-nome']} sem nome</>}
                  </p>
                  <button
                    type="button"
                    onClick={() => setMostrarMapeamento((v) => !v)}
                    className="rounded-lg border border-[#E2E8F0] px-2.5 py-1.5 text-[11.5px] font-[700] text-[#475569] hover:bg-zinc-50"
                  >
                    {mostrarMapeamento ? 'Esconder colunas' : 'Ajustar colunas'}
                  </button>
                </div>
                {analiseAtual.avisos.length > 0 && (
                  <ul className="mt-2 list-inside list-disc space-y-0.5 text-[11.5px] text-amber-800">
                    {analiseAtual.avisos.map((a, i) => <li key={i}>{a}</li>)}
                  </ul>
                )}
                {mostrarMapeamento && (
                  <div className="mt-3 grid grid-cols-1 gap-2 border-t border-[#E2E8F0] pt-3 sm:grid-cols-2">
                    {CAMPOS_IMPORTACAO.map((campo) => (
                      <label key={campo.id} className="block">
                        <span className="text-[10.5px] font-[700] uppercase tracking-[0.8px] text-[#64748B]">
                          {campo.label}{campo.obrigatorio ? ' *' : ''}
                        </span>
                        <select
                          aria-label={`Coluna para ${campo.label}`}
                          value={mapeamento[campo.id] === undefined ? '' : String(mapeamento[campo.id])}
                          onChange={(e) => mudarMapeamento(campo.id, e.target.value)}
                          className="mt-0.5 w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-[12px] font-[500] text-[#334155] outline-none focus:border-[var(--accent)]"
                        >
                          <option value="">— não importar —</option>
                          {analiseAtual.cabecalho.map((col, i) => <option key={i} value={String(i)}>{col || `Coluna ${i + 1}`}</option>)}
                        </select>
                        {exemploMapeado(campo.id) && (
                          <span className="mt-0.5 block truncate text-[10.5px] text-[#94A3B8]">
                            Ex.: {String(analiseAtual.linhas[0]?.[mapeamento[campo.id] as number] ?? '—').slice(0, 60) || '—'}
                          </span>
                        )}
                      </label>
                    ))}
                  </div>
                )}
                {!nomeMapeado && (
                  <p className="mt-2 rounded-lg bg-amber-50 px-2.5 py-2 text-[11.5px] font-[600] text-amber-900">
                    Escolha em “Ajustar colunas” qual é a coluna do <strong>nome / denominação</strong> para poder importar.
                  </p>
                )}
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <div className="relative min-w-[220px] flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]" aria-hidden="true" />
                  <input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Procurar nome, NIF, email ou localidade…"
                    className="w-full rounded-lg border border-[#E2E8F0] bg-white py-2 pl-8 pr-3 text-[12.5px] outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <label className="inline-flex items-center gap-1.5 text-[12px] font-[600] text-[#334155]">
                  <input type="checkbox" checked={soNovos} onChange={(e) => setSoNovos(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
                  Só novos
                </label>
                <button
                  type="button"
                  onClick={() => setSel(new Set(visiveis.filter((v) => v.estado === 'novo').map((v) => v.indice)))}
                  className="rounded-lg bg-[#0B1D2D] px-3 py-1.5 text-[11.5px] font-[700] text-white hover:bg-black"
                >
                  Selecionar visíveis
                </button>
                <button
                  type="button"
                  onClick={() => setSel(new Set())}
                  className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-[11.5px] font-[700] text-[#475569]"
                >
                  Limpar seleção
                </button>
              </div>

              <div className="mt-3 max-h-[300px] divide-y divide-zinc-100 overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white">
                {visiveis.length === 0 && <p className="px-4 py-8 text-center text-[12.5px] text-[#94A3B8]">Nada corresponde aos filtros.</p>}
                {visiveis.map(({ cliente: d, indice, estado }) => {
                  const bloqueado = estado !== 'novo';
                  return (
                    <label key={indice} className={`flex items-center gap-3 px-3.5 py-2.5 text-[13px] ${bloqueado ? 'opacity-50' : 'cursor-pointer hover:bg-zinc-50'}`}>
                      <input
                        type="checkbox"
                        checked={sel.has(indice)}
                        disabled={bloqueado}
                        onChange={() => setSel((prev) => { const n = new Set(prev); if (n.has(indice)) n.delete(indice); else n.add(indice); return n; })}
                        className="h-4 w-4 accent-[var(--accent)]"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-[600] text-[#0B1D2D]">{d.nome || '— sem nome —'}</span>
                        <span className="block truncate text-[12px] text-[#64748B]">
                          NIF {d.nif || '—'}{d.localidade ? ` · ${d.localidade}` : ''}{d.telefone ? ` · ${d.telefone}` : ''}{d.email ? ` · ${d.email}` : ''}
                        </span>
                      </span>
                      <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10.5px] font-[700] uppercase tracking-[0.4px] ${estado === 'novo' ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-[#E2E8F0] bg-[#F1F5F9] text-[#64748B]'}`}>
                        {ROTULO_ESTADO[estado]}
                      </span>
                    </label>
                  );
                })}
              </div>

              <div className="mt-4 flex flex-wrap justify-end gap-2">
                <button type="button" onClick={repor} className="rounded-xl border border-[#E2E8F0] px-4 py-2.5 text-[13px] font-[600] text-[#334155] hover:bg-zinc-50">Trocar ficheiro</button>
                <button
                  type="button"
                  onClick={importar}
                  disabled={!nomeMapeado || selecionados === 0}
                  className="rounded-xl bg-[var(--accent)] px-5 py-2.5 text-[13px] font-[700] text-white hover:bg-[var(--accent-strong)] disabled:opacity-50"
                >
                  Importar {selecionados} selecionado{selecionados === 1 ? '' : 's'}
                </button>
              </div>
            </div>
          )}

          {done !== null && (
            <div className="mt-4 flex justify-end">
              <button onClick={onClose} className="rounded-xl bg-[#0B1D2D] px-5 py-2.5 text-[13px] font-[700] text-white">Fechar</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
