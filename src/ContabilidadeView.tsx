/**
 * Contabilidade — vista de trabalho do Estudo360.
 *
 * Permite configurar o exercício, consultar o plano de contas, publicar
 * lançamentos (sempre equilibrados e imutáveis), revertê-los, fechar períodos,
 * consultar o balancete e a trilha de auditoria, exportar o SAF-T (PT) 1.04_01
 * e criar/restaurar cópias de segurança.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, BookOpen, CheckCircle2, Download, Lock, Plus, RotateCcw, Save, Trash2, Upload,
} from 'lucide-react';
import type { GabineteRole } from './lib/gabinetes';
import { can } from './lib/permissions';
import {
  adicionarConta,
  calcularBalancete,
  criarContabilidadeInicial,
  dataIsoLocal,
  definirSaldosAbertura,
  formatarEur,
  parseEurCentavos,
  publicarLancamento,
  type LinhaBalancete,
} from './lib/contabilidade/motor';
import { gerarSaftXml, validarParaSaft } from './lib/contabilidade/saft';
import { exportarBackupJson, validarBackupJson } from './lib/contabilidade/backup';
import {
  ErroContabilidade,
  mensagemErroContabilidade,
  observarContabilidadeRemota,
  pedirAcaoContabilidade,
  type AcaoContabilidade,
} from './lib/contabilidade/cloud';
import type { ContabilidadeEmpresa, TipoLancamento } from './lib/contabilidade/tipos';

interface Props {
  empresaId: string;
  empresaNome?: string;
  empresaNif?: string;
  utilizador: string;
  /** Cargo no gabinete ativo; sem cargo não há acesso à contabilidade. */
  role?: GabineteRole | null;
}

type Tab = 'lancamentos' | 'balancete' | 'contas' | 'exercicio' | 'auditoria' | 'saft';

const TABS: { id: Tab; label: string }[] = [
  { id: 'lancamentos', label: 'Lançamentos' },
  { id: 'balancete', label: 'Balancete' },
  { id: 'contas', label: 'Plano de contas' },
  { id: 'exercicio', label: 'Exercício e aberturas' },
  { id: 'auditoria', label: 'Auditoria' },
  { id: 'saft', label: 'SAF-T e arquivo' },
];

const inputCls = 'w-full rounded-[8px] border-2 border-[#E2E8F0] bg-white px-3 py-2 text-[13px] font-[600] text-[#0F172A] outline-none focus:border-[var(--accent)] disabled:bg-slate-50 disabled:text-slate-400';
const labelCls = 'mb-1 block text-[10.5px] font-[800] uppercase tracking-[1px] text-[#64748B]';
const cardCls = 'rounded-[16px] border border-[#E2E8F0] bg-white p-4 sm:p-5 shadow-sm';
const btnPrimary = 'inline-flex items-center justify-center gap-2 rounded-[10px] bg-[#0B1D2D] px-4 py-2.5 text-[13px] font-[800] text-white transition-colors hover:bg-[#1E293B] disabled:cursor-not-allowed disabled:opacity-50';
const btnGhost = 'inline-flex items-center justify-center gap-2 rounded-[10px] border border-[#E2E8F0] bg-white px-3.5 py-2 text-[12.5px] font-[700] text-[#0F172A] transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50';

