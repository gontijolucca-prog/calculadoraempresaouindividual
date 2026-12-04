import React, { useEffect, useMemo, useState } from 'react';
import { X, Link2, Unlink, Download, Loader2, CheckCircle, AlertTriangle, Copy, Check } from 'lucide-react';
import {
  getTocConfig, saveTocConfig, clearTocConfig, isTocConnected, tocRedirectUri,
  buildTocAuthUrl, setTocPending, getTocDraft, clearTocDraft, exchangeTocCode, connectToc,
  fetchTocCustomers, getValidTocToken, getLastTocDebug, getTocError, clearTocError,
  type TocConfig, type TocCustomerDraft,
} from '../lib/toconline';
import { classificarNif, filtrarClientes, localidadesDe, nifsDuplicados, primeiroDigito, ROTULO_TIPO, type TipoCliente } from '../lib/tocFiltros';

interface Props {
  onClose: () => void;
  onImport: (drafts: TocCustomerDraft[]) => number;
  existingNifs: Set<string>;
}

type Step = 'config' | 'fetching' | 'preview';

export default function TOCOnlineImport({ onClose, onImport, existingNifs }: Props) {
  const [cfg, setCfg] = useState<TocConfig>(() => getTocConfig() ?? {
    oauthUrl: 'https://app32.toconline.pt/oauth',
    apiUrl: 'https://api32.toconline.pt',
    clientId: '',
    secret: '',
    redirectUri: 'https://oauth.pstmn.io/v1/callback',
  });
  const [connected, setConnected] = useState(() => isTocConnected());
  const [step, setStep] = useState<Step>(() => (getTocDraft().length ? 'preview' : 'config'));
  const [list, setList] = useState<TocCustomerDraft[]>(() => getTocDraft());
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(() => {
    const j = getTocError();
    if (j) {
      const msg = j.error ? `${j.error}${j.detail ? ' — ' + j.detail : ''}` : String(j);
      return `Último erro TOConline: ${msg}. O redirect_uri em TOConline tem de ser exactamente ${typeof window !== 'undefined' ? window.location.origin + '/' : 'https://estudo360.pt/'}`;
    }
    return null;
  });
  const [done, setDone] = useState<number | null>(null);

  // Erros de OAuth com instrução acionável (o mais comum: redirect não registado).
  const erroComDica = (msg: string): string => {
    const redirect = typeof window !== 'undefined' ? window.location.origin + '/' : 'https://estudo360.pt/';
    if (/unauthorized_client|redirect_uri_nao_registado|unauthorized/i.test(msg)) {
      return `O TOConline recusou o pedido porque o endereço de returno não coincide. Em TOConline → Empresa › Configurações › Dados API, ponha exatamente ${redirect} e grave. Depois repita. (${msg})`;
    }
    if (/sem_code|invalid_request/i.test(msg)) {
      return `O TOConline recusou o endereço de retorno. Use exatamente https://oauth.pstmn.io/v1/callback (é o que vem pré-fixado na documentação). (${msg})`;
    }
    if (/invalid_grant|codigo_expirado/i.test(msg)) {
      return 'O código de autorização expirou (vale poucos minutos). Carregue outra vez em “Entrar com TOConline”.';
    }
    return msg;
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Filtros da lista: a mesma conta TOConline junta negócios diferentes.
  const [fq, setFq] = useState('');
  const [ftipos, setFtipos] = useState<TipoCliente[]>([]);
  const [fdig, setFdig] = useState<string[]>([]);
  const [floc, setFloc] = useState('');
  const [soNovos, setSoNovos] = useState(true);

  const novos = useMemo(() => list.filter(d => d.nif && !existingNifs.has(d.nif)), [list, existingNifs]);
  const jaExistem = list.length - novos.length;

  const duplicados = useMemo(() => nifsDuplicados(list), [list]);
  const localidades = useMemo(() => localidadesDe(list), [list]);
  const visiveis = useMemo(
    () => filtrarClientes(list, { q: fq, tipos: ftipos, digitos: fdig, localidade: floc, soNovos }, existingNifs)
      .map((c) => ({ c, i: list.indexOf(c) }))
      .filter((x) => x.i >= 0),
    [list, fq, ftipos, fdig, floc, soNovos, existingNifs],
  );
  const podeEscolher = (c: { nif?: string }) => !!c.nif && !existingNifs.has(c.nif) && !duplicados.has(c.nif);
  const selecionados = [...sel].filter((i) => podeEscolher(list[i] || {}));
  const marcarVisiveis = () => setSel((prev) => {
    const n = new Set(prev);
    visiveis.forEach(({ c, i }) => { if (podeEscolher(c)) n.add(i); });
    return n;
  });
  const limparSelecao = () => setSel(new Set());
  const limparFiltros = () => { setFq(''); setFtipos([]); setFdig([]); setFloc(''); setSoNovos(true); };
  const alterna = <T,>(lista: T[], v: T): T[] => (lista.includes(v) ? lista.filter((x) => x !== v) : [...lista, v]);
  const contaTipo = (tp: TipoCliente) => list.filter((c) => classificarNif(c.nif) === tp).length;
  const digitosPresentes = Array.from(new Set(list.map((c) => primeiroDigito(c.nif)).filter((d) => d && d !== '0'))).sort();

  useEffect(() => {
    if (step === 'preview') {
      const idx = new Set<number>();
      const dups = nifsDuplicados(list);
      list.forEach((d, i) => { if (d.nif && !existingNifs.has(d.nif) && !dups.has(d.nif)) idx.add(i); });
      setSel(idx);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  const validCfg = cfg.oauthUrl.trim() && cfg.apiUrl.trim() && cfg.clientId.trim() && cfg.secret.trim();

  const handleConnect = () => {
    setError(null);
    const missing: string[] = [];
    if (!cfg.oauthUrl.trim()) missing.push('Endereço OAuth');
    if (!cfg.apiUrl.trim()) missing.push('Endereço da API');
    if (!cfg.clientId.trim()) missing.push('Client ID');
    if (!cfg.secret.trim()) missing.push('Segredo');
    if (missing.length) { setError('Falta preencher: ' + missing.join(', ') + '.'); return; }
    try {
      saveTocConfig({ oauthUrl: cfg.oauthUrl.trim(), apiUrl: cfg.apiUrl.trim(), clientId: cfg.clientId.trim(), secret: cfg.secret.trim() });
      const state = setTocPending(true);
      const url = buildTocAuthUrl(getTocConfig()!, state);
      if (import.meta.env.DEV) console.log('[toc] a redirecionar para', url);
      window.location.assign(url);
      setTimeout(() => {
        if (window.location.href.includes('/empresas') || window.location.href.includes('estudo360')) {
          setError('Redirecionamento bloqueado. Copie este link e abra numa nova aba: ' + url);
        }
      }, 1200);
    } catch (e: any) {
      setError(erroComDica('Falha ao iniciar login: ' + (e?.message || String(e))));
    }
  };

  const [codigoManual, setCodigoManual] = useState('');

  /** Alternativa ao redirect: troca já o código colado por tokens. */
  const handleCodigo = async () => {
    const c = { ...cfg, oauthUrl: cfg.oauthUrl.trim(), apiUrl: cfg.apiUrl.trim(), clientId: cfg.clientId.trim(), secret: cfg.secret.trim() };
    if (!c.clientId || !c.secret || !c.oauthUrl || !c.apiUrl) { setError('Preencha primeiro OAuth, API, Client ID e Segredo.'); return; }
    setError(null);
    setLoading(true);
    try {
      saveTocConfig(c);
      await exchangeTocCode(c, codigoManual.trim());
      setConnected(true);
      setCodigoManual('');
      await handleFetch();
    } catch (e) {
      setError(erroComDica(e instanceof Error ? e.message : 'Código inválido.'));
    } finally {
      setLoading(false);
    }
  };

  const [debug, setDebug] = useState<any>(null);
  const handleFetch = async () => {
    setError(null);
    setDebug(null);
    const c = getTocConfig();
    if (!c) { setError('Configure primeiro.'); return; }
    setLoading(true);
    setStep('fetching');
    try {
      await getValidTocToken(c);
      const items = await fetchTocCustomers(c);
      const d = getLastTocDebug();
      setDebug(d);
      setList(items);
      setSel(new Set(items.map((_, i) => i)));
      setStep('preview');
      setConnected(isTocConnected());
      if (!items.length) setError(d ? `TOConline devolveu 0 clientes. Páginas: ${d.pagesFetched ?? 0}. Sem NIF: ${d.semNif ?? 0}. Verifique se a empresa tem clientes e se o token tem scope commercial.` : 'TOConline devolveu 0 clientes.');
    } catch (e) {
      setError(erroComDica(e instanceof Error ? e.message : 'Falha ao buscar clientes.'));
      setStep('config');
    } finally {
      setLoading(false);
    }
  };

  const handleDisconnect = () => {
    clearTocConfig();
    clearTocDraft();
    clearTocError();
    setError(null);
    setConnected(false);
    setList([]);
    setStep('config');
  };

  const handleImport = () => {
    const chosen = [...sel]
      .map((i) => list[i])
      .filter((d) => d && d.nif && !existingNifs.has(d.nif) && !duplicados.has(d.nif));
    if (!chosen.length) { setError('Selecione pelo menos um cliente novo.'); return; }
    const n = onImport(chosen);
    setDone(n);
    clearTocDraft();
  };

  const inputCls = 'w-full px-3 py-2.5 rounded-xl border border-[#E2E8F0] bg-[#F5F7FA] text-[13px] focus:bg-white focus:border-[var(--accent)] outline-none font-mono';

  return (
    <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4 sm:p-6" role="dialog" aria-modal="true" aria-label="Importar do TOConline">
      <button type="button" aria-label="Fechar" onClick={onClose} className="absolute inset-0 bg-black/50 backdrop-blur-sm cursor-default" />
      <div className="relative bg-white rounded-[20px] shadow-2xl max-w-2xl w-full max-h-[88vh] overflow-y-auto">
        <div className="h-1.5 bg-gradient-to-r from-[var(--accent)] to-[#00C2FF] w-full rounded-t-[20px]" />
        <div className="p-6 sm:p-7">
          <div className="flex items-start justify-between mb-1">
            <div>
              <h2 className="text-[20px] font-[800] text-[#0B1D2D]">Importar do TOConline</h2>
              <p className="text-[12.5px] text-[#64748B] mt-0.5">As credenciais são suas e ficam só neste computador.</p>
            </div>
            <button onClick={onClose} className="p-2 rounded-full hover:bg-zinc-100" aria-label="Fechar"><X className="w-4 h-4" /></button>
          </div>

          {error && <div className="mt-3 flex gap-2 bg-red-50 border border-red-200 text-red-700 px-3 py-2.5 rounded-xl text-[13px]"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /><span>{error}</span></div>}
          {done !== null && (
            <div className="mt-3 flex gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 px-3 py-2.5 rounded-xl text-[13px]">
              <CheckCircle className="w-4 h-4 mt-0.5 shrink-0" /><span>{done} cliente{done === 1 ? '' : 's'} importado{done === 1 ? '' : 's'} para a lista.</span>
            </div>
          )}

          {step === 'config' && done === null && (
            <div className="mt-4 space-y-3">
              <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded-xl p-3.5 text-[12.5px] text-[#475569] leading-relaxed space-y-2">
                <div><strong className="text-[#0B1D2D]">Passo 1 —</strong> no TOConline, entre na empresa com conta de Empresário → <strong>Empresa › Configurações › Dados API</strong> → indique o seu email → abra o link de 72h que recebe.</div>
                <div><strong className="text-[#0B1D2D]">Passo 2 —</strong> carregue em <strong>Abrir autorização TOConline</strong>. Vai entrar no site deles e voltar ao endereço de retorno registado (<code>https://oauth.pstmn.io/v1/callback</code>).</div>
                <div><strong className="text-[#0B1D2D]">Passo 3 —</strong> copie o valor de <code>code=</code> do endereço dessa página e cole em <strong>Já tenho um código</strong>. A app troca-o por sessão e importa.</div>
                <div className="text-[11.5px] text-[#94A3B8]">O endereço de retorno vem <strong>pré-fixado</strong> pela TOConline (documentação, autenticação detalhada). Só é outro se pedir a alteração no passo 1.</div>
              </div>
              <label className="block"><span className="text-[11px] font-[700] uppercase tracking-[1px] text-[#64748B]">Endereço OAuth</span><input value={cfg.oauthUrl} onChange={e => setCfg({ ...cfg, oauthUrl: e.target.value })} placeholder="https://…" className={inputCls + ' mt-1'} /></label>
              <label className="block"><span className="text-[11px] font-[700] uppercase tracking-[1px] text-[#64748B]">Endereço da API</span><input value={cfg.apiUrl} onChange={e => setCfg({ ...cfg, apiUrl: e.target.value })} placeholder="https://…" className={inputCls + ' mt-1'} /></label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block"><span className="text-[11px] font-[700] uppercase tracking-[1px] text-[#64748B]">Client ID</span><input value={cfg.clientId} onChange={e => setCfg({ ...cfg, clientId: e.target.value })} className={inputCls + ' mt-1'} /></label>
                <label className="block"><span className="text-[11px] font-[700] uppercase tracking-[1px] text-[#64748B]">Segredo</span><input type="password" value={cfg.secret} onChange={e => setCfg({ ...cfg, secret: e.target.value })} className={inputCls + ' mt-1'} /></label>
              </div>
              <label className="block">
                <span className="text-[11px] font-[700] uppercase tracking-[1px] text-[#64748B]">Endereço de retorno registado</span>
                <input value={cfg.redirectUri || ''} onChange={e => setCfg({ ...cfg, redirectUri: e.target.value })} placeholder="https://oauth.pstmn.io/v1/callback" className={inputCls + ' mt-1'} />
                <span className="block mt-1 text-[11px] text-[#94A3B8]">Tem de ser exatamente o que está em TOConline → Dados API. Se ainda tiver o do Postman, cole-o aqui.</span>
              </label>

              <details open className="rounded-xl border border-[#E2E8F0] bg-white p-3">
                <summary className="cursor-pointer text-[12.5px] font-[700] text-[#334155]">Já tenho um código de autorização (sem mudar o redirect)</summary>
                <p className="mt-1.5 text-[11.5px] text-[#64748B]">Autorize no TOConline: o browser vai parar ao endereço registado (por exemplo a página do Postman). Copie o valor de <code>code=</code> no endereço e cole aqui.</p>
                <div className="mt-2 flex gap-2">
                  <input value={codigoManual} onChange={e => setCodigoManual(e.target.value)} placeholder="cole aqui o code=…" className={inputCls + ' flex-1'} />
                  <button
                    type="button"
                    disabled={!codigoManual.trim() || !validCfg}
                    onClick={handleCodigo}
                    className="shrink-0 px-4 py-2.5 rounded-xl bg-[var(--accent)] text-white text-[12.5px] font-[700] disabled:opacity-50"
                  >Usar código</button>
                </div>
              </details>

              <div className="flex flex-wrap gap-2 pt-1">
                {!connected ? (
                  <>
                    <button
                      onClick={async () => {
                        const c = { ...cfg, oauthUrl: cfg.oauthUrl.trim(), apiUrl: cfg.apiUrl.trim(), clientId: cfg.clientId.trim(), secret: cfg.secret.trim() };
                        if (!c.clientId || !c.secret || !c.oauthUrl || !c.apiUrl) { setError('Preencha OAuth, API, Client ID e Segredo.'); return; }
                        setError(null); setLoading(true);
                        try {
                          saveTocConfig(c);
                          await connectToc(c);
                          setConnected(true);
                          await handleFetch();
                        } catch (e) {
                          setError(erroComDica(e instanceof Error ? e.message : 'Falha ao ligar.'));
                        } finally { setLoading(false); }
                      }}
                      disabled={loading}
                      className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#0B1D2D] text-white text-[14px] font-[700] hover:bg-black disabled:opacity-60"
                    >
                      {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />} Ligar e importar
                    </button>
                    <button onClick={handleConnect} className="inline-flex items-center gap-2 px-4 py-3 rounded-xl border border-[#E2E8F0] text-[13px] font-[600] text-[#475569] hover:bg-zinc-50">
                      Entrar pelo site do TOConline
                    </button>
                  </>
                ) : (
                  <>
                    <button onClick={handleFetch} disabled={loading} className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[var(--accent)] text-white text-[14px] font-[700] hover:bg-[var(--accent-strong)] disabled:opacity-60">
                      {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />} {loading ? 'A buscar…' : 'Buscar clientes'}
                    </button>
                    <button onClick={handleDisconnect} className="inline-flex items-center gap-1.5 px-4 py-3 rounded-xl border border-[#E2E8F0] text-[13px] font-[600] text-[#64748B] hover:bg-zinc-50">
                      <Unlink className="w-3.5 h-3.5" /> Desligar
                    </button>
                  </>
                )}
              </div>
              {connected && <p className="text-[12px] text-emerald-700 font-[600]">✓ Conta ligada. Carregue em "Buscar clientes".</p>}
            </div>
          )}

          {step === 'fetching' && (
            <div className="py-12 text-center"><Loader2 className="w-8 h-8 animate-spin mx-auto text-[var(--accent)]" /><p className="mt-3 text-[14px] text-[#475569]">A buscar clientes no TOConline…</p></div>
          )}

          {step === 'preview' && done === null && (
            <div className="mt-4">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <p className="text-[13px] text-[#475569]"><strong className="text-[#0B1D2D]">{novos.length}</strong> novo{novos.length === 1 ? '' : 's'} · {jaExistem} já na lista</p>
                <p className="text-[12px] text-[#94A3B8]">{visiveis.length} a mostrar · <b className="text-[#0B1D2D]">{selecionados.length}</b> selecionado(s)</p>
              </div>

              <div className="mt-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2.5">
                <div className="flex flex-wrap gap-2">
                  <input value={fq} onChange={(e) => setFq(e.target.value)} placeholder="Procurar nome, NIF, email ou localidade…" className="flex-1 min-w-[220px] px-3 py-2 rounded-lg border border-[#E2E8F0] text-[13px] bg-white focus:outline-none focus:border-[var(--accent)]" />
                  <select value={floc} onChange={(e) => setFloc(e.target.value)} className="px-3 py-2 rounded-lg border border-[#E2E8F0] text-[13px] bg-white">
                    <option value="">Todas as localidades</option>
                    {localidades.map((l) => <option key={l} value={l}>{l}</option>)}
                  </select>
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 text-[12.5px] font-[600] text-[#334155]">
                    <input type="checkbox" checked={soNovos} onChange={(e) => setSoNovos(e.target.checked)} className="w-4 h-4 accent-[var(--accent)]" /> Só novos
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-[10.5px] font-[800] uppercase tracking-[1px] text-[#94A3B8]">Tipo</span>
                  {(['empresa', 'particular', 'outro', 'sem-nif'] as TipoCliente[]).filter((tp) => contaTipo(tp) > 0).map((tp) => {
                    const on = ftipos.includes(tp);
                    return (
                      <button key={tp} type="button" onClick={() => setFtipos((prev) => alterna(prev, tp))}
                        className={`px-2.5 py-1 rounded-full border text-[11.5px] font-[700] transition-colors ${on ? 'bg-[var(--accent)] text-white border-[var(--accent)]' : 'bg-white text-[#475569] border-[#E2E8F0] hover:border-[var(--accent)]/50'}`}>
                        {ROTULO_TIPO[tp]} <span className="font-[600] opacity-70">{contaTipo(tp)}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-[10.5px] font-[800] uppercase tracking-[1px] text-[#94A3B8]">NIF começa por</span>
                  {digitosPresentes.map((d) => {
                    const on = fdig.includes(d);
                    return (
                      <button key={d} type="button" onClick={() => setFdig((prev) => alterna(prev, d))}
                        className={`w-7 h-7 rounded-lg border text-[11.5px] font-[700] ${on ? 'bg-[#0B1D2D] text-white border-[#0B1D2D]' : 'bg-white text-[#475569] border-[#E2E8F0]'}`}>{d}</button>
                    );
                  })}
                  <button type="button" onClick={limparFiltros} className="ml-1 text-[11.5px] font-[700] text-[var(--accent)]">Limpar filtros</button>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button type="button" onClick={marcarVisiveis} className="px-3 py-1.5 rounded-lg bg-[#0B1D2D] text-white text-[11.5px] font-[700] hover:bg-black">
                    Selecionar visíveis ({visiveis.filter((v) => podeEscolher(v.c)).length})
                  </button>
                  <button type="button" onClick={limparSelecao} className="px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-[11.5px] font-[700] text-[#475569]">Limpar seleção</button>
                </div>
              </div>

              <div className="mt-3 max-h-[320px] overflow-y-auto border border-[#E2E8F0] rounded-xl divide-y divide-zinc-100 bg-white">
                {visiveis.length === 0 && <p className="px-4 py-8 text-center text-[12.5px] text-[#94A3B8]">Nada corresponde aos filtros.</p>}
                {visiveis.map(({ c: d, i }) => {
                  const existe = !!d.nif && existingNifs.has(d.nif);
                  const repetido = !!d.nif && duplicados.has(d.nif);
                  const bloqueado = !d.nif || existe || repetido;
                  return (
                    <label key={i} className={`flex items-center gap-3 px-3.5 py-2.5 text-[13px] ${bloqueado ? 'opacity-45' : 'hover:bg-zinc-50 cursor-pointer'}`}>
                      <input type="checkbox" checked={sel.has(i)} disabled={bloqueado} onChange={() => setSel((prev) => { const n = new Set(prev); if (n.has(i)) n.delete(i); else n.add(i); return n; })} className="w-4 h-4 accent-[var(--accent)]" />
                      <span className="flex-1 min-w-0">
                        <span className="font-[600] text-[#0B1D2D] truncate block">{d.nome || '—'}</span>
                        <span className="text-[#64748B] text-[12px]">
                          NIF {d.nif || '—'}
                          {d.localidade ? ` · ${d.localidade}` : ''}
                          {d.telefone ? ` · ${d.telefone}` : ''}
                          {d.email ? ` · ${d.email}` : ''}
                          {d.contacto ? ` · ${d.contacto}` : ''}
                        </span>
                      </span>
                      <span className="shrink-0 rounded-full border border-[#E2E8F0] bg-[#F1F5F9] px-2 py-0.5 text-[10.5px] font-[700] uppercase tracking-[0.4px] text-[#64748B]">{ROTULO_TIPO[classificarNif(d.nif)]}</span>
                      {bloqueado && <span className="shrink-0 text-[11px] text-[#94A3B8]">{!d.nif ? 'sem NIF' : repetido ? 'repetido' : 'já existe'}</span>}
                    </label>
                  );
                })}
              </div>

              {debug && (
                <details className="mt-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] font-mono text-amber-900">
                  <summary className="cursor-pointer text-[11.5px] font-[700]">Detalhes técnicos ({debug.total ?? 0} recebidos · {debug.pagesFetched ?? 0} páginas · {debug.semNif ?? 0} sem NIF)</summary>
                  <div className="mt-1">Com morada: {debug.comMorada ?? 0} · com localidade: {debug.comLocalidade ?? 0} · com email: {debug.comEmail ?? 0} · com telefone: {debug.comTelefone ?? 0} · com contacto: {debug.comContacto ?? 0} · isentos de IVA: {debug.isentosIva ?? 0} · com moradas extra: {debug.comMoradasExtra ?? 0} · com motivo de isenção: {debug.comMotivoIsencao ?? 0} · com prazo de pagamento: {debug.comPrazoPagamento ?? 0}</div>
                  {debug.firstRawAttributesKeys?.length ? <div className="mt-1">Campos: {debug.firstRawAttributesKeys.join(', ')}</div> : null}
                  {debug.firstRawSample && <pre className="mt-1 whitespace-pre-wrap break-all text-[10px] bg-white p-2 rounded border">{debug.firstRawSample}</pre>}
                </details>
              )}

              <div className="flex flex-wrap justify-end gap-2 mt-4">
                <button onClick={() => { setStep('config'); }} className="px-4 py-2.5 rounded-xl border border-[#E2E8F0] text-[13px] font-[600]">Voltar</button>
                <button onClick={handleImport} disabled={selecionados.length === 0} className="px-5 py-2.5 rounded-xl bg-[var(--accent)] text-white text-[13px] font-[700] hover:bg-[var(--accent-strong)] disabled:opacity-50">
                  Importar {selecionados.length} selecionado{selecionados.length === 1 ? '' : 's'}
                </button>
              </div>
            </div>
          )}

          {done !== null && (
            <div className="flex justify-end mt-4"><button onClick={onClose} className="px-5 py-2.5 rounded-xl bg-[#0B1D2D] text-white text-[13px] font-[700]">Fechar</button></div>
          )}
        </div>
      </div>
    </div>
  );
}

function CopyRow({ value }: { value: string }) {
  const [ok, setOk] = useState(false);
  return (
    <div className="flex items-center gap-2 bg-white border border-[#E2E8F0] rounded-lg px-2.5 py-2">
      <code className="flex-1 min-w-0 truncate text-[12px] font-mono text-[#0B1D2D]">{value}</code>
      <button
        type="button"
        onClick={async () => { try { await navigator.clipboard.writeText(value); setOk(true); setTimeout(() => setOk(false), 1500); } catch {} }}
        className="shrink-0 p-1.5 rounded-md hover:bg-zinc-100 text-[#64748B]"
        aria-label="Copiar endereço"
      >
        {ok ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
      </button>
    </div>
  );
}
