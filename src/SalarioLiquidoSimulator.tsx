import { motion } from 'motion/react';
import { numInput, intInput } from './lib/inputGuards';
import React, { useMemo } from 'react';
import { Banknote, User, ChevronDown, ShieldCheck, Euro } from 'lucide-react';
import { cn } from './lib/utils';
import { calcSalarioLiquido, type EstadoCivil, type SalarioParams } from './lib/salario';
import { useTheme } from './ThemeContext';
import { Tip } from './Tip';
import { FlowWizard, type FlowStep } from './FlowWizard';
import { useFlowMode } from './AnimatedPage';
import { SimulatorPrintButton } from './SimulatorPrint';
import { RequiredMark } from './components/SimGateBar';
import { SimTwoStep } from './components/SimTwoStep';
import { isSimReady } from './lib/simRequired';

export interface SalarioState {
  salarioBruto: number;
  estadoCivil: EstadoCivil;
  nrDependentes: number;
  localizacao: 'continente' | 'madeira' | 'acores';
  duodecimos: boolean;
  subsidioAlimentacaoDiario: number;
  tipoSubsidio: 'dinheiro' | 'cartao';
  diasSubsidio: number;
  irsJovem: boolean;
  anosAtividade: number;
  idade: number;
  taxaSeguroTrabalho: number;
  deficiente?: boolean;
  /** Dependentes com incapacidade ≥60% (parcelas adicionais à parcela a abater). */
  nrDependentesDeficientes?: number;
  conjugeDeficiente?: boolean;
}

interface Props {
  initialState: SalarioState;
  onStateChange: (s: SalarioState) => void;
}