function descarregarFicheiro(nome: string, conteudo: string, tipo: string): void {
  const blob = new Blob([conteudo], { type: tipo });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function dataDentroDoExercicio(c: ContabilidadeEmpresa): string {
  const hoje = dataIsoLocal();
  if (hoje >= c.exercicio.inicio && hoje <= c.exercicio.fim) return hoje;
  return c.exercicio.inicio;
}

interface LinhaForm {
  contaId: string;
  debito: string;
  credito: string;
  descricao: string;
}

const linhaVazia = (): LinhaForm => ({ contaId: '', debito: '', credito: '', descricao: '' });

function AberturaInput({
  id, label, value, onChange, type = 'text', placeholder, maxLength, required, disabled,
}: {
  id: string; label: string; value: string | number; onChange: (v: string) => void;
  type?: string; placeholder?: string; maxLength?: number; required?: boolean; disabled?: boolean;
}) {
  return (
    <div>
      <label htmlFor={id} className={labelCls}>
        {label} {required && <span className="text-red-500" aria-hidden="true">*</span>}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        maxLength={maxLength}
        required={required}
        disabled={disabled}
        className={inputCls}
      />
    </div>
  );
}

function saldosParaTexto(c: ContabilidadeEmpresa): Record<string, { debito: string; credito: string }> {
  const out: Record<string, { debito: string; credito: string }> = {};
  for (const [id, s] of Object.entries(c.saldosAbertura ?? {}) as [string, { debito: number; credito: number }][]) {
    out[id] = {
      debito: s.debito ? String(s.debito / 100).replace('.', ',') : '',
      credito: s.credito ? String(s.credito / 100).replace('.', ',') : '',
    };
  }
  return out;
}

export default function ContabilidadeView({ empresaId, empresaNome, empresaNif, utilizador, role }: Props) {
  const podeVer = !!role && (can(role, 'ver-contabilidade') || can(role, 'editar-contabilidade'));
  const podeEditar = !!role && can(role, 'editar-contabilidade');
  const podeRestaurar = !!role && can(role, 'gerir-gabinete');

  function sementeAtual(): ContabilidadeEmpresa {
    const base = criarContabilidadeInicial(empresaId, { nome: empresaNome || '', nif: empresaNif || '' });
    // 0 para o primeiro estado remoto substituir sempre a semente local.
    return { ...base, atualizadoEm: 0 };
  }

  const [contab, setContab] = useState<ContabilidadeEmpresa>(() => sementeAtual());
  const [tab, setTab] = useState<Tab>('lancamentos');
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);
  const [errosForm, setErrosForm] = useState<string[]>([]);
  const [estadoRemoto, setEstadoRemoto] = useState<'a_verificar' | 'ok' | 'negado' | 'erro'>('a_verificar');
  const [fromCache, setFromCache] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const contabRef = useRef(contab);
  const saldosSujosRef = useRef(false);

  useEffect(() => {
    contabRef.current = contab;
  }, [contab]);

  useEffect(() => {
    if (!aviso) return;
    const t = window.setTimeout(() => setAviso(null), 6000);
    return () => window.clearTimeout(t);
  }, [aviso]);

  // Fonte de verdade: Firestore (leitura em tempo real). Sem permissão não se
  // abre nada; a semente local só serve para preencher o primeiro formulário
  // quando a empresa ainda não tem contabilidade guardada no servidor.
  useEffect(() => {
    if (!role) {
      setEstadoRemoto('a_verificar');
      return;
    }
    if (!podeVer) {
      setEstadoRemoto('negado');
      return;
    }
    const semente = sementeAtual();
    contabRef.current = semente;
    setContab(semente);
    saldosSujosRef.current = false;
    setSaldosTexto(saldosParaTexto(semente));
    setEstadoRemoto('a_verificar');
    const parar = observarContabilidadeRemota(empresaId, {
      onEstado(remota, info) {
        setFromCache(info.fromCache);
        setEstadoRemoto('ok');
        if (!remota) return;
        // Um snapshot antigo nunca pode apagar uma operação já confirmada pela API.
        if (remota.atualizadoEm >= contabRef.current.atualizadoEm) {
          contabRef.current = remota;
          setContab(remota);
          if (!saldosSujosRef.current) setSaldosTexto(saldosParaTexto(remota));
        }
      },
      onErro(codigo) {
        if (codigo === 'sem_permissao') {
          setEstadoRemoto('negado');
          return;
        }
        setEstadoRemoto('erro');
        setAviso({
          tipo: 'erro',
          texto: codigo === 'sem_sessao'
            ? 'A sessão expirou. Volta a entrar para continuar.'
            : 'Sem ligação ao servidor de contabilidade. Os dados podem estar desatualizados.',
        });
      },
    });
    return parar;
    // A semente só se renova quando muda a empresa, o cargo ou os dados base.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empresaId, role, podeVer, empresaNome, empresaNif]);

  /** Envia uma operação à API e só aplica o estado depois de o servidor confirmar. */
  const executar = async (
    action: AcaoContabilidade,
    payload: unknown,
    mensagem: (c: ContabilidadeEmpresa) => string,
  ): Promise<ContabilidadeEmpresa | null> => {
    setOcupado(true);
    try {
      const next = await pedirAcaoContabilidade(empresaId, action, payload);
      contabRef.current = next;
      setContab(next);
      setAviso({ tipo: 'ok', texto: mensagem(next) });
      return next;
    } catch (erro) {
      setAviso({ tipo: 'erro', texto: mensagemErroContabilidade(erro) });
      if (action === 'publicar' && erro instanceof ErroContabilidade && erro.erros.length) {
        setErrosForm(erro.erros.slice(0, 8));
      }
      return null;
    } finally {
      setOcupado(false);
    }
  };

  // ── Lançamentos ───────────────────────────────────────────────────────────
  const [form, setForm] = useState(() => ({
    diarioId: 'G',
    dataDocumento: dataDentroDoExercicio(contab),
    dataMovimento: dataDentroDoExercicio(contab),
    docArquivo: '',
    descricao: '',
    tipo: 'N' as TipoLancamento,
    linhas: [linhaVazia(), linhaVazia()],
  }));

  const contasMovimento = useMemo(
    () => contab.contas.filter((c) => c.categoria === 'GM').sort((a, b) => a.id.localeCompare(b.id, 'pt', { numeric: true })),
    [contab.contas],
  );
  const contasAgrupadoras = useMemo(
    () => contab.contas.filter((c) => c.categoria === 'GR' || c.categoria === 'GA').sort((a, b) => a.id.localeCompare(b.id, 'pt', { numeric: true })),
    [contab.contas],
  );

  const totaisForm = useMemo(() => {
    let d = 0;
    let c = 0;
    let invalido = false;
    for (const l of form.linhas) {
      if (l.debito.trim()) { const v = parseEurCentavos(l.debito); if (v == null) invalido = true; else d += v; }
      if (l.credito.trim()) { const v = parseEurCentavos(l.credito); if (v == null) invalido = true; else c += v; }
    }
    return { d, c, invalido, equilibrado: !invalido && d === c && d > 0 };
  }, [form.linhas]);

  const atualizarLinha = (idx: number, patch: Partial<LinhaForm>) => {
    setForm((f) => ({ ...f, linhas: f.linhas.map((l, i) => (i === idx ? { ...l, ...patch } : l)) }));
  };

  const publicar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!podeEditar || ocupado) return;
    const erros: string[] = [];
    const linhas = form.linhas.map((l, i) => {
      const debito = l.debito.trim() ? parseEurCentavos(l.debito) : 0;
      const credito = l.credito.trim() ? parseEurCentavos(l.credito) : 0;
      if (debito == null) erros.push(`Linha ${i + 1}: valor a débito inválido.`);
      if (credito == null) erros.push(`Linha ${i + 1}: valor a crédito inválido.`);
      return {
        contaId: l.contaId,
        debito: debito ?? 0,
        credito: credito ?? 0,
        descricao: l.descricao.trim() || form.descricao.trim(),
      };
    });
    if (erros.length) { setErrosForm(erros); return; }
    const dados = {
      diarioId: form.diarioId,
      dataDocumento: form.dataDocumento,
      dataMovimento: form.dataMovimento || form.dataDocumento,
      descricao: form.descricao,
      docArquivo: form.docArquivo,
      tipo: form.tipo,
      linhas,
    };
    // Validação local imediata (mesmas regras do servidor) para erros de formulário.
    const r = publicarLancamento(contab, dados, { utilizador, agora: Date.now() });
    if (!r.ok) { setErrosForm(r.erros ?? ['Lançamento inválido.']); return; }
    setErrosForm([]);
    const next = await executar('publicar', dados, () => `Movimento ${r.lancamento?.transactionId ?? ''} publicado.`);
    if (!next) return;
    setForm((f) => ({
      ...f,
      docArquivo: '',
      descricao: '',
      linhas: [linhaVazia(), linhaVazia()],
    }));
  };

  const reverter = async (lancamentoId: string, transactionId: string) => {
    if (!podeEditar || ocupado) return;
    if (!window.confirm(`Reverter o movimento ${transactionId}? Será criado um novo movimento com os débitos e créditos trocados; o original fica intacto.`)) return;
    await executar('reverter', { lancamentoId }, (c) => {
      const reversao = c.lancamentos.find((l) => l.reversaoDe === lancamentoId);
      return `Criada a reversão ${reversao?.transactionId ?? ''}. O movimento original mantém-se.`;
    });
  };

  const lancamentosOrdenados = useMemo(
    () => [...contab.lancamentos].sort((a, b) => (b.dataDocumento.localeCompare(a.dataDocumento) || b.criadoEm - a.criadoEm)),
    [contab.lancamentos],
  );
  const revertidos = useMemo(() => new Set(contab.lancamentos.map((l) => l.reversaoDe).filter(Boolean)), [contab.lancamentos]);

  // ── Balancete ─────────────────────────────────────────────────────────────
  const [soComValores, setSoComValores] = useState(true);
  const balancete = useMemo(() => calcularBalancete(contab), [contab]);
  const linhasBalancete = useMemo(() => {
    if (!soComValores) return balancete.linhas;
    return balancete.linhas.filter((l) =>
      l.aberturaDebito || l.aberturaCredito || l.movimentoDebito || l.movimentoCredito || l.fechoDebito || l.fechoCredito,
    );
  }, [balancete, soComValores]);

  // ── Plano de contas ───────────────────────────────────────────────────────
  const [novaConta, setNovaConta] = useState({ id: '', descricao: '', agrupadora: '', taxonomia: '' });
  const acrescentarConta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!podeEditar || ocupado) return;
    const r = adicionarConta(contab, novaConta, utilizador, Date.now());
    if (!r.ok) { setAviso({ tipo: 'erro', texto: r.erros?.[0] ?? 'Conta inválida.' }); return; }
    const next = await executar('adicionar_conta', novaConta, () => `Conta ${novaConta.id.trim()} acrescentada.`);
    if (!next) return;
    setNovaConta({ id: '', descricao: '', agrupadora: novaConta.agrupadora, taxonomia: '' });
  };

  // ── Exercício / configuração ──────────────────────────────────────────────
  const atualizarExercicio = (campo: keyof ContabilidadeEmpresa['exercicio'], valor: string | number) => {
    setContab((c) => ({ ...c, exercicio: { ...c.exercicio, [campo]: valor } }));
  };
  const atualizarConfig = (campo: keyof ContabilidadeEmpresa['configSaft'], valor: string | number) => {
    setContab((c) => ({ ...c, configSaft: { ...c.configSaft, [campo]: valor } }));
  };
  const guardarConfiguracao = async () => {
    if (!podeEditar || ocupado) return;
    await executar('configurar', {
      exercicio: contab.exercicio,
      taxonomia: contab.taxonomia,
      configSaft: contab.configSaft,
    }, () => 'Dados do exercício e do SAF-T guardados no servidor e registados na auditoria.');
  };

  const [saldosTexto, setSaldosTexto] = useState<Record<string, { debito: string; credito: string }>>(() => saldosParaTexto(contab));
  const guardarAberturas = async () => {
    if (!podeEditar || ocupado) return;
    const saldos: ContabilidadeEmpresa['saldosAbertura'] = {};
    const erros: string[] = [];
    for (const [id, par] of Object.entries(saldosTexto) as [string, { debito: string; credito: string }][]) {
      const dTxt = par.debito.trim();
      const cTxt = par.credito.trim();
      if (!dTxt && !cTxt) continue;
      const d = dTxt ? parseEurCentavos(dTxt) : 0;
      const c = cTxt ? parseEurCentavos(cTxt) : 0;
      if (d == null || c == null) { erros.push(`Conta ${id}: valor de abertura inválido.`); continue; }
      if (d || c) saldos[id] = { debito: d, credito: c };
    }
    if (erros.length) { setAviso({ tipo: 'erro', texto: erros[0] }); return; }
    const r = definirSaldosAbertura(contab, saldos, utilizador, Date.now());
    if (!r.ok) { setAviso({ tipo: 'erro', texto: r.erros?.[0] ?? 'Saldos de abertura inválidos.' }); return; }
    const next = await executar('abertura', saldos, () => 'Saldos de abertura guardados no servidor.');
    if (!next) return;
    saldosSujosRef.current = false;
    setSaldosTexto(saldosParaTexto(next));
  };

  const fechar = async (mes: number) => {
    if (!podeEditar || ocupado) return;
    const nomeMes = new Date(contab.exercicio.ano, mes - 1, 1).toLocaleDateString('pt-PT', { month: 'long' });
    const ano = contab.exercicio.ano;
    if (!window.confirm(`Fechar ${nomeMes} de ${ano}? Depois de fechado, este período recusa novos lançamentos e reversões.`)) return;
    await executar('fechar', { ano, periodo: mes }, () => `Período ${mes}/${ano} fechado.`);
  };

  // ── SAF-T / arquivo ───────────────────────────────────────────────────────
  const errosSaft = useMemo(() => validarParaSaft(contab), [contab]);
  const [errosExport, setErrosExport] = useState<string[]>([]);
  const exportarSaft = async () => {
    if (!podeEditar || ocupado || errosSaft.length > 0 || estadoRemoto !== 'ok') return;
    const r = gerarSaftXml(contab, { dataCriacao: dataIsoLocal() });
    if (!r.ok) { setErrosExport(r.erros); return; }
    setErrosExport([]);
    // A API regista a exportação (auditoria no servidor) antes de o ficheiro sair.
    const next = await executar('registar_exportacao', undefined, () => 'SAF-T (PT) exportado. O ficheiro foi validado antes de ser descarregado.');
    if (!next) return;
    descarregarFicheiro(`SAFT-PT_${contab.exercicio.nif}_${contab.exercicio.ano}.xml`, r.xml, 'application/xml;charset=utf-8');
  };
  const exportarBackup = () => {
    if (!podeEditar) return;
    descarregarFicheiro(`estudo360-contabilidade-${contab.exercicio.nif || contab.empresaId}-${dataIsoLocal()}.json`, exportarBackupJson(contab), 'application/json;charset=utf-8');
    setAviso({ tipo: 'ok', texto: 'Cópia de segurança descarregada.' });
  };
  const restaurarFicheiro = async (file: File) => {
    if (!podeRestaurar || ocupado) return;
    const texto = await file.text();
    const val = validarBackupJson(texto);
    if (!val.ok) { setAviso({ tipo: 'erro', texto: val.erros?.[0] ?? 'Cópia inválida.' }); return; }
    const quando = val.contab?.lancamentos.length ?? 0;
    if (!window.confirm(`Restaurar esta cópia de segurança (${quando} movimento(s))? O livro central desta empresa passa a refletir a cópia; a operação fica na auditoria.`)) return;
    const next = await executar('restaurar', texto, () => 'Cópia de segurança restaurada no servidor.');
    if (!next) return;
    saldosSujosRef.current = false;
    setSaldosTexto(saldosParaTexto(next));
  };

  if (!role) {
    return (
      <div className="mx-auto w-full max-w-[1180px] px-4 py-10 sm:px-6">
        <h1 className="flex items-center gap-2 text-[24px] font-[800] tracking-[-0.4px] text-[#0B1D2D]">
          <BookOpen className="h-6 w-6 text-[var(--accent)]" aria-hidden="true" />
          Contabilidade
        </h1>
        <p className="mt-2 text-[13px] font-[600] text-[#64748B]">A verificar permissões do teu perfil…</p>
      </div>
    );
  }
  if (!podeVer || estadoRemoto === 'negado') {
    return (
      <div className="mx-auto w-full max-w-[1180px] px-4 py-10 sm:px-6">
        <h1 className="flex items-center gap-2 text-[24px] font-[800] tracking-[-0.4px] text-[#0B1D2D]">
          <BookOpen className="h-6 w-6 text-[var(--accent)]" aria-hidden="true" />
          Contabilidade
        </h1>
        <p className="mt-2 text-[13px] font-[600] text-[#64748B]">O teu perfil não tem permissão para ver a contabilidade deste gabinete.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1180px] px-4 py-5 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-[24px] font-[800] tracking-[-0.4px] text-[#0B1D2D]">
            <BookOpen className="h-6 w-6 text-[var(--accent)]" aria-hidden="true" />
            Contabilidade
          </h1>
          <p className="mt-1 max-w-2xl text-[13px] font-[500] text-[#64748B]">
            Lançamentos, balancete e SAF-T (PT) 1.04_01 por empresa. Cada movimento publicado fica imutável; correções fazem-se por reversão.
          </p>
          <p className="mt-1 text-[11.5px] font-[700] text-[#64748B]" role="status">
            {estadoRemoto === 'a_verificar' && 'A carregar a contabilidade guardada no servidor…'}
            {estadoRemoto === 'ok' && (fromCache ? 'Guardado no servidor do gabinete · a mostrar cópia local enquanto não há rede.' : 'Guardado no servidor do gabinete · sincronizado em tempo real.')}
            {estadoRemoto === 'erro' && 'Sem ligação ao servidor de contabilidade. As operações de escrita estão indisponíveis.'}
          </p>
        </div>
        <div className="rounded-[10px] border border-[#E2E8F0] bg-white px-3 py-2 text-[12px] font-[700] text-[#0F172A]">
          {contab.exercicio.nome || empresaNome || 'Empresa sem nome'} · {contab.exercicio.ano}
          {contab.exercicio.nif ? ` · NIF ${contab.exercicio.nif}` : ''}
        </div>
      </div>

      {!podeEditar && (
        <div className="mt-3 rounded-[12px] border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[12.5px] font-[600] text-amber-900">
          O teu perfil só pode consultar a contabilidade. Lançamentos, fechos e restauros ficam reservados a quem tem permissão de edição.
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-1.5 border-b border-[#E2E8F0] pb-2" role="tablist" aria-label="Áreas da contabilidade">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`rounded-[9px] px-3 py-2 text-[12.5px] font-[800] transition-colors ${tab === t.id ? 'bg-[#0B1D2D] text-white' : 'text-[#475569] hover:bg-slate-100'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {aviso && (
        <div role="status" className={`mt-3 flex items-start gap-2 rounded-[12px] border px-3.5 py-2.5 text-[12.5px] font-[600] ${aviso.tipo === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
          {aviso.tipo === 'ok' ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
          <span>{aviso.texto}</span>
        </div>
      )}

      {tab === 'lancamentos' && (
        <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
          <form onSubmit={publicar} className={cardCls} noValidate>
            <h2 className="text-[16px] font-[800] text-[#0B1D2D]">Novo lançamento</h2>
            <p className="mt-0.5 text-[12px] font-[500] text-[#64748B]">Campos com <span className="text-red-500">*</span> são obrigatórios. O movimento só é publicado se estiver equilibrado.</p>

            <div className="mt-3 grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="lan-diario" className={labelCls}>Diário <span className="text-red-500">*</span></label>
                <select id="lan-diario" value={form.diarioId} onChange={(e) => setForm({ ...form, diarioId: e.target.value })} className={inputCls}>
                  {contab.diarios.map((d) => <option key={d.id} value={d.id}>{d.id} — {d.descricao}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="lan-tipo" className={labelCls}>Tipo <span className="text-red-500">*</span></label>
                <select id="lan-tipo" value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value as TipoLancamento })} className={inputCls}>
                  <option value="N">Normal</option>
                  <option value="R">Regularização</option>
                  <option value="A">Apuramento de resultados</option>
                  <option value="J">Ajustamento</option>
                </select>
              </div>
              <div>
                <label htmlFor="lan-data-doc" className={labelCls}>Data do documento <span className="text-red-500">*</span></label>
                <input id="lan-data-doc" type="date" value={form.dataDocumento} onChange={(e) => setForm({ ...form, dataDocumento: e.target.value, dataMovimento: e.target.value })} className={inputCls} />
              </div>
              <div>
                <label htmlFor="lan-data-mov" className={labelCls}>Data de lançamento <span className="text-red-500">*</span></label>
                <input id="lan-data-mov" type="date" value={form.dataMovimento} onChange={(e) => setForm({ ...form, dataMovimento: e.target.value })} className={inputCls} />
              </div>
              <div>
                <label htmlFor="lan-doc" className={labelCls}>N.º do documento <span className="text-red-500">*</span></label>
                <input id="lan-doc" value={form.docArquivo} onChange={(e) => setForm({ ...form, docArquivo: e.target.value.replace(/\s/g, '') })} placeholder="ex.: F1" maxLength={20} className={inputCls} />
              </div>
              <div>
                <label htmlFor="lan-desc" className={labelCls}>Descrição <span className="text-red-500">*</span></label>
                <input id="lan-desc" value={form.descricao} onChange={(e) => setForm({ ...form, descricao: e.target.value })} placeholder="ex.: Compra de serviços" maxLength={200} className={inputCls} />
              </div>
            </div>

            <div className="mt-4 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-[12px] font-[800] uppercase tracking-[1px] text-[#64748B]">Linhas do movimento</h3>
                <button type="button" disabled={ocupado || !podeEditar} onClick={() => setForm((f) => ({ ...f, linhas: [...f.linhas, linhaVazia()] }))} className={btnGhost}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Linha
                </button>
              </div>
              {form.linhas.map((l, idx) => (
                <div key={idx} className="rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                    <label className="sr-only" htmlFor={`linha-conta-${idx}`}>Conta</label>
                    <select id={`linha-conta-${idx}`} value={l.contaId} onChange={(e) => atualizarLinha(idx, { contaId: e.target.value })} className={inputCls} aria-label={`Conta da linha ${idx + 1}`}>
                      <option value="">Conta de movimento *</option>
                      {contasMovimento.map((c) => <option key={c.id} value={c.id}>{c.id} — {c.descricao}</option>)}
                    </select>
                    <button type="button" onClick={() => setForm((f) => ({ ...f, linhas: f.linhas.filter((_, i) => i !== idx) }))} disabled={form.linhas.length <= 2} className="rounded-[8px] p-2 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30" aria-label={`Remover linha ${idx + 1}`}>
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    <div>
                      <label className="mb-0.5 block text-[10px] font-[700] text-[#64748B]" htmlFor={`linha-deb-${idx}`}>Débito (€)</label>
                      <input id={`linha-deb-${idx}`} inputMode="decimal" value={l.debito} onChange={(e) => atualizarLinha(idx, { debito: e.target.value, credito: e.target.value ? '' : l.credito })} placeholder="0,00" className={inputCls} />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[10px] font-[700] text-[#64748B]" htmlFor={`linha-cre-${idx}`}>Crédito (€)</label>
                      <input id={`linha-cre-${idx}`} inputMode="decimal" value={l.credito} onChange={(e) => atualizarLinha(idx, { credito: e.target.value, debito: e.target.value ? '' : l.debito })} placeholder="0,00" className={inputCls} />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[10px] font-[700] text-[#64748B]" htmlFor={`linha-desc-${idx}`}>Descrição da linha</label>
                      <input id={`linha-desc-${idx}`} value={l.descricao} onChange={(e) => atualizarLinha(idx, { descricao: e.target.value })} placeholder="Usa a descrição geral" maxLength={200} className={inputCls} />
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[#F8FAFC] px-3 py-2 text-[12.5px] font-[700]">
              <span>Débito: {formatarEur(totaisForm.d)} · Crédito: {formatarEur(totaisForm.c)}</span>
              {totaisForm.invalido ? <span className="text-amber-700">Valor inválido</span>
                : totaisForm.equilibrado ? <span className="text-emerald-700">Equilibrado</span>
                : <span className="text-amber-700">Desequilibrado</span>}
            </div>

            {errosForm.length > 0 && (
              <div role="alert" className="mt-3 rounded-[10px] border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] font-[600] text-amber-900">
                <ul className="list-inside list-disc space-y-0.5">
                  {errosForm.slice(0, 8).map((erro, i) => <li key={i}>{erro}</li>)}
                </ul>
              </div>
            )}

            <button type="submit" disabled={ocupado || !podeEditar} className={`${btnPrimary} mt-4 w-full`}>
              <Save className="h-4 w-4" aria-hidden="true" /> {ocupado ? 'A guardar…' : 'Publicar lançamento'}
            </button>
          </form>

          <div className={cardCls}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[16px] font-[800] text-[#0B1D2D]">Movimentos publicados</h2>
              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-[800] text-slate-600">{contab.lancamentos.length}</span>
            </div>
            {lancamentosOrdenados.length === 0 ? (
              <p className="mt-3 rounded-[12px] border border-dashed border-slate-200 p-5 text-center text-[13px] font-[500] text-[#64748B]">
                Ainda não há movimentos. Preenche o formulário à esquerda: o lançamento fica aqui e entra no balancete e no SAF-T.
              </p>
            ) : (
              <div className="mt-3 max-h-[640px] space-y-2 overflow-y-auto pr-1">
                {lancamentosOrdenados.map((l) => {
                  const total = l.linhas.reduce((s, x) => s + x.debito, 0);
                  const foiRevertido = revertidos.has(l.id);
                  const diario = contab.diarios.find((d) => d.id === l.diarioId);
                  return (
                    <details key={l.id} className="rounded-[12px] border border-[#E2E8F0] bg-white open:bg-[#F8FAFC]">
                      <summary className="flex cursor-pointer flex-wrap items-start justify-between gap-2 p-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-[800]">
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-600">{l.dataDocumento}</span>
                            <span className="rounded bg-blue-50 px-1.5 py-0.5 text-blue-700">{l.diarioId} · {l.docArquivo}</span>
                            <span className="text-slate-500">Tipo {l.tipo}</span>
                            {l.reversaoDe && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-800">Reversão</span>}
                            {foiRevertido && <span className="rounded bg-rose-100 px-1.5 py-0.5 text-rose-800">Revertido</span>}
                          </div>
                          <p className="mt-1 truncate text-[13px] font-[700] text-[#0F172A]" title={l.descricao}>{l.descricao}</p>
                          <p className="text-[11px] font-[500] text-[#64748B]">{diario?.descricao || l.diarioId} · {l.linhas.length} linhas · {l.criadoPor}</p>
                        </div>
                        <div className="text-right">
                          <div className="text-[13px] font-[800] text-[#0B1D2D]">{formatarEur(total)}</div>
                          <div className="text-[10px] font-[600] text-slate-400">{l.transactionId}</div>
                        </div>
                      </summary>
                      <div className="border-t border-[#E2E8F0] px-3 pb-3 pt-2">
                        <table className="w-full text-[12px]">
                          <thead>
                            <tr className="text-left text-[10px] font-[800] uppercase tracking-wide text-[#64748B]">
                              <th className="py-1">Conta</th><th className="py-1 text-right">Débito</th><th className="py-1 text-right">Crédito</th>
                            </tr>
                          </thead>
                          <tbody>
                            {l.linhas.map((ln) => (
                              <tr key={ln.id} className="border-t border-slate-100">
                                <td className="py-1 pr-2"><span className="font-[800]">{ln.contaId}</span> <span className="text-slate-500">{ln.descricao}</span></td>
                                <td className="py-1 text-right font-[700]">{ln.debito ? formatarEur(ln.debito) : '—'}</td>
                                <td className="py-1 text-right font-[700]">{ln.credito ? formatarEur(ln.credito) : '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                          <span>Registo no sistema: {l.sistemaEm} · Período {l.periodo}</span>
                          {!l.reversaoDe && !foiRevertido && (
                            <button type="button" disabled={ocupado || !podeEditar} onClick={() => void reverter(l.id, l.transactionId)} className="inline-flex items-center gap-1.5 rounded-[8px] border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11.5px] font-[800] text-amber-900 hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50">
                              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Reverter movimento
                            </button>
                          )}
                        </div>
                      </div>
                    </details>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'balancete' && (
        <div className={`${cardCls} mt-4`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[16px] font-[800] text-[#0B1D2D]">Balancete do exercício {contab.exercicio.ano}</h2>
              <p className="text-[12px] font-[500] text-[#64748B]">Saldos de abertura, movimentos do período e saldos de fecho. Contas integradoras somam as subcontas.</p>
            </div>
            <label className="flex items-center gap-2 text-[12px] font-[700] text-[#475569]">
              <input type="checkbox" checked={soComValores} onChange={(e) => setSoComValores(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
              Mostrar todas as contas
            </label>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-[12.5px]">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-left text-[10.5px] font-[800] uppercase tracking-wide text-[#64748B]">
                  <th className="px-2 py-2">Conta</th>
                  <th className="px-2 py-2">Descrição</th>
                  <th className="px-2 py-2 text-right">Abertura D</th>
                  <th className="px-2 py-2 text-right">Abertura C</th>
                  <th className="px-2 py-2 text-right">Movimento D</th>
                  <th className="px-2 py-2 text-right">Movimento C</th>
                  <th className="px-2 py-2 text-right">Fecho D</th>
                  <th className="px-2 py-2 text-right">Fecho C</th>
                </tr>
              </thead>
              <tbody>
                {linhasBalancete.map((l: LinhaBalancete) => (
                  <tr key={l.contaId} className={`border-b border-slate-100 ${l.categoria === 'GM' ? '' : 'bg-[#F8FAFC] font-[700]'}`}>
                    <td className="px-2 py-1.5 font-[800]">{l.contaId}</td>
                    <td className="px-2 py-1.5">{l.descricao}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{l.aberturaDebito ? formatarEur(l.aberturaDebito) : '—'}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{l.aberturaCredito ? formatarEur(l.aberturaCredito) : '—'}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{l.movimentoDebito ? formatarEur(l.movimentoDebito) : '—'}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{l.movimentoCredito ? formatarEur(l.movimentoCredito) : '—'}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{l.fechoDebito ? formatarEur(l.fechoDebito) : '—'}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{l.fechoCredito ? formatarEur(l.fechoCredito) : '—'}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-[#0B1D2D] bg-[#F1F5F9] text-[12px] font-[800]">
                  <td className="px-2 py-2" colSpan={2}>Totais (contas de movimento para movimentos/abertura; 1.º grau para fecho)</td>
                  <td className="px-2 py-2 text-right tabular-nums">{formatarEur(balancete.totais.aberturaDebito)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{formatarEur(balancete.totais.aberturaCredito)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{formatarEur(balancete.totais.movimentoDebito)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{formatarEur(balancete.totais.movimentoCredito)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{formatarEur(balancete.totais.fechoDebito)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{formatarEur(balancete.totais.fechoCredito)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {tab === 'contas' && (
        <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,0.9fr)]">
          <div className={cardCls}>
            <h2 className="text-[16px] font-[800] text-[#0B1D2D]">Plano de contas ({contab.contas.length})</h2>
            <p className="mt-0.5 text-[12px] font-[500] text-[#64748B]">GR = 1.º grau; GA = integradora; GM = conta de movimento (recebe lançamentos e tem código de taxonomia).</p>
            <div className="mt-3 max-h-[620px] overflow-y-auto rounded-[10px] border border-[#E2E8F0]">
              <table className="w-full text-[12px]">
                <thead className="sticky top-0 bg-[#F8FAFC] text-left text-[10px] font-[800] uppercase tracking-wide text-[#64748B]">
                  <tr><th className="px-2 py-2">Código</th><th className="px-2 py-2">Descrição</th><th className="px-2 py-2">Tipo</th><th className="px-2 py-2">Agrupadora</th><th className="px-2 py-2 text-right">Taxonomia</th></tr>
                </thead>
                <tbody>
                  {[...contab.contas].sort((a, b) => a.id.localeCompare(b.id, 'pt', { numeric: true })).map((c) => (
                    <tr key={c.id} className="border-t border-slate-100">
                      <td className="px-2 py-1.5 font-[800]">{c.id}</td>
                      <td className="px-2 py-1.5">{c.descricao}</td>
                      <td className="px-2 py-1.5"><span className={`rounded px-1.5 py-0.5 text-[10px] font-[800] ${c.categoria === 'GM' ? 'bg-blue-50 text-blue-700' : 'bg-slate-100 text-slate-600'}`}>{c.categoria}</span></td>
                      <td className="px-2 py-1.5">{c.agrupadora || '—'}</td>
                      <td className="px-2 py-1.5 text-right font-[700]">{c.taxonomia || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <form onSubmit={acrescentarConta} className={cardCls}>
            <h2 className="text-[16px] font-[800] text-[#0B1D2D]">Acrescentar conta de movimento</h2>
            <p className="mt-0.5 text-[12px] font-[500] text-[#64748B]">O código tem de começar pelo código da agrupadora e o código de taxonomia é o do Anexo II da Portaria 302/2016 (Taxonomia S).</p>
            <div className="mt-3 space-y-3">
              <AberturaInput id="conta-id" label="Código da conta" value={novaConta.id} onChange={(v) => setNovaConta({ ...novaConta, id: v.replace(/\D/g, '') })} placeholder="ex.: 6263" maxLength={30} required />
              <AberturaInput id="conta-desc" label="Descrição" value={novaConta.descricao} onChange={(v) => setNovaConta({ ...novaConta, descricao: v.toUpperCase() })} placeholder="ex.: SEGUROS" maxLength={100} required />
              <div>
                <label htmlFor="conta-pai" className={labelCls}>Conta agrupadora <span className="text-red-500">*</span></label>
                <select id="conta-pai" value={novaConta.agrupadora} onChange={(e) => setNovaConta({ ...novaConta, agrupadora: e.target.value })} className={inputCls} required>
                  <option value="">Escolher agrupadora (GR ou GA)</option>
                  {contasAgrupadoras.map((c) => <option key={c.id} value={c.id}>{c.id} — {c.descricao} ({c.categoria})</option>)}
                </select>
              </div>
              <AberturaInput id="conta-tax" label="Código de taxonomia SNC" value={novaConta.taxonomia} onChange={(v) => setNovaConta({ ...novaConta, taxonomia: v.replace(/\D/g, '') })} placeholder="ex.: 379" maxLength={3} required />
            </div>
            <button type="submit" disabled={ocupado || !podeEditar} className={`${btnPrimary} mt-4 w-full`}><Plus className="h-4 w-4" aria-hidden="true" /> Acrescentar conta</button>
          </form>
        </div>
      )}

      {tab === 'exercicio' && (
        <div className="mt-4 space-y-4">
          <div className={cardCols}>
            <div className={cardCls}>
              <h2 className="text-[16px] font-[800] text-[#0B1D2D]">Dados do exercício e cabeçalho SAF-T</h2>
              <p className="mt-0.5 text-[12px] font-[500] text-[#64748B]">Campos com <span className="text-red-500">*</span> são obrigatórios para exportar o SAF-T (PT). Estes dados identificam a empresa no ficheiro.</p>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <AberturaInput id="ex-ano" label="Ano fiscal" value={contab.exercicio.ano} onChange={(v) => atualizarExercicio('ano', Number(v.replace(/\D/g, '')) || 0)} type="number" required />
                <AberturaInput id="ex-nif" label="NIF da empresa" value={contab.exercicio.nif} onChange={(v) => atualizarExercicio('nif', v.replace(/\D/g, ''))} maxLength={9} placeholder="9 algarismos" required />
                <AberturaInput id="ex-inicio" label="Início do exercício" value={contab.exercicio.inicio} onChange={(v) => atualizarExercicio('inicio', v)} type="date" required />
                <AberturaInput id="ex-fim" label="Fim do exercício" value={contab.exercicio.fim} onChange={(v) => atualizarExercicio('fim', v)} type="date" required />
                <div className="col-span-2">
                  <AberturaInput id="ex-nome" label="Denominação social" value={contab.exercicio.nome} onChange={(v) => atualizarExercicio('nome', v)} maxLength={100} required />
                </div>
                <div className="col-span-2">
                  <AberturaInput id="ex-companyid" label="Identificação do registo comercial (CompanyID)" value={contab.exercicio.companyId} onChange={(v) => atualizarExercicio('companyId', v)} maxLength={50} placeholder="NIF ou «Conservatória … N.º/registo»" required />
                </div>
                <div className="col-span-2">
                  <AberturaInput id="ex-morada" label="Morada detalhada" value={contab.exercicio.enderecoDetalhe} onChange={(v) => atualizarExercicio('enderecoDetalhe', v)} maxLength={210} placeholder="Rua, número, andar" required />
                </div>
                <AberturaInput id="ex-localidade" label="Localidade" value={contab.exercicio.localidade} onChange={(v) => atualizarExercicio('localidade', v)} maxLength={50} required />
                <AberturaInput id="ex-cp" label="Código postal" value={contab.exercicio.codigoPostal} onChange={(v) => atualizarExercicio('codigoPostal', v)} maxLength={8} placeholder="0000-000" required />
                <AberturaInput id="ex-regiao" label="Distrito/região (opcional)" value={contab.exercicio.regiao || ''} onChange={(v) => atualizarExercicio('regiao', v)} maxLength={50} />
                <div>
                  <label htmlFor="ex-taxonomia" className={labelCls}>Referencial de taxonomia</label>
                  <select id="ex-taxonomia" value={contab.taxonomia} onChange={(e) => setContab((c) => ({ ...c, taxonomia: e.target.value as ContabilidadeEmpresa['taxonomia'] }))} className={inputCls}>
                    <option value="S">S — SNC base / NIC</option>
                    <option value="M">M — SNC microentidades</option>
                    <option value="N">N — Normas Internacionais de Contabilidade</option>
                    <option value="O">O — Outros (taxonomia = 1)</option>
                  </select>
                </div>
              </div>
              <h3 className="mt-5 text-[12px] font-[800] uppercase tracking-[1px] text-[#64748B]">Produtor do software (cabeçalho SAF-T)</h3>
              <div className="mt-2 grid grid-cols-2 gap-3">
                <AberturaInput id="cfg-nif" label="NIF da entidade produtora" value={contab.configSaft.productCompanyTaxID} onChange={(v) => atualizarConfig('productCompanyTaxID', v.replace(/\D/g, ''))} maxLength={9} placeholder="9 algarismos" required />
                <AberturaInput id="cfg-cert" label="N.º de certificado" value={contab.configSaft.softwareCertificateNumber} onChange={(v) => atualizarConfig('softwareCertificateNumber', Number(v.replace(/\D/g, '')) || 0)} type="number" required />
                <div className="col-span-2">
                  <AberturaInput id="cfg-productid" label="ProductID" value={contab.configSaft.productID} onChange={(v) => atualizarConfig('productID', v)} maxLength={255} placeholder="Estudo 360/Lucca Rodrigues Gontijo" required />
                </div>
                <AberturaInput id="cfg-versao" label="Versão da aplicação" value={contab.configSaft.productVersion} onChange={(v) => atualizarConfig('productVersion', v)} maxLength={30} required />
              </div>
              <button type="button" disabled={ocupado || !podeEditar} onClick={() => void guardarConfiguracao()} className={`${btnPrimary} mt-4`}>
                <Save className="h-4 w-4" aria-hidden="true" /> Guardar e registar na auditoria
              </button>
            </div>

            <div className="space-y-4">
              <div className={cardCls}>
                <h2 className="text-[16px] font-[800] text-[#0B1D2D]">Fecho de períodos</h2>
                <p className="mt-0.5 text-[12px] font-[500] text-[#64748B]">Um período fechado recusa novos lançamentos e reversões. Os movimentos existentes continuam a ser exportados.</p>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((mes) => {
                    const fechado = !!contab.periodosFechados[`${contab.exercicio.ano}-${String(mes).padStart(2, '0')}`];
                    const nome = new Date(contab.exercicio.ano, mes - 1, 1).toLocaleDateString('pt-PT', { month: 'short' });
                    return (
                      <button key={mes} type="button" disabled={fechado || ocupado || !podeEditar} onClick={() => void fechar(mes)} className={`flex items-center justify-center gap-1.5 rounded-[9px] border px-2 py-2 text-[12px] font-[800] disabled:cursor-not-allowed disabled:opacity-60 ${fechado ? 'border-slate-200 bg-slate-100 text-slate-500' : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-slate-50'}`} title={fechado ? 'Período fechado' : `Fechar ${nome}`}>
                        {fechado && <Lock className="h-3 w-3" aria-hidden="true" />} {nome} {fechado ? '· fechado' : ''}
                      </button>
                    );
                  })}
                </div>
              </div>

              <details className={cardCls}>
                <summary className="cursor-pointer text-[16px] font-[800] text-[#0B1D2D]">Saldos de abertura (opcional)</summary>
                <p className="mt-1 text-[12px] font-[500] text-[#64748B]">Só contas de movimento. O total a débito tem de igualar o total a crédito. Os saldos são refletidos nas contas integradoras do SAF-T.</p>
                <div className="mt-3 max-h-[320px] overflow-y-auto rounded-[10px] border border-[#E2E8F0]">
                  <table className="w-full text-[12px]">
                    <thead className="sticky top-0 bg-[#F8FAFC] text-left text-[10px] font-[800] uppercase tracking-wide text-[#64748B]">
                      <tr><th className="px-2 py-2">Conta</th><th className="px-2 py-2">Débito (€)</th><th className="px-2 py-2">Crédito (€)</th></tr>
                    </thead>
                    <tbody>
                      {contasMovimento.map((c) => (
                        <tr key={c.id} className="border-t border-slate-100">
                          <td className="px-2 py-1.5"><span className="font-[800]">{c.id}</span> <span className="text-slate-500">{c.descricao}</span></td>
                          <td className="px-2 py-1">
                            <input aria-label={`Abertura a débito da conta ${c.id}`} inputMode="decimal" value={saldosTexto[c.id]?.debito || ''} onChange={(e) => { saldosSujosRef.current = true; setSaldosTexto((s) => ({ ...s, [c.id]: { debito: e.target.value, credito: e.target.value ? '' : (s[c.id]?.credito || '') } })); }} placeholder="0,00" className={inputCls} />
                          </td>
                          <td className="px-2 py-1">
                            <input aria-label={`Abertura a crédito da conta ${c.id}`} inputMode="decimal" value={saldosTexto[c.id]?.credito || ''} onChange={(e) => { saldosSujosRef.current = true; setSaldosTexto((s) => ({ ...s, [c.id]: { credito: e.target.value, debito: e.target.value ? '' : (s[c.id]?.debito || '') } })); }} placeholder="0,00" className={inputCls} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <button type="button" disabled={ocupado || !podeEditar} onClick={() => void guardarAberturas()} className={`${btnGhost} mt-3`}>
                  <Save className="h-4 w-4" aria-hidden="true" /> Guardar saldos de abertura
                </button>
              </details>
            </div>
          </div>
        </div>
      )}

      {tab === 'auditoria' && (
        <div className={`${cardCls} mt-4`}>
          <h2 className="text-[16px] font-[800] text-[#0B1D2D]">Trilha de auditoria</h2>
          <p className="mt-0.5 text-[12px] font-[500] text-[#64748B]">Registo cronológico das operações: publicações, reversões, fecho de períodos, configuração, exportações e restauros. As entradas não são editáveis na aplicação.</p>
          {contab.auditoria.length === 0 ? (
            <p className="mt-3 text-[13px] font-[500] text-[#64748B]">Ainda não há eventos registados.</p>
          ) : (
            <div className="mt-3 max-h-[560px] overflow-auto rounded-[10px] border border-[#E2E8F0]">
              <table className="w-full min-w-[700px] text-[12px]">
                <thead className="sticky top-0 bg-[#F8FAFC] text-left text-[10px] font-[800] uppercase tracking-wide text-[#64748B]">
                  <tr><th className="px-2 py-2">Data/hora</th><th className="px-2 py-2">Utilizador</th><th className="px-2 py-2">Ação</th><th className="px-2 py-2">Detalhe</th></tr>
                </thead>
                <tbody>
                  {[...contab.auditoria].reverse().map((ev) => (
                    <tr key={ev.id} className="border-t border-slate-100 align-top">
                      <td className="whitespace-nowrap px-2 py-1.5 tabular-nums">{new Date(ev.em).toLocaleString('pt-PT')}</td>
                      <td className="px-2 py-1.5">{ev.utilizador}</td>
                      <td className="px-2 py-1.5 font-[700]">{ev.acao}</td>
                      <td className="px-2 py-1.5 text-slate-600">{ev.detalhe}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'saft' && (
        <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
          <div className={cardCls}>
            <h2 className="text-[16px] font-[800] text-[#0B1D2D]">Exportar SAF-T (PT) da contabilidade</h2>
            <p className="mt-0.5 text-[12px] font-[500] text-[#64748B]">
              Versão 1.04_01 (Portaria n.º 302/2016). O ficheiro só é gerado se todas as validações de estrutura e conteúdo passarem: contas, taxonomia, abertura, diários, movimentos equilibrados e TransactionID únicos.
            </p>
            <div className={`mt-3 rounded-[12px] border px-3.5 py-3 text-[12.5px] font-[600] ${errosSaft.length === 0 ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
              {errosSaft.length === 0 ? (
                <span className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Sem erros de validação. Pronto para exportar.</span>
              ) : (
                <>
                  <div className="flex items-center gap-2 font-[800]"><AlertTriangle className="h-4 w-4" aria-hidden="true" /> Faltam corrigir {errosSaft.length} ponto(s) antes de exportar:</div>
                  <ul className="mt-2 max-h-[230px] list-inside list-disc space-y-1 overflow-y-auto text-[12px] font-[500]">
                    {errosSaft.map((erro, i) => <li key={i}>{erro}</li>)}
                  </ul>
                </>
              )}
            </div>
            {errosExport.length > 0 && (
              <div role="alert" className="mt-3 rounded-[10px] border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
                {errosExport.slice(0, 5).map((e, i) => <div key={i}>{e}</div>)}
              </div>
            )}
            <button type="button" onClick={() => void exportarSaft()} disabled={!podeEditar || errosSaft.length > 0 || ocupado || estadoRemoto !== 'ok'} className={`${btnPrimary} mt-4`}>
              <Download className="h-4 w-4" aria-hidden="true" /> Descarregar SAF-T (XML)
            </button>
            <p className="mt-2 text-[11.5px] font-[500] text-[#64748B]">A exportação fica registada na auditoria com a data/hora e o utilizador.</p>
            {!podeEditar && <p className="mt-1 text-[11.5px] font-[600] text-amber-800">Só quem tem permissão para editar a contabilidade pode exportar o SAF-T ou a cópia de segurança.</p>}
          </div>

          <div className={cardCls}>
            <h2 className="text-[16px] font-[800] text-[#0B1D2D]">Arquivo e salvaguarda</h2>
            <p className="mt-0.5 text-[12px] font-[500] text-[#64748B]">A cópia de segurança inclui plano de contas, diários, abertura, movimentos, fechos e auditoria. O restauro só aceita cópias validadas do Estudo360.</p>
            <div className="mt-3 flex flex-col gap-2">
              <button type="button" onClick={exportarBackup} disabled={!podeEditar} className={btnGhost}>
                <Download className="h-4 w-4" aria-hidden="true" /> Descarregar cópia de segurança (JSON)
              </button>
              {podeRestaurar ? (
                <label className={`${btnGhost} cursor-pointer ${ocupado ? 'pointer-events-none opacity-50' : ''}`}>
                  <Upload className="h-4 w-4" aria-hidden="true" /> Restaurar cópia de segurança
                  <input type="file" accept="application/json,.json" disabled={ocupado} className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void restaurarFicheiro(f); e.target.value = ''; }} />
                </label>
              ) : (
                <p className="text-[11.5px] font-[500] text-[#64748B]">Só um administrador do gabinete pode restaurar uma cópia de segurança.</p>
              )}
            </div>
            <div className="mt-4 rounded-[10px] bg-[#F8FAFC] p-3 text-[11.5px] font-[500] text-[#64748B]">
              <p><strong className="text-[#0F172A]">Resumo atual:</strong> {contab.lancamentos.length} movimento(s), {contab.contas.length} conta(s), {contab.auditoria.length} evento(s) de auditoria.</p>
              <p className="mt-1">Livro guardado no servidor do gabinete (Firestore). O JSON é uma cópia externa: descarrega-a regularmente.</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const cardCols = 'grid gap-4 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]';
