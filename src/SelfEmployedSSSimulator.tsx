import { motion } from 'motion/react';
import { numInput, intInput } from './lib/inputGuards';
import React, { useMemo } from 'react';
import { calcSelfSSContribution } from './lib/pt2026';
import { cn } from './lib/utils';
import { ShieldCheck, Wallet, AlertTriangle, Calendar } from 'lucide-react';
import { useTheme } from './ThemeContext';
import { Tip } from './Tip';
import { FlowWizard, type FlowStep } from './FlowWizard';
import { useFlowMode } from './AnimatedPage';
import { SimulatorPrintButton } from './SimulatorPrint';
import { RequiredMark, SimGatePlaceholder } from './components/SimGateBar';
import { SimTwoStep } from './components/SimTwoStep';
import { isSimReady } from './lib/simRequired';

interface SSState {
  income: number;
  regime: 'general' | 'simplified';
  tipoRendimento: 'servicos' | 'bens';
  primeiroAno: boolean;
  ajusteBasePct?: number;
  acumulaDependente?: boolean;
}

interface Props {
  initialState: SSState;
  onStateChange: (state: SSState) => void;
}

export default function SelfEmployedSSSimulator({ initialState, onStateChange }: Props) {
  const { income, tipoRendimento, primeiroAno } = initialState;
  const sState = initialState as any;
  const [simulated, setSimulated] = React.useState(false);
  const ready = isSimReady('selfss', sState);
  React.useEffect(() => { if (!ready) setSimulated(false); }, [ready]);

  const setState = (updates: Partial<SSState>) => {
    onStateChange({ ...initialState, ...updates });
  };

  const { flowMode, exitFlow } = useFlowMode();

  const result = useMemo(() => {
    if (income > 0) {
      return calcSelfSSContribution(income, tipoRendimento, primeiroAno, {
        ajustePct: initialState.ajusteBasePct ?? 0,
        acumulaDependente: initialState.acumulaDependente ?? false,
      });
    }
    return null;
  }, [income, tipoRendimento, primeiroAno, initialState.ajusteBasePct, initialState.acumulaDependente]);

  const inputClass = "w-full pl-[16px] pr-[16px] py-[12px] bg-[#F5F7FA] border-2 border-[#E2E8F0] rounded-[8px] text-[15px] font-[600] text-[#0F172A] focus:border-[#0F172A] transition-all outline-none";
  const labelClass = "block text-[11px] font-[700] uppercase tracking-[1px] text-[#64748B] mb-[8px]";

  const ptEur = (v: number) => new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' }).format(v || 0);
  const ptEurSigned = (v: number) => new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', signDisplay: 'exceptZero' }).format(v || 0);
  const { simMode } = useTheme();
  const outerCls = { split: "overflow-y-auto xl:overflow-hidden xl:h-full xl:grid xl:grid-cols-[400px_1fr] bg-[#F5F7FA] text-[#1E293B]", stacked: "h-full flex flex-col bg-[#F0F4F8] text-[#1E293B] overflow-y-auto", mosaic: "h-full bg-[#F0FDF4] text-[#1E293B] md:grid md:grid-cols-2 gap-4 p-4", compact: "h-full overflow-y-auto bg-white text-[#1E293B]", hero: "h-full flex md:flex-row-reverse overflow-hidden bg-[#F5F5F4] text-[#1E293B]" }[simMode];
  const leftCls = { split: "bg-white border-b border-[#E2E8F0] xl:border-b-0 xl:border-r xl:overflow-y-auto p-4 sm:p-6 xl:p-[40px] flex flex-col gap-5 xl:gap-[32px] xl:h-full", stacked: "bg-white border-b-2 border-[#E2E8F0] p-6 flex flex-col gap-6", mosaic: "bg-white rounded-[20px] border border-emerald-100 shadow-sm overflow-y-auto p-5 flex flex-col gap-5 h-full", compact: "max-w-xl mx-auto p-4 pb-0 w-full", hero: "md:w-[420px] shrink-0 bg-white border-l border-[#E2E8F0] overflow-y-auto p-6 flex flex-col gap-5 h-full" }[simMode];
  const rightCls = { split: "p-4 sm:p-6 xl:p-[40px] xl:overflow-y-auto xl:h-full max-w-7xl mx-auto w-full flex flex-col gap-5 xl:gap-[32px]", stacked: "p-6 flex flex-col gap-6 max-w-7xl mx-auto w-full", mosaic: "bg-white rounded-[20px] border border-emerald-100 shadow-sm overflow-y-auto p-5 flex flex-col gap-5 h-full", compact: "max-w-xl mx-auto p-4 pt-2 w-full border-t border-slate-100", hero: "flex-1 p-6 md:p-[40px] overflow-y-auto flex flex-col gap-5" }[simMode];

  const steps: FlowStep<SSState>[] = [
    {
      id: 'rendimento',
      label: 'Rendimento Mensal *',
      description: 'Indique o rendimento mensal que serve de base para o cálculo da SS.',
      render: (st, setSt) => (
        <div>
          <label className={labelClass}>Rendimento Mensal (€) <Tip>O rendimento que serve de base para calcular a contribuição de SS. Para prestadores de serviços, são os honorários mensais. Para comerciantes, é o lucro.</Tip></label>
          <div className="relative">
            <Wallet className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-[#64748B]" />
            <input
              type="number"
              min="0"
              step="0.01"
              value={st.income === 0 ? '' : st.income}
              onChange={e => setSt({ income: numInput(e.target.value) })}
              className={cn(inputClass, "campo-com-icone-lg")}
              required
            />
          </div>
        </div>
      ),
    },
    {
      id: 'tipo_rendimento',
      label: 'Tipo de Rendimento',
      description: 'Escolha se presta serviços ou vende bens/produtos.',
      render: (st, setSt) => (
        <div>
          <label className={labelClass}>Tipo de Rendimento <Tip>Se vende serviços (consultor, designer, advogado) ou bens/produtos. A taxa de SS pode variar conforme o tipo.</Tip></label>
          <select value={st.tipoRendimento} onChange={e => setSt({ tipoRendimento: e.target.value as 'servicos' | 'bens' })} className={inputClass}>
            <option value="servicos">Prestação de Serviços (base 70%)</option>
            <option value="bens">Venda de Bens (base 20%)</option>
          </select>
        </div>
      ),
    },
    {
      id: 'primeiro_ano',
      label: 'Primeiro Ano de Atividade',
      description: 'Novos trabalhadores independentes têm isenção no 1.º ano.',
      render: (st, setSt) => (
        <label className={cn(
          "flex items-start gap-4 p-5 border-2 rounded-[16px] cursor-pointer transition-colors",
          st.primeiroAno ? "border-emerald-400 bg-emerald-50" : "border-[#E2E8F0] hover:border-[#CBD5E1]"
        )}>
          <input
            type="checkbox"
            checked={st.primeiroAno}
            onChange={e => setSt({ primeiroAno: e.target.checked })}
            className="mt-1 w-5 h-5 accent-emerald-600"
          />
          <div>
            <span className="text-[14px] font-[700] text-[#0F172A] block">Primeiro Ano de Atividade <Tip>No primeiro ano como independente, pode haver isenção de SS durante alguns meses.</Tip></span>
            <span className="text-[12px] text-[#64748B] font-[500] leading-snug mt-1 block">
              Isenção total de contribuições no 1.º ano (Art. 164.º CRCSPSS). Aplica-se a novos inscritos na SS como trabalhadores independentes.
            </span>
          </div>
        </label>
      ),
    },
    {
      id: 'opcoes_base',
      label: 'Opções de Base',
      description: 'Ajuste voluntário da base e acumulação com trabalho dependente.',
      render: (st, setSt) => (
        <div className="space-y-[20px]">
          <div>
            <label className={labelClass}>Ajuste da base (%) <Tip>Opção legal de fixar o rendimento relevante superior ou inferior até 25%, em escalões de 5% (CRCSPSS art. 164.º). Só no regime simplificado.</Tip></label>
            <select value={st.ajusteBasePct ?? 0} onChange={e => setSt({ ajusteBasePct: Number(e.target.value) })} className={inputClass}>
              {[-25, -20, -15, -10, -5, 0, 5, 10, 15, 20, 25].map(v => <option key={v} value={v}>{v > 0 ? `+${v}%` : `${v}%`}</option>)}
            </select>
          </div>
          <label className={cn(
            "flex items-start gap-4 p-5 border-2 rounded-[16px] cursor-pointer transition-colors",
            st.acumulaDependente ? "border-emerald-400 bg-emerald-50" : "border-[#E2E8F0] hover:border-[#CBD5E1]"
          )}>
            <input type="checkbox" checked={st.acumulaDependente ?? false} onChange={e => setSt({ acumulaDependente: e.target.checked })} className="mt-1 w-5 h-5 accent-emerald-600" />
            <div>
              <span className="text-[14px] font-[700] text-[#0F172A] block">Acumula com trabalho dependente</span>
              <span className="text-[12px] text-[#64748B] font-[500] leading-snug mt-1 block">Com rendimento relevante mensal ≥ 4×IAS, contribui só sobre o excesso (art. 163.º n.º 4) e a opção de ajuste não se aplica.</span>
            </div>
          </label>
        </div>
      ),
    },
  ];

  const resultsBody = (
    <>
      {/* Isenção 1º ano */}
      {primeiroAno && (
        <div className="bg-emerald-50 border-2 border-emerald-300 rounded-[24px] p-[32px] flex items-start gap-6 shadow-sm">
          <div className="bg-emerald-100 text-emerald-600 p-[12px] rounded-[16px] shrink-0">
            <ShieldCheck className="w-[28px] h-[28px]" />
          </div>
          <div>
            <h3 className="text-[20px] font-[800] text-emerald-900 mb-2">Isento no 1.º Ano de Atividade</h3>
            <p className="text-[14px] text-emerald-800 font-[500] leading-relaxed">
              Ao abrigo do <strong>Art. 164.º do CRCSPSS</strong>, novos trabalhadores independentes estão isentos de contribuições para a Segurança Social durante os primeiros 12 meses de atividade. A contribuição começa a ser devida no mês seguinte ao término do período de isenção.
            </p>
            <div className="mt-4 bg-white border border-emerald-200 rounded-[12px] p-4 text-[13px] text-emerald-900 font-[600]">
              Poupança estimada no 1.º ano: <strong className="text-emerald-700">{ptEur(calcSelfSSContribution(income, tipoRendimento, false).anual)}</strong> (contribuições que seriam devidas sem isenção)
            </div>
          </div>
        </div>
      )}

      {!primeiroAno && result && (
        <>
          {/* 4 metric cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-4 gap-[20px]">
            <div className="@container min-w-0 bg-emerald-50 border-2 border-emerald-300 rounded-[24px] p-[20px] md:p-[24px] flex flex-col shadow-sm ring-4 ring-emerald-100">
              <div className="flex items-center gap-[12px] mb-[16px]">
                <div className="shrink-0 bg-emerald-100 text-emerald-600 p-[10px] rounded-[14px]">
                  <Wallet className="w-[20px] h-[20px]" />
                </div>
                <h3 className="text-[14.5px] font-[700] text-[#0F172A] leading-snug min-w-0">Líquido Mensal <Tip>O rendimento que sobra depois de pagar a contribuição mensal à Segurança Social.</Tip></h3>
              </div>
              <div className="text-[clamp(20px,9cqw,28px)] leading-[1.05] font-[800] text-emerald-700 tracking-[-0.5px] tabular-nums mb-[8px] whitespace-nowrap">
                {ptEur(income - result.mensal)}
              </div>
              <p className="text-[12px] text-[#64748B] font-[500]">{ptEur(income)} − {ptEur(result.mensal)}</p>
            </div>

            <div className="@container min-w-0 bg-white border border-[#E2E8F0] rounded-[24px] p-[20px] md:p-[24px] flex flex-col shadow-sm">
              <div className="flex items-center gap-[12px] mb-[16px]">
                <div className="shrink-0 bg-[#EFF6FF] text-[#3B82F6] p-[10px] rounded-[14px]">
                  <Wallet className="w-[20px] h-[20px]" />
                </div>
                <h3 className="text-[14.5px] font-[700] text-[#0F172A] leading-snug min-w-0">SS Mensal <Tip>Estimativa mensal de SS. Na prática a SS é paga trimestralmente, mas este valor dá a ideia do encargo por mês.</Tip></h3>
              </div>
              <div className="text-[clamp(20px,9cqw,28px)] leading-[1.05] font-[800] text-[#3B82F6] tracking-[-0.5px] tabular-nums mb-[8px] whitespace-nowrap">
                {ptEur(result.mensal)}
              </div>
              <p className="text-[12px] text-[#64748B] font-[500]">Estimativa por mês</p>
            </div>

            <div className="@container min-w-0 bg-white border-2 border-[var(--accent)] rounded-[24px] p-[20px] md:p-[24px] flex flex-col shadow-sm ring-4 ring-[var(--accent)]/10">
              <div className="flex items-center gap-[12px] mb-[16px]">
                <div className="shrink-0 bg-[#FDF2F2] text-[var(--accent)] p-[10px] rounded-[14px]">
                  <Calendar className="w-[20px] h-[20px]" />
                </div>
                <h3 className="text-[14.5px] font-[700] text-[#0F172A] leading-snug min-w-0">Trimestral <Tip>O valor a pagar à Segurança Social de 3 em 3 meses. Pagamentos em janeiro, abril, julho e outubro, até ao dia 20.</Tip></h3>
              </div>
              <div className="text-[clamp(20px,9cqw,28px)] leading-[1.05] font-[800] text-[var(--accent)] tracking-[-0.5px] tabular-nums mb-[8px] whitespace-nowrap">
                {ptEur(result.trimestral)}
              </div>
              <p className="text-[12px] text-[#64748B] font-[500]">Valor a pagar cada trimestre</p>
              <div className="mt-3 text-[11px] bg-[#FDF2F2] text-[var(--accent)] font-[700] rounded-[8px] px-3 py-1.5 text-center">
                Jan • Abr • Jul • Out (até dia 20)
              </div>
            </div>

            <div className="@container min-w-0 bg-white border border-[#E2E8F0] rounded-[24px] p-[20px] md:p-[24px] flex flex-col shadow-sm">
              <div className="flex items-center gap-[12px] mb-[16px]">
                <div className="shrink-0 bg-[#ECFDF5] text-[#10B981] p-[10px] rounded-[14px]">
                  <ShieldCheck className="w-[20px] h-[20px]" />
                </div>
                <h3 className="text-[14.5px] font-[700] text-[#0F172A] leading-snug min-w-0">Anual <Tip>O total de contribuições para a Segurança Social durante todo o ano. Útil para planear o orçamento anual.</Tip></h3>
              </div>
              <div className="text-[clamp(20px,9cqw,28px)] leading-[1.05] font-[800] text-[#10B981] tracking-[-0.5px] tabular-nums mb-[8px] whitespace-nowrap">
                {ptEur(result.anual)}
              </div>
              <p className="text-[12px] text-[#64748B] font-[500]">Total para o ano</p>
            </div>
          </div>

          {/* Calculation breakdown */}
          <div className="bg-white border border-[#E2E8F0] rounded-[24px] p-[24px] md:p-[32px] flex flex-col shadow-sm">
            <div className="flex items-center gap-[16px] mb-[24px]">
              <div className="bg-[#EFF6FF] text-[#3B82F6] p-[12px] rounded-[16px]">
                <Wallet className="w-[24px] h-[24px]" />
              </div>
              <h3 className="text-[18px] font-[700] text-[#0F172A]">Detalhes do Cálculo</h3>
            </div>
            <div className="flex-1 space-y-0">
              <div className="flex justify-between gap-3 py-[14px] border-b border-[#F1F5F9] text-[14px] items-start">
                <span className="text-[#64748B] font-[600] min-w-0">Rendimento Mensal <Tip>O rendimento base que declarou, antes de qualquer desconto ou cálculo.</Tip></span>
                <span className="font-[700] font-mono text-[#0F172A] text-right shrink-0">{ptEur(income)}</span>
              </div>
              <div className="flex justify-between gap-3 py-[14px] border-b border-[#F1F5F9] text-[14px] items-start">
                <span className="text-[#64748B] font-[600] min-w-0">Tipo de Rendimento <Tip>Serviços (base 70%) ou bens (base 20%). A diferença está na percentagem do rendimento que serve de base para calcular a SS.</Tip></span>
                <span className="font-[700] font-mono text-[#0F172A] text-right shrink-0">{tipoRendimento === 'servicos' ? 'Serviços (70%)' : 'Bens (20%)'}</span>
              </div>
              <div className="flex justify-between gap-3 py-[14px] border-b border-[#F1F5F9] text-[14px] items-start">
                <span className="text-[#64748B] font-[600] min-w-0">Base de Cálculo (€) <Tip>O valor sobre o qual é aplicada a taxa de SS. Para prestação de serviços é 70% do rendimento; para venda de bens é 20%. A base tem um teto mensal de 12 × IAS.</Tip></span>
                <span className="font-[700] font-mono text-[#0F172A] text-right shrink-0">
                  {ptEur(result.baseCalculo)}
                  {result.baseLimitada && <span className="ml-2 text-[11px] font-[700] text-amber-600">teto 12×IAS</span>}
                </span>
              </div>
              <div className="flex justify-between gap-3 py-[14px] border-b border-[#F1F5F9] text-[14px] items-start">
                <span className="text-[#64748B] font-[600] min-w-0">Taxa SS 2026 <Tip>A taxa que os trabalhadores independentes pagam à Segurança Social em 2026 é 21,4% da base de cálculo.</Tip></span>
                <span className="font-[700] font-mono text-[#0F172A] text-right shrink-0">21,4%</span>
              </div>
              <div className="flex justify-between gap-3 py-[14px] border-b border-[#F1F5F9] text-[14px] items-start">
                <span className="text-[#64748B] font-[600] min-w-0">Mínimo de Contribuição <Tip>Mesmo com rendimentos muito baixos, a SS cobra um mínimo de €20/mês se o rendimento superar o IAS (Indexante dos Apoios Sociais).</Tip></span>
                <span className="font-[700] font-mono text-[#0F172A] text-right shrink-0">€20,00</span>
              </div>
              <div className="flex justify-between gap-3 py-[14px] text-[14px] items-start">
                <span className="text-[#64748B] font-[600] min-w-0">Contribuição Dedutível em IRS <Tip>As contribuições pagas à SS são 100% dedutíveis no IRS Categoria B — reduzem o rendimento sobre o qual paga IRS.</Tip></span>
                <span className="font-[700] font-mono text-emerald-600">Sim (100%)</span>
              </div>
              <div className="flex justify-between py-[14px] border-t-2 border-emerald-100 text-[14px] items-center bg-emerald-50/50 rounded-b-[8px] px-2 -mx-2">
                <span className="text-emerald-900 font-[700]">Rendimento Líquido Mensal <Tip>O que sobra no bolso depois de pagar a contribuição mensal à Segurança Social.</Tip></span>
                <span className="font-[800] font-mono text-emerald-700">{ptEur(income - result.mensal)}</span>
              </div>
              <div className="flex justify-between py-[14px] border-t border-emerald-100 text-[14px] items-center bg-emerald-50/30 rounded-b-[8px] px-2 -mx-2">
                <span className="text-emerald-800 font-[600]">Rendimento Líquido Anual <Tip>O total anual que sobra depois de pagar SS durante todo o ano.</Tip></span>
                <span className="font-[700] font-mono text-emerald-600">{ptEur(income * 12 - result.anual)}</span>
              </div>
            </div>
            <div className="mt-[24px] p-[16px] bg-[#F1F5F9] rounded-[12px] text-[12px] text-[#64748B] font-[500] leading-relaxed">
              <strong>Nota fiscal:</strong> As contribuições para a SS são 100% dedutíveis no IRS em sede de Categoria B. No Regime Simplificado pode deduzir adicionalmente 25% das despesas relacionadas com a atividade.
            </div>
          </div>
        </>
      )}

      {!result && !primeiroAno && (
        <div className="flex-1 flex items-center justify-center">
          <div className="text-center">
            <div className="bg-[#F1F5F9] p-6 rounded-full inline-block mb-4">
              <Wallet className="w-12 h-12 text-[#64748B]" />
            </div>
            <p className="text-[#64748B] text-[16px]">Preencha o rendimento para calcular a contribuição.</p>
          </div>
        </div>
      )}
    </>
  );


  const resultsContent = (
    <>
      <div>
        <h1 className="text-[32px] md:text-[40px] font-[800] leading-[1] md:tracking-[-1.5px] mb-[8px] text-[#0F172A]">Resultados Apurados</h1>
        <p className="text-[16px] text-[#64748B] mb-[8px]">Contribuição à Segurança Social — trabalhador independente.</p>
      </div>
      {resultsBody}
    </>
  );

  const twoStepInputs = (
    <div className="space-y-[24px]">
          <div>
            <label className={labelClass}>Rendimento Mensal (€) <RequiredMark /> <Tip>O rendimento que serve de base para calcular a contribuição de SS. Para prestadores de serviços, são os honorários mensais. Para comerciantes, é o lucro.</Tip></label>
            <div className="relative">
              <Wallet className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-[#64748B]" />
              <input type="number" min="0" step="0.01" value={income === 0 ? '' : income} onChange={e => setState({ income: numInput(e.target.value) })} className={cn(inputClass, "campo-com-icone-lg")} required />
            </div>
          </div>
          <div>
            <label className={labelClass}>Tipo de Rendimento <Tip>Se vende serviços (consultor, designer, advogado) ou bens/produtos. A taxa de SS pode variar conforme o tipo.</Tip></label>
            <select value={tipoRendimento} onChange={e => setState({ tipoRendimento: e.target.value as 'servicos' | 'bens' })} className={inputClass}>
              <option value="servicos">Prestação de Serviços (base 70%)</option>
              <option value="bens">Venda de Bens (base 20%)</option>
            </select>
          </div>
          <label className={cn("flex items-start gap-4 p-5 border-2 rounded-[16px] cursor-pointer transition-colors", primeiroAno ? "border-emerald-400 bg-emerald-50" : "border-[#E2E8F0] hover:border-[#CBD5E1]")}>
            <input type="checkbox" checked={primeiroAno} onChange={e => setState({ primeiroAno: e.target.checked })} className="mt-1 w-5 h-5 accent-emerald-600" />
            <div>
              <span className="text-[14px] font-[700] text-[#0F172A] block">Primeiro Ano de Atividade <Tip>No primeiro ano como independente, pode haver isenção de SS durante alguns meses.</Tip></span>
              <span className="text-[12px] text-[#64748B] font-[500] leading-snug mt-1 block">Isenção total de contribuições no 1.º ano (Art. 164.º CRCSPSS). Aplica-se a novos inscritos na SS como trabalhadores independentes.</span>
            </div>
          </label>
          <div>
            <label className={labelClass}>Ajuste da base (%) <Tip>Opção legal de fixar o rendimento relevante superior ou inferior até 25%, em escalões de 5% (CRCSPSS art. 164.º). Só no regime simplificado.</Tip></label>
            <select value={initialState.ajusteBasePct ?? 0} onChange={e => setState({ ajusteBasePct: Number(e.target.value) })} className={inputClass}>
              {[-25, -20, -15, -10, -5, 0, 5, 10, 15, 20, 25].map(v => <option key={v} value={v}>{v > 0 ? `+${v}%` : `${v}%`}</option>)}
            </select>
          </div>
          <label className={cn("flex items-start gap-4 p-5 border-2 rounded-[16px] cursor-pointer transition-colors", initialState.acumulaDependente ? "border-emerald-400 bg-emerald-50" : "border-[#E2E8F0] hover:border-[#CBD5E1]")}>
            <input type="checkbox" checked={initialState.acumulaDependente ?? false} onChange={e => setState({ acumulaDependente: e.target.checked })} className="mt-1 w-5 h-5 accent-emerald-600" />
            <div>
              <span className="text-[14px] font-[700] text-[#0F172A] block">Acumula com trabalho dependente</span>
              <span className="text-[12px] text-[#64748B] font-[500] leading-snug mt-1 block">Com rendimento relevante mensal ≥ 4×IAS, contribui só sobre o excesso (art. 163.º n.º 4).</span>
            </div>
          </label>
          <div className="p-5 border-2 border-[#E2E8F0] rounded-[16px] bg-[#F5F7FA]">
            <h3 className="text-[12px] font-[800] text-[#0F172A] mb-4">REGRAS 2026 (CRCSPSS)</h3>
            <ul className="text-[13px] text-[#64748B] font-[500] leading-relaxed space-y-2">
              <li>• <strong>Serviços:</strong> 70% do rendimento × 21,4%</li>
              <li>• <strong>Bens:</strong> 20% do rendimento × 21,4%</li>
              <li>• <strong>Mínimo:</strong> €20/mês — também sem rendimentos (art. 163.º n.º 2)</li>
              <li>• <strong>Opções:</strong> ajuste da base ±25% (5% a 5%) e acumulação com trabalho dependente</li>
              <li>• <strong>Teto da base:</strong> 12 × IAS por mês (€6.445,56 em 2026)</li>
              <li>• <strong>Pagamento:</strong> Trimestral (jan, abr, jul, out)</li>
              <li>• <strong>1.º ano:</strong> Isenção total — Art. 164.º CRCSPSS</li>
            </ul>
          </div>
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-[12px]">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
              <div>
                <h4 className="text-[13px] font-[700] text-amber-900 mb-1">Nota Importante</h4>
                <p className="text-[12px] text-amber-800 font-[500] leading-snug">Estes valores são uma estimativa. Na prática, a SS calcula a base trimestralmente com base na média dos 3 meses anteriores. Consulte o Portal da Segurança Social para valores exatos.</p>
              </div>
            </div>
          </div>
    </div>
  );

  if (flowMode) {
    return (
      <FlowWizard
        open={flowMode}
        onClose={exitFlow}
        title="Simulador SS Independente"
        icon={ShieldCheck}
        steps={steps}
        resultsStep={{ label: 'Resultados da Simulação', description: 'Contribuição à Segurança Social — trabalhador independente.', render: (!simulated || !ready) ? <SimGatePlaceholder view="selfss" state={sState} simulated={simulated} /> : resultsContent }}
        state={initialState}
        setState={setState}
      />
    );
  }

  return (
    <SimTwoStep
      title="Simulador SS Independente"
      subtitle="Contribuições de trabalhador independente (ENI) — 21,4% em 2026"
      view="selfss"
      state={sState}
      simulated={simulated}
      ready={ready}
      onSimulate={() => setSimulated(true)}
      onBack={() => setSimulated(false)}
      inputs={twoStepInputs}
      results={resultsBody}
    />
  );
}