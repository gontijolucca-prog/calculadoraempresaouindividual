import React, { useMemo } from 'react';
import { motion } from 'motion/react';
import {
  RefreshCw, TrendingUp, CheckCircle2, Calculator, Briefcase, PieChart, ShieldAlert,
  User, Info, Layers, Activity, Hash, Package, DollarSign, Crown, Globe, Target,
  Coins, UserCheck, Settings, BarChart2, CircleUser, UserRound, AlertTriangle
} from 'lucide-react';
import { cn } from './lib/utils';
import { useTheme } from './ThemeContext';
import { Tip } from './Tip';
import { NaoAplicavel, patchNaoAplicavel } from './components/NaoAplicavel';
import { numInput, pctInput, intInput } from './lib/inputGuards';
import type { ClientProfile } from './ClientProfile';
import { coefFromProfile } from './lib/pt2026';
import { compararEnquadramentos } from './lib/fiscal';
import { FlowWizard, type FlowStep } from './FlowWizard';
import { useFlowMode } from './AnimatedPage';
import EnquadramentoCompleto from './EnquadramentoCompleto';
import type { InputEnq2026 } from './lib/enquadramento2026';
import { seedEnqFromSaft } from './lib/enqSaftSeed';
import { getCurrentEmpresaId, listEmpresas } from './lib/empresas';
import { LIMIAR_ISENCAO_IVA, LIMIAR_IVA_MENSAL } from './lib/profileRules';
import { SimulatorPrintButton } from './SimulatorPrint';
import { SimGateBar, SimGatePlaceholder, RequiredMark } from './components/SimGateBar';
import { SimTwoStep } from './components/SimTwoStep';
import { isSimReady } from './lib/simRequired';

interface TaxSimulatorState {
  profSit: string;
  currentInc: number;
  age: number;
  isMainAct: boolean;
  monthlyNeed: number;
  isServices: boolean;
  b2b: boolean;
  rev: number;
  isSeasonal: boolean;
  /** Campos marcados como "não aplicável" (desativados e a 0). */
  na?: string[];
  invEquip: number;
  invLic: number;
  invWorks: number;
  invFundo: number;
  fixedMo: number;
  varYr: number;
  accMoLda: number;
  accMoEni: number;
  anosAtividade: number;
  transparenciaFiscal: boolean;
  /** Taxa de derrama municipal (fração, ex. 0.015). Default 0. ⚠ por município. */
  taxaDerramaMunicipal?: number;
  /** N.º de sócios/pessoas no projeto (1 = unipessoal). */
  nrSocios?: number;
  /** Atividade exclusivamente profissional do art. 151.º CIRS. */
  atividadeArt151?: boolean;
  /** Análise completa de enquadramento 2026 (2 camadas) — inputs guardados. */
  enq2026?: Record<string, unknown>;
  /** True = abrir na vista "Análise completa" em vez da comparação rápida. */
  vistaCompleta?: boolean;
}

interface Props {
  initialState: TaxSimulatorState;
  onStateChange: (state: TaxSimulatorState) => void;
  profile: ClientProfile;
}

