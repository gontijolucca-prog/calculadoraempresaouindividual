import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowLeft, CheckCircle, Download, FileSpreadsheet, KeyRound, Link2, Loader2,
  Search, Unlink, Upload, X,
} from 'lucide-react';
import {
  getTocConfig, saveTocConfig, clearTocConfig, isTocConnected,
  buildTocAuthUrl, setTocPending, getTocDraft, clearTocDraft, exchangeTocCode, connectToc,
  fetchTocCustomers, getValidTocToken, getLastTocDebug, getTocError, clearTocError,
  type TocConfig, type TocCustomerDraft,
} from '../lib/toconline';
import {
  classificarNif, filtrarClientes, localidadesDe, primeiroDigito, ROTULO_TIPO, type TipoCliente,
} from '../lib/tocFiltros';
import {
  analisarFicheiroClientes, CAMPOS_IMPORTACAO, estadoClientesImportacao, mapearClientes,
  rotuloSoftware, type AnaliseFicheiroClientes, type CampoImportacao, type EstadoClienteImportacao,
  type MapeamentoColunas, type SoftwareOrigem,
} from '../lib/importacaoClientes';
import {
  clearFornecedorConfig, getFornecedorConfig, saveFornecedorConfig,
  empresasMoloniOn, clientesMoloniOn,
  grantMoloniClassico, refreshMoloniClassico, empresasMoloniClassico, clientesMoloniClassico,
  clientesInvoiceXpress, clientesVendus, mensagemErroImportacao,
  type EmpresaApi, type MoloniClassicoConfig, type MoloniOnConfig, type TokensMoloni,
} from '../lib/importacaoFornecedores';

interface Props {
  onClose: () => void;
  /** Cria os clientes na carteira e devolve quantos criou. */
  onImport: (drafts: TocCustomerDraft[]) => number;
  existingNifs: Set<string>;
  existingNames?: Set<string>;
  /** Abre diretamente num software (ex.: regresso do OAuth do TOConline). */
  initialFonte?: FonteId;
}

export type FonteId =
  | 'toconline' | 'moloni_on' | 'moloni_classico' | 'invoicexpress' | 'vendus'
  | 'primavera' | 'sage' | 'phc' | 'outro';

type Modo = 'api' | 'ficheiro';

interface FonteInfo {
  id: FonteId;
  nome: string;
  descricao: string;
  api: boolean;
  ficheiro: boolean;
}

const FONTES: FonteInfo[] = [
  { id: 'toconline', nome: 'TOConline', descricao: 'Ligação direta pela API oficial (Dados API) ou ficheiro CSV/Excel.', api: true, ficheiro: true },
  { id: 'moloni_on', nome: 'Moloni ON', descricao: 'API Key da conta Moloni ON (plano com módulo de API).', api: true, ficheiro: true },
  { id: 'moloni_classico', nome: 'Moloni (clássico)', descricao: 'Developer ID + Chave Secreta e utilizador Moloni.', api: true, ficheiro: true },
  { id: 'invoicexpress', nome: 'InvoiceXpress', descricao: 'Nome da conta + chave de API (Conta → API).', api: true, ficheiro: true },
  { id: 'vendus', nome: 'Vendus', descricao: 'API Key de Definições → Acessos → API.', api: true, ficheiro: true },
  { id: 'primavera', nome: 'Primavera', descricao: 'ERP V10/Professional: exportar lista de clientes para Excel/CSV.', api: false, ficheiro: true },
  { id: 'sage', nome: 'Sage', descricao: 'Sage 50c: exportar a listagem de clientes para Excel/CSV.', api: false, ficheiro: true },
  { id: 'phc', nome: 'PHC', descricao: 'PHC CS ou PHC GO: exportar lista de clientes para Excel/CSV.', api: false, ficheiro: true },
  { id: 'outro', nome: 'Outro / CSV genérico', descricao: 'Qualquer CSV, TSV ou Excel (.xlsx) com cabeçalho.', api: false, ficheiro: true },
];

function infoFonte(id: FonteId): FonteInfo {
  return FONTES.find((f) => f.id === id) || FONTES[FONTES.length - 1];
}

function softwareParaFicheiro(fonte: FonteId): SoftwareOrigem {
  if (fonte === 'moloni_on' || fonte === 'moloni_classico') return 'moloni';
  return fonte as SoftwareOrigem;
}

function origemLegivel(fonte: FonteId, modo: Modo): string {
  if (modo === 'ficheiro') return `Ficheiro ${rotuloSoftware(softwareParaFicheiro(fonte))}`;
  if (fonte === 'toconline') return 'API TOConline';
  if (fonte === 'moloni_on') return 'API Moloni ON';
  if (fonte === 'moloni_classico') return 'API Moloni clássico';
  if (fonte === 'invoicexpress') return 'API InvoiceXpress';
  if (fonte === 'vendus') return 'API Vendus';
  return 'API';
}

const inputCls = 'w-full px-3 py-2.5 rounded-xl border border-[#E2E8F0] bg-[#F5F7FA] text-[13px] focus:bg-white focus:border-[var(--accent)] outline-none';
const inputMonoCls = inputCls + ' font-mono';

function Alerta({ tipo = 'erro', children }: { tipo?: 'erro' | 'aviso' | 'ok'; children: React.ReactNode }) {
  if (tipo === 'ok') {
    return (
      <div role="status" className="mt-3 flex gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 px-3 py-2.5 rounded-xl text-[13px]">
        <CheckCircle className="w-4 h-4 mt-0.5 shrink-0" /><span>{children}</span>
      </div>
    );
  }
  if (tipo === 'aviso') {
    return (
      <div role="status" className="mt-3 flex gap-2 bg-amber-50 border border-amber-200 text-amber-900 px-3 py-2.5 rounded-xl text-[13px]">
        <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /><span>{children}</span>
      </div>
    );
  }
  return (
    <div role="alert" className="mt-3 flex gap-2 bg-red-50 border border-red-200 text-red-700 px-3 py-2.5 rounded-xl text-[13px]">
      <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /><span>{children}</span>
    </div>
  );
}

// ── Lista de pré-visualização e seleção (partilhada por API e ficheiro) ────

interface PreviewProps {
  clientes: TocCustomerDraft[];
  existingNifs: Set<string>;
  existingNames: Set<string>;
  onImport: (drafts: TocCustomerDraft[]) => void;
  nota?: string;
}

function PreviewClientes({ clientes, existingNifs, existingNames, onImport, nota }: PreviewProps) {
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [fq, setFq] = useState('');
  const [ftipos, setFtipos] = useState<TipoCliente[]>([]);
  const [fdig, setFdig] = useState<string[]>([]);
  const [floc, setFloc] = useState('');
  const [soNovos, setSoNovos] = useState(true);

  const estados = useMemo(
    () => estadoClientesImportacao(clientes, existingNifs, existingNames),
    [clientes, existingNifs, existingNames],
  );
  const novos = estados.filter((e) => e.estado === 'novo').length;
  const jaExistem = estados.filter((e) => e.estado === 'existe').length;
  const repetidos = estados.filter((e) => e.estado === 'repetido').length;
  const semNome = estados.filter((e) => e.estado === 'sem-nome').length;
  const assinaturaNovos = estados.map((e) => (e.estado === 'novo' ? `${e.indice}:${e.chave}` : '')).join('|');

  useEffect(() => {
    setSel(new Set(estados.filter((e) => e.estado === 'novo').map((e) => e.indice)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assinaturaNovos]);

  const localidades = useMemo(() => localidadesDe(clientes), [clientes]);
  const visiveis = useMemo(
    () => filtrarClientes(clientes, { q: fq, tipos: ftipos, digitos: fdig, localidade: floc, soNovos }, existingNifs, existingNames)
      .map((c) => ({ c, i: clientes.indexOf(c) }))
      .filter((x) => x.i >= 0),
    [clientes, fq, ftipos, fdig, floc, soNovos, existingNifs, existingNames],
  );
  const podeEscolher = (i: number) => estados[i]?.estado === 'novo';
  const selecionados = [...sel].filter((i) => podeEscolher(i));
  const marcarVisiveis = () => setSel((prev) => {
    const n = new Set(prev);
    visiveis.forEach(({ i }) => { if (podeEscolher(i)) n.add(i); });
    return n;
  });
  const limparSelecao = () => setSel(new Set());
  const limparFiltros = () => { setFq(''); setFtipos([]); setFdig([]); setFloc(''); setSoNovos(true); };
  const alterna = <T,>(lista: T[], v: T): T[] => (lista.includes(v) ? lista.filter((x) => x !== v) : [...lista, v]);
  const contaTipo = (tp: TipoCliente) => clientes.filter((c) => classificarNif(c.nif) === tp).length;
  const digitosPresentes = Array.from(new Set(clientes.map((c) => primeiroDigito(c.nif)).filter((d) => d && d !== '0'))).sort();

  const handleImport = () => {
    const chosen = [...sel]
      .filter((i) => estados[i]?.estado === 'novo')
      .map((i) => clientes[i])
      .filter(Boolean);
    if (!chosen.length) return;
    onImport(chosen);
  };

  return (
    <div className="mt-3">
      {nota && <Alerta tipo="aviso">{nota}</Alerta>}
      <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <p className="text-[13px] text-[#475569]">
          <strong className="text-[#0B1D2D]">{novos}</strong> novo{novos === 1 ? '' : 's'} · {jaExistem} já na carteira
          {repetidos > 0 && <> · {repetidos} repetido{repetidos === 1 ? '' : 's'}</>}
          {semNome > 0 && <> · {semNome} sem nome</>}
        </p>
        <p className="text-[12px] text-[#94A3B8]">{visiveis.length} a mostrar · <b className="text-[#0B1D2D]">{selecionados.length}</b> selecionado(s)</p>
      </div>

      <div className="mt-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2.5">
        <div className="flex flex-wrap gap-2">
          <input value={fq} onChange={(e) => setFq(e.target.value)} placeholder="Procurar nome, NIF, email ou localidade…" className="flex-1 min-w-[220px] px-3 py-2 rounded-lg border border-[#E2E8F0] text-[13px] bg-white focus:outline-none focus:border-[var(--accent)]" />
          <select value={floc} onChange={(e) => setFloc(e.target.value)} aria-label="Filtrar por localidade" className="px-3 py-2 rounded-lg border border-[#E2E8F0] text-[13px] bg-white">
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

        {digitosPresentes.length > 0 && (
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
        )}

        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <button type="button" onClick={marcarVisiveis} className="px-3 py-1.5 rounded-lg bg-[#0B1D2D] text-white text-[11.5px] font-[700] hover:bg-black">
            Selecionar visíveis ({visiveis.filter((v) => podeEscolher(v.i)).length})
          </button>
          <button type="button" onClick={limparSelecao} className="px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-[11.5px] font-[700] text-[#475569]">Limpar seleção</button>
        </div>
      </div>

      <div className="mt-3 max-h-[320px] overflow-y-auto border border-[#E2E8F0] rounded-xl divide-y divide-zinc-100 bg-white">
        {visiveis.length === 0 && <p className="px-4 py-8 text-center text-[12.5px] text-[#94A3B8]">Nada corresponde aos filtros.</p>}
        {visiveis.map(({ c: d, i }) => {
          const estado = estados[i]?.estado ?? 'sem-nome';
          const bloqueado = estado !== 'novo';
          const etiqueta = estado === 'existe' ? 'já existe' : estado === 'repetido' ? 'repetido' : estado === 'sem-nome' ? 'sem nome' : '';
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
              {bloqueado && etiqueta && <span className="shrink-0 text-[11px] text-[#94A3B8]">{etiqueta}</span>}
            </label>
          );
        })}
      </div>

      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button type="button" onClick={handleImport} disabled={selecionados.length === 0}
          className="px-5 py-2.5 rounded-xl bg-[var(--accent)] text-white text-[13px] font-[700] hover:bg-[var(--accent-strong)] disabled:opacity-50">
          Importar {selecionados.length} selecionado{selecionados.length === 1 ? '' : 's'}
        </button>
      </div>
    </div>
  );
}

// ── Painel TOConline (API) ────────────────────────────────────────────────

function TocApiPanel({ onFetched, restaurarRascunho }: {
  onFetched: (clientes: TocCustomerDraft[], origem: string, aviso?: string) => void;
  restaurarRascunho: boolean;
}) {
  const [cfg, setCfg] = useState<TocConfig>(() => getTocConfig() ?? {
    oauthUrl: '', apiUrl: '', clientId: '', secret: '', redirectUri: 'https://oauth.pstmn.io/v1/callback',
  });
  const [connected, setConnected] = useState(() => isTocConnected());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(() => {
    const j = getTocError();
    if (j) {
      const msg = j.error ? `${j.error}${j.detail ? ' — ' + String(j.detail).slice(0, 180) : ''}` : String(j);
      return `Último erro TOConline: ${msg}. Confirme os dados API em TOConline → Empresa › Configurações › Dados API e repita.`;
    }
    return null;
  });
  const [codigoManual, setCodigoManual] = useState('');

  useEffect(() => {
    if (!restaurarRascunho) return;
    const draft = getTocDraft();
    if (draft.length) onFetched(draft, 'API TOConline');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const erroComDica = (msg: string): string => {
    if (/unauthorized_client|redirect_uri_nao_registado|unauthorized/i.test(msg)) {
      return `O TOConline recusou a autorização. Confirme se copiou exatamente o OAuth URL, o Client ID e o Segredo do email "Dados API" e tente novamente. Se o problema continuar, use o método alternativo com o código de autorização. (${msg})`;
    }
    if (/sem_code|invalid_request/i.test(msg)) {
      return `O TOConline não devolveu o código de autorização. Confirme o OAuth URL, o Client ID e o redirect registado em "Dados API" ou use o método alternativo com o código. (${msg})`;
    }
    if (/invalid_grant|codigo_expirado/i.test(msg)) {
      return 'O código de autorização expirou (vale poucos minutos). Repita o processo ou use "Ligar e importar".';
    }
    if (/nao_autorizado|401/.test(msg)) {
      return 'A sessão com o TOConline expirou. Carregue em "Buscar clientes" outra vez para renovar.';
    }
    return msg;
  };

  const validCfg = cfg.oauthUrl.trim() && cfg.apiUrl.trim() && cfg.clientId.trim() && cfg.secret.trim();

  const configLimpa = (): TocConfig => {
    const redirectUri = (cfg.redirectUri || '').trim();
    return {
      oauthUrl: cfg.oauthUrl.trim(),
      apiUrl: cfg.apiUrl.trim(),
      clientId: cfg.clientId.trim(),
      secret: cfg.secret.trim(),
      ...(redirectUri ? { redirectUri } : {}),
    };
  };

  const handleConnect = () => {
    setError(null);
    const missing: string[] = [];
    if (!cfg.oauthUrl.trim()) missing.push('OAuth URL');
    if (!cfg.apiUrl.trim()) missing.push('API URL');
    if (!cfg.clientId.trim()) missing.push('Client ID');
    if (!cfg.secret.trim()) missing.push('Segredo');
    if (missing.length) { setError('Falta preencher: ' + missing.join(', ') + '.'); return; }
    try {
      saveTocConfig(configLimpa());
      const state = setTocPending(true);
      const url = buildTocAuthUrl(getTocConfig()!, state);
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

  const handleFetch = async () => {
    setError(null);
    const c = getTocConfig();
    if (!c) { setError('Configure primeiro os dados API do TOConline.'); return; }
    setLoading(true);
    try {
      await getValidTocToken(c);
      const items = await fetchTocCustomers(c);
      const d = getLastTocDebug();
      setConnected(isTocConnected());
      if (!items.length) {
        const modo = d?.modoFallback === 0 ? 'com recursos relacionados' : d?.modoFallback === 1 ? 'sem recursos relacionados' : 'simples';
        setError(d ? `TOConline devolveu 0 clientes (${d.pagesFetched ?? 0} página(s), modo ${modo}, ${d.semNif ?? 0} sem NIF). Verifique se a empresa tem clientes e se o token tem o scope commercial.` : 'TOConline devolveu 0 clientes.');
        return;
      }
      const aviso = d?.modoFallback > 0
        ? 'O TOConline respondeu num formato mais simples (sem morada/email relacionados). Os clientes básicos foram carregados; pode completar os dados na ficha ou importar um ficheiro exportado do TOConline.'
        : undefined;
      onFetched(items, 'API TOConline', aviso);
    } catch (e) {
      setError(erroComDica(e instanceof Error ? e.message : 'Falha ao buscar clientes.'));
    } finally {
      setLoading(false);
    }
  };

  const handleCodigo = async () => {
    const c = configLimpa();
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

  const handleDisconnect = () => {
    clearTocConfig();
    clearTocDraft();
    clearTocError();
    setError(null);
    setConnected(false);
  };

  return (
    <div className="mt-4 space-y-3">
      {error && <Alerta>{error}</Alerta>}
      <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded-xl p-3.5 text-[12.5px] text-[#475569] leading-relaxed space-y-2">
        <div><strong className="text-[#0B1D2D]">Passo 1 —</strong> no TOConline, entre na empresa com conta de Empresário → <strong>Empresa › Configurações › Dados API</strong>, indique o nome e email do integrador e abra o link de 72h que recebe (traz o Client ID, o Segredo e os dois endereços).</div>
        <div><strong className="text-[#0B1D2D]">Passo 2 —</strong> cole aqui os quatro valores desse link: <strong>OAuth URL</strong>, <strong>API URL</strong>, <strong>Client ID</strong> e <strong>Segredo</strong>.</div>
        <div><strong className="text-[#0B1D2D]">Passo 3 —</strong> carregue em <strong>Ligar e importar</strong>. O Estudo 360 liga-se diretamente ao TOConline e traz os clientes da empresa, sem precisar de copiar códigos.</div>
        <div className="text-[11.5px] text-[#94A3B8]">Cada empresa TOConline tem os seus próprios endereços e credenciais. As credenciais ficam guardadas só neste computador, ligadas a este gabinete. Se preferir, use o separador <strong>Ficheiro CSV/Excel</strong> (Listagem de clientes → Excel).</div>
      </div>
      <label className="block"><span className="text-[11px] font-[700] uppercase tracking-[1px] text-[#64748B]">OAuth URL</span><input value={cfg.oauthUrl} onChange={e => setCfg({ ...cfg, oauthUrl: e.target.value })} placeholder="https://app….toconline.pt/oauth (do email Dados API)" className={inputMonoCls + ' mt-1'} /></label>
      <label className="block"><span className="text-[11px] font-[700] uppercase tracking-[1px] text-[#64748B]">API URL</span><input value={cfg.apiUrl} onChange={e => setCfg({ ...cfg, apiUrl: e.target.value })} placeholder="https://api….toconline.pt ou apiv1.toconline.com" className={inputMonoCls + ' mt-1'} /></label>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="block"><span className="text-[11px] font-[700] uppercase tracking-[1px] text-[#64748B]">Client ID</span><input value={cfg.clientId} onChange={e => setCfg({ ...cfg, clientId: e.target.value })} className={inputMonoCls + ' mt-1'} /></label>
        <label className="block"><span className="text-[11px] font-[700] uppercase tracking-[1px] text-[#64748B]">Segredo</span><input type="password" value={cfg.secret} onChange={e => setCfg({ ...cfg, secret: e.target.value })} className={inputMonoCls + ' mt-1'} /></label>
      </div>

      <details className="rounded-xl border border-[#E2E8F0] bg-white p-3">
        <summary className="cursor-pointer text-[12.5px] font-[700] text-[#334155]">Método alternativo (já tenho um código ou quero entrar pelo site)</summary>
        <p className="mt-1.5 text-[11.5px] text-[#64748B]">Se o botão principal não conseguir obter o código, autorize no site do TOConline. O browser vai parar ao endereço de retorno registado (por exemplo a página do Postman); copie o valor de <code>code=</code> no endereço e cole aqui.</p>
        <label className="mt-2 block">
          <span className="text-[10.5px] font-[700] uppercase tracking-[1px] text-[#64748B]">Endereço de retorno registado</span>
          <input value={cfg.redirectUri || ''} onChange={e => setCfg({ ...cfg, redirectUri: e.target.value })} placeholder="https://oauth.pstmn.io/v1/callback" className={inputMonoCls + ' mt-1'} />
        </label>
        <div className="mt-2 flex gap-2">
          <input value={codigoManual} onChange={e => setCodigoManual(e.target.value)} placeholder="cole aqui o code=…" className={inputMonoCls + ' flex-1'} />
          <button type="button" disabled={!codigoManual.trim() || !validCfg || loading} onClick={handleCodigo}
            className="shrink-0 px-4 py-2.5 rounded-xl bg-[var(--accent)] text-white text-[12.5px] font-[700] disabled:opacity-50">Usar código</button>
        </div>
        <button onClick={handleConnect} className="mt-2 inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#E2E8F0] text-[12.5px] font-[600] text-[#475569] hover:bg-zinc-50">
          Abrir autorização no site do TOConline
        </button>
      </details>

      <div className="flex flex-wrap gap-2 pt-1">
        {!connected ? (
          <button
            onClick={async () => {
              const c = configLimpa();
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
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />} {loading ? 'A ligar ao TOConline…' : 'Ligar e importar'}
          </button>
        ) : (
          <>
            <button onClick={handleFetch} disabled={loading} className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[var(--accent)] text-white text-[14px] font-[700] hover:bg-[var(--accent-strong)] disabled:opacity-60">
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />} {loading ? 'A buscar…' : 'Buscar clientes'}
            </button>
            <button onClick={handleDisconnect} className="inline-flex items-center gap-1.5 px-4 py-3 rounded-xl border border-[#E2E8F0] text-[13px] font-[600] text-[#64748B] hover:bg-zinc-50">
              <Unlink className="w-3.5 h-3.5" /> Esquecer credenciais
            </button>
          </>
        )}
      </div>
      {connected && <p className="text-[12px] text-emerald-700 font-[600]">✓ Conta ligada. Pode voltar a carregar em "Buscar clientes" para atualizar a lista.</p>}
    </div>
  );
}

// ── Painel Moloni ON (API) ────────────────────────────────────────────────

function MoloniOnPanel({ onFetched }: {
  onFetched: (clientes: TocCustomerDraft[], origem: string, aviso?: string) => void;
}) {
  const guardado = getFornecedorConfig('moloni_on');
  const [apiKey, setApiKey] = useState(guardado?.apiKey || '');
  const [empresas, setEmpresas] = useState<EmpresaApi[]>([]);
  const [companyId, setCompanyId] = useState(guardado?.companyId ? String(guardado.companyId) : '');
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const importarDe = async (key: string, empresa: EmpresaApi) => {
    const r = await clientesMoloniOn(key, empresa.id);
    saveFornecedorConfig('moloni_on', { apiKey: key, companyId: empresa.id, companyName: empresa.nome });
    setCompanyId(String(empresa.id));
    onFetched(r.data, 'API Moloni ON', r.aviso);
  };

  const handleLigar = async () => {
    const key = apiKey.trim();
    if (!key) { setErro('Cole a API Key do Moloni ON.'); return; }
    setErro(null);
    setLoading(true);
    try {
      const emps = await empresasMoloniOn(key);
      setEmpresas(emps);
      saveFornecedorConfig('moloni_on', { apiKey: key, companyId: emps.length === 1 ? emps[0].id : guardado?.companyId, companyName: emps.length === 1 ? emps[0].nome : guardado?.companyName });
      const escolhida = emps.length === 1 ? emps[0] : emps.find((e) => String(e.id) === companyId);
      if (escolhida) await importarDe(key, escolhida);
    } catch (e) {
      setErro(mensagemErroImportacao(e));
    } finally {
      setLoading(false);
    }
  };

  const handleBuscar = async () => {
    const key = apiKey.trim();
    const empresa = empresas.find((e) => String(e.id) === companyId);
    if (!key) { setErro('Cole a API Key do Moloni ON.'); return; }
    if (!empresa) { setErro('Escolha uma empresa da lista.'); return; }
    setErro(null);
    setLoading(true);
    try {
      await importarDe(key, empresa);
    } catch (e) {
      setErro(mensagemErroImportacao(e));
    } finally {
      setLoading(false);
    }
  };

  const esquecer = () => {
    clearFornecedorConfig('moloni_on');
    setApiKey('');
    setEmpresas([]);
    setCompanyId('');
    setErro(null);
  };

  return (
    <div className="mt-4 space-y-3">
      {erro && <Alerta>{erro}</Alerta>}
      <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded-xl p-3.5 text-[12.5px] text-[#475569] leading-relaxed space-y-2">
        <div><strong className="text-[#0B1D2D]">Passo 1 —</strong> no Moloni ON, confirme que a empresa tem o <strong>módulo de API ativo</strong> (a API está incluída no plano Max; se não aparecer, fale com o apoio Moloni).</div>
        <div><strong className="text-[#0B1D2D]">Passo 2 —</strong> entre em <strong>Conta → API</strong>, abra o separador <strong>API Keys</strong> e carregue em <strong>Criar</strong>. Dê um nome (ex.: Estudo 360) e guarde.</div>
        <div><strong className="text-[#0B1D2D]">Passo 3 —</strong> copie a chave que aparece uma única vez (começa por <code>apik:</code>) e cole no campo abaixo.</div>
        <div><strong className="text-[#0B1D2D]">Passo 4 —</strong> carregue em <strong>Ligar e importar</strong>. Se tiver várias empresas, escolha a empresa e volte a carregar em <strong>Buscar clientes</strong>.</div>
        <div className="text-[11.5px] text-[#94A3B8]">Documentação oficial: docs.molonion.pt/guides/gettingStarted/apiKeys. A chave fica guardada só neste computador, ligada a este gabinete.</div>
      </div>

      <label className="block">
        <span className="text-[11px] font-[700] uppercase tracking-[1px] text-[#64748B]">API Key do Moloni ON</span>
        <input type="password" value={apiKey} onChange={(e) => { setApiKey(e.target.value); setEmpresas([]); }}
          placeholder="apik:… (copiada em Conta → API → API Keys)" className={inputMonoCls + ' mt-1'} autoComplete="off" />
      </label>

      {empresas.length > 1 && (
        <label className="block">
          <span className="text-[11px] font-[700] uppercase tracking-[1px] text-[#64748B]">Empresa Moloni ON</span>
          <select value={companyId} onChange={(e) => setCompanyId(e.target.value)} className={inputCls + ' mt-1'}>
            <option value="">— escolha a empresa —</option>
            {empresas.map((e) => <option key={e.id} value={String(e.id)}>{e.nome} (#{e.id})</option>)}
          </select>
        </label>
      )}

      <div className="flex flex-wrap gap-2 pt-1">
        {empresas.length === 0 ? (
          <button onClick={handleLigar} disabled={loading}
            className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#0B1D2D] text-white text-[14px] font-[700] hover:bg-black disabled:opacity-60">
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />} {loading ? 'A ligar ao Moloni ON…' : 'Ligar e importar'}
          </button>
        ) : (
          <>
            <button onClick={handleBuscar} disabled={loading}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[var(--accent)] text-white text-[14px] font-[700] hover:bg-[var(--accent-strong)] disabled:opacity-60">
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />} {loading ? 'A buscar…' : 'Buscar clientes'}
            </button>
            <button onClick={esquecer} className="inline-flex items-center gap-1.5 px-4 py-3 rounded-xl border border-[#E2E8F0] text-[13px] font-[600] text-[#64748B] hover:bg-zinc-50">
              <Unlink className="w-3.5 h-3.5" /> Esquecer credenciais
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// ── Painel Moloni clássico (API) ──────────────────────────────────────────

function MoloniClassicoPanel({ onFetched, restaurarInicial }: {
  onFetched: (clientes: TocCustomerDraft[], origem: string, aviso?: string) => void;
  restaurarInicial: boolean;
}) {
  const guardado = getFornecedorConfig('moloni_classico');
  const [cfg, setCfg] = useState<MoloniClassicoConfig>(() => guardado ?? { clientId: '', clientSecret: '', username: '' });
  const cfgRef = useRef(cfg);
  const [senha, setSenha] = useState('');
  const [empresas, setEmpresas] = useState<EmpresaApi[]>([]);
  const [companyId, setCompanyId] = useState(guardado?.companyId ? String(guardado.companyId) : '');
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [conectado, setConectado] = useState(false);
  const montou = useRef(false);

  const guardarCfg = (novo: MoloniClassicoConfig) => {
    cfgRef.current = novo;
    setCfg(novo);
    saveFornecedorConfig('moloni_classico', novo);
  };

  const obterToken = async (c: MoloniClassicoConfig, forcarRefresh = false): Promise<string> => {
    const t = c.tokens;
    if (!forcarRefresh && t?.accessToken && t.expiresAt - Date.now() > 60_000) return t.accessToken;
    if (!t?.refreshToken) {
      throw Object.assign(new Error('nao_autorizado'), { codigo: 'nao_autorizado' });
    }
    const novos: TokensMoloni = await refreshMoloniClassico({
      clientId: c.clientId, clientSecret: c.clientSecret, refreshToken: t.refreshToken,
    });
    const atualizado: MoloniClassicoConfig = { ...c, tokens: novos };
    guardarCfg(atualizado);
    return novos.accessToken;
  };

  const importarDe = async (empresa: EmpresaApi) => {
    const atual = cfgRef.current;
    let token = await obterToken(atual);
    let r;
    try {
      r = await clientesMoloniClassico(token, empresa.id);
    } catch (e: any) {
      if (e?.codigo !== 'nao_autorizado') throw e;
      token = await obterToken(cfgRef.current, true);
      r = await clientesMoloniClassico(token, empresa.id);
    }
    guardarCfg({ ...cfgRef.current, companyId: empresa.id, companyName: empresa.nome });
    setCompanyId(String(empresa.id));
    setConectado(true);
    onFetched(r.data, 'API Moloni clássico', r.aviso);
  };

  const carregarEmpresas = async (c: MoloniClassicoConfig, tentarImportar: boolean) => {
    setLoading(true);
    setErro(null);
    try {
      let token = await obterToken(c);
      let emps: EmpresaApi[];
      try {
        emps = await empresasMoloniClassico(token);
      } catch (e: any) {
        if (e?.codigo !== 'nao_autorizado') throw e;
        token = await obterToken(cfgRef.current, true);
        emps = await empresasMoloniClassico(token);
      }
      setEmpresas(emps);
      setConectado(true);
      if (!tentarImportar) return;
      const escolhida = emps.length === 1 ? emps[0] : emps.find((e) => String(e.id) === companyId);
      if (escolhida) await importarDe(escolhida);
    } catch (e) {
      setConectado(false);
      setErro(mensagemErroImportacao(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (montou.current) return;
    montou.current = true;
    if (restaurarInicial && (guardado?.tokens?.accessToken || guardado?.tokens?.refreshToken)) {
      void carregarEmpresas(guardado, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleLigar = async () => {
    const clientId = cfg.clientId.trim();
    const clientSecret = cfg.clientSecret.trim();
    const username = cfg.username.trim();
    if (!clientId || !clientSecret || !username || !senha) {
      setErro('Preencha Developer ID, Chave Secreta, Utilizador e Palavra-passe.');
      return;
    }
    setErro(null);
    setLoading(true);
    try {
      const tokens = await grantMoloniClassico({ clientId, clientSecret, username, password: senha });
      const base: MoloniClassicoConfig = { clientId, clientSecret, username, tokens };
      guardarCfg(base);
      setSenha('');
      await carregarEmpresas(base, true);
    } catch (e) {
      setErro(mensagemErroImportacao(e));
    } finally {
      setLoading(false);
    }
  };

  const handleBuscar = async () => {
    const empresa = empresas.find((e) => String(e.id) === companyId);
    if (!empresa) { setErro('Escolha uma empresa da lista.'); return; }
    setErro(null);
    setLoading(true);
    try {
      await importarDe(empresa);
    } catch (e) {
      const codigo = (e as { codigo?: string } | undefined)?.codigo;
      if (codigo === 'nao_autorizado' || codigo === 'credenciais_invalidas') setConectado(false);
      setErro(mensagemErroImportacao(e));
    } finally {
      setLoading(false);
    }
  };

  const esquecer = () => {
    clearFornecedorConfig('moloni_classico');
    cfgRef.current = { clientId: '', clientSecret: '', username: '' };
    setCfg({ clientId: '', clientSecret: '', username: '' });
    setSenha('');
    setEmpresas([]);
    setCompanyId('');
    setConectado(false);
    setErro(null);
  };

  return (
    <div className="mt-4 space-y-3">
      {erro && <Alerta>{erro}</Alerta>}
      <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded-xl p-3.5 text-[12.5px] text-[#475569] leading-relaxed space-y-2">
        <div><strong className="text-[#0B1D2D]">Passo 1 —</strong> no Moloni (Área de Cliente), abra <strong>Configurações → Developers » Configuração de conta e API</strong> e ative a opção <strong>Ativar API</strong>.</div>
        <div><strong className="text-[#0B1D2D]">Passo 2 —</strong> defina o <strong>Developer ID</strong> e uma <strong>URI de Resposta</strong> (ex.: <code>https://oauth.pstmn.io/v1/callback</code>; neste método não é usada para redirecionar) e clique <strong>Atualizar</strong>. É gerada a <strong>Chave Secreta</strong> (Client Secret).</div>
        <div><strong className="text-[#0B1D2D]">Passo 3 —</strong> copie o Developer ID e a Chave Secreta. Em <strong>Utilizador</strong> e <strong>Palavra-passe</strong> use o login normal do Moloni. A palavra-passe só serve para obter o token e <strong>não é guardada</strong>.</div>
        <div><strong className="text-[#0B1D2D]">Passo 4 —</strong> carregue em <strong>Ligar e importar</strong>; se a conta tiver várias empresas, escolha a empresa e carregue em <strong>Buscar clientes</strong>.</div>
        <div className="text-[11.5px] text-[#94A3B8]">Usa OAuth 2.0 nativo da API v1 do Moloni; o token de acesso dura 1 hora e é renovado automaticamente. Documentação: moloni.pt/dev/autenticacao. As credenciais ficam só neste computador, ligadas a este gabinete.</div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="block"><span className="text-[11px] font-[700] uppercase tracking-[1px] text-[#64748B]">Developer ID</span><input value={cfg.clientId} onChange={(e) => setCfg({ ...cfg, clientId: e.target.value })} className={inputMonoCls + ' mt-1'} autoComplete="off" /></label>
        <label className="block"><span className="text-[11px] font-[700] uppercase tracking-[1px] text-[#64748B]">Chave Secreta (Client Secret)</span><input type="password" value={cfg.clientSecret} onChange={(e) => setCfg({ ...cfg, clientSecret: e.target.value })} className={inputMonoCls + ' mt-1'} autoComplete="off" /></label>
        <label className="block"><span className="text-[11px] font-[700] uppercase tracking-[1px] text-[#64748B]">Utilizador Moloni</span><input value={cfg.username} onChange={(e) => setCfg({ ...cfg, username: e.target.value })} placeholder="email ou nome de utilizador" className={inputCls + ' mt-1'} autoComplete="off" /></label>
        <label className="block"><span className="text-[11px] font-[700] uppercase tracking-[1px] text-[#64748B]">Palavra-passe Moloni</span><input type="password" value={senha} onChange={(e) => setSenha(e.target.value)} placeholder="só usada para ligar; não é guardada" className={inputCls + ' mt-1'} autoComplete="off" /></label>
      </div>

      {empresas.length > 1 && (
        <label className="block">
          <span className="text-[11px] font-[700] uppercase tracking-[1px] text-[#64748B]">Empresa Moloni</span>
          <select value={companyId} onChange={(e) => setCompanyId(e.target.value)} className={inputCls + ' mt-1'}>
            <option value="">— escolha a empresa —</option>
            {empresas.map((e) => <option key={e.id} value={String(e.id)}>{e.nome} (#{e.id})</option>)}
          </select>
        </label>
      )}

      <div className="flex flex-wrap gap-2 pt-1">
        <button onClick={conectado ? handleBuscar : handleLigar} disabled={loading}
          className={`inline-flex items-center gap-2 px-5 py-3 rounded-xl text-white text-[14px] font-[700] disabled:opacity-60 ${conectado ? 'bg-[var(--accent)] hover:bg-[var(--accent-strong)]' : 'bg-[#0B1D2D] hover:bg-black'}`}>
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : conectado ? <Download className="w-4 h-4" /> : <Link2 className="w-4 h-4" />}
          {loading ? (conectado ? 'A buscar…' : 'A ligar ao Moloni…') : conectado ? 'Buscar clientes' : 'Ligar e importar'}
        </button>
        {conectado && (
          <button onClick={esquecer} className="inline-flex items-center gap-1.5 px-4 py-3 rounded-xl border border-[#E2E8F0] text-[13px] font-[600] text-[#64748B] hover:bg-zinc-50">
            <Unlink className="w-3.5 h-3.5" /> Esquecer credenciais
          </button>
        )}
      </div>
      {conectado && <p className="text-[12px] text-emerald-700 font-[600]">✓ Sessão ligada ao Moloni. Pode voltar a buscar clientes sem introduzir a palavra-passe.</p>}
    </div>
  );
}

// ── Painel InvoiceXpress (API) ────────────────────────────────────────────

function InvoiceXpressPanel({ onFetched }: {
  onFetched: (clientes: TocCustomerDraft[], origem: string, aviso?: string) => void;
}) {
  const guardado = getFornecedorConfig('invoicexpress');
  const [conta, setConta] = useState(guardado?.conta || '');
  const [apiKey, setApiKey] = useState(guardado?.apiKey || '');
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const handleLigar = async () => {
    if (!conta.trim() || !apiKey.trim()) { setErro('Preencha o nome da conta e a chave de API.'); return; }
    setErro(null);
    setLoading(true);
    try {
      saveFornecedorConfig('invoicexpress', { conta: conta.trim(), apiKey: apiKey.trim() });
      const r = await clientesInvoiceXpress(conta.trim(), apiKey.trim());
      onFetched(r.data, 'API InvoiceXpress', r.aviso);
    } catch (e) {
      setErro(mensagemErroImportacao(e));
    } finally {
      setLoading(false);
    }
  };

  const esquecer = () => {
    clearFornecedorConfig('invoicexpress');
    setConta(''); setApiKey(''); setErro(null);
  };

  return (
    <div className="mt-4 space-y-3">
      {erro && <Alerta>{erro}</Alerta>}
      <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded-xl p-3.5 text-[12.5px] text-[#475569] leading-relaxed space-y-2">
        <div><strong className="text-[#0B1D2D]">Passo 1 —</strong> entre no InvoiceXpress e abra o menu <strong>Conta</strong> (canto superior direito) → <strong>API</strong> (nalgumas versões: Configurações → Dados e Integrações → API).</div>
        <div><strong className="text-[#0B1D2D]">Passo 2 —</strong> copie o <strong>Nome da conta</strong> (o subdomínio, ex.: <code>a-minha-empresa</code>; pode colar o endereço completo que nós extraímos o nome) e a <strong>Chave API</strong>.</div>
        <div><strong className="text-[#0B1D2D]">Passo 3 —</strong> cole os dois valores abaixo e carregue em <strong>Ligar e importar</strong>.</div>
        <div className="text-[11.5px] text-[#94A3B8]">Usa a API oficial de clientes (v2; se não responder, tenta a v3 com os campos básicos). Documentação: docs.invoicexpress.com. As credenciais ficam só neste computador, ligadas a este gabinete.</div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="block"><span className="text-[11px] font-[700] uppercase tracking-[1px] text-[#64748B]">Nome da conta</span><input value={conta} onChange={(e) => setConta(e.target.value)} placeholder="a-minha-empresa" className={inputMonoCls + ' mt-1'} autoComplete="off" /></label>
        <label className="block"><span className="text-[11px] font-[700] uppercase tracking-[1px] text-[#64748B]">Chave de API</span><input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} className={inputMonoCls + ' mt-1'} autoComplete="off" /></label>
      </div>
      <div className="flex flex-wrap gap-2 pt-1">
        <button onClick={handleLigar} disabled={loading}
          className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#0B1D2D] text-white text-[14px] font-[700] hover:bg-black disabled:opacity-60">
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />} {loading ? 'A ligar ao InvoiceXpress…' : 'Ligar e importar'}
        </button>
        {(conta || apiKey) && (
          <button onClick={esquecer} className="inline-flex items-center gap-1.5 px-4 py-3 rounded-xl border border-[#E2E8F0] text-[13px] font-[600] text-[#64748B] hover:bg-zinc-50">
            <Unlink className="w-3.5 h-3.5" /> Esquecer credenciais
          </button>
        )}
      </div>
    </div>
  );
}

// ── Painel Vendus (API) ───────────────────────────────────────────────────

function VendusPanel({ onFetched }: {
  onFetched: (clientes: TocCustomerDraft[], origem: string, aviso?: string) => void;
}) {
  const guardado = getFornecedorConfig('vendus');
  const [apiKey, setApiKey] = useState(guardado?.apiKey || '');
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const handleLigar = async () => {
    if (!apiKey.trim()) { setErro('Cole a API Key do Vendus.'); return; }
    setErro(null);
    setLoading(true);
    try {
      saveFornecedorConfig('vendus', { apiKey: apiKey.trim() });
      const r = await clientesVendus(apiKey.trim());
      onFetched(r.data, 'API Vendus');
    } catch (e) {
      setErro(mensagemErroImportacao(e));
    } finally {
      setLoading(false);
    }
  };

  const esquecer = () => {
    clearFornecedorConfig('vendus');
    setApiKey(''); setErro(null);
  };

  return (
    <div className="mt-4 space-y-3">
      {erro && <Alerta>{erro}</Alerta>}
      <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded-xl p-3.5 text-[12.5px] text-[#475569] leading-relaxed space-y-2">
        <div><strong className="text-[#0B1D2D]">Passo 1 —</strong> entre no Vendus e abra <strong>Definições → Acessos → API</strong> (em versões antigas: Configuração → Utilizadores → Opções → API).</div>
        <div><strong className="text-[#0B1D2D]">Passo 2 —</strong> crie ou copie a <strong>API Key</strong> desse utilizador.</div>
        <div><strong className="text-[#0B1D2D]">Passo 3 —</strong> cole a chave abaixo e carregue em <strong>Ligar e importar</strong>.</div>
        <div className="text-[11.5px] text-[#94A3B8]">Usa a API oficial de clientes v1.1 (listagem paginada). Documentação: vendus.pt/ws. A chave fica guardada só neste computador, ligada a este gabinete.</div>
      </div>
      <label className="block">
        <span className="text-[11px] font-[700] uppercase tracking-[1px] text-[#64748B]">API Key do Vendus</span>
        <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="copiada em Definições → Acessos → API" className={inputMonoCls + ' mt-1'} autoComplete="off" />
      </label>
      <div className="flex flex-wrap gap-2 pt-1">
        <button onClick={handleLigar} disabled={loading}
          className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#0B1D2D] text-white text-[14px] font-[700] hover:bg-black disabled:opacity-60">
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />} {loading ? 'A ligar ao Vendus…' : 'Ligar e importar'}
        </button>
        {apiKey && (
          <button onClick={esquecer} className="inline-flex items-center gap-1.5 px-4 py-3 rounded-xl border border-[#E2E8F0] text-[13px] font-[600] text-[#64748B] hover:bg-zinc-50">
            <Unlink className="w-3.5 h-3.5" /> Esquecer credenciais
          </button>
        )}
      </div>
    </div>
  );
}

// ── Tutoriais de exportação por ficheiro ──────────────────────────────────

function TutorialFicheiro({ fonte }: { fonte: FonteId }) {
  const caixa = 'bg-[#F5F7FA] border border-[#E2E8F0] rounded-xl p-3.5 text-[12.5px] text-[#475569] leading-relaxed space-y-2';
  switch (fonte) {
    case 'toconline':
      return (
        <div className={caixa}>
          <div><strong className="text-[#0B1D2D]">TOConline — como exportar:</strong> no TOConline, abra <strong>Empresa › Sumário › Relatórios da empresa</strong> → <strong>Listagem de clientes</strong>.</div>
          <div><strong className="text-[#0B1D2D]">Passo 2 —</strong> deixe <em>De cliente</em> e <em>Até cliente</em> em branco, clique <strong>Visualizar</strong> e descarregue em <strong>Excel</strong>.</div>
          <div><strong className="text-[#0B1D2D]">Passo 3 —</strong> arraste o ficheiro para baixo. Se o Excel vier em <code>.xls</code> antigo, abra-o no Excel e use <em>Guardar como</em> → <code>.xlsx</code> (ou CSV).</div>
        </div>
      );
    case 'primavera':
      return (
        <div className={caixa}>
          <div><strong className="text-[#0B1D2D]">Primavera ERP — como exportar:</strong> abra a lista de <strong>Clientes</strong> (menu <strong>Vendas › Clientes</strong>, ou pela lista de terceiros).</div>
          <div><strong className="text-[#0B1D2D]">Passo 2 —</strong> na lista, use o menu de contexto <strong>Exportar › Microsoft Excel (.xls)</strong> (ou a barra de ferramentas <strong>Outras › Exportar › Microsoft Excel</strong>).</div>
          <div><strong className="text-[#0B1D2D]">Passo 3 —</strong> no Excel, use <em>Guardar como</em> → <code>.xlsx</code> (ou CSV) e arraste o ficheiro para baixo.</div>
          <div className="text-[11.5px] text-[#94A3B8]">Nota: o Primavera ERP V10 tem Web API (OAuth 2.0), mas corre no servidor da empresa (IIS + módulo licenciado) e não é acessível diretamente pela internet; para ligação direta seria preciso o parceiro/IT expor um serviço seguro. Para importar já, use o ficheiro.</div>
        </div>
      );
    case 'sage':
      return (
        <div className={caixa}>
          <div><strong className="text-[#0B1D2D]">Sage 50c — como exportar:</strong> abra o separador <strong>Listagens</strong>, escolha a listagem de <strong>Clientes</strong> e ajuste as colunas que quer exportar (Nome, NIF/NIPC, Email, Telefone, Morada, Localidade, Código Postal).</div>
          <div><strong className="text-[#0B1D2D]">Passo 2 —</strong> use a opção de <strong>Exportar</strong> da listagem para Excel ou CSV e arraste o ficheiro para baixo.</div>
          <div className="text-[11.5px] text-[#94A3B8]">Nota: a API do Sage 50c é um SDK local (só funciona num Windows com o Sage 50c instalado) — não há API cloud de acesso livre; para ligação direta seria preciso um serviço local/parceiro.</div>
        </div>
      );
    case 'phc':
      return (
        <div className={caixa}>
          <div><strong className="text-[#0B1D2D]">PHC CS Desktop — como exportar:</strong> abra a listagem de <strong>Clientes</strong> (menu Tabelas › Clientes) e clique em <strong>Exportar listagem para ficheiro</strong> → <strong>ASCII separado por vírgula</strong> (CSV); ou use <strong>Visualizar no Excel</strong> e guarde como <code>.xlsx</code>.</div>
          <div><strong className="text-[#0B1D2D]">PHC CS Web — como exportar:</strong> abra <strong>Clientes</strong> e, no canto superior direito da listagem, clique em <strong>Exportar para XLS</strong>; converta para <code>.xlsx</code> ou CSV se necessário.</div>
          <div><strong className="text-[#0B1D2D]">PHC GO:</strong> exporte a lista de clientes para Excel/CSV a partir da listagem de clientes. A API oficial do PHC GO existe, mas exige APP ID no DevGO (registo de integrador/parceiro) e quota de API; para ligação direta fale com o parceiro PHC.</div>
        </div>
      );
    case 'moloni_on':
    case 'moloni_classico':
      return (
        <div className={caixa}>
          <div><strong className="text-[#0B1D2D]">Moloni — como exportar:</strong> abra <strong>Tabelas › Clientes</strong>. Na lista, escolha em <em>Configurações</em> as colunas a exportar e clique em <strong>Exportar</strong> → <strong>CSV</strong>.</div>
          <div><strong className="text-[#0B1D2D]">Passo 2 —</strong> arraste o ficheiro CSV para baixo. Se o seu Moloni exportar noutro formato, use a ligação direta pela API no separador acima.</div>
        </div>
      );
    case 'invoicexpress':
      return (
        <div className={caixa}>
          <div><strong className="text-[#0B1D2D]">InvoiceXpress — via recomendada:</strong> use o separador <strong>Ligação direta (API)</strong> acima (só precisa do nome da conta e da chave de API).</div>
          <div>Se preferir ficheiro, abra a lista de <strong>Clientes</strong> no InvoiceXpress, exporte para CSV/Excel e arraste o ficheiro para baixo.</div>
        </div>
      );
    case 'vendus':
      return (
        <div className={caixa}>
          <div><strong className="text-[#0B1D2D]">Vendus — via recomendada:</strong> use o separador <strong>Ligação direta (API)</strong> acima (só precisa da API Key de Definições → Acessos → API).</div>
          <div>Se preferir ficheiro, exporte a lista de <strong>Clientes</strong> do Vendus para CSV/Excel e arraste o ficheiro para baixo.</div>
        </div>
      );
    default:
      return (
        <div className={caixa}>
          <div><strong className="text-[#0B1D2D]">Qualquer software — como exportar:</strong> abra a lista de clientes e exporte-a para <strong>CSV</strong> ou <strong>Excel (.xlsx)</strong> com a primeira linha de cabeçalho.</div>
          <div><strong className="text-[#0B1D2D]">Passo 2 —</strong> arraste o ficheiro para baixo. As colunas são reconhecidas automaticamente; se alguma não for, pode ajustá-la em <strong>Ajustar colunas</strong> antes de importar.</div>
        </div>
      );
  }
}

// ── Painel de importação por ficheiro ─────────────────────────────────────

function FicheiroPanel({ fonte, existingNifs, existingNames, onImport }: {
  fonte: FonteId;
  existingNifs: Set<string>;
  existingNames: Set<string>;
  onImport: (drafts: TocCustomerDraft[]) => void;
}) {
  const software = softwareParaFicheiro(fonte);
  const [analise, setAnalise] = useState<AnaliseFicheiroClientes | null>(null);
  const [mapeamento, setMapeamento] = useState<MapeamentoColunas>({});
  const [erro, setErro] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [mostrarMapeamento, setMostrarMapeamento] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const analiseAtual = useMemo<AnaliseFicheiroClientes | null>(
    () => (analise ? { ...analise, software } : null),
    [analise, software],
  );
  const resultado = useMemo(
    () => (analiseAtual ? mapearClientes(analiseAtual, mapeamento) : null),
    [analiseAtual, mapeamento],
  );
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

  const repor = () => {
    setAnalise(null);
    setMapeamento({});
    setErro(null);
    setMostrarMapeamento(false);
    if (inputRef.current) inputRef.current.value = '';
  };

  const exemploMapeado = (campo: CampoImportacao) => mapeamento[campo] !== undefined;

  return (
    <div className="mt-4 space-y-3">
      {erro && <Alerta>{erro}</Alerta>}
      <TutorialFicheiro fonte={fonte} />

      {!analise && (
        <>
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
            Formatos antigos .xls não são suportados diretamente: no Excel ou no software, guarde como .xlsx ou CSV. A importação não repete clientes que já tenham o mesmo NIF na carteira; sem NIF, o nome evita duplicados.
          </p>
        </>
      )}

      {analiseAtual && resultado && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-[13px] font-[700] text-[#0B1D2D]">
                {analiseAtual.linhas.length} linha{analiseAtual.linhas.length === 1 ? '' : 's'} lida{analiseAtual.linhas.length === 1 ? '' : 's'} · {analiseAtual.formato.toUpperCase()}
              </p>
              <p className="text-[11.5px] text-[#64748B]">Origem: {rotuloSoftware(software)} · {resultado.clientes.length} cliente(s) reconhecido(s)</p>
            </div>
            <button type="button" onClick={repor} className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-[11.5px] font-[700] text-[#475569] hover:bg-zinc-50">Trocar ficheiro</button>
          </div>

          <div className="rounded-xl border border-[#E2E8F0] bg-white p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[12px] font-[600] text-[#334155]">
                Confirme as colunas antes de importar. Se alguma não estiver certa, use <strong>Ajustar colunas</strong>.
              </p>
              <button type="button" onClick={() => setMostrarMapeamento((v) => !v)}
                className="rounded-lg border border-[#E2E8F0] px-2.5 py-1.5 text-[11.5px] font-[700] text-[#475569] hover:bg-zinc-50">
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

          {nomeMapeado && (
            <PreviewClientes
              clientes={resultado.clientes}
              existingNifs={existingNifs}
              existingNames={existingNames}
              onImport={onImport}
            />
          )}
        </>
      )}
    </div>
  );
}

// ── Modal unificado ───────────────────────────────────────────────────────

export default function ImportarClientesModal({ onClose, onImport, existingNifs, existingNames, initialFonte }: Props) {
  const [fonte, setFonte] = useState<FonteId | null>(initialFonte ?? null);
  const [modo, setModo] = useState<Modo>(() => (initialFonte ? (infoFonte(initialFonte).api ? 'api' : 'ficheiro') : 'api'));
  const [preview, setPreview] = useState<{ clientes: TocCustomerDraft[]; origem: string; nota?: string } | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const [restaurarRascunho, setRestaurarRascunho] = useState(true);
  const nomesExistentes = useMemo(() => existingNames ?? new Set<string>(), [existingNames]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const abrirFonte = (id: FonteId) => {
    const info = infoFonte(id);
    setFonte(id);
    setModo(info.api ? 'api' : 'ficheiro');
    setPreview(null);
    setDone(null);
    setRestaurarRascunho(true);
  };

  const trocarSoftware = () => {
    setFonte(null);
    setPreview(null);
    setDone(null);
  };

  const importar = (drafts: TocCustomerDraft[]) => {
    const n = onImport(drafts);
    setDone(n);
    return n;
  };

  const onFetched = (clientes: TocCustomerDraft[], origem: string, aviso?: string) => {
    setPreview({ clientes, origem, nota: aviso });
    setDone(null);
  };

  const info = fonte ? infoFonte(fonte) : null;
  const mostrarSelecao = !fonte && done === null;
  const mostrarPreview = !!fonte && !!preview && done === null;
  const mostrarPainel = !!fonte && !preview && done === null;

  return (
    <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4 sm:p-6" role="dialog" aria-modal="true" aria-label="Importar clientes">
      <button type="button" aria-label="Fechar" onClick={onClose} className="absolute inset-0 bg-black/50 backdrop-blur-sm cursor-default" />
      <div className="relative bg-white rounded-[20px] shadow-2xl max-w-2xl w-full max-h-[88vh] overflow-y-auto">
        <div className="h-1.5 bg-gradient-to-r from-[var(--accent)] to-[#00C2FF] w-full rounded-t-[20px]" />
        <div className="p-6 sm:p-7">
          <div className="flex items-start justify-between gap-3 mb-1">
            <div className="min-w-0">
              {fonte && !done && (
                <button type="button" onClick={trocarSoftware} className="mb-1.5 inline-flex items-center gap-1 text-[11.5px] font-[700] text-[var(--accent)] hover:underline">
                  <ArrowLeft className="w-3.5 h-3.5" /> Trocar software
                </button>
              )}
              <h2 className="text-[20px] font-[800] text-[#0B1D2D]">
                {mostrarSelecao ? 'Importar clientes' : fonte ? `Importar do ${info?.nome}` : 'Importar clientes'}
              </h2>
              <p className="text-[12.5px] text-[#64748B] mt-0.5">
                {mostrarSelecao
                  ? 'Ligue diretamente pela API do seu software ou traga um ficheiro CSV/Excel. Os clientes já existentes por NIF não são repetidos.'
                  : fonte && modo === 'api'
                    ? 'As credenciais são suas e ficam guardadas só neste computador, ligadas a este gabinete.'
                    : 'Exporte a lista do seu software e arraste o ficheiro para aqui. Nada é alterado no software de origem.'}
              </p>
            </div>
            <button onClick={onClose} className="p-2 rounded-full hover:bg-zinc-100 shrink-0" aria-label="Fechar"><X className="w-4 h-4" /></button>
          </div>

          {mostrarSelecao && (
            <div className="mt-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {FONTES.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => abrirFonte(f.id)}
                    className="text-left rounded-xl border border-[#E2E8F0] bg-white p-3.5 hover:border-[var(--accent)] hover:bg-[var(--accent)]/[0.03] transition-colors group"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="w-8 h-8 rounded-lg bg-[#F1F5F9] text-[var(--accent)] flex items-center justify-center shrink-0">
                          {f.api ? <KeyRound className="w-4 h-4" /> : <FileSpreadsheet className="w-4 h-4" />}
                        </span>
                        <span className="text-[14px] font-[800] text-[#0B1D2D] truncate">{f.nome}</span>
                      </span>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-[800] uppercase tracking-[0.4px] ${f.api ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-[#F1F5F9] text-[#64748B] border border-[#E2E8F0]'}`}>
                        {f.api && f.ficheiro ? 'API + ficheiro' : f.api ? 'API' : 'Ficheiro'}
                      </span>
                    </div>
                    <p className="mt-2 text-[12px] leading-snug text-[#64748B]">{f.descricao}</p>
                  </button>
                ))}
              </div>
              <p className="mt-4 text-[11.5px] leading-relaxed text-[#94A3B8]">
                Cada software tem o seu tutorial: onde encontrar a chave/API ou como exportar a lista de clientes para CSV/Excel. Os clientes sem NIF entram pelo nome e o NIF pode ser completado depois na ficha.
              </p>
            </div>
          )}

          {mostrarPainel && fonte && info && (
            <>
              {info.api && info.ficheiro && (
                <div className="mt-4 inline-flex rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-1" role="tablist" aria-label="Método de importação">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={modo === 'api'}
                    onClick={() => setModo('api')}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-[12.5px] font-[700] transition-colors ${modo === 'api' ? 'bg-white text-[#0B1D2D] shadow-sm' : 'text-[#64748B] hover:text-[#0B1D2D]'}`}
                  >
                    <Link2 className="w-3.5 h-3.5" /> Ligação direta (API)
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={modo === 'ficheiro'}
                    onClick={() => setModo('ficheiro')}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-[12.5px] font-[700] transition-colors ${modo === 'ficheiro' ? 'bg-white text-[#0B1D2D] shadow-sm' : 'text-[#64748B] hover:text-[#0B1D2D]'}`}
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" /> Ficheiro CSV/Excel
                  </button>
                </div>
              )}

              {modo === 'api' && fonte === 'toconline' && <TocApiPanel onFetched={onFetched} restaurarRascunho={restaurarRascunho} />}
              {modo === 'api' && fonte === 'moloni_on' && <MoloniOnPanel onFetched={onFetched} />}
              {modo === 'api' && fonte === 'moloni_classico' && <MoloniClassicoPanel onFetched={onFetched} restaurarInicial={restaurarRascunho} />}
              {modo === 'api' && fonte === 'invoicexpress' && <InvoiceXpressPanel onFetched={onFetched} />}
              {modo === 'api' && fonte === 'vendus' && <VendusPanel onFetched={onFetched} />}
              {modo === 'ficheiro' && (
                <FicheiroPanel
                  fonte={fonte}
                  existingNifs={existingNifs}
                  existingNames={nomesExistentes}
                  onImport={importar}
                />
              )}
            </>
          )}

          {mostrarPreview && preview && (
            <div className="mt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[12px] font-[700] uppercase tracking-[0.8px] text-[#64748B]">{preview.origem} · {preview.clientes.length} cliente(s) recebido(s)</p>
                <button
                  type="button"
                  onClick={() => { setPreview(null); setRestaurarRascunho(false); }}
                  className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-[11.5px] font-[700] text-[#475569] hover:bg-zinc-50"
                >
                  Voltar
                </button>
              </div>
              <PreviewClientes
                clientes={preview.clientes}
                existingNifs={existingNifs}
                existingNames={nomesExistentes}
                onImport={importar}
                nota={preview.nota}
              />
            </div>
          )}

          {done !== null && (
            <>
              {done > 0
                ? <Alerta tipo="ok">{done} cliente{done === 1 ? '' : 's'} importado{done === 1 ? '' : 's'} para a lista.</Alerta>
                : <Alerta tipo="aviso">Nenhum cliente novo foi importado — os selecionados já existiam na carteira.</Alerta>}
              <div className="flex justify-end mt-4">
                <button onClick={onClose} className="px-5 py-2.5 rounded-xl bg-[#0B1D2D] text-white text-[13px] font-[700]">Fechar</button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