export default function SalarioLiquidoSimulator({ initialState, onStateChange }: Props) {
  const s = initialState;
  const [simulated, setSimulated] = React.useState(false);
  const ready = isSimReady('salario', s);
  React.useEffect(() => { if (!ready) setSimulated(false); }, [ready]);
  const setState = (u: Partial<SalarioState>) => onStateChange({ ...s, ...u });
  const { simMode } = useTheme();
  const { flowMode, exitFlow } = useFlowMode();
  const outerCls = { split: "overflow-y-auto xl:overflow-hidden xl:h-full xl:grid xl:grid-cols-[400px_1fr] bg-[#F5F7FA] text-[#1E293B]", stacked: "h-full flex flex-col bg-[#F0F4F8] text-[#1E293B] overflow-y-auto", mosaic: "h-full bg-[#F0FDF4] text-[#1E293B] md:grid md:grid-cols-2 gap-4 p-4", compact: "h-full overflow-y-auto bg-white text-[#1E293B]", hero: "h-full flex md:flex-row-reverse overflow-hidden bg-[#F5F5F4] text-[#1E293B]" }[simMode];
  const leftCls = { split: "bg-white border-b border-[#E2E8F0] xl:border-b-0 xl:border-r xl:overflow-y-auto p-4 sm:p-5 xl:p-[28px] flex flex-col gap-4 xl:gap-[22px] xl:h-full", stacked: "bg-white border-b-2 border-[#E2E8F0] p-6 flex flex-col gap-5", mosaic: "bg-white rounded-[20px] border border-emerald-100 shadow-sm overflow-y-auto p-5 flex flex-col gap-5 h-full", compact: "max-w-xl mx-auto p-4 pb-0 w-full", hero: "md:w-[420px] shrink-0 bg-white border-l border-[#E2E8F0] overflow-y-auto p-6 flex flex-col gap-5 h-full" }[simMode];
  const rightCls = { split: "p-4 sm:p-5 xl:p-[28px] xl:overflow-y-auto xl:h-full flex flex-col gap-4 xl:gap-[16px]", stacked: "p-6 flex flex-col gap-4 max-w-7xl mx-auto w-full", mosaic: "bg-white rounded-[20px] border border-emerald-100 shadow-sm overflow-y-auto p-5 flex flex-col gap-4 h-full", compact: "max-w-xl mx-auto p-4 pt-2 w-full border-t border-slate-100", hero: "flex-1 overflow-y-auto p-6 flex flex-col gap-4" }[simMode];

  const result = useMemo(() => {
    if (s.salarioBruto <= 0) return null;
    const params: SalarioParams = {
      salarioBruto: s.salarioBruto,
      estadoCivil: s.estadoCivil,
      nrDependentes: s.nrDependentes,
      localizacao: s.localizacao,
      duodecimos: s.duodecimos,
      subsidioAlimentacaoDiario: s.subsidioAlimentacaoDiario,
      tipoSubsidio: s.tipoSubsidio,
      diasSubsidio: s.diasSubsidio,
      irsJovem: s.irsJovem,
      anosAtividade: s.anosAtividade,
      idade: s.idade,
      taxaSeguroTrabalho: (s.taxaSeguroTrabalho || 0) / 100,
      deficiente: s.deficiente ?? false,
      dependentesDeficientes: Math.max(0, Math.floor(s.nrDependentesDeficientes ?? 0)),
      conjugeDeficiente: s.conjugeDeficiente ?? false,
    };
    return calcSalarioLiquido(params);
  }, [s]);

  const ptEur = (v: number) => new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v || 0);
  const pctOf = (part: number, total: number) => total > 0 ? `${((part / total) * 100).toFixed(1)}%` : '—';

  const inputCls = "w-full px-[14px] py-[11px] bg-[#F5F7FA] border-2 border-[#E2E8F0] rounded-[8px] text-[14px] font-[600] text-[#0F172A] focus:border-[#0F172A] transition-all outline-none";
  const labelCls = "block text-[11px] font-[700] uppercase tracking-[1px] text-[#64748B] mb-[6px]";

  const steps: FlowStep<SalarioState>[] = [
    {
      id: 'salarioBruto',
      label: 'Salário Bruto e Estado Civil',
      description: 'Indique o salário bruto mensal e o estado civil. A retenção de IRS segue as tabelas oficiais de retenção na fonte 2026.',
      render: (state, setSt) => (
        <div className="space-y-[18px]">
          <div>
            <label className={labelCls}>Salário Bruto Mensal (€) <RequiredMark /> <Tip>O salário antes de descontos (SS e IRS). É o valor que consta no contrato de trabalho.</Tip></label>
            <div className="relative">
              <Euro className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#64748B]" />
              <input
                type="number"
                min="920"
                step="50"
                value={state.salarioBruto === 0 ? '' : state.salarioBruto}
                onChange={e => setSt({ salarioBruto: numInput(e.target.value) })}
                className={cn(inputCls, "campo-com-icone")}
                placeholder="ex: 2000"
              />
            </div>
            <p className="text-[11px] text-[#94A3B8] mt-1">SMN 2026: €920/mês</p>
          </div>

          <div>
            <label className={labelCls}>Estado Civil <Tip>Determina a tabela oficial de retenção na fonte: casado único titular usa a Tabela III (retém menos); não casado com dependentes a Tabela II; solteiro sem dependentes e casado dois titulares a Tabela I.</Tip></label>
            <select value={state.estadoCivil} onChange={e => setSt({ estadoCivil: e.target.value as EstadoCivil })} className={inputCls}>
              <option value="solteiro">Solteiro / Não casado</option>
              <option value="casado_1titular">Casado — 1 titular</option>
              <option value="casado_2titulares">Casado — 2 titulares</option>
            </select>
          </div>
        </div>
      ),
    },
    {
      id: 'nrDependentes',
      label: 'Dependentes e Localização',
      description: 'Indique quantos dependentes tem e a sua localização geográfica para efeitos de IRS.',
      render: (state, setSt) => (
        <div className="space-y-[18px]">
          <div>
            <label className={labelCls}>Nº de Dependentes <Tip>Número de filhos ou pessoas dependentes a cargo. Cada dependente reduz a retenção de IRS.</Tip></label>
            <input
              type="number"
              min="0"
              max="20"
              value={state.nrDependentes === 0 ? '' : state.nrDependentes}
              onChange={e => setSt({ nrDependentes: intInput(e.target.value) })}
              className={inputCls}
            />
          </div>

          <div>
            <label className={labelCls}>Localização <Tip>Cada região tem tabelas de retenção próprias: Continente (Despacho SEAF 05/01/2026) e Madeira (Despacho n.º 19/2026 AT-RAM) oficiais. Açores: tabelas 2026 em validação — retenção apresentada como estimativa.</Tip></label>
            <select value={state.localizacao} onChange={e => setSt({ localizacao: e.target.value as SalarioState['localizacao'] })} className={inputCls}>
              <option value="continente">Continente</option>
              <option value="madeira">Madeira</option>
              <option value="acores">Açores</option>
            </select>
          </div>
        </div>
      ),
    },
    {
      id: 'duodecimos',
      label: 'Subsídios',
      description: 'Configure os subsídios de alimentação e se recebe duodécimos.',
      render: (state, setSt) => (
        <div className="space-y-[18px]">
          <label className={cn(
            "flex items-center gap-3 p-[14px] rounded-[12px] border-2 cursor-pointer transition-colors",
            state.duodecimos ? "bg-[#0F172A]/5 border-[#0F172A]" : "bg-[#F5F7FA] border-[#E2E8F0] hover:border-[#94A3B8]"
          )}>
            <input type="checkbox" checked={state.duodecimos} onChange={e => setSt({ duodecimos: e.target.checked })} className="hidden" />
            <div className={cn("w-5 h-5 rounded-[4px] border-2 flex items-center justify-center shrink-0",
              state.duodecimos ? "bg-[#0F172A] border-[#0F172A]" : "border-[#E2E8F0]")}>
              {state.duodecimos && <span className="text-white text-[10px] font-[900]">✓</span>}
            </div>
            <div>
              <span className="text-[13px] font-[600] text-[#475569]">Duodécimos <Tip>Se os subsídios de Natal e Férias são pagos distribuídos pelos 12 meses (duodécimos) ou em 2 pagamentos anuais. Com duodécimos, o mês inclui a parte proporcional dos subsídios e da respetiva retenção autónoma (CIRS Art. 99.º-C).</Tip></span>
              <p className="text-[11px] text-[#94A3B8]">Subsídios distribuídos mensalmente (12 recibos em vez de 14)</p>
            </div>
          </label>

          <div className="space-y-[10px]">
            <div className="text-[12px] font-[700] uppercase tracking-[1px] text-[#64748B]">Subsídio de Alimentação</div>
            <div className="grid grid-cols-2 gap-[10px]">
              <div>
                <label className={labelCls}>Valor Diário (€) <Tip>O valor diário pago por cada dia de trabalho como subsídio de refeição. Até €6,15/dia em dinheiro está isento de IRS e SS.</Tip></label>
                <input
                  type="number"
                  min="0"
                  max="20"
                  step="0.01"
                  value={state.subsidioAlimentacaoDiario === 0 ? '' : state.subsidioAlimentacaoDiario}
                  onChange={e => setSt({ subsidioAlimentacaoDiario: numInput(e.target.value) })}
                  className={inputCls}
                  placeholder="ex: 6.15"
                />
                {state.subsidioAlimentacaoDiario > 15 && (
                  <p className="text-[11px] text-amber-700 font-[600] mt-1">
                    Valor invulgarmente elevado — confirmar (limite isento mais alto: €10,46/dia em cartão).
                  </p>
                )}
              </div>
              <div>
                <label className={labelCls}>Dias/mês <Tip>Número de dias úteis por mês em que o subsídio de alimentação é pago. Normalmente 22 dias.</Tip></label>
                <input
                  type="number"
                  min="0"
                  max="31"
                  value={state.diasSubsidio === 0 ? '' : state.diasSubsidio}
                  onChange={e => setSt({ diasSubsidio: intInput(e.target.value) })}
                  className={inputCls}
                />
              </div>
            </div>
            <div>
              <label className={labelCls}>Tipo de Pagamento <Tip>Subsídio em dinheiro: limite isento €6,15/dia. Em cartão de refeição: limite isento €10,46/dia.</Tip></label>
              <select value={state.tipoSubsidio} onChange={e => setSt({ tipoSubsidio: e.target.value as SalarioState['tipoSubsidio'] })} className={inputCls}>
                <option value="cartao">Cartão eletrónico — limite €10,46/dia</option>
                <option value="dinheiro">Dinheiro / transferência — limite €6,15/dia</option>
              </select>
            </div>
          </div>
        </div>
      ),
    },
    {
      id: 'irsJovem',
      label: 'Outros',
      description: 'Configure o seguro de acidentes de trabalho e a elegibilidade para IRS Jovem.',
      render: (state, setSt) => (
        <div className="space-y-[18px]">
          <div>
            <label className={labelCls}>Seguro Acidentes de Trabalho (%) <Tip>Taxa do seguro obrigatório (Lei 98/2009). Varia por atividade e risco — ~1% é um valor médio de referência.</Tip></label>
            <input
              type="number"
              min="0"
              max="10"
              step="0.1"
              value={state.taxaSeguroTrabalho === 0 ? '' : state.taxaSeguroTrabalho}
              onChange={e => setSt({ taxaSeguroTrabalho: numInput(e.target.value) })}
              className={inputCls}
              placeholder="ex: 1.0"
            />
            <p className="text-[11px] text-[#94A3B8] mt-1">Obrigatório por lei. Média: 1% do salário bruto.</p>
          </div>

          <label className={cn(
            "flex items-center gap-3 p-[14px] rounded-[12px] border-2 cursor-pointer transition-colors",
            state.irsJovem && state.idade <= 35 ? "bg-emerald-50 border-emerald-300" : "bg-[#F5F7FA] border-[#E2E8F0] hover:border-[#94A3B8]"
          )}>
            <input type="checkbox" checked={state.irsJovem} disabled={state.idade > 35 || state.anosAtividade > 10} onChange={e => setSt({ irsJovem: e.target.checked })} className="hidden" />
            <div className={cn("w-5 h-5 rounded-[4px] border-2 flex items-center justify-center shrink-0",
              state.irsJovem ? "bg-emerald-600 border-emerald-600" : "border-[#E2E8F0]")}>
              {state.irsJovem && <span className="text-white text-[10px] font-[900]">✓</span>}
            </div>
            <span className="text-[13px] font-[600] text-[#475569]">IRS Jovem (≤35 anos) <Tip>Isenção parcial de IRS para jovens até 35 anos nos primeiros anos de trabalho. Reduz significativamente o imposto retido.</Tip></span>
          </label>

          {state.irsJovem && (
            <div className="grid grid-cols-2 gap-[10px]">
              <div>
                <label className={labelCls}>Idade <Tip>A sua idade. Determina a elegibilidade para IRS Jovem (até 35 anos).</Tip></label>
                <input type="number" min="18" max="35" value={state.idade === 0 ? '' : state.idade} onChange={e => setSt({ idade: intInput(e.target.value) })} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Anos de atividade <Tip>Há quantos anos está a trabalhar. O benefício de IRS Jovem varia conforme o número de anos de atividade.</Tip></label>
                <input type="number" min="0" max="10" value={state.anosAtividade === 0 ? '' : state.anosAtividade} onChange={e => setSt({ anosAtividade: intInput(e.target.value) })} className={inputCls} />
              </div>
            </div>
          )}

          <label className={cn(
            "flex items-center gap-3 p-[14px] rounded-[12px] border-2 cursor-pointer transition-colors",
            state.deficiente ? "bg-sky-50 border-sky-300" : "bg-[#F5F7FA] border-[#E2E8F0] hover:border-[#94A3B8]"
          )}>
            <input type="checkbox" checked={state.deficiente ?? false} onChange={e => setSt({ deficiente: e.target.checked })} className="hidden" />
            <div className={cn("w-5 h-5 rounded-[4px] border-2 flex items-center justify-center shrink-0",
              state.deficiente ? "bg-sky-600 border-sky-600" : "border-[#E2E8F0]")}>
              {state.deficiente && <span className="text-white text-[10px] font-[900]">✓</span>}
            </div>
            <span className="text-[13px] font-[600] text-[#475569]">Pessoa com deficiência <Tip>Titular com grau de incapacidade fiscalmente relevante (≥60%). Aplica as tabelas oficiais IV–VII, com limites de isenção mais elevados.</Tip></span>
          </label>

          <div className="grid grid-cols-2 gap-[10px]">
            <div>
              <label className={labelCls}>Dependentes com deficiência (n.º) <Tip>Por cada dependente com incapacidade ≥60%: +84,82 €/mês à parcela a abater (42,41 € em casado dois titulares) — Despacho SEAF 2026.</Tip></label>
              <input type="number" min="0" step="1" value={state.nrDependentesDeficientes === 0 ? '' : (state.nrDependentesDeficientes ?? '')} onChange={e => setSt({ nrDependentesDeficientes: intInput(e.target.value) })} className={inputCls} placeholder="0" />
            </div>
            <label className="flex items-center gap-2 text-[12px] font-[600] text-[#475569] cursor-pointer mt-5">
              <input type="checkbox" checked={state.conjugeDeficiente ?? false} onChange={e => setSt({ conjugeDeficiente: e.target.checked })} className="w-4 h-4 accent-[var(--accent)]" />
              Cônjuge com deficiência (+135,71 €/mês, casado único titular)
            </label>
          </div>
        </div>
      ),
    },
  ];

  const resultsContent = (
    <>
      {!result && (
        <div className="flex-1 flex items-center justify-center">
          <div className="text-center text-[#94A3B8]">
            <Banknote className="w-12 h-12 mx-auto mb-3 opacity-40" />
            <p className="font-[600] text-[15px]">Introduza o salário bruto mensal</p>
          </div>
        </div>
      )}

      {result && (
        <>
          {/* Hero card — salário líquido */}
          <div className="bg-[#0F172A] text-white rounded-[20px] p-[24px]">
            <div className="text-[12px] font-[700] uppercase tracking-[1px] text-slate-400">Salário Líquido Mensal</div>
            <div className="text-[48px] font-[900] leading-none mt-2 text-white">{ptEur(result.salarioLiquido)}</div>
            {result.subsidioAlimentacao > 0 && (
              <div className="text-[13px] text-emerald-400 font-[600] mt-2">
                Inclui {ptEur(result.subsidioAlimentacao)} de subsídio de alimentação
              </div>
            )}
            <div className="text-[12px] text-slate-400 mt-1">
              {ptEur(result.salarioLiquidoAnual)}/ano · {result.nrPagamentos} recibos
            </div>
          </div>

          {/* Breakdown mensal */}
          <div className="bg-white border border-[#E2E8F0] rounded-[20px] p-[20px]">
            <h3 className="text-[13px] font-[700] uppercase tracking-[1px] text-[#64748B] mb-[14px]">Composição Mensal</h3>
            <div className="space-y-[10px]">
              <div className="flex justify-between text-[14px]">
                <span className="text-[#64748B]">Salário Bruto</span>
                <span className="font-[700] text-[#0F172A]">{ptEur(result.salarioBruto)}</span>
              </div>
              {s.duodecimos && (
                <div className="flex justify-between text-[13px]">
                  <span className="text-[#64748B]">Duodécimos férias/Natal (2/12)</span>
                  <span className="font-[700] text-[#0F172A]">+ {ptEur(result.salarioBruto * 2 / 12)}</span>
                </div>
              )}
              <div className="flex justify-between text-[14px]">
                <span className="text-[#64748B]">SS Trabalhador (11%)</span>
                <span className="font-[700] text-red-600">- {ptEur(result.ssTrabalhador)}</span>
              </div>
              <div className="flex justify-between text-[14px]">
                <span className="text-[#64748B]">Retenção IRS{result.tabelaRetencao ? ` — Tabela ${result.tabelaRetencao}` : ' (estimativa)'}</span>
                <span className="font-[700] text-red-600">- {ptEur(result.retencaoIRS)}</span>
              </div>
              {result.irsJovemIsencao > 0 && (
                <div className="flex justify-between text-[13px]">
                  <span className="text-emerald-700 font-[500]">↑ Benefício IRS Jovem (mensal)</span>
                  <span className="font-[700] text-emerald-700">+ {ptEur(result.irsJovemIsencao)}</span>
                </div>
              )}
              {result.subsidioAlimentacaoIsento > 0 && (
                <div className="flex justify-between text-[13px]">
                  <span className="text-emerald-700 font-[500]">Subsídio alimentação (isento)</span>
                  <span className="font-[700] text-emerald-700">+ {ptEur(result.subsidioAlimentacaoIsento)}</span>
                </div>
              )}
              {result.subsidioAlimentacaoTributavel > 0 && (
                <div className="flex justify-between text-[13px]">
                  <span className="text-orange-700 font-[500]">Subsídio alimentação (tributável)</span>
                  <span className="font-[700] text-orange-700">+ {ptEur(result.subsidioAlimentacaoTributavel)}</span>
                </div>
              )}
              <div className="h-px bg-[#E2E8F0] my-1" />
              <div className="flex justify-between text-[15px]">
                <span className="font-[800] text-[#0F172A]">Salário Líquido</span>
                <span className="font-[900] text-[#0F172A]">{ptEur(result.salarioLiquido)}</span>
              </div>
              <div className="text-[11px] text-[#94A3B8]">
                Taxa efetiva de desconto: {pctOf(result.ssTrabalhador + result.retencaoIRS, result.salarioBruto)}
              </div>
              {result.retencaoOficial ? (
                <div className="text-[11px] text-[#94A3B8] leading-snug">
                  Retenção segundo as tabelas oficiais 2026 ({s.localizacao === 'madeira' ? 'Despacho n.º 19/2026 — AT-RAM' : 'Despacho SEAF de 05/01/2026'}). O IRS final acerta-se na declaração anual — acerto estimado: {result.acertoEstimado >= 0 ? 'a pagar ' : 'a receber '}{ptEur(Math.abs(result.acertoEstimado))}.
                </div>
              ) : (
                <div className="text-[11px] text-amber-700 font-[600] leading-snug">
                  ⚠ Açores: as tabelas oficiais de retenção 2026 estão em validação — o valor apresentado é uma estimativa e não substitui o recibo de vencimento.
                </div>
              )}
            </div>
          </div>

          {/* Custo empregador */}
          <div className="bg-white border border-[#E2E8F0] rounded-[20px] p-[20px]">
            <h3 className="text-[13px] font-[700] uppercase tracking-[1px] text-[#64748B] mb-[14px]">Custo para o Empregador</h3>
            <div className="space-y-[10px]">
              {/* Custos salariais */}
              <div className="flex justify-between text-[14px]">
                <span className="text-[#64748B]">Salário Bruto</span>
                <span className="font-[700] text-[#0F172A]">{ptEur(result.salarioBruto)}</span>
              </div>
              <div className="flex justify-between text-[14px]">
                <span className="text-[#64748B]">SS Patronal (23,75%)</span>
                <span className="font-[700] text-[#0F172A]">+ {ptEur(result.ssPatronal)}</span>
              </div>
              {result.seguroTrabalho > 0 && (
                <div className="flex justify-between text-[14px]">
                  <span className="text-[#64748B]">Seguro Acidentes de Trabalho ({s.taxaSeguroTrabalho}%)</span>
                  <span className="font-[700] text-[#0F172A]">+ {ptEur(result.seguroTrabalho)}</span>
                </div>
              )}
              <div className="h-px bg-[#E2E8F0] my-1" />
              <div className="flex justify-between text-[14px]">
                <span className="font-[700] text-[#0F172A]">Subtotal Custo Salarial</span>
                <span className="font-[800] text-[#0F172A]">{ptEur(result.custoSalarial)}</span>
              </div>

              {/* Subsídio de alimentação (custo real da empresa) */}
              {result.subsidioAlimentacao > 0 && (
                <>
                  <div className="h-px bg-dashed border-t border-dashed border-[#E2E8F0] my-1" />
                  <div className="flex justify-between text-[14px]">
                    <span className="text-[#64748B]">Subsídio de Alimentação (total)</span>
                    <span className="font-[700] text-[#0F172A]">+ {ptEur(result.subsidioAlimentacao)}</span>
                  </div>
                  {result.subsidioAlimentacaoTributavel > 0 && (
                    <div className="flex justify-between text-[13px]">
                      <span className="text-orange-700">Inclui parte tributável (excede limite)</span>
                      <span className="font-[700] text-orange-700">{ptEur(result.subsidioAlimentacaoTributavel)}</span>
                    </div>
                  )}
                </>
              )}

              <div className="h-px bg-[#0F172A] my-1" />
              <div className="flex justify-between text-[15px]">
                <span className="font-[800] text-[#0F172A]">Custo Total Mensal</span>
                <span className="font-[900] text-[#0F172A]">{ptEur(result.custoEmpregadorReal)}</span>
              </div>
              <div className="flex justify-between text-[13px] text-[#64748B]">
                <span>Custo Total Anual (14 remunerações + sub. alimentação)</span>
                <span className="font-[700]">{ptEur(result.totalAnual)}</span>
              </div>
              <div className="text-[11px] text-[#94A3B8]">
                Taxa de encargo sobre salário bruto: {pctOf(result.custoEmpregadorReal - result.salarioBruto, result.salarioBruto)}
              </div>
            </div>
          </div>

          {/* Quadro subsídio alimentação */}
          {result.subsidioAlimentacao > 0 && (
            <div className="bg-white border border-[#E2E8F0] rounded-[20px] p-[20px]">
              <h3 className="text-[13px] font-[700] uppercase tracking-[1px] text-[#64748B] mb-[14px]">Subsídio de Alimentação</h3>
              <div className="space-y-[8px] text-[14px]">
                <div className="flex justify-between">
                  <span className="text-[#64748B]">Total pago</span>
                  <span className="font-[700]">{ptEur(result.subsidioAlimentacao)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-emerald-700">Parte isenta</span>
                  <span className="font-[700] text-emerald-700">{ptEur(result.subsidioAlimentacaoIsento)}</span>
                </div>
                {result.subsidioAlimentacaoTributavel > 0 && (
                  <div className="flex justify-between">
                    <span className="text-orange-700">Parte tributável (excede limite)</span>
                    <span className="font-[700] text-orange-700">{ptEur(result.subsidioAlimentacaoTributavel)}</span>
                  </div>
                )}
                <div className="text-[11px] text-[#94A3B8] mt-2">
                  Limites isentos 2026: €10,46/dia (cartão eletrónico) · €6,15/dia (dinheiro) — Despacho 233-A/2026
                </div>
              </div>
            </div>
          )}

          {/* Tabela anual */}
          <div className="bg-white border border-[#E2E8F0] rounded-[20px] p-[20px]">
            <h3 className="text-[13px] font-[700] uppercase tracking-[1px] text-[#64748B] mb-[14px]">Perspectiva Anual (14 remunerações)</h3>
            <div className="grid grid-cols-2 gap-[10px]">
              {[
                { label: 'Bruto anual', value: result.brutoAnual, red: false },
                { label: 'SS anual', value: result.ssAnual, red: true },
                { label: 'IRS retido anual', value: result.retencaoAnual, red: true },
                { label: 'Líquido anual', value: result.salarioLiquidoAnual, red: false },
              ].map(({ label, value, red }) => (
                <div key={label} className={cn("p-[12px] rounded-[12px] border", red ? "bg-red-50 border-red-100" : "bg-slate-50 border-slate-100")}>
                  <div className="text-[10px] font-[700] uppercase tracking-[0.5px] text-[#64748B]">{label}</div>
                  <div className={cn("text-[18px] font-[800] mt-1", red ? "text-red-700" : "text-[#0F172A]")}>{ptEur(value)}</div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </>
  );

  const salarioInputs = (
    <div className="space-y-[18px]">
          {/* Salário bruto */}
          <div>
            <label className={labelCls}>Salário Bruto Mensal (€) <Tip>O salário antes de descontos (SS e IRS). É o valor que consta no contrato de trabalho.</Tip></label>
            <div className="relative">
              <Euro className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#64748B]" />
              <input
                type="number"
                min="920"
                step="50"
                value={s.salarioBruto === 0 ? '' : s.salarioBruto}
                onChange={e => setState({ salarioBruto: numInput(e.target.value) })}
                className={cn(inputCls, "campo-com-icone")}
                placeholder="ex: 2000"
              />
            </div>
            <p className="text-[11px] text-[#94A3B8] mt-1">SMN 2026: €920/mês</p>
          </div>

          {/* Estado civil */}
          <div>
            <label className={labelCls}>Estado Civil <Tip>Determina a tabela oficial de retenção na fonte: casado único titular usa a Tabela III (retém menos); não casado com dependentes a Tabela II; solteiro sem dependentes e casado dois titulares a Tabela I.</Tip></label>
            <select value={s.estadoCivil} onChange={e => setState({ estadoCivil: e.target.value as EstadoCivil })} className={inputCls}>
              <option value="solteiro">Solteiro / Não casado</option>
              <option value="casado_1titular">Casado — 1 titular</option>
              <option value="casado_2titulares">Casado — 2 titulares</option>
            </select>
          </div>

          {/* Dependentes */}
          <div>
            <label className={labelCls}>Nº de Dependentes <Tip>Número de filhos ou pessoas dependentes a cargo. Cada dependente reduz a retenção de IRS.</Tip></label>
            <input
              type="number"
              min="0"
              max="20"
              value={s.nrDependentes === 0 ? '' : s.nrDependentes}
              onChange={e => setState({ nrDependentes: intInput(e.target.value) })}
              className={inputCls}
            />
          </div>

          {/* Localização */}
          <div>
            <label className={labelCls}>Localização <Tip>Cada região tem tabelas de retenção próprias: Continente (Despacho SEAF 05/01/2026) e Madeira (Despacho n.º 19/2026 AT-RAM) oficiais. Açores: tabelas 2026 em validação — retenção apresentada como estimativa.</Tip></label>
            <select value={s.localizacao} onChange={e => setState({ localizacao: e.target.value as SalarioState['localizacao'] })} className={inputCls}>
              <option value="continente">Continente</option>
              <option value="madeira">Madeira</option>
              <option value="acores">Açores</option>
            </select>
          </div>

          {/* Duodécimos */}
          <label className={cn(
            "flex items-center gap-3 p-[14px] rounded-[12px] border-2 cursor-pointer transition-colors",
            s.duodecimos ? "bg-[#0F172A]/5 border-[#0F172A]" : "bg-[#F5F7FA] border-[#E2E8F0] hover:border-[#94A3B8]"
          )}>
            <input type="checkbox" checked={s.duodecimos} onChange={e => setState({ duodecimos: e.target.checked })} className="hidden" />
            <div className={cn("w-5 h-5 rounded-[4px] border-2 flex items-center justify-center shrink-0",
              s.duodecimos ? "bg-[#0F172A] border-[#0F172A]" : "border-[#E2E8F0]")}>
              {s.duodecimos && <span className="text-white text-[10px] font-[900]">✓</span>}
            </div>
            <div>
              <span className="text-[13px] font-[600] text-[#475569]">Duodécimos <Tip>Se os subsídios de Natal e Férias são pagos distribuídos pelos 12 meses (duodécimos) ou em 2 pagamentos anuais. Com duodécimos, o mês inclui a parte proporcional dos subsídios e da respetiva retenção autónoma (CIRS Art. 99.º-C).</Tip></span>
              <p className="text-[11px] text-[#94A3B8]">Subsídios distribuídos mensalmente (12 recibos em vez de 14)</p>
            </div>
          </label>

          {/* Subsídio alimentação */}
          <div className="space-y-[10px]">
            <div className="text-[12px] font-[700] uppercase tracking-[1px] text-[#64748B]">Subsídio de Alimentação</div>
            <div className="grid grid-cols-2 gap-[10px]">
              <div>
                <label className={labelCls}>Valor Diário (€) <Tip>O valor diário pago por cada dia de trabalho como subsídio de refeição. Até €6,15/dia em dinheiro está isento de IRS e SS.</Tip></label>
                <input
                  type="number"
                  min="0"
                  max="20"
                  step="0.01"
                  value={s.subsidioAlimentacaoDiario === 0 ? '' : s.subsidioAlimentacaoDiario}
                  onChange={e => setState({ subsidioAlimentacaoDiario: numInput(e.target.value) })}
                  className={inputCls}
                  placeholder="ex: 6.15"
                />
                {s.subsidioAlimentacaoDiario > 15 && (
                  <p className="text-[11px] text-amber-700 font-[600] mt-1">
                    Valor invulgarmente elevado — confirmar (limite isento mais alto: €10,46/dia em cartão).
                  </p>
                )}
              </div>
              <div>
                <label className={labelCls}>Dias/mês <Tip>Número de dias úteis por mês em que o subsídio de alimentação é pago. Normalmente 22 dias.</Tip></label>
                <input
                  type="number"
                  min="0"
                  max="31"
                  value={s.diasSubsidio === 0 ? '' : s.diasSubsidio}
                  onChange={e => setState({ diasSubsidio: intInput(e.target.value) })}
                  className={inputCls}
                />
              </div>
            </div>
            <div>
              <label className={labelCls}>Tipo de Pagamento <Tip>Subsídio em dinheiro: limite isento €6,15/dia. Em cartão de refeição: limite isento €10,46/dia.</Tip></label>
              <select value={s.tipoSubsidio} onChange={e => setState({ tipoSubsidio: e.target.value as SalarioState['tipoSubsidio'] })} className={inputCls}>
                <option value="cartao">Cartão eletrónico — limite €10,46/dia</option>
                <option value="dinheiro">Dinheiro / transferência — limite €6,15/dia</option>
              </select>
            </div>
          </div>

          {/* Seguro Acidentes de Trabalho */}
          <div>
            <label className={labelCls}>Seguro Acidentes de Trabalho (%) <Tip>Taxa do seguro obrigatório (Lei 98/2009). Varia por atividade e risco — ~1% é um valor médio de referência.</Tip></label>
            <input
              type="number"
              min="0"
              max="10"
              step="0.1"
              value={s.taxaSeguroTrabalho === 0 ? '' : s.taxaSeguroTrabalho}
              onChange={e => setState({ taxaSeguroTrabalho: numInput(e.target.value) })}
              className={inputCls}
              placeholder="ex: 1.0"
            />
            <p className="text-[11px] text-[#94A3B8] mt-1">Obrigatório por lei. Média: 1% do salário bruto.</p>
          </div>

          {/* IRS Jovem */}
          <label className={cn(
            "flex items-center gap-3 p-[14px] rounded-[12px] border-2 cursor-pointer transition-colors",
            s.irsJovem && s.idade <= 35 ? "bg-emerald-50 border-emerald-300" : "bg-[#F5F7FA] border-[#E2E8F0] hover:border-[#94A3B8]"
          )}>
            <input type="checkbox" checked={s.irsJovem} onChange={e => setState({ irsJovem: e.target.checked })} className="hidden" />
            <div className={cn("w-5 h-5 rounded-[4px] border-2 flex items-center justify-center shrink-0",
              s.irsJovem ? "bg-emerald-600 border-emerald-600" : "border-[#E2E8F0]")}>
              {s.irsJovem && <span className="text-white text-[10px] font-[900]">✓</span>}
            </div>
            <span className="text-[13px] font-[600] text-[#475569]">IRS Jovem (≤35 anos) <Tip>Isenção parcial de IRS para jovens até 35 anos nos primeiros anos de trabalho. Reduz significativamente o imposto retido.</Tip></span>
          </label>

          {s.irsJovem && (
            <div className="grid grid-cols-2 gap-[10px]">
              <div>
                <label className={labelCls}>Idade <Tip>A sua idade. Determina a elegibilidade para IRS Jovem (até 35 anos).</Tip></label>
                <input type="number" min="18" max="35" value={s.idade === 0 ? '' : s.idade} onChange={e => setState({ idade: intInput(e.target.value) })} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Anos de atividade <Tip>Há quantos anos está a trabalhar. O benefício de IRS Jovem varia conforme o número de anos de atividade.</Tip></label>
                <input type="number" min="0" max="10" value={s.anosAtividade === 0 ? '' : s.anosAtividade} onChange={e => setState({ anosAtividade: intInput(e.target.value) })} className={inputCls} />
              </div>
            </div>
          )}

          <label className={cn(
            "flex items-center gap-3 p-[14px] rounded-[12px] border-2 cursor-pointer transition-colors",
            s.deficiente ? "bg-sky-50 border-sky-300" : "bg-[#F5F7FA] border-[#E2E8F0] hover:border-[#94A3B8]"
          )}>
            <input type="checkbox" checked={s.deficiente ?? false} onChange={e => setState({ deficiente: e.target.checked })} className="hidden" />
            <div className={cn("w-5 h-5 rounded-[4px] border-2 flex items-center justify-center shrink-0",
              s.deficiente ? "bg-sky-600 border-sky-600" : "border-[#E2E8F0]")}>
              {s.deficiente && <span className="text-white text-[10px] font-[900]">✓</span>}
            </div>
            <span className="text-[13px] font-[600] text-[#475569]">Pessoa com deficiência <Tip>Titular com grau de incapacidade fiscalmente relevante (≥60%). Aplica as tabelas oficiais IV–VII, com limites de isenção mais elevados.</Tip></span>
          </label>

          <div className="grid grid-cols-2 gap-[10px]">
            <div>
              <label className={labelCls}>Dependentes com deficiência (n.º) <Tip>Por cada dependente com incapacidade ≥60%: +84,82 €/mês à parcela a abater (42,41 € em casado dois titulares) — Despacho SEAF 2026.</Tip></label>
              <input type="number" min="0" step="1" value={s.nrDependentesDeficientes === 0 ? '' : (s.nrDependentesDeficientes ?? '')} onChange={e => setState({ nrDependentesDeficientes: intInput(e.target.value) })} className={inputCls} placeholder="0" />
            </div>
            <label className="flex items-center gap-2 text-[12px] font-[600] text-[#475569] cursor-pointer mt-5">
              <input type="checkbox" checked={s.conjugeDeficiente ?? false} onChange={e => setState({ conjugeDeficiente: e.target.checked })} className="w-4 h-4 accent-[var(--accent)]" />
              Cônjuge com deficiência (+135,71 €/mês, casado único titular)
            </label>
          </div>
        </div>
  );

  if (flowMode) {
    return (
      <FlowWizard
        open={true}
        onClose={exitFlow}
        title="Salário Líquido"
        icon={Banknote}
        steps={steps}
        resultsStep={{
          label: 'Resultado da simulação',
          description: 'Aqui está o resumo do seu salário líquido e custos para o empregador.',
          render: (!simulated || !ready) ? <div className="p-6 text-center text-slate-500">Completa os dados e carrega em Simular.</div> : (
            <div className="flex flex-col gap-4 lg:gap-[16px] h-full">
              {resultsContent}
            </div>
          ),
        }}
        state={s}
        setState={setState}
      />
    );
  }

  return (
    <SimTwoStep
      title="Salário Líquido"
      subtitle="Simulador para trabalhadores por conta de outrem — retenção na fonte 2026, SS 11% e subsídio de alimentação."
      view="salario"
      state={s}
      simulated={simulated}
      ready={ready}
      onSimulate={() => setSimulated(true)}
      onBack={() => setSimulated(false)}
      inputs={salarioInputs}
      results={resultsContent}
    />
  );
}