export default function TaxSimulator({ initialState, onStateChange, profile }: Props) {
  const [simulated, setSimulated] = React.useState(false);
  const ready = isSimReady('tax', initialState as any);
  React.useEffect(() => { if (!ready) setSimulated(false); }, [ready]);
  const { simMode } = useTheme();
  const {
    profSit, currentInc, age, isMainAct, monthlyNeed,
    isServices, b2b, rev, isSeasonal,
    invEquip, invLic, invWorks, invFundo,
    fixedMo, varYr, accMoLda, accMoEni, anosAtividade,
    transparenciaFiscal = false,
    taxaDerramaMunicipal = 0,
    nrSocios = 1,
    atividadeArt151 = false,
    enq2026,
    vistaCompleta = false,
  } = initialState;

  const naCampos = initialState.na ?? [];

  const setState = (updates: Partial<TaxSimulatorState>) => {
    onStateChange({ ...initialState, ...updates });
  };

  const { flowMode, exitFlow } = useFlowMode();

  /* ── Icons per mode ── */
  const [I1, I2, I3, I4] = (
    simMode === 'split'   ? [User,       Briefcase,  TrendingUp, Calculator] :
    simMode === 'stacked' ? [CircleUser, Layers,     Activity,   Hash] :
    simMode === 'mosaic'  ? [UserCheck,  Package,    BarChart2,  PieChart] :
    simMode === 'compact' ? [UserRound,  Target,     Coins,      Settings] :
                            [Crown,      Globe,      TrendingUp, DollarSign]
  ) as [React.ComponentType<{className?:string}>, React.ComponentType<{className?:string}>, React.ComponentType<{className?:string}>, React.ComponentType<{className?:string}>];

  /* ── Shared CSS ── */
  const inputCls = "w-full px-3 py-[10px] bg-[#F1F5F9] border-2 border-[#E2E8F0] rounded-[8px] text-[14px] font-[600] text-[#0F172A] focus:border-[#4F46E5] outline-none mt-1 transition-all focus:bg-white";
  const lblCls   = "text-[11px] font-[700] uppercase tracking-[0.5px] text-[#475569] leading-tight";
  const hdrIcon  = "w-5 h-5 opacity-80 mr-2 inline-block -mt-0.5";

  /* ── Derivações da ficha (não inventar inputs manuais quando a ficha já sabe) ── */
  const coefArt31Derivado = profile?.atividadePrincipal ? coefFromProfile(profile.atividadePrincipal) : undefined;
  const isServicesEfetivo = coefArt31Derivado !== undefined ? coefArt31Derivado !== 0.15 : isServices;
  const anosAtividadeDerivado = profile?.inicioAtividade
    ? Math.max(0, new Date().getFullYear() - profile.inicioAtividade)
    : anosAtividade;
  // Empresa existente (já tem registo) mantém a forma jurídica que tem: ENI só
  // entra como cenário para ideias novas com 1 pessoa (ENI = 1 pessoa).
  const empresaExistente = !!getCurrentEmpresaId();
  const eniAplicavel = nrSocios < 2 && !(empresaExistente && profile?.tipoEntidade && profile.tipoEntidade !== 'eni');

  /* ── Cálculo: motor puro em src/lib/fiscal.ts (testável) ── */
  const results = useMemo(() => compararEnquadramentos({
    profSit, currentInc, isMainAct, monthlyNeed, isServices: isServicesEfetivo, rev,
    invEquip, invLic, invWorks, invFundo, fixedMo, varYr, accMoLda, accMoEni,
    anosAtividade: anosAtividadeDerivado, transparenciaFiscal,
    coefArt31: coefArt31Derivado,
    beneficioJovem: profile.beneficioJovem, idade: profile.idade, nrDependentes: profile.nrDependentes,
    taxaDerramaMunicipal, nrSocios, atividadeArt151,
  }), [profSit, currentInc, isMainAct, monthlyNeed, isServicesEfetivo, rev,
      invEquip, invLic, invWorks, invFundo, fixedMo, varYr, accMoLda, accMoEni,
      anosAtividadeDerivado, transparenciaFiscal, taxaDerramaMunicipal, nrSocios, atividadeArt151,
      coefArt31Derivado, profile?.atividadePrincipal, profile.beneficioJovem, profile.idade, profile.nrDependentes]);

  const ptEur  = (v: number) => new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
  // Comparação sempre no bolso do sócio: ENI líquido vs gerente líquido +
  // dividendos líquidos (−28%). O lucro retido fica como informação no cartão.
  const nets = {
    ENI: eniAplicavel && results.eniSimplificadoDisponivel ? results.eni.net : -Infinity,
    ENI_ORG: eniAplicavel ? results.eniOrganizada.net : -Infinity,
    LDA: results.lda.netDistribuido,
  } as const;
  const winner = (Object.keys(nets) as (keyof typeof nets)[]).reduce((a, b) => nets[b] > nets[a] ? b : a, 'ENI' as keyof typeof nets);
  const sorted = (Object.values(nets).filter(Number.isFinite) as number[]).sort((a, b) => b - a);
  const diff = sorted.length >= 2 ? sorted[0] - sorted[1] : 0;
  const WINNER_LABEL: Record<string, string> = {
    ENI: 'Trabalhador Independente (ENI — simplificado)',
    ENI_ORG: 'ENI — Contabilidade Organizada',
    LDA: 'Sociedade Unipessoal / Lda',
  };

  const fmtLimiar = (v: number) => v.toLocaleString('pt-PT');
  const parecerIvaTexto = rev >= LIMIAR_IVA_MENSAL
    ? `Volume de negócios igual ou superior a ${fmtLimiar(LIMIAR_IVA_MENSAL)} € no ano anterior — IVA mensal obrigatório. A isenção do art. 53.º não está disponível.`
    : rev > LIMIAR_ISENCAO_IVA
      ? `Volume acima de ${fmtLimiar(LIMIAR_ISENCAO_IVA)} € — a isenção do art. 53.º não está disponível (não é uma opção): IVA normal, trimestral por defeito, que permite recuperar o IVA das compras.`
      : !b2b
        ? 'Volume até 15 000 € e clientes particulares — a isenção do art. 53.º pode ser vantajosa (confirma o volume do ano anterior).'
        : 'Volume até 15 000 € e clientes empresas — a isenção do art. 53.º é possível, mas o IVA normal pode compensar pela recuperação do IVA das compras.';

  const resetAll = () => {
    onStateChange({
      profSit: profile.tipoEntidade === 'eni' ? 'outro' : 'tco',
      currentInc: 0, age: profile.idade,
      isMainAct: profile.tipoEntidade !== 'eni', monthlyNeed: 0,
      isServices: profile.atividadePrincipal !== 'bens' && profile.atividadePrincipal !== 'vendas_restauracao', b2b: true,
      rev: profile.faturaçaoAnualPrevista, isSeasonal: profile.isSazonal,
      invEquip: 0, invLic: 0, invWorks: 0, invFundo: 0,
      fixedMo: 0, varYr: 0, accMoLda: 0, accMoEni: 0,
      anosAtividade: Math.max(0, new Date().getFullYear() - profile.inicioAtividade),
      transparenciaFiscal: profile.regimeContabilidade === 'transparencia_fiscal',
    });
  };

  /* ════════════════════════════════════════════════
     SHARED SECTION JSX (reused across all modes)
  ════════════════════════════════════════════════ */
  const sectionHeader = (icon: React.ReactNode, title: string) => (
    <h3 className="text-[14px] font-[800] text-[var(--accent)] mb-4 flex items-center border-b pb-2">
      {icon}{title}
    </h3>
  );

  const folha1 = (
    <div>
      {sectionHeader(<I1 className={hdrIcon}/>, 'Folha 1 — Dados do Promotor')}
      <div className="grid grid-cols-2 gap-x-4 gap-y-4">
        <div className="col-span-2">
          <label className={lblCls}>Situação Atual <Tip>A sua situação de trabalho atual: se é trabalhador por conta de outrem (empregado), empresário, reformado, etc.</Tip></label>
          <select value={profSit} onChange={e=>setState({profSit: e.target.value})} className={inputCls}>
            <option value="tco">Trab. Conta de Outrem (TCO)</option>
            <option value="desempregado">Desempregado</option>
            <option value="outro">ENI / Empresário</option>
          </select>
        </div>
        <div>
          <label className={lblCls}>Idade <Tip>A sua idade em anos. Afeta o benefício de IRS Jovem (para jovens até 35 anos com isenção parcial de IRS).</Tip></label>
          <input type="number" value={age === 0 ? '' : age} onChange={e=>setState({age: numInput(e.target.value)})} className={inputCls} />
        </div>
        <label className="flex flex-col justify-end gap-2 p-3 bg-slate-50 border border-slate-200 rounded-[8px] cursor-pointer hover:bg-slate-100 transition-colors">
          <span className={lblCls}>Atividade <Tip>Indique se a atividade empresarial é a sua principal fonte de rendimento. Afeta a taxa de Segurança Social aplicável.</Tip></span>
          <div className="flex items-center gap-2"><input type="checkbox" checked={isMainAct} onChange={e=>setState({isMainAct: e.target.checked})} className="w-4 h-4 accent-[var(--accent)]" /><span className="text-[13px] font-[600] text-slate-700">Principal</span></div>
        </label>
        <div>
          <label className={lblCls}>Rend. Atual / Ano <Tip>O rendimento bruto que recebe atualmente (antes de impostos e descontos). Serve para comparar o que ganha como empregado vs. empresário.</Tip></label>
          <input type="number" value={currentInc === 0 ? '' : currentInc} onChange={e=>setState({currentInc: numInput(e.target.value)})} className={inputCls} />
        </div>
        <div>
          <label className={lblCls}>Subsistência / Mês <Tip>Quanto precisa de receber por mês depois de impostos para cobrir as suas despesas pessoais.</Tip></label>
          <input type="number" value={monthlyNeed === 0 ? '' : monthlyNeed} onChange={e=>setState({monthlyNeed: numInput(e.target.value)})} className={inputCls} />
        </div>
        {profile.beneficioJovem && profile.idade <= 35 && (
          <div className="col-span-2">
            <label className={lblCls}>Anos de Atividade (IRS Jovem) <Tip>Há quantos anos já exerce esta atividade. Afeta o benefício de IRS Jovem.</Tip></label>
            <input type="number" min={0} max={5} value={anosAtividade === 0 ? '' : anosAtividade} onChange={e=>setState({anosAtividade: numInput(e.target.value)})} className={inputCls} />
            <p className="text-[11px] text-blue-600 mt-1 font-[600]">Art. 12º-B CIRS. 0 = 1º ano.</p>
          </div>
        )}
      </div>
    </div>
  );

  const folha2 = (
    <div>
      {sectionHeader(<I2 className={hdrIcon}/>, 'Folha 2 — O Negócio')}
      <div className="grid grid-cols-2 gap-x-4 gap-y-4">
        <div>
          <label className={lblCls}>Tipo Venda <Tip>Se presta serviços (consultoria, design, etc.) ou vende bens/produtos. Afeta a taxa de IVA e o coeficiente de tributação.</Tip></label>
          <select value={isServices ? 'svc' : 'prod'} onChange={e=>setState({isServices: e.target.value==='svc'})} className={inputCls}>
            <option value="svc">Serviços</option>
            <option value="prod">Bens Físicos</option>
          </select>
        </div>
        <div>
          <label className={lblCls}>Público <Tip>B2B significa 'Business to Business': se vende principalmente a outras empresas. B2C é venda ao consumidor final. Afeta a importância do IVA.</Tip></label>
          <select value={b2b ? 'b2b' : 'b2c'} onChange={e=>setState({b2b: e.target.value==='b2b'})} className={inputCls}>
            <option value="b2b">Empresas (B2B)</option>
            <option value="b2c">Particulares (B2C)</option>
          </select>
        </div>
        <div className="col-span-2">
          <label className={lblCls}>Previsão Faturação (Ano 1) <RequiredMark /> <Tip>O total de faturação anual que espera ter (todas as vendas/serviços). É a base para calcular impostos e regime de IVA.</Tip></label>
          <input type="number" value={rev === 0 ? '' : rev} onChange={e=>setState({rev: numInput(e.target.value)})} className={inputCls} />
        </div>
        <div>
          <label className={lblCls}>N.º de Sócios <Tip>Quantas pessoas vão ser donas do negócio. 1 = unipessoal; 2+ abre a porta a Lda plural e, com 5+, à SA. Também liga o aviso de transparência fiscal nas sociedades de profissionais.</Tip></label>
          <input type="number" min={1} max={50} value={nrSocios === 0 ? '' : nrSocios} onChange={e=>setState({nrSocios: Math.max(1, intInput(e.target.value))})} className={inputCls} />
        </div>
        <label className={cn("flex items-start gap-3 p-3 border rounded-[8px] cursor-pointer transition-colors", atividadeArt151 ? "bg-sky-50 border-sky-300" : "bg-slate-50 border-slate-200")}>
          <input type="checkbox" checked={atividadeArt151} onChange={e=>setState({atividadeArt151: e.target.checked})} className="mt-1 w-4 h-4 accent-sky-600" />
          <div>
            <span className="text-[12px] font-[700] text-slate-800 block">Atividade profissional (art. 151.º)</span>
            <span className="text-[11px] text-slate-500 font-[500]">Médicos, advogados, engenheiros, consultores…</span>
          </div>
        </label>
        <label className="col-span-2 flex items-start gap-3 p-3 bg-amber-50 border border-amber-200 rounded-[8px] cursor-pointer hover:bg-amber-100 transition-colors">
          <input type="checkbox" checked={isSeasonal} onChange={e=>setState({isSeasonal: e.target.checked})} className="mt-1 w-4 h-4 accent-amber-600" />
          <span className="text-[12px] font-[600] text-amber-900 leading-snug">Negócio Sazonal</span>
        </label>
        <label className={cn("col-span-2 flex items-start gap-3 p-3 border rounded-[8px] cursor-pointer transition-colors", transparenciaFiscal ? "bg-purple-50 border-purple-300" : "bg-slate-50 border-slate-200")}>
          <input type="checkbox" checked={transparenciaFiscal} onChange={e=>setState({transparenciaFiscal: e.target.checked})} className="mt-1 w-4 h-4 accent-purple-600" />
          <div>
            <span className="text-[12px] font-[700] text-slate-800 block">Transparência Fiscal (Art. 6.º CIRC)</span>
            <span className="text-[11px] text-slate-500 font-[500]">Empresa sem IRC — lucro tributado em IRS do sócio.</span>
          </div>
        </label>
      </div>
    </div>
  );

  const folha3 = (
    <div>
      {sectionHeader(<I3 className={hdrIcon}/>, 'Folha 3 — Investimento Inicial')}
      <div className="grid grid-cols-2 gap-x-4 gap-y-4">
        <div><div className={lblCls}>Equipamento/Tech <Tip>Valor dos equipamentos que vai comprar para o negócio (computadores, máquinas, ferramentas). São considerados investimentos dedutíveis.</Tip><NaoAplicavel ativo={naCampos.includes('invEquip')} onChange={v => setState(patchNaoAplicavel(initialState, 'invEquip', v))} /></div><input type="number" disabled={naCampos.includes('invEquip')} value={naCampos.includes('invEquip') || invEquip === 0 ? '' : invEquip} onChange={e=>setState({invEquip: numInput(e.target.value)})} className={cn(inputCls, naCampos.includes('invEquip') && "opacity-50")} /></div>
        <div><div className={lblCls}>Licenças / Registo <Tip>Valor de licenças de software, patentes ou direitos que vai adquirir para o negócio.</Tip><NaoAplicavel ativo={naCampos.includes('invLic')} onChange={v => setState(patchNaoAplicavel(initialState, 'invLic', v))} /></div><input type="number" disabled={naCampos.includes('invLic')} value={naCampos.includes('invLic') || invLic === 0 ? '' : invLic} onChange={e=>setState({invLic: numInput(e.target.value)})} className={cn(inputCls, naCampos.includes('invLic') && "opacity-50")} /></div>
        <div><div className={lblCls}>Obras / Espaço <Tip>Valor de obras de remodelação ou instalação do espaço de trabalho. São investimentos amortizáveis.</Tip><NaoAplicavel ativo={naCampos.includes('invWorks')} onChange={v => setState(patchNaoAplicavel(initialState, 'invWorks', v))} /></div><input type="number" disabled={naCampos.includes('invWorks')} value={naCampos.includes('invWorks') || invWorks === 0 ? '' : invWorks} onChange={e=>setState({invWorks: numInput(e.target.value)})} className={cn(inputCls, naCampos.includes('invWorks') && "opacity-50")} /></div>
        <div><div className={lblCls}>Fundo de Maneio <Tip>Dinheiro de reserva para pagar despesas correntes antes de receber dos clientes. Garante liquidez inicial.</Tip><NaoAplicavel ativo={naCampos.includes('invFundo')} onChange={v => setState(patchNaoAplicavel(initialState, 'invFundo', v))} /></div><input type="number" disabled={naCampos.includes('invFundo')} value={naCampos.includes('invFundo') || invFundo === 0 ? '' : invFundo} onChange={e=>setState({invFundo: numInput(e.target.value)})} className={cn(inputCls, naCampos.includes('invFundo') && "opacity-50")} /></div>
        <div className="col-span-2 flex justify-between items-center bg-slate-50 p-3 rounded-[8px] border border-slate-100">
          <span className="text-[12px] font-[700] text-slate-500 uppercase flex items-center gap-1">Total CapEx <Tip>CapEx (Capital Expenditure) = total de investimentos iniciais em equipamentos, licenças, obras e fundo de maneio. São despesas que se capitalizam na empresa.</Tip></span>
          <span className="text-[16px] font-[800] text-slate-800">{ptEur(results.totalInv)}</span>
        </div>
      </div>
    </div>
  );

  const folha4 = (
    <div>
      {sectionHeader(<I4 className={hdrIcon}/>, 'Folha 4 — Controlo de Custos')}
      <div className="grid grid-cols-2 gap-x-4 gap-y-4">
        <div><div className={lblCls}>Custos Fixos / Mês <Tip>Despesas que paga todos os meses independentemente de faturar (renda, internet, seguro). São sempre dedutíveis.</Tip><NaoAplicavel ativo={naCampos.includes('fixedMo')} onChange={v => setState(patchNaoAplicavel(initialState, 'fixedMo', v))} /></div><input type="number" disabled={naCampos.includes('fixedMo')} value={naCampos.includes('fixedMo') || fixedMo === 0 ? '' : fixedMo} onChange={e=>setState({fixedMo: numInput(e.target.value)})} className={cn(inputCls, naCampos.includes('fixedMo') && "opacity-50")} /></div>
        <div><div className={lblCls}>Custos Prod. / Ano <Tip>Despesas que variam com o volume de negócio (fornecedores, matérias-primas, publicidade).</Tip><NaoAplicavel ativo={naCampos.includes('varYr')} onChange={v => setState(patchNaoAplicavel(initialState, 'varYr', v))} /></div><input type="number" disabled={naCampos.includes('varYr')} value={naCampos.includes('varYr') || varYr === 0 ? '' : varYr} onChange={e=>setState({varYr: numInput(e.target.value)})} className={cn(inputCls, naCampos.includes('varYr') && "opacity-50")} /></div>
        <div><label className={lblCls}>Contabilidade Lda/Mês <Tip>Custo mensal de contratar um contabilista para uma Lda. A contabilidade organizada é obrigatória para empresas.</Tip></label><input type="number" value={accMoLda === 0 ? '' : accMoLda} onChange={e=>setState({accMoLda: numInput(e.target.value)})} className={inputCls} /></div>
        <div><label className={lblCls}>Derrama Municipal (%) <Tip>Taxa de derrama municipal do concelho da empresa (até 1,5% sobre o lucro tributável). Varia por município — confirma na deliberação da câmara. Deixa a 0 se não souberes.</Tip></label><input type="number" step="0.1" min={0} max={1.5} value={taxaDerramaMunicipal ? +(taxaDerramaMunicipal*100).toFixed(2) : ''} onChange={e=>setState({taxaDerramaMunicipal: pctInput(e.target.value, 1.5)/100})} className={inputCls} /></div>
        <div><label className={lblCls}>Contabilidade ENI/Mês <Tip>Custo mensal de contratar um contabilista para um ENI (Empresário em Nome Individual).</Tip></label><input type="number" value={accMoEni === 0 ? '' : accMoEni} onChange={e=>setState({accMoEni: numInput(e.target.value)})} className={inputCls} /></div>
      </div>
    </div>
  );

  const steps: FlowStep<TaxSimulatorState>[] = [
    { id: 'folha1', label: 'Dados do Promotor', description: 'Situação atual, idade, rendimentos e necessidades mensais.', render: () => folha1 },
    { id: 'folha2', label: 'O Negócio', description: 'Tipo de venda, público, faturação esperada e transparência fiscal.', render: () => folha2 },
    { id: 'folha3', label: 'Investimento Inicial', description: 'Equipamento, licenças, obras e fundo de maneio.', render: () => folha3 },
    { id: 'folha4', label: 'Controlo de Custos', description: 'Custos fixos, variáveis e contabilidade.', render: () => folha4 },
  ];

  // Verde = regime recomendado (bom). O vencedor é SEMPRE verde, seja ENI ou
  // Sociedade — verde significa "melhor opção", nunca depende da identidade do
  // regime. (Antes a Sociedade vencedora saía a vermelho, o que sugeria "mau".)
  // Entrada para a análise completa — PRIMEIRA coisa nos resultados, antes
  // do Parecer & Conclusão (pedido do utilizador).
  const analiseCompletaBanner = (
    <button
      type="button"
      onClick={() => setState({ vistaCompleta: true })}
      className="w-full text-left flex items-center gap-3 rounded-[16px] border border-[var(--accent)]/30 bg-[var(--accent)]/[0.05] hover:bg-[var(--accent)]/[0.09] px-5 py-4 transition-colors"
    >
      <span className="text-[20px]" aria-hidden="true">⚖️</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px] font-[800] text-[#0B1D2D]">Análise completa de enquadramento 2026</span>
        <span className="block text-[12px] text-slate-600 font-[500]">Valida os regimes legalmente possíveis (IRS/IRC simplificado, IVA art. 53.º, trimestral/mensal) e compara só os cenários elegíveis — com rendimentos por natureza, dividendos e tesouraria do IVA.</span>
      </span>
      <span className="text-[12px] font-[800] text-[var(--accent)] shrink-0">Abrir →</span>
    </button>
  );

  const winnerBanner = (
    <section className="p-6 rounded-[20px] border-2 flex flex-col md:flex-row items-start gap-4 shadow-sm bg-emerald-50 border-emerald-200">
      <div className="p-3 rounded-[14px] bg-emerald-100 text-emerald-600">
        <CheckCircle2 className="w-7 h-7"/>
      </div>
      <div className="flex-1">
        <div className="text-[11px] font-[800] uppercase tracking-[1px] mb-1 opacity-70">Parecer & Conclusão</div>
        <h3 className="text-[20px] font-[800] tracking-tight mb-2 text-emerald-900">
          Regime Ideal: {WINNER_LABEL[winner]}
        </h3>
        <p className="text-[14px] leading-relaxed font-[500] text-emerald-800">
          {ptEur(rev)} faturados → <strong>{WINNER_LABEL[winner]}</strong> rende mais {ptEur(diff)}/ano do que a alternativa seguinte.
          {profile.beneficioJovem && profile.idade <= 35 && results.irsJovemDeduction > 0 &&
            ` IRS Jovem reduz rendimento coletável em ${ptEur(results.irsJovemDeduction)}.`
          }
        </p>
      </div>
    </section>
  );

  const irsChips = (results.irsJovemDeduction > 0 || results.depsDeduction > 0) && (
    <div className="flex flex-wrap gap-3">
      {results.irsJovemDeduction > 0 && (
        <div className="flex items-center gap-2 bg-blue-50 border border-blue-200 rounded-[10px] px-4 py-2">
          <Info size={13} className="text-blue-600 shrink-0" />
          <span className="text-[12px] font-[700] text-blue-800">IRS Jovem: isenção de {ptEur(results.irsJovemDeduction)} no rendimento coletável</span>
        </div>
      )}
      {results.depsDeduction > 0 && (
        <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 rounded-[10px] px-4 py-2">
          <Info size={13} className="text-emerald-600 shrink-0" />
          <span className="text-[12px] font-[700] text-emerald-800">Dedução dependentes: {ptEur(results.depsDeduction)} à coleta</span>
        </div>
      )}
    </div>
  );

  const eniCard = (
    <div className={cn("bg-white border-2 rounded-[20px] p-6 shadow-sm flex flex-col", winner === 'ENI' ? "border-emerald-500 ring-4 ring-emerald-50" : "border-[#E2E8F0]")}>
      <h4 className="text-[18px] font-[800] text-[#0F172A] mb-5 flex items-center justify-between">ENI — Simplificado
        {winner === 'ENI' && <span className="bg-emerald-500 text-white text-[10px] font-[800] uppercase px-3 py-1 rounded-full tracking-widest">Melhor Opção</span>}
        {!results.eniSimplificadoDisponivel && <span className="bg-red-100 text-red-700 text-[10px] font-[800] uppercase px-3 py-1 rounded-full tracking-widest">Indisponível &gt;200k</span>}
        {!eniAplicavel && <span className="bg-red-100 text-red-700 text-[10px] font-[800] uppercase px-3 py-1 rounded-full tracking-widest">Só 1 pessoa / empresa nova</span>}
      </h4>
      <div className="space-y-3 mb-6 flex-1">
        <div className="flex justify-between items-center border-b border-slate-100 pb-2">
          <span className="text-[13px] font-[600] text-slate-600 flex items-center gap-1">IRS Agravado {results.irsJovemDeduction > 0 ? '(c/ IRS Jovem)' : ''} <Tip>IRS extra que a atividade acrescenta: IRS do rendimento total (atual + atividade) menos o IRS só do rendimento atual, menos a dedução por dependentes. O rendimento coletável da atividade = faturação × coeficiente do art.º 31.º CIRS (0,15 a 0,75 conforme a atividade).</Tip></span>
          <span className="text-[15px] font-[700] text-slate-800 font-mono">{ptEur(results.eni.irs)}</span>
        </div>
        {results.depsDeduction > 0 && (
          <div className="flex justify-between items-center border-b border-slate-100 pb-2">
            <span className="text-[13px] font-[600] text-emerald-600 flex items-center gap-1">Ded. Dependentes ({profile.nrDependentes}×) <Tip>Dedução à coleta de IRS por cada dependente do agregado familiar (art.º 78.º-A CIRS). Reduz diretamente o IRS a pagar. Baseia-se no nº de dependentes do perfil do cliente.</Tip></span>
            <span className="text-[15px] font-[700] text-emerald-600 font-mono">- {ptEur(results.depsDeduction)}</span>
          </div>
        )}
        <div className="flex justify-between items-center border-b border-slate-100 pb-2">
          <span className="text-[13px] font-[600] text-slate-600 flex items-center gap-1">Seg. Social (21,4%) <Tip>Contribuição do trabalhador independente para a Segurança Social: 21,4% sobre a base de incidência, que é 70% da faturação (serviços) ou 20% (bens) — art.º 162.º CRCSPSS. Isento se for atividade complementar com rendimento ≤ 20.000€/ano.</Tip></span>
          <span className="text-[15px] font-[700] text-slate-800 font-mono">{ptEur(results.eni.ss)}</span>
        </div>
        <div className="flex justify-between items-center border-b border-slate-100 pb-2">
          <span className="text-[13px] font-[600] text-slate-600 flex items-center gap-1">Custos & Contabilidade <Tip>Soma dos custos que introduziste: custos fixos anuais (custos fixos/mês × 12) + custos de produção/ano + contabilidade ENI/ano. Tudo dedutível ao rendimento.</Tip></span>
          <span className="text-[15px] font-[700] text-slate-800 font-mono">{ptEur(results.eni.costs)}</span>
        </div>
      </div>
      <div className="bg-slate-50 p-4 rounded-[12px] space-y-2">
        <div className="flex justify-between items-center">
          <span className="text-[11px] font-[700] text-slate-500 uppercase tracking-widest flex items-center gap-1">Net Income Ano 1 <Tip>Net Income = Rendimento Líquido. O que sobra no final do ano após pagar todos os impostos (IRS, SS, IRC) e custos do negócio.</Tip></span>
          <span className="text-[20px] font-[800] text-[#0F172A]">{ptEur(results.eni.net)}</span>
        </div>
        <div className="flex justify-between items-center">
          <span className="text-[11px] font-[700] text-slate-500 uppercase tracking-widest flex items-center gap-1">Cash-Flow Livre Y1 <Tip>Cash-Flow Livre = dinheiro real disponível no final do ano. É o Net Income mais despesas não monetárias (ex: amortizações), menos investimentos. Y1 = Ano 1.</Tip></span>
          <span className="text-[18px] font-[800] text-emerald-600">{ptEur(results.eni.cashFlow)}</span>
        </div>
      </div>
    </div>
  );

  const eniOrgCard = (
    <div className={cn("bg-white border-2 rounded-[20px] p-6 shadow-sm flex flex-col", winner === 'ENI_ORG' ? "border-emerald-500 ring-4 ring-emerald-50" : "border-[#E2E8F0]")}>
      <h4 className="text-[18px] font-[800] text-[#0F172A] mb-5 flex items-center justify-between">ENI — Contab. Organizada
        {winner === 'ENI_ORG' && <span className="bg-emerald-500 text-white text-[10px] font-[800] uppercase px-3 py-1 rounded-full tracking-widest">Melhor Opção</span>}
      </h4>
      <div className="space-y-3 mb-6 flex-1">
        <div className="flex justify-between items-center border-b border-slate-100 pb-2">
          <span className="text-[13px] font-[600] text-slate-600 flex items-center gap-1">Lucro real (rendimento coletável) <Tip>Na contabilidade organizada o IRS incide sobre o LUCRO REAL: faturação menos os custos documentados (fixos, produção, contabilidade e depreciação do investimento) — em vez do coeficiente do regime simplificado. Compensa quando os custos reais são altos.</Tip></span>
          <span className="text-[15px] font-[700] text-slate-800 font-mono">{ptEur(results.eniOrganizada.rendColetavel)}</span>
        </div>
        <div className="flex justify-between items-center border-b border-slate-100 pb-2">
          <span className="text-[13px] font-[600] text-slate-600 flex items-center gap-1">IRS Agravado <Tip>IRS extra que a atividade acrescenta ao rendimento atual, calculado sobre o lucro real (escalões do art. 68.º CIRS), com IRS Jovem e dedução por dependentes quando aplicáveis.</Tip></span>
          <span className="text-[15px] font-[700] text-slate-800 font-mono">{ptEur(results.eniOrganizada.irs)}</span>
        </div>
        <div className="flex justify-between items-center border-b border-slate-100 pb-2">
          <span className="text-[13px] font-[600] text-slate-600 flex items-center gap-1">Seg. Social (21,4%) <Tip>Contribuição de trabalhador independente — igual ao regime simplificado. ⚠ A base de incidência na contabilidade organizada tem nuances a validar pela contabilista.</Tip></span>
          <span className="text-[15px] font-[700] text-slate-800 font-mono">{ptEur(results.eniOrganizada.ss)}</span>
        </div>
        <div className="flex justify-between items-center border-b border-slate-100 pb-2">
          <span className="text-[13px] font-[600] text-slate-600 flex items-center gap-1">Custos considerados <Tip>Custos fixos anuais + custos de produção + contabilidade ENI + 25% do investimento (depreciação, mesma convenção da sociedade). Contabilista certificado é obrigatório neste regime.</Tip></span>
          <span className="text-[15px] font-[700] text-slate-800 font-mono">{ptEur(results.eniOrganizada.custosConsiderados)}</span>
        </div>
      </div>
      <div className="bg-slate-50 p-4 rounded-[12px] space-y-2">
        <div className="flex justify-between items-center">
          <span className="text-[11px] font-[700] text-slate-500 uppercase tracking-widest">Net Income Ano 1</span>
          <span className="text-[20px] font-[800] text-[#0F172A]">{ptEur(results.eniOrganizada.net)}</span>
        </div>
      </div>
      <div className="mt-3 flex items-start gap-2 bg-slate-50 border border-slate-200 rounded-[8px] px-3 py-2">
        <Info className="w-3.5 h-3.5 mt-0.5 shrink-0 text-slate-500" />
        <span className="text-[11px] text-slate-600 font-[500] leading-relaxed">
          Responsabilidade ilimitada (como no simplificado). Obrigatória acima de 200 000 € de faturação; opcional abaixo — compensa com custos reais elevados. ⚠ validar com a contabilista.
        </span>
      </div>
    </div>
  );

  const ldaCard = (
    <div className={cn("bg-white border-2 rounded-[20px] p-6 shadow-sm flex flex-col", winner === 'LDA' ? "border-emerald-500 ring-4 ring-emerald-50" : "border-[#E2E8F0]")}>
      <h4 className="text-[18px] font-[800] text-[#0F172A] mb-2 flex items-center justify-between">
        Sociedade {results.transparenciaFiscal ? '(Transp. Fiscal)' : '(Lda / Unipessoal)'}
        {winner === 'LDA' && <span className="bg-emerald-500 text-white text-[10px] font-[800] uppercase px-3 py-1 rounded-full tracking-widest">Melhor Opção</span>}
      </h4>
      {results.transparenciaFiscal && (
        <div className="mb-4 flex items-center gap-2 bg-purple-50 border border-purple-200 rounded-[8px] px-3 py-2">
          <span className="text-[10px] font-[800] text-purple-700 bg-purple-100 px-2 py-0.5 rounded-full">Art. 6.º CIRC</span>
          <span className="text-[11px] text-purple-800 font-[600]">Empresa sem IRC — lucro tributado como IRS do sócio</span>
        </div>
      )}
      <div className="space-y-3 mb-6 flex-1">
        {results.transparenciaFiscal ? (
          <>
            <div className="flex justify-between items-center border-b border-slate-100 pb-2">
              <span className="text-[13px] font-[600] text-purple-700">IRC (isento — Transparência Fiscal)</span>
              <span className="text-[15px] font-[700] text-purple-700 font-mono">0 €</span>
            </div>
            <div className="flex justify-between items-center border-b border-slate-100 pb-2">
              <span className="text-[13px] font-[600] text-slate-600 flex items-center gap-1">IRS sobre lucro imputado <Tip>Em transparência fiscal (art.º 6.º CIRC) a empresa não paga IRC: o lucro é imputado ao sócio e tributado no IRS dele. Aqui é o IRS extra que o lucro acrescenta ao escalão do sócio.</Tip></span>
              <span className="text-[15px] font-[700] text-slate-800 font-mono">{ptEur(results.transparenciaIRSOnProfit)}</span>
            </div>
          </>
        ) : (
          <div className="flex justify-between items-center border-b border-slate-100 pb-2">
            <span className="text-[13px] font-[600] text-slate-600 flex items-center gap-1">IRC (Lucro: {ptEur(results.lda.profit + results.lda.irc + results.derramaMunicipal)}) <Tip>IRC sobre o lucro da empresa: 15% até 50.000€ de lucro e 19% no excedente (taxas PME, OE 2026). Lucro = faturação − custos − amortizações não aceites − remuneração do gerente − TSU da empresa.</Tip></span>
            <span className="text-[15px] font-[700] text-slate-800 font-mono">{ptEur(results.lda.irc)}</span>
          </div>
        )}
        {results.derramaMunicipal > 0 && (
          <div className="flex justify-between items-center border-b border-slate-100 pb-2">
            <span className="text-[13px] font-[600] text-slate-600 flex items-center gap-1">Derrama Municipal <Tip>Derrama municipal do concelho sobre o lucro tributável (taxa que indicaste). Varia por município, até 1,5%.</Tip></span>
            <span className="text-[15px] font-[700] text-slate-800 font-mono">{ptEur(results.derramaMunicipal)}</span>
          </div>
        )}
        <div className="flex justify-between items-center border-b border-slate-100 pb-2">
          <span className="text-[13px] font-[600] text-slate-600 flex items-center gap-1">TSU (23,75% + 11%) <Tip>Taxa Social Única sobre a remuneração do gerente: 23,75% a cargo da empresa + 11% a cargo do gerente (art.º 53.º CRCSPSS). A remuneração bruta é calculada a partir do que precisa de receber por mês.</Tip></span>
          <span className="text-[15px] font-[700] text-slate-800 font-mono">{ptEur(results.lda.ssComp + results.lda.ssEmp)}</span>
        </div>
        <div className="flex justify-between items-center border-b border-slate-100 pb-2">
          <span className="text-[13px] font-[600] text-slate-600 flex items-center gap-1">Custos & Contabilidade <Tip>Soma dos custos da empresa: custos fixos anuais + custos de produção/ano + contabilidade Lda/ano. Numa Lda a contabilidade organizada é obrigatória.</Tip></span>
          <span className="text-[15px] font-[700] text-slate-800 font-mono">{ptEur(results.lda.costs)}</span>
        </div>
      </div>
      <div className="bg-slate-50 p-4 rounded-[12px] space-y-2">
        <div className="flex justify-between items-center">
          <span className="text-[11px] font-[700] text-slate-500 uppercase tracking-widest flex items-center gap-1">Lucro + Remuneração <Tip>Lucro da empresa depois de IRC mais a remuneração anual do gerente. É o valor total que fica para o sócio-gerente, ANTES de distribuir dividendos (que teriam retenção de 28%).</Tip></span>
          <span className="text-[20px] font-[800] text-[#0F172A]">{ptEur(results.lda.net)}</span>
        </div>
        <div className="flex justify-between items-center">
          <span className="text-[11px] font-[700] text-slate-500 uppercase tracking-widest flex items-center gap-1">Cash-Flow Holding Y1 <Tip>Cash-Flow da sociedade (Holding) = lucro da empresa mais a remuneração do gerente, antes de distribuir dividendos. Y1 = Ano 1.</Tip></span>
          <span className="text-[18px] font-[800] text-[var(--accent)]">{ptEur(results.lda.cashFlow)}</span>
        </div>
        {!results.transparenciaFiscal && results.lda.profit > 0 && (
          <div className="flex justify-between items-center border-t border-slate-200 pt-2">
            <span className="text-[11px] font-[700] text-slate-500 uppercase tracking-widest flex items-center gap-1">Líquido se distribuir dividendos <Tip>O líquido se o sócio levantar todo o lucro como dividendos: lucro após IRC menos 28% de retenção liberatória (CIRS art.71.º), mais a remuneração do gerente.</Tip></span>
            <span className="text-[16px] font-[800] text-slate-700">{ptEur(results.lda.netDistribuido)}</span>
          </div>
        )}
      </div>
      {!results.transparenciaFiscal && results.lda.profit > 0 && (
        <div className="mt-3 flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-[8px] px-3 py-2">
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0 text-amber-600" />
          <span className="text-[11px] text-amber-800 font-[500] leading-relaxed">
            <strong>Lucro + Remuneração = lucro retido na empresa.</strong> Se o sócio retirar o lucro como dividendos, incide retenção de <strong>28%</strong> (CIRS Art. 71.º) — menos <strong>{ptEur(results.lda.impostoDividendos)}</strong>, ficando <strong>{ptEur(results.lda.netDistribuido)}</strong>.
          </span>
        </div>
      )}
    </div>
  );

  const avisosBanner = results.avisos.length > 0 && (
    <div className="bg-amber-50 border border-amber-200 rounded-[16px] p-4 space-y-2">
      {results.avisos.map((a, i) => (
        <div key={i} className="flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-600" />
          <span className="text-[12.5px] text-amber-900 font-[500] leading-relaxed">{a}</span>
        </div>
      ))}
    </div>
  );

  const outrosPanel = (
    <div className="bg-white border border-slate-200 rounded-[20px] p-6 shadow-sm">
      <h4 className="text-[14px] font-[800] uppercase tracking-[1px] text-slate-500 mb-1">Outros enquadramentos a considerar</h4>
      <p className="text-[12px] text-slate-500 font-[500] mb-4">Orientação qualitativa — quando algum fizer sentido, a decisão final é validada pela contabilista.</p>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {results.outros.map((e) => (
          <div key={e.id} className="bg-slate-50 border border-slate-200 rounded-[12px] p-4">
            <div className="text-[13px] font-[800] text-[#0F172A] mb-1">{e.nome}</div>
            <p className="text-[12px] text-slate-600 font-[500] leading-relaxed">{e.quando}</p>
            {e.nota && <p className="text-[11px] text-slate-500 font-[600] mt-1.5">{e.nota}</p>}
          </div>
        ))}
      </div>
    </div>
  );

  const extras = (
    <>
      {(winner === 'ENI' || winner === 'ENI_ORG') && (results.ppc > 0 || results.retencaoFonte > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {results.ppc > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-[16px] p-5">
              <div className="text-amber-800 font-[800] flex items-center gap-2 mb-2 text-[13px]"><Calculator size={15}/> Pagamentos por Conta (PPC) <Tip>Adiantamento do ano seguinte: 80% do imposto do ano anterior (95% se o volume de negócios passar 500 mil €), em 3 prestações (julho, setembro e dezembro). Não há PPC no 1.º ano de atividade nem quando o imposto de referência é igual ou inferior a 200 €. Acerta-se na declaração anual.</Tip></div>
              <p className="text-[12px] text-amber-900 font-[500] mb-3">Pagamentos antecipados em julho, setembro e dezembro.</p>
              <div className="grid grid-cols-2 gap-2">
                <div className="bg-white p-2 rounded-[8px] border border-amber-100 text-center">
                  <div className="text-[10px] text-slate-500 font-[600] uppercase">Por Prestação</div>
                  <div className="text-[14px] font-[800] text-amber-800">{ptEur(results.ppc / 3)}</div>
                </div>
                <div className="bg-white p-2 rounded-[8px] border border-amber-100 text-center">
                  <div className="text-[10px] text-slate-500 font-[600] uppercase">Total Anual</div>
                  <div className="text-[14px] font-[800] text-amber-800">{ptEur(results.ppc)}</div>
                </div>
              </div>
            </div>
          )}
          {results.retencaoFonte > 0 && (
            <div className="bg-blue-50 border border-blue-200 rounded-[16px] p-5">
              <div className="text-blue-800 font-[800] flex items-center gap-2 mb-2 text-[13px]"><Info size={15}/> Retenção na Fonte ENI ({rev > 0 && results.retencaoFonte > 0 ? (results.retencaoFonte / rev * 100).toFixed(1).replace('.', ',') : '0'}%) <Tip>Sobre atividades profissionais do art. 151.º, o cliente retém uma percentagem da fatura e entrega-a ao Estado por conta do teu IRS. Não é imposto extra — é adiantamento que se acerta na declaração anual. Indústria, comércio e serviços genéricos não têm esta retenção por defeito.</Tip></div>
              <div className="grid grid-cols-2 gap-2 mt-3">
                <div className="bg-white p-2 rounded-[8px] border border-blue-100 text-center">
                  <div className="text-[10px] text-slate-500 font-[600] uppercase">Taxa</div>
                  <div className="text-[14px] font-[800] text-blue-800">{rev > 0 && results.retencaoFonte > 0 ? (results.retencaoFonte / rev * 100).toFixed(1).replace('.', ',') : '0'}%</div>
                </div>
                <div className="bg-white p-2 rounded-[8px] border border-blue-100 text-center">
                  <div className="text-[10px] text-slate-500 font-[600] uppercase">Valor / Ano</div>
                  <div className="text-[14px] font-[800] text-blue-800">{ptEur(results.retencaoFonte)}</div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-amber-50 border border-amber-200 rounded-[20px] p-6 shadow-sm">
          <div className="text-amber-800 font-[800] flex items-center gap-2 mb-3"><PieChart size={18}/> Break-Even <Tip>Break-Even = Ponto de Equilíbrio. Valor mínimo de faturação por ano para que o negócio não dê prejuízo (receitas = custos totais).</Tip></div>
          <div className="space-y-2">
            <div className="bg-white p-3 rounded-[8px] flex justify-between items-center border border-amber-100">
              <span className="text-[12px] font-[600] text-slate-500 uppercase">Empresa</span>
              <strong className="font-mono text-[14px]">{ptEur(results.beLda)}<span className="text-[11px] text-slate-400 font-sans">/ano</span></strong>
            </div>
            <div className="bg-white p-3 rounded-[8px] flex justify-between items-center border border-amber-100">
              <span className="text-[12px] font-[600] text-slate-500 uppercase">ENI</span>
              <strong className="font-mono text-[14px]">{ptEur(results.beEni)}<span className="text-[11px] text-slate-400 font-sans">/ano</span></strong>
            </div>
          </div>
        </div>
        <div className="bg-slate-50 border border-[#CBD5E1] rounded-[20px] p-6 shadow-sm flex flex-col">
          <div className="text-slate-800 font-[800] flex items-center gap-2 mb-3"><ShieldAlert size={18}/> Parecer IVA</div>
          <p className="text-[13px] leading-relaxed text-slate-700 font-[500] flex-1">
            {parecerIvaTexto}
          </p>
          {isSeasonal && <div className="mt-3 text-[12px] text-red-600 bg-red-50 p-2 rounded-[6px] font-[600]">⚠ Sazonalidade: Fundo de Maneio pode ser insuficiente nos trimestres sem vendas.</div>}
        </div>
      </div>
    </>
  );

  const resultsContent = (
    <div className="flex flex-col gap-6 lg:gap-8">
      {!simulated || !ready ? <SimGatePlaceholder view="tax" state={initialState} simulated={simulated} /> : <>
      {analiseCompletaBanner}{winnerBanner}{irsChips}
      <div className="text-[11px] font-[800] text-[#64748B] uppercase tracking-[1px]">Folha 5 &amp; 6 — Enquadramento Tático (Resultados)</div>
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">{eniCard}{ldaCard}</div>
      {extras}</>
    }
    </div>
  );

const taxInputs = (
    <div className="space-y-6">
      {folha1}
      {folha2}
      {folha3}
      {folha4}
    </div>
  );

  const taxResults = resultsContent;



  // ── Análise completa 2026 (desenho da contabilista): validação jurídica +
  //    comparação económica por cenários elegíveis. Vista própria, persistida. ──
  if (vistaCompleta) {
    // Auto-preenche tudo o que o SAF-T da empresa ativa permitir (vendas,
    // serviços, gastos, TA, balanço); o que o utilizador guardou prevalece.
    const empId = getCurrentEmpresaId();
    const emp = empId ? listEmpresas().find(e => e.id === empId) ?? null : null;
    const saft = seedEnqFromSaft(emp, profile);
    const rendSeed = coefArt31Derivado === 0.15
      ? { vendas: rev, servicosProf: 0, outrosServicos: 0, subsidiosExploracao: 0, restantes: 0 }
      : coefArt31Derivado === 0.75
        ? { vendas: 0, servicosProf: rev, outrosServicos: 0, subsidiosExploracao: 0, restantes: 0 }
        : coefArt31Derivado === 0.35
          ? { vendas: 0, servicosProf: 0, outrosServicos: rev, subsidiosExploracao: 0, restantes: 0 }
          : { vendas: isServicesEfetivo ? 0 : rev, servicosProf: isServicesEfetivo ? rev : 0, outrosServicos: 0, subsidiosExploracao: 0, restantes: 0 };
    const regimeIvaAtualSeed = (profile?.regimeIva === 'normal_mensal' ? 'mensal'
      : profile?.regimeIva === 'normal_trimestral' ? 'trimestral'
      : profile?.regimeIva === 'isento' ? 'isento'
      : profile?.regimeIva === 'pequenos_retalhistas' ? 'pequenos_retalhistas' : '') as InputEnq2026['regimeIvaAtual'];
    const seed: Partial<InputEnq2026> = {
      rend: rendSeed,
      faturacaoAnoAnterior: rev,
      gastosReais: fixedMo * 12 + varYr,
      remGerenteMensal: monthlyNeed,
      outrosRendimentos: currentInc,
      nrDependentes: profile?.nrDependentes ?? 0,
      taxaDerramaMunicipal,
      accMensalSimplificado: accMoEni,
      accMensalOrganizada: accMoLda || 100,
      // anosAtividadeDerivado: 0 = 1.º ano, 1 = 2.º ano, ≥2 = 3.º ou seguinte.
      anoAtividade: anosAtividadeDerivado <= 0 ? 1 : anosAtividadeDerivado === 1 ? 2 : 3,
      idade: profile?.idade ?? 0,
      beneficioJovem: profile?.beneficioJovem ?? false,
      nrSocios,
      transparenciaFiscal,
      regimeIvaAtual: regimeIvaAtualSeed,
      municipio: profile?.localidade ?? '',
      // Regimes especiais de IVA da ficha: retalho (atividade de bens) e volume
      // de compras (custos.mercadorias) — sem voltar a pedir o que a ficha sabe.
      atividadeRetalho: profile?.atividadePrincipal === 'bens' || profile?.atividadePrincipal === 'vendas_restauracao',
      volumeComprasAnoAnterior: profile?.custos?.mercadorias && profile.custos.mercadorias > 0 ? profile.custos.mercadorias : undefined,
      ...saft.seed,
      ...(enq2026 as Partial<InputEnq2026> | undefined ?? {}),
    };
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
        <EnquadramentoCompleto
          value={seed}
          saftPreenchidos={saft.preenchidos}
          onChange={(patch) => setState({ enq2026: { ...seed, ...patch } as Record<string, unknown> })}
          onVoltar={() => setState({ vistaCompleta: false })}
        />
      </div>
    );
  }

  if (flowMode) {
    return (
      <FlowWizard
        open={flowMode}
        onClose={exitFlow}
        title="Estudo de Negócio"
        icon={Calculator}
        steps={steps}
        resultsStep={{ label: 'Resultados do Estudo', description: 'Comparação ENI vs Lda com base nos dados introduzidos.', render: (!simulated || !ready) ? <SimGatePlaceholder view="tax" state={initialState} simulated={simulated} /> : resultsContent }}
        state={initialState}
        setState={setState}
      />
    );
  }

  if (!vistaCompleta && !flowMode) {
    return (
      <SimTwoStep
        title="Estudo de Negócio"
        subtitle="Enquadramento fiscal ENI vs Sociedade — OE 2026"
        view="tax"
        state={initialState}
        simulated={simulated}
        ready={ready}
        onSimulate={() => setSimulated(true)}
        onBack={() => setSimulated(false)}
        inputs={taxInputs}
        results={taxResults}
      />
    );
  }

  /* ════════════════════════════════════════════════
     MODE 0 — SPLIT (left inputs / right results)
  ════════════════════════════════════════════════ */
  if (simMode === 'split') {
    return (
      // Split só a partir de xl (1280px): em tablet (768–1279) os dois painéis
      // lado-a-lado ficavam com ~300px cada — textos partidos e valores cortados.
      // Abaixo de xl: coluna única (form em cima, resultados abaixo).
      <div className="overflow-y-auto xl:overflow-hidden xl:h-full xl:flex xl:flex-row bg-[#F5F7FA]">
        <div data-print="form" className="xl:w-[460px] shrink-0 bg-white border-b border-[#E2E8F0] xl:border-b-0 xl:border-r xl:overflow-y-auto xl:h-full flex flex-col">
          <div className="p-6 md:p-8 flex items-center justify-between sticky top-0 bg-white/90 backdrop-blur-md z-20 border-b border-[#F1F5F9]">
            <div>
              <h2 className="text-[20px] font-[800] tracking-[-0.5px] text-[#0F172A]">Estudo 360</h2>
              <div className="text-[11px] font-[700] uppercase tracking-[1px] text-[#4F46E5] mt-1">Estudo de Negócio • OE 2026</div>
            </div>
            <div className="flex items-center gap-2">
              {simulated && ready && <SimulatorPrintButton />}
              <button onClick={resetAll} className="p-2 text-slate-400 hover:text-slate-800 hover:bg-slate-100 rounded-[8px] transition-colors" title="Repor"><RefreshCw size={18} /></button>
            </div>
          </div>
          <div className="p-6 md:p-8 space-y-10">
            {folha1}{folha2}{folha3}{folha4}
            <SimGateBar view="tax" state={initialState} simulated={simulated} onSimulate={() => setSimulated(true)} />
          </div>
        </div>

        <div className="flex-1 p-4 sm:p-6 xl:p-10 xl:overflow-y-auto xl:h-full w-full flex flex-col gap-6 lg:gap-8 max-w-7xl mx-auto">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-[32px] md:text-[40px] font-[800] tracking-[-1.5px] text-[#0F172A] leading-[1.1]">Dashboard Decision Financeiro</h1>
              <p className="text-[15px] font-[500] text-[#64748B] mt-1">Cálculo preditivo OE 2026.</p>
            </div>
          </div>
          {resultsContent}
        </div>
      </div>
    );
  }

  /* ════════════════════════════════════════════════
     MODE 1 — STACKED  /* ════════════════════════════════════════════════
     MODE 1 — STACKED (inputs 2×2 grid, results below)
  ════════════════════════════════════════════════ */
  if (simMode === 'stacked') {
    return (
      <div className="h-full overflow-y-auto bg-[#F0F4F8]">
        {/* Sticky summary bar */}
        <div className="sticky top-0 z-20 bg-[#111827] text-white px-6 py-3 flex items-center gap-6 shadow-lg">
          <span className="text-[11px] font-[900] uppercase tracking-[2px] px-3 py-1 rounded-full bg-emerald-600">{winner}</span>
          <div className="flex gap-6 text-[12px]">
            <span className="text-slate-400">ENI: <strong className="text-white">{ptEur(results.eni.net)}</strong></span>
            <span className="text-slate-400">LDA: <strong className="text-white">{ptEur(results.lda.net)}</strong></span>
            <span className="text-slate-400">Δ: <strong className="text-amber-400">{ptEur(diff)}</strong></span>
          </div>
          <button onClick={resetAll} className="ml-auto text-slate-400 hover:text-white p-1 rounded transition-colors"><RefreshCw size={16} /></button>
        </div>

        <div className="p-6 space-y-6 max-w-7xl mx-auto">
          <h2 className="text-[18px] font-[800] text-[#0F172A]">Dados de Entrada</h2>

          {/* 2×2 grid of input cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {[folha1, folha2, folha3, folha4].map((section, i) => (
              <div key={i} className="bg-white rounded-[20px] border border-slate-200 p-6 shadow-sm">{section}</div>
            ))}
          </div>

          <h2 className="text-[18px] font-[800] text-[#0F172A] pt-4">Resultados</h2>
          {!simulated || !ready ? <SimGatePlaceholder view="tax" state={initialState} simulated={simulated} /> : <>
          {analiseCompletaBanner}{winnerBanner}{irsChips}{avisosBanner}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">{eniCard}{eniOrgCard}{ldaCard}</div>
          {extras}
          {outrosPanel}</>}
        </div>
      </div>
    );
  }

  /* ════════════════════════════════════════════════
     MODE 2 — MOSAIC (3-col card grid, all mixed)
  ════════════════════════════════════════════════ */
  if (simMode === 'mosaic') {
    return (
      <div className="h-full overflow-y-auto bg-[#F0FDF4] p-5">
        <div className="max-w-7xl mx-auto">
          {/* Header row */}
          <div className="flex items-center gap-4 mb-5">
            <h1 className="text-[22px] font-[800] text-[#064E3B] tracking-tight">Enquadramento Fiscal 2026</h1>
            <div className="ml-auto px-4 py-1.5 rounded-full text-[12px] font-[800] uppercase tracking-wider bg-emerald-600 text-white">
              {winner === 'LDA' ? 'Sociedade vence' : 'ENI vence'} por {ptEur(diff)}
            </div>
            <button onClick={resetAll} className="p-2 rounded-[8px] text-slate-500 hover:text-slate-900 hover:bg-white transition-colors"><RefreshCw size={16}/></button>
          </div>

          {/* Mosaic grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {/* Input cards */}
            <div className="bg-white rounded-[20px] border border-emerald-100 p-5 shadow-sm">{folha1}</div>
            <div className="bg-white rounded-[20px] border border-emerald-100 p-5 shadow-sm">{folha2}</div>

            {/* Winner summary card */}
            <div className="rounded-[20px] p-5 shadow-sm bg-emerald-600 text-white">
              <div className="text-[11px] font-[800] uppercase tracking-[2px] opacity-80 mb-2">Regime Ideal</div>
              <div className="text-[28px] font-[900] leading-none mb-3">{winner === 'LDA' ? 'Sociedade' : 'ENI'}</div>
              <div className="space-y-2 opacity-90">
                <div className="flex justify-between text-[13px]"><span>ENI Net</span><strong>{ptEur(results.eni.net)}</strong></div>
                <div className="flex justify-between text-[13px]"><span>LDA Net</span><strong>{ptEur(results.lda.net)}</strong></div>
                <div className="h-px bg-white/30 my-1" />
                <div className="flex justify-between text-[13px]"><span>Vantagem</span><strong>{ptEur(diff)}</strong></div>
              </div>
              {irsChips && <div className="mt-4 text-[11px] opacity-80">✓ Benefícios fiscais ativos</div>}
            </div>

            <div className="bg-white rounded-[20px] border border-emerald-100 p-5 shadow-sm">{folha3}</div>
            <div className="bg-white rounded-[20px] border border-emerald-100 p-5 shadow-sm">{folha4}</div>

            {/* Break-even card */}
            <div className="bg-amber-50 rounded-[20px] border border-amber-200 p-5 shadow-sm">
              <div className="text-[13px] font-[800] text-amber-800 mb-4 flex items-center gap-2"><PieChart size={16}/> Break-Even <Tip>Break-Even = Ponto de Equilíbrio. Faturação mínima anual para não ter prejuízo.</Tip></div>
              <div className="space-y-3">
                <div className="bg-white rounded-[12px] p-3 border border-amber-100">
                  <div className="text-[10px] text-slate-500 uppercase font-[700]">Empresa</div>
                  <div className="text-[20px] font-[800] text-amber-800">{ptEur(results.beLda)}</div>
                </div>
                <div className="bg-white rounded-[12px] p-3 border border-amber-100">
                  <div className="text-[10px] text-slate-500 uppercase font-[700]">ENI</div>
                  <div className="text-[20px] font-[800] text-amber-800">{ptEur(results.beEni)}</div>
                </div>
              </div>
            </div>

            {/* ENI card */}
            <div className="md:col-span-2 xl:col-span-1">{eniCard}</div>
            <div className="md:col-span-2 xl:col-span-1">{eniOrgCard}</div>
            {/* LDA card */}
            <div className="md:col-span-2 xl:col-span-1">{ldaCard}</div>

            {/* IVA advisory */}
            <div className="bg-slate-50 rounded-[20px] border border-slate-200 p-5 shadow-sm">
              <div className="text-[13px] font-[800] text-slate-800 mb-3 flex items-center gap-2"><ShieldAlert size={16}/> Parecer IVA</div>
              <p className="text-[13px] text-slate-700 font-[500] leading-relaxed">
                {parecerIvaTexto}
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  /* ════════════════════════════════════════════════
     MODE 3 — COMPACT (narrow single column, dense)
  ════════════════════════════════════════════════ */
  if (simMode === 'compact') {
    const compactInput = "w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-[6px] text-[13px] font-[600] text-[#0F172A] focus:border-slate-500 outline-none";
    const compactLbl = "text-[10px] font-[700] uppercase tracking-[0.5px] text-slate-500";
    return (
      <div className="h-full overflow-y-auto bg-white">
        <div className="max-w-2xl mx-auto px-4 py-4 space-y-3">
          {/* Compact header */}
          <div className="flex items-center justify-between pb-2 border-b border-slate-100">
            <h2 className="text-[16px] font-[800] text-[#0F172A]">Enquadramento Fiscal</h2>
            <button onClick={resetAll} className="p-1.5 rounded text-slate-400 hover:text-slate-700 transition-colors"><RefreshCw size={14}/></button>
          </div>

          {/* Compact results summary */}
          <div className="bg-[#0F172A] rounded-[16px] p-4 grid grid-cols-3 gap-3 text-white">
            <div className="text-center">
              <div className="text-[10px] uppercase font-[700] opacity-60 mb-1">Regime</div>
              <div className="text-[14px] font-[900] px-2 py-0.5 rounded-full inline-block bg-emerald-500">{winner}</div>
            </div>
            <div className="text-center">
              <div className="text-[10px] uppercase font-[700] opacity-60 mb-1">ENI Net</div>
              <div className="text-[13px] font-[800]">{ptEur(results.eni.net)}</div>
            </div>
            <div className="text-center">
              <div className="text-[10px] uppercase font-[700] opacity-60 mb-1">LDA Net</div>
              <div className="text-[13px] font-[800]">{ptEur(results.lda.net)}</div>
            </div>
          </div>

          {/* Compact input fields */}
          {[
            { title: 'Promotor', icon: <I1 size={14} className="inline mr-1"/>, content: (
              <div className="grid grid-cols-2 gap-2">
                <div className="col-span-2"><label className={compactLbl}>Situação <Tip>A sua situação de trabalho atual: se é trabalhador por conta de outrem (empregado), empresário, reformado, etc.</Tip></label>
                  <select value={profSit} onChange={e=>setState({profSit: e.target.value})} className={compactInput}>
                    <option value="tco">TCO</option><option value="desempregado">Desempregado</option><option value="outro">ENI</option>
                  </select></div>
                <div><label className={compactLbl}>Idade <Tip>A sua idade em anos. Afeta o benefício de IRS Jovem (para jovens até 35 anos com isenção parcial de IRS).</Tip></label><input type="number" value={age === 0 ? '' : age} onChange={e=>setState({age: numInput(e.target.value)})} className={compactInput} /></div>
                <div><label className={compactLbl}>Rend. Atual/Ano <Tip>O rendimento bruto que recebe atualmente (antes de impostos e descontos). Serve para comparar o que ganha como empregado vs. empresário.</Tip></label><input type="number" value={currentInc === 0 ? '' : currentInc} onChange={e=>setState({currentInc: numInput(e.target.value)})} className={compactInput} /></div>
                <div><label className={compactLbl}>Subsist./Mês <Tip>Quanto precisa de receber por mês depois de impostos para cobrir as suas despesas pessoais.</Tip></label><input type="number" value={monthlyNeed === 0 ? '' : monthlyNeed} onChange={e=>setState({monthlyNeed: numInput(e.target.value)})} className={compactInput} /></div>
              </div>
            )},
            { title: 'Negócio', icon: <I2 size={14} className="inline mr-1"/>, content: (
              <div className="grid grid-cols-2 gap-2">
                <div><label className={compactLbl}>Tipo <Tip>Se presta serviços (consultoria, design, etc.) ou vende bens/produtos. Afeta a taxa de IVA e o coeficiente de tributação.</Tip></label><select value={isServices ? 'svc' : 'prod'} onChange={e=>setState({isServices: e.target.value==='svc'})} className={compactInput}><option value="svc">Serviços</option><option value="prod">Bens</option></select></div>
                <div><label className={compactLbl}>Público <Tip>B2B significa 'Business to Business': se vende principalmente a outras empresas. B2C é venda ao consumidor final. Afeta a importância do IVA.</Tip></label><select value={b2b ? 'b2b' : 'b2c'} onChange={e=>setState({b2b: e.target.value==='b2b'})} className={compactInput}><option value="b2b">B2B</option><option value="b2c">B2C</option></select></div>
                <div className="col-span-2"><label className={compactLbl}>Faturação Ano 1 <Tip>O total de faturação anual que espera ter (todas as vendas/serviços). É a base para calcular impostos e regime de IVA.</Tip></label><input type="number" value={rev === 0 ? '' : rev} onChange={e=>setState({rev: numInput(e.target.value)})} className={compactInput} /></div>
              </div>
            )},
            { title: 'Investimento', icon: <I3 size={14} className="inline mr-1"/>, content: (
              <div className="grid grid-cols-2 gap-2">
                <div><div className={compactLbl}>Equipamento <Tip>Valor dos equipamentos que vai comprar para o negócio (computadores, máquinas, ferramentas). São considerados investimentos dedutíveis.</Tip><NaoAplicavel ativo={naCampos.includes('invEquip')} onChange={v => setState(patchNaoAplicavel(initialState, 'invEquip', v))} /></div><input type="number" disabled={naCampos.includes('invEquip')} value={naCampos.includes('invEquip') || invEquip === 0 ? '' : invEquip} onChange={e=>setState({invEquip: numInput(e.target.value)})} className={cn(compactInput, naCampos.includes('invEquip') && "opacity-50")} /></div>
                <div><div className={compactLbl}>Licenças <Tip>Valor de licenças de software, patentes ou direitos que vai adquirir para o negócio.</Tip><NaoAplicavel ativo={naCampos.includes('invLic')} onChange={v => setState(patchNaoAplicavel(initialState, 'invLic', v))} /></div><input type="number" disabled={naCampos.includes('invLic')} value={naCampos.includes('invLic') || invLic === 0 ? '' : invLic} onChange={e=>setState({invLic: numInput(e.target.value)})} className={cn(compactInput, naCampos.includes('invLic') && "opacity-50")} /></div>
                <div><div className={compactLbl}>Obras <Tip>Valor de obras de remodelação ou instalação do espaço de trabalho. São investimentos amortizáveis.</Tip><NaoAplicavel ativo={naCampos.includes('invWorks')} onChange={v => setState(patchNaoAplicavel(initialState, 'invWorks', v))} /></div><input type="number" disabled={naCampos.includes('invWorks')} value={naCampos.includes('invWorks') || invWorks === 0 ? '' : invWorks} onChange={e=>setState({invWorks: numInput(e.target.value)})} className={cn(compactInput, naCampos.includes('invWorks') && "opacity-50")} /></div>
                <div><div className={compactLbl}>Fundo Maneio <Tip>Dinheiro de reserva para pagar despesas correntes antes de receber dos clientes. Garante liquidez inicial.</Tip><NaoAplicavel ativo={naCampos.includes('invFundo')} onChange={v => setState(patchNaoAplicavel(initialState, 'invFundo', v))} /></div><input type="number" disabled={naCampos.includes('invFundo')} value={naCampos.includes('invFundo') || invFundo === 0 ? '' : invFundo} onChange={e=>setState({invFundo: numInput(e.target.value)})} className={cn(compactInput, naCampos.includes('invFundo') && "opacity-50")} /></div>
              </div>
            )},
            { title: 'Custos', icon: <I4 size={14} className="inline mr-1"/>, content: (
              <div className="grid grid-cols-2 gap-2">
                <div><div className={compactLbl}>Fixos/Mês <Tip>Despesas que paga todos os meses independentemente de faturar (renda, internet, seguro). São sempre dedutíveis.</Tip><NaoAplicavel ativo={naCampos.includes('fixedMo')} onChange={v => setState(patchNaoAplicavel(initialState, 'fixedMo', v))} /></div><input type="number" disabled={naCampos.includes('fixedMo')} value={naCampos.includes('fixedMo') || fixedMo === 0 ? '' : fixedMo} onChange={e=>setState({fixedMo: numInput(e.target.value)})} className={cn(compactInput, naCampos.includes('fixedMo') && "opacity-50")} /></div>
                <div><div className={compactLbl}>Prod./Ano <Tip>Despesas que variam com o volume de negócio (fornecedores, matérias-primas, publicidade).</Tip><NaoAplicavel ativo={naCampos.includes('varYr')} onChange={v => setState(patchNaoAplicavel(initialState, 'varYr', v))} /></div><input type="number" disabled={naCampos.includes('varYr')} value={naCampos.includes('varYr') || varYr === 0 ? '' : varYr} onChange={e=>setState({varYr: numInput(e.target.value)})} className={cn(compactInput, naCampos.includes('varYr') && "opacity-50")} /></div>
                <div><label className={compactLbl}>Cont. Lda/Mês <Tip>Custo mensal de contratar um contabilista para uma Lda. A contabilidade organizada é obrigatória para empresas.</Tip></label><input type="number" value={accMoLda === 0 ? '' : accMoLda} onChange={e=>setState({accMoLda: numInput(e.target.value)})} className={compactInput} /></div>
                <div><label className={compactLbl}>Cont. ENI/Mês <Tip>Custo mensal de contratar um contabilista para um ENI (Empresário em Nome Individual).</Tip></label><input type="number" value={accMoEni === 0 ? '' : accMoEni} onChange={e=>setState({accMoEni: numInput(e.target.value)})} className={compactInput} /></div>
              </div>
            )},
          ].map(({ title, icon, content }, i) => (
            <div key={i} className="border border-slate-100 rounded-[12px] p-3">
              <div className="text-[12px] font-[800] text-[var(--accent)] mb-2">{icon}{title}</div>
              {content}
            </div>
          ))}

          {/* Full results */}
          <div className="pt-2 space-y-3">
            {analiseCompletaBanner}{winnerBanner}
            {irsChips}
            {avisosBanner}
            <div className="grid grid-cols-1 gap-4">{eniCard}{eniOrgCard}{ldaCard}</div>
            {extras}
            {outrosPanel}
          </div>
        </div>
      </div>
    );
  }

  /* ════════════════════════════════════════════════
     MODE 4 — HERO (dark results top, form below)
  ════════════════════════════════════════════════ */
  return (
    <motion.div
      className="h-full flex flex-col overflow-hidden"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: [0.32, 0.72, 0, 1] }}
    >
      {/* Hero — dark top panel */}
      <motion.div
        className="bg-[#1C1917] shrink-0 px-8 py-6 text-white"
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, delay: 0.05, ease: [0.32, 0.72, 0, 1] }}
      >
        <div className="max-w-6xl mx-auto">
          <div className="flex items-start justify-between mb-4">
            <div>
              <div className="text-[11px] font-[800] uppercase tracking-[3px] text-stone-500 mb-1">Regime Ideal • OE 2026</div>
              <h1 className="text-[36px] font-[900] tracking-tight text-white leading-none">
                {winner === 'LDA' ? 'Sociedade Lda/Unipessoal' : 'Trabalhador Independente'}
                <span className="ml-3 text-[#D97706] text-[28px]">↑ {ptEur(diff)}</span>
              </h1>
            </div>
            <div className="flex items-center gap-2">
              <button onClick={resetAll} className="mt-1 p-2 rounded-[8px] text-stone-400 hover:text-white hover:bg-stone-800 transition-colors"><RefreshCw size={16}/></button>
            </div>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {[
              { label: 'ENI Net/Ano', value: ptEur(results.eni.net), highlight: winner === 'ENI' },
              { label: 'LDA no bolso/ano', value: ptEur(results.lda.netDistribuido), highlight: winner === 'LDA' },
              { label: 'Break-Even ENI', value: ptEur(results.beEni), highlight: false, tip: 'Ponto de equilíbrio como Trabalhador Independente: faturação mínima para não ter prejuízo.' },
              { label: 'Break-Even LDA', value: ptEur(results.beLda), highlight: false, tip: 'Ponto de equilíbrio como Sociedade Lda: faturação mínima para não ter prejuízo.' },
            ].map(({ label, value, highlight, tip }) => (
              <div key={label} className={cn("rounded-[12px] p-4", highlight ? "bg-[#D97706]/20 border border-[#D97706]/40" : "bg-stone-800 border border-stone-700")}>
                <div className="text-[10px] font-[700] uppercase tracking-[1px] text-stone-400 mb-1 flex items-center gap-1">{label}{tip && <Tip>{tip}</Tip>}</div>
                <div className={cn("text-[20px] font-[900]", highlight ? "text-[#D97706]" : "text-white")}>{value}</div>
              </div>
            ))}
          </div>
        </div>
      </motion.div>

      {/* Form area — light, scrollable */}
      <div className="flex-1 overflow-y-auto bg-[#F5F5F4]">
        <div className="max-w-6xl mx-auto p-6 grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="bg-white rounded-[20px] border border-stone-200 p-6 shadow-sm">{folha1}</div>
          <div className="bg-white rounded-[20px] border border-stone-200 p-6 shadow-sm">{folha2}</div>
          <div className="bg-white rounded-[20px] border border-stone-200 p-6 shadow-sm">{folha3}</div>
          <div className="bg-white rounded-[20px] border border-stone-200 p-6 shadow-sm">{folha4}</div>

          <div className="md:col-span-2 space-y-4">
            {irsChips}
            {avisosBanner}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">{eniCard}{eniOrgCard}{ldaCard}</div>
            {extras}
            {outrosPanel}
          </div>
        </div>
      </div>
    </motion.div>
  );
}
