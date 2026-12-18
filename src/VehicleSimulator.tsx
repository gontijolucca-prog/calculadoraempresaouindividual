import React, { useMemo, useState, useRef, useEffect } from 'react';
import { numInput, intInput } from './lib/inputGuards';
import { motion } from 'motion/react';
import { Car, Euro, AlertTriangle, ShieldCheck } from 'lucide-react';
import { cn } from './lib/utils';
import { calcViatura } from './lib/viaturas';
import ComparadorAquisicao from './components/ComparadorAquisicao';
import SeletorRegimeAquisicao from './components/SeletorRegimeAquisicao';
import { NaoAplicavel, patchNaoAplicavel } from './components/NaoAplicavel';
import { useTheme } from './ThemeContext';
import { Tip } from './Tip';
import { FlowWizard } from './FlowWizard';
import { useFlowMode } from './AnimatedPage';
import { SimulatorPrintButton } from './SimulatorPrint';
import { RequiredMark, SimGatePlaceholder } from './components/SimGateBar';
import { SimTwoStep } from './components/SimTwoStep';
import { isSimReady } from './lib/simRequired';

interface VehicleSimulatorState {
  category: 'comercial' | 'comercial_n1' | 'passageiros' | 'moto';
  engineType: string;
  price: number;
  ivaRegime: string;
  activity: string;
  maintenanceCost: number;
  insuranceCost: number;
  fuelCost: number;
  exemptTA: boolean;
  phevCompliant: boolean;
  /** Campos marcados como "não aplicável" (desativados e a 0). */
  na?: string[];
  modoAquisicao?: 'compra' | 'credito' | 'leasing' | 'renting';
  financiamento?: {
    entrada?: number; duracaoMeses?: number; tanPercent?: number; valorResidual?: number;
    mensalidadeManual?: number; rentingDiscriminada?: boolean; incluiManutencao?: boolean; incluiSeguro?: boolean;
  };
  agravamentoTA?: boolean;
  co2Emissions?: number;
  autonomiaEletrica?: number;
  cilindrada?: number;
  usoPercentagem?: number;
  anoAquisicao?: number;
  euro6eBis?: boolean;
  rentingDiscriminada?: boolean;
  regimeTributario?: 'irc' | 'irs';
}

interface Props {
  initialState: VehicleSimulatorState;
  onStateChange: (state: VehicleSimulatorState) => void;
}

function AutoScale({ children, className }: { children: React.ReactNode; className?: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const updateScale = () => {
      if (!containerRef.current || !contentRef.current) return;
      const containerH = containerRef.current.clientHeight;
      const contentH = contentRef.current.scrollHeight;
      const containerW = containerRef.current.clientWidth;
      const contentW = contentRef.current.scrollWidth;
      const sy = contentH > containerH ? containerH / contentH : 1;
      const sx = contentW > containerW ? containerW / contentW : 1;
      setScale(Math.min(sx, sy, 1));
    };
    updateScale();
    const ro = new ResizeObserver(updateScale);
    if (containerRef.current) ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, [children]);

  return (
    <div ref={containerRef} className={cn("w-full h-full overflow-hidden flex items-start justify-center", className)}>
      <div ref={contentRef} style={{ transform: `scale(${scale})`, transformOrigin: 'top center', width: '100%' }}>
        {children}
      </div>
    </div>
  );
}

function VehicleResults({ state, results, flow = false, onChange }: { state: VehicleSimulatorState; results: ReturnType<typeof useVehicleResults>; flow?: boolean; onChange: (patch: Partial<VehicleSimulatorState>) => void }) {
  const { category } = state;
  const ptEur = (v: number) => new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' }).format(v || 0);

  if (flow) {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* IVA Card */}
        <div className="bg-white border border-[#E2E8F0] rounded-[20px] p-6 flex flex-col shadow-sm">
          <div className="flex items-center gap-3 mb-4">
            <div className="bg-[#ECFDF5] text-[#10B981] p-2.5 rounded-[12px]">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <h3 className="text-[16px] font-[800] text-[#0F172A]">IVA Recupérável Anual <Tip>O total de IVA que a empresa pode deduzir.</Tip></h3>
          </div>
          <div className="text-[40px] font-[800] text-[#10B981] tracking-[-2px] mb-4">
            {ptEur(results.ivaTotalDedutivel)}
          </div>
          <div className="flex-1 space-y-0">
            {[
              { label: 'IVA Aquisição', value: results.ivaAquisicaoDedutivel },
              { label: 'IVA Manutenção', value: results.ivaRecupManutencao },
              { label: 'IVA Combustível', value: results.ivaRecupCombustivel },
            ].map(row => (
              <div key={row.label} className="flex justify-between py-3 border-b border-[#F1F5F9] text-[14px] items-center">
                <span className="text-[#64748B] font-[700]">{row.label}</span>
                <span className="font-[800] font-mono text-[#0F172A]">{ptEur(row.value)}</span>
              </div>
            ))}
          </div>
          <div className="mt-4 p-3 bg-[#F5F7FA] rounded-[10px] text-[12px] text-[#64748B] font-[600] leading-relaxed">
            Seguro está isento de IVA — margem de recuperação 0€.
          </div>
        </div>

        {/* TA Card */}
        <div className="bg-white border border-[#E2E8F0] rounded-[20px] p-6 flex flex-col shadow-sm relative">
          <div className="flex items-center gap-3 mb-4">
            <div className="bg-[#FEF2F2] text-[#EF4444] p-2.5 rounded-[12px]">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h3 className="text-[16px] font-[800] text-[#0F172A]">Tributação Autónoma <Tip>Imposto extra sobre encargos com viaturas de passageiros.</Tip></h3>
          </div>
          <div className="text-[40px] font-[800] text-[#EF4444] tracking-[-2px] mb-3">
            {ptEur(results.taValue)}
          </div>
          <div className="mb-4">
            <span className="inline-flex items-center px-4 py-2 bg-[#FEF2F2] text-[#B91C1C] text-[12px] font-[800] uppercase tracking-[1px] rounded-full">
              Taxa: {(results.taRate * 100).toFixed(1)}% IRC
            </span>
          </div>

          {results.isElecTaxed && (
            <div className="mb-3 p-3 bg-sky-50 border border-sky-200 text-sky-800 rounded-[8px] text-[12px] font-[600] leading-snug">
              <strong>Lei 82/2023:</strong> Elétricos &gt;62.500€ sujeitos a TA 10%.
            </div>
          )}

          {category === 'passageiros' ? (
            <div className="flex-1 space-y-0">
              <div className="flex justify-between py-3 border-b border-[#F1F5F9] text-[14px] items-center">
                <span className="text-[#64748B] font-[700]">Lmt. Depreciação</span>
                <span className="font-[800] font-mono text-[#0F172A]">{results.limit === Infinity ? 'Ilimitado' : ptEur(results.limit)}</span>
              </div>
              <div className="flex justify-between py-3 border-b border-[#F1F5F9] text-[14px] items-center">
                <span className="text-[#64748B] font-[700]">Dep. Não Aceite</span>
                <span className="font-[800] font-mono text-[#0F172A]">{ptEur(results.depNaoAceite)}</span>
              </div>
              <div className="flex justify-between py-3 border-b border-[#F1F5F9] text-[14px] items-center">
                <span className="text-[#64748B] font-[700]">Encargos Sujeitos a TA</span>
                <span className="font-[800] font-mono text-[#0F172A]">{ptEur(results.totalEncsTA)}</span>
              </div>
            </div>
          ) : (
            <div className="h-full flex items-center justify-center p-5 bg-[#F1F5F9] rounded-[12px] text-center text-[#475569] text-[13px] font-[700]">
              Viaturas comerciais não sujeitas a TA.
            </div>
          )}
        </div>

        <div className="lg:col-span-2">
          <ComparadorAquisicao state={state as unknown as Record<string, unknown>} onChange={(p) => onChange(p as Partial<VehicleSimulatorState>)} />
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-[24px]">
      <div className="bg-white border border-[#E2E8F0] rounded-[24px] p-[24px] md:p-[32px] flex flex-col shadow-sm">
        <div className="flex items-center gap-[16px] mb-[24px]">
          <div className="bg-[#ECFDF5] text-[#10B981] p-[12px] rounded-[16px]">
            <ShieldCheck className="w-[24px] h-[24px]" />
          </div>
          <h3 className="text-[18px] font-[700] text-[#0F172A]">IVA Recupérável Anual <Tip>O total de IVA que a empresa pode deduzir (recuperar) na aquisição e encargos com a viatura durante o ano. Depende do tipo de motor, atividade e preço do carro.</Tip></h3>
        </div>

        <div className="text-[48px] md:text-[56px] font-[800] text-[#10B981] tracking-[-2px] mb-[32px]">
          {ptEur(results.ivaTotalDedutivel)}
        </div>

        <div className="flex-1 space-y-0">
          <div className="flex justify-between py-[16px] border-b border-[#F1F5F9] text-[14px] items-center">
            <span className="text-[#64748B] font-[600]">IVA Aquisição (Dedutível) <Tip>O IVA pago na compra da viatura que a empresa pode recuperar. Para carros de passageiros normais, geralmente é 0%; para elétricos, híbridos plug-in e comerciais há regras específicas.</Tip></span>
            <span className="font-[700] font-mono text-[#0F172A]">{ptEur(results.ivaAquisicaoDedutivel)}</span>
          </div>
          <div className="flex justify-between py-[16px] border-b border-[#F1F5F9] text-[14px] items-center">
            <span className="text-[#64748B] font-[600]">IVA Operação (Manutenção) <Tip>O IVA das faturas de oficina, revisões e manutenção que a empresa pode deduzir. Para viaturas comerciais é 100%; para passageiros, depende do tipo de atividade.</Tip></span>
            <span className="font-[700] font-mono text-[#0F172A]">{ptEur(results.ivaRecupManutencao)}</span>
          </div>
          <div className="flex justify-between py-[16px] border-b border-[#F1F5F9] text-[14px] items-center">
            <span className="text-[#64748B] font-[600]">IVA Op. (Combustível/Energia) <Tip>O IVA do combustível ou carga elétrica que a empresa pode recuperar. Para gasóleo e GPL é 50% (veículos de passageiros); para elétricos é 100%; para gasolina é 0%.</Tip></span>
            <span className="font-[700] font-mono text-[#0F172A]">{ptEur(results.ivaRecupCombustivel)}</span>
          </div>
        </div>

        <div className="mt-[32px] p-[16px] bg-[#F5F7FA] rounded-[12px] text-[12px] text-[#64748B] font-[500] leading-relaxed">
          Nota: O Seguro Automóvel em Portugal está isento de IVA (sujeito apenas a Imposto de Selo), logo a margem de recuperação dessa despesa é 0€ por natureza de imposto.
        </div>
      </div>

      <div className="bg-white border border-[#E2E8F0] rounded-[24px] p-[24px] md:p-[32px] flex flex-col shadow-sm relative">
        <div className="flex items-center gap-[16px] mb-[24px]">
          <div className="bg-[#FEF2F2] text-[#EF4444] p-[12px] rounded-[16px]">
            <AlertTriangle className="w-[24px] h-[24px]" />
          </div>
          <h3 className="text-[18px] font-[700] text-[#0F172A]">Tributação Autónoma a Pagar <Tip>A Tributação Autónoma (TA) é um imposto sobre os encargos com viaturas de passageiros. Incide sobre depreciação + manutenção + seguro + combustível, a uma taxa que aumenta com o preço do carro.</Tip></h3>
        </div>

        <div className="text-[48px] md:text-[56px] font-[800] text-[#EF4444] tracking-[-2px] mb-[12px]">
          {ptEur(results.taValue)}
        </div>
        <div className="mb-[24px]">
          <span className="inline-flex items-center px-[12px] py-[6px] bg-[#FEF2F2] text-[#B91C1C] text-[12px] font-[800] uppercase tracking-[1px] rounded-full">
            Taxa Aplicada: {(results.taRate * 100).toFixed(1)}% IRC <Tip>A percentagem de Tributação Autónoma que se aplica ao total de encargos com esta viatura. Carros mais caros têm taxas mais elevadas.</Tip>
          </span>
        </div>

        {results.isElecTaxed && (
          <div className="mb-[20px] p-[12px] bg-sky-50 border border-sky-200 text-sky-800 rounded-[8px] text-[12px] font-[500] leading-snug">
            <strong>Atenção à Lei nº 82/2023:</strong> Contrário à ideia de isenção total, viaturas 100% elétricas com custo superior a 62.500€ encontram-se sujeitas a Tributação Autónoma de 10% (Artº 88º do CIRC).
          </div>
        )}

        {category === 'passageiros' ? (
          <div className="flex-1 space-y-0">
            <div className="flex justify-between py-[14px] border-b border-[#F1F5F9] text-[14px] items-center">
              <span className="text-[#64748B] font-[600]">Lmt. Depreciação (Fiscal) <Tip>O limite máximo sobre o qual a empresa calcula depreciações aceites fiscalmente. Gasolina/Diesel: €25.000; GPL/GNV: €37.500; PHEV: €50.000; Elétrico/Hidrogénio: €62.500.</Tip></span>
              <span className="font-[700] font-mono text-[#0F172A]">{results.limit === Infinity ? 'Ilimitado' : ptEur(results.limit)}</span>
            </div>
            <div className="flex justify-between py-[14px] border-b border-[#F1F5F9] text-[14px] items-center">
              <span className="text-[#64748B] font-[600]">Depreciação Não Aceite <Tip>A parte da depreciação anual que o fisco não aceita como gasto, por o preço do carro exceder o limite legal. Aumenta o lucro tributável da empresa.</Tip></span>
              <span className="font-[700] font-mono text-[#0F172A]">{ptEur(results.depNaoAceite)}</span>
            </div>
            <div className="flex justify-between py-[14px] border-b border-[#F1F5F9] text-[14px] items-center">
              <span className="text-[#64748B] font-[600]">Encargos Sujeitos a TA <Tip>O total de encargos (depreciação + manutenção + seguro + combustível) que serve de base para calcular a Tributação Autónoma. Quanto maior este valor, maior o imposto.</Tip></span>
              <span className="font-[700] font-mono text-[#0F172A]">{ptEur(results.totalEncsTA)}</span>
            </div>
          </div>
        ) : (
          <div className="h-full flex items-center justify-center p-[20px] bg-[#F1F5F9] rounded-[16px] text-center text-[#475569] text-[13px] font-[600] leading-relaxed">
            As viaturas comerciais ligeiras (lotação 2/3) não estão sujeitas ao agravamento por Tributação Autónoma.
          </div>
        )}
      </div>

      <div className="xl:col-span-2">
        <ComparadorAquisicao state={state as unknown as Record<string, unknown>} onChange={(p) => onChange(p as Partial<VehicleSimulatorState>)} />
      </div>
    </div>
  );
}

function useVehicleResults(state: VehicleSimulatorState) {
  // Motor puro em src/lib/viaturas.ts (testável).
  return useMemo(() => calcViatura(state), [state]);
}

export default function VehicleSimulator({ initialState, onStateChange }: Props) {
  const { category, engineType, price, ivaRegime, activity, maintenanceCost, insuranceCost, fuelCost, exemptTA, phevCompliant } = initialState;
  const naCampos = initialState.na ?? [];
  const sState = initialState as any;
  const ready = isSimReady('vehicle', sState);

  const simulated = ready;

  const { flowMode, exitFlow } = useFlowMode();

  const setState = (updates: Partial<VehicleSimulatorState>) => {
    onStateChange({ ...initialState, ...updates });
  };

  const { simMode } = useTheme();
  const outerCls = { split: "overflow-y-auto xl:overflow-hidden xl:h-full xl:grid xl:grid-cols-[400px_1fr] bg-[#F5F7FA] text-[#1E293B]", stacked: "h-full flex flex-col bg-[#F0F4F8] text-[#1E293B] overflow-y-auto", mosaic: "h-full bg-[#F0FDF4] text-[#1E293B] md:grid md:grid-cols-2 gap-4 p-4", compact: "h-full overflow-y-auto bg-white text-[#1E293B]", hero: "h-full flex md:flex-row-reverse overflow-hidden bg-[#F5F5F4] text-[#1E293B]" }[simMode];
  const leftCls = { split: "bg-white border-b border-[#E2E8F0] xl:border-b-0 xl:border-r xl:overflow-y-auto p-4 sm:p-6 xl:p-[40px] flex flex-col gap-5 xl:gap-[32px] xl:h-full", stacked: "bg-white border-b-2 border-[#E2E8F0] p-6 flex flex-col gap-6", mosaic: "bg-white rounded-[20px] border border-emerald-100 shadow-sm overflow-y-auto p-5 flex flex-col gap-5 h-full", compact: "max-w-xl mx-auto p-4 pb-0 w-full", hero: "md:w-[420px] shrink-0 bg-white border-l border-[#E2E8F0] overflow-y-auto p-6 flex flex-col gap-5 h-full" }[simMode];
  const rightCls = { split: "p-4 sm:p-6 xl:p-[40px] xl:overflow-y-auto xl:h-full max-w-7xl mx-auto w-full flex flex-col gap-5 xl:gap-[32px]", stacked: "p-6 flex flex-col gap-6 max-w-7xl mx-auto w-full", mosaic: "bg-white rounded-[20px] border border-emerald-100 shadow-sm overflow-y-auto p-5 flex flex-col gap-5 h-full", compact: "max-w-xl mx-auto p-4 pt-2 w-full border-t border-slate-100", hero: "flex-1 p-6 md:p-[40px] overflow-y-auto flex flex-col gap-5" }[simMode];

  const results = useVehicleResults(initialState);

  const ptEur = (v: number) => new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' }).format(v || 0);

  const inputClass = "w-full pl-[16px] pr-[16px] py-[12px] bg-[#F5F7FA] border-2 border-[#E2E8F0] rounded-[8px] text-[15px] font-[600] text-[#0F172A] focus:border-[#0F172A] transition-all outline-none";
  const labelClass = "block text-[11px] font-[700] uppercase tracking-[1px] text-[#64748B] mb-[8px]";

  type StepDef = {
    id: string;
    label: string;
    description: string;
    isVisible: (s: VehicleSimulatorState) => boolean;
    render: (s: VehicleSimulatorState, setS: (u: Partial<VehicleSimulatorState>) => void) => React.ReactNode;
    skipValue?: any;
    skipLabel?: string;
  };

  const steps: StepDef[] = [
    {
      id: 'category',
      label: 'Categoria do Veículo',
      description: 'Escolha o tipo de viatura que vai simular.',
      isVisible: () => true,
      render: (s, setS) => (
        <select value={s.category} onChange={e => setS({ category: e.target.value as any })} className={inputClass}>
          <option value="passageiros">Ligeiro de Passageiros</option>
          <option value="comercial">Comercial isento (2-3 lugares, caixa fechada)</option>
          <option value="comercial_n1">Comercial N1 (4-5 lugares, sujeito a TA)</option>
          <option value="moto">Mota / Motociclo</option>
        </select>
      ),
    },
    {
      id: 'engineType',
      label: 'Motor / Combustível',
      description: 'Seleciona o tipo de motor ou combustível da viatura.',
      isVisible: () => true,
      render: (s, setS) => (
        <select value={s.engineType} onChange={e => setS({ engineType: e.target.value })} className={inputClass}>
          <option value="diesel">Gasóleo</option>
          <option value="gasoline">Gasolina</option>
          <option value="hybrid">Híbrido (Não Plug-in)</option>
          <option value="phev">Híbrido Plug-in (PHEV)</option>
          <option value="electric">100% Elétrico</option>
          <option value="lpg">GPL</option>
          <option value="cng">GNV</option>
          <option value="hydrogen">Hidrogénio</option>
        </select>
      ),
    },
    {
      id: 'phevCompliant',
      label: 'PHEV — Cumpre requisitos?',
      description: 'Se souber, indique CO₂ e autonomia abaixo — o sistema calcula sozinho. Senão, assinale aqui.',
      isVisible: s => s.engineType === 'phev',
      render: (s, setS) => (
        <label className="flex items-start gap-3 p-4 bg-amber-50/50 border border-amber-200 text-amber-900 rounded-[8px] cursor-pointer">
          <input type="checkbox" checked={s.phevCompliant} onChange={e => setS({ phevCompliant: e.target.checked })} className="mt-[2px] accent-amber-600 w-5 h-5" />
          <span className="text-[14px] font-[600]">Sim, cumpre os requisitos legais (≥50 km e &lt;50 gCO₂/km).</span>
        </label>
      ),
      skipValue: false,
      skipLabel: 'Não cumpre',
    },
    {
      id: 'co2',
      label: 'Emissões CO₂',
      description: 'Valor em gCO₂/km na ficha. Para PHEV, abaixo de 50 g conta para benefício.',
      isVisible: s => ['phev','hybrid','diesel','gasoline','lpg','cng'].includes(s.engineType),
      render: (s, setS) => (
        <input type="number" value={s.co2Emissions ?? ''} onChange={e=>setS({co2Emissions: e.target.value==='' ? undefined : intInput(e.target.value)})} placeholder="ex: 32" className={inputClass} />
      ),
    },
    {
      id: 'autonomia',
      label: 'Autonomia elétrica',
      description: 'Apenas para elétrico e PHEV — quilómetros em modo elétrico.',
      isVisible: s => ['phev','electric','hydrogen'].includes(s.engineType),
      render: (s, setS) => (
        <input type="number" value={s.autonomiaEletrica ?? ''} onChange={e=>setS({autonomiaEletrica: e.target.value==='' ? undefined : intInput(e.target.value)})} placeholder="ex: 60" className={inputClass} />
      ),
    },
    {
      id: 'euro6e',
      label: 'Homologação Euro 6e-bis',
      description: 'Só para PHEV 2026: tem norma Euro 6e-bis e emissões &lt;80g? Dá direito à taxa reduzida mesmo com 50-79g.',
      isVisible: s => s.engineType === 'phev',
      render: (s, setS) => (
        <label className="flex items-center gap-3 p-4 bg-sky-50 border border-sky-200 rounded-[8px] cursor-pointer"><input type="checkbox" checked={!!s.euro6eBis} onChange={e=>setS({euro6eBis: e.target.checked})} className="w-5 h-5" /><span className="text-[13px] font-[600]">Sim, é Euro 6e-bis</span></label>
      ),
    },
    {
      id: 'cilindrada',
      label: 'Cilindrada',
      description: 'Capacidade do motor em cm³. Ajuda a confirmar escalão.',
      isVisible: s => ['diesel','gasoline','hybrid','lpg','cng'].includes(s.engineType),
      render: (s, setS) => (
        <input type="number" value={s.cilindrada ?? ''} onChange={e=>setS({cilindrada: e.target.value==='' ? undefined : intInput(e.target.value)})} placeholder="ex: 1498" className={inputClass} />
      ),
    },
    {
      id: 'uso',
      label: 'Uso profissional',
      description: 'Percentagem de uso para a empresa (0–100%).',
      isVisible: () => true,
      render: (s, setS) => (
        <div className="flex items-center gap-3"><input type="range" min={0} max={100} value={s.usoPercentagem ?? 100} onChange={e=>setS({usoPercentagem: intInput(e.target.value)})} className="flex-1" /><span className="text-[14px] font-[700] w-12 text-right">{s.usoPercentagem ?? 100}%</span></div>
      ),
    },
    {
      id: 'ano',
      label: 'Ano de aquisição',
      description: 'Ano em que vai comprar. Afeta limites de 2026.',
      isVisible: () => true,
      render: (s, setS) => (
        <input type="number" value={s.anoAquisicao ?? ''} onChange={e=>setS({anoAquisicao: e.target.value==='' ? undefined : intInput(e.target.value)})} placeholder="ex: 2026" className={inputClass} />
      ),
    },
    {
      id: 'price',
      label: 'Custo de Aquisição',
      description: 'Preço base da viatura sem IVA. Determina os limites de dedução e amortização.',
      isVisible: () => true,
      render: (s, setS) => (
        <div>
          <label className={labelClass}>Custo Aquisição (Base s/ IVA) <RequiredMark /> <Tip>O preço de compra da viatura (sem IVA). Determina os limites de dedução e amortização permitidos.</Tip></label>
          <div className="relative">
            <Euro className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-[#64748B]" />
            <input type="number" value={s.price === 0 ? '' : s.price} onChange={e => setS({ price: numInput(e.target.value) })} className={cn(inputClass, "campo-com-icone-lg")} />
          </div>
        </div>
      ),
      skipValue: 0,
    },
    {
      id: 'ivaRegime',
      label: 'Regime Fiscal da Aquisição',
      description: 'Como foi adquirida a viatura?',
      isVisible: () => true,
      render: (s, setS) => (
        <>
          <select value={s.ivaRegime} onChange={e => setS({ ivaRegime: e.target.value })} className={inputClass}>
            <option value="normal">Compra Nova (Fatura c/ IVA)</option>
            <option value="second_hand">Regime Bens em 2ª Mão</option>
            <option value="leasing">Locação / Leasing / Renting</option>
          </select>
          <SeletorRegimeAquisicao value={s.ivaRegime} onChange={(v) => setS({ ivaRegime: v })} />
        </>
      ),
    },
    {
      id: 'activity',
      label: 'Serviço ou Atividade Associada',
      description: 'Qual a atividade principal para a qual a viatura será utilizada?',
      isVisible: () => true,
      render: (s, setS) => (
        <select value={s.activity} onChange={e => setS({ activity: e.target.value as any })} className={inputClass}>
          <option value="other">Geral / Serviços / Comércio</option>
          {(s.category === 'comercial' || s.category === 'comercial_n1') && <option value="goods">Transporte Mercadorias (Alvará)</option>}
          <option value="public_transport">Transporte Público / Táxi</option>
          <option value="tvde">TVDE (Uber/Bolt) — regras próprias de combustível</option>
          <option value="rent_a_car">Rent-a-car / Comércio Automóvel</option>
          <option value="driving_school">Escola de Condução</option>
        </select>
      ),
    },
    {
      id: 'regimeTrib',
      label: 'Regime tributário',
      description: 'Empresa (IRC) ou trabalhador independente (IRS categoria B)? As taxas são diferentes.',
      isVisible: () => true,
      render: (s, setS) => (
        <select value={(s as any).regimeTributario || 'irc'} onChange={e=>setS({regimeTributario: e.target.value as any} as any)} className={inputClass}>
          <option value="irc">Empresa — IRC (8%/25%/32%)</option>
          <option value="irs">ENI — IRS (10%/20%, elétrico isento)</option>
        </select>
      ),
    },
    {
      id: 'rentingDisc',
      label: 'Fatura de renting discriminada?',
      description: 'No renting, a fatura separa locação de manutenção/seguro? Se não, perde o IVA.',
      isVisible: s => s.ivaRegime === 'leasing',
      render: (s, setS) => (
        <label className="flex items-center gap-3 p-4 bg-white border border-[#E2E8F0] rounded-[8px] cursor-pointer"><input type="checkbox" checked={s.rentingDiscriminada ?? true} onChange={e=>setS({rentingDiscriminada: e.target.checked} as any)} className="w-5 h-5" /><span className="text-[13px] font-[600]">Sim, fatura vem separada</span></label>
      ),
    },
    {
      id: 'maintenanceCost',
      label: 'Manutenção & Oficinas (anual c/ IVA)',
      description: 'Total estimado gasto por ano em revisões, reparações e pneus.',
      isVisible: () => true,
      render: (s, setS) => {
        const na = (s.na ?? []).includes('maintenanceCost');
        return (
          <div className="space-y-1">
            <div className="flex justify-end"><NaoAplicavel ativo={na} onChange={v => setS(patchNaoAplicavel(s, 'maintenanceCost', v))} /></div>
            <input type="number" disabled={na} value={na || s.maintenanceCost === 0 ? '' : s.maintenanceCost} onChange={e => setS({ maintenanceCost: numInput(e.target.value) })} className={cn(inputClass, "py-[8px] px-[12px]", na && "opacity-50")} />
          </div>
        );
      },
      skipValue: 0,
    },
    {
      id: 'insuranceCost',
      label: 'Seguro & Portagens (anual c/ IVA)',
      description: 'Prémio anual do seguro automóvel e portagens.',
      isVisible: () => true,
      render: (s, setS) => {
        const na = (s.na ?? []).includes('insuranceCost');
        return (
          <div className="space-y-1">
            <div className="flex justify-end"><NaoAplicavel ativo={na} onChange={v => setS(patchNaoAplicavel(s, 'insuranceCost', v))} /></div>
            <input type="number" disabled={na} value={na || s.insuranceCost === 0 ? '' : s.insuranceCost} onChange={e => setS({ insuranceCost: numInput(e.target.value) })} className={cn(inputClass, "py-[8px] px-[12px]", na && "opacity-50")} />
          </div>
        );
      },
      skipValue: 0,
    },
    {
      id: 'fuelCost',
      label: 'Combustível / Carga (anual c/ IVA)',
      description: 'Total estimado gasto em combustível ou energia elétrica por ano.',
      isVisible: () => true,
      render: (s, setS) => {
        const na = (s.na ?? []).includes('fuelCost');
        return (
          <div className="space-y-1">
            <div className="flex justify-end"><NaoAplicavel ativo={na} onChange={v => setS(patchNaoAplicavel(s, 'fuelCost', v))} /></div>
            <input type="number" disabled={na} value={na || s.fuelCost === 0 ? '' : s.fuelCost} onChange={e => setS({ fuelCost: numInput(e.target.value) })} className={cn(inputClass, "py-[8px] px-[12px]", na && "opacity-50")} />
          </div>
        );
      },
      skipValue: 0,
    },
    {
      id: 'exemptTA',
      label: 'Dispensa de Tributação Autónoma?',
      description: 'Existe acordo escrito para imputação dos custos aos rendimentos do colaborador em sede de IRS?',
      isVisible: s => s.category === 'passageiros',
      render: (s, setS) => (
        <label className="flex items-start gap-3 p-4 border-2 border-[#E2E8F0] rounded-[16px] cursor-pointer transition-colors hover:border-[#CBD5E1]">
          <input type="checkbox" checked={s.exemptTA} onChange={e => setS({ exemptTA: e.target.checked })} className="mt-[2px] w-5 h-5 rounded border-[#E2E8F0] text-[#0F172A] focus:ring-[#0F172A]" />
          <span className="text-[14px] font-[700] text-[#0F172A]">Sim, existe acordo de imputação de custos.</span>
        </label>
      ),
      skipValue: false,
      skipLabel: 'Não existe',
    },
    {
      id: 'results',
      label: 'Resultados da Simulação',
      description: 'Aqui estão os cálculos de IVA recuperável e Tributação Autónoma.',
      isVisible: () => true,
      render: () => <VehicleResults state={initialState} results={results} flow onChange={(p) => onStateChange({ ...initialState, ...p })} />,
    },
  ];

  const flowSteps = steps.filter(s => s.id !== 'results');
  const resultsStepDef = steps.find(s => s.id === 'results')!;

  const vehicleInputs = (
    <div className="space-y-[24px]">
          <div>
            <label className={labelClass}>Categoria do Veículo <Tip>Veículos comerciais (carrinhas, camionetas) têm tratamento fiscal mais favorável. Veículos de passageiros têm mais restrições fiscais.</Tip></label>
            <select value={category} onChange={e=>setState({category: e.target.value as any})} className={inputClass}>
              <option value="passageiros">Ligeiro de Passageiros</option>
              <option value="comercial">Comercial isento (2-3 lugares)</option>
              <option value="comercial_n1">Comercial N1 (4-5 lugares, sujeito a TA)</option>
              <option value="moto">Mota / Motociclo</option>
            </select>
          </div>
          <div>
            <label className={labelClass}>Motor / Combustível <Tip>O tipo de combustível do carro: diesel, gasolina, elétrico ou híbrido. Afeta os limites de dedução de IVA e a isenção de Imposto Automóvel.</Tip></label>
            <select value={engineType} onChange={e=>setState({engineType: e.target.value})} className={inputClass}>
              <option value="diesel">Gasóleo</option>
              <option value="gasoline">Gasolina</option>
              <option value="hybrid">Híbrido (Não Plug-in)</option>
              <option value="phev">Híbrido Plug-in (PHEV)</option>
              <option value="electric">100% Elétrico</option>
              <option value="lpg">GPL</option>
              <option value="cng">GNV</option>
              <option value="hydrogen">Hidrogénio</option>
            </select>
            {engineType === 'phev' && (
              <label className="flex items-start gap-2 mt-4 p-3 bg-amber-50/50 border border-amber-200 text-amber-900 rounded-[8px] cursor-pointer">
                <input type="checkbox" checked={phevCompliant} onChange={e=>setState({phevCompliant: e.target.checked})} className="mt-[2px] accent-amber-600" />
                <span className="text-[12px] font-[500] leading-tight">Autonomia elétrica é ≥50 km e emissões são &lt;50 gCO₂/km. <Tip>PHEV é um veículo híbrido plug-in. Se cumpre os requisitos de emissões, pode ter limites de dedução mais favoráveis.</Tip></span>
              </label>
            )}
            {(initialState.co2Emissions != null || ['phev','hybrid','diesel','gasoline','lpg','cng'].includes(engineType)) && (
              <div className="grid grid-cols-2 gap-3 mt-3">
                <div><label className={labelClass}>CO₂ (g/km)</label><input type="number" value={initialState.co2Emissions ?? ''} onChange={e=>onStateChange({...initialState, co2Emissions: e.target.value==='' ? undefined : intInput(e.target.value)})} placeholder="ex: 32" className={inputClass} /></div>
                <div><label className={labelClass}>Cilindrada (cc)</label><input type="number" value={initialState.cilindrada ?? ''} onChange={e=>onStateChange({...initialState, cilindrada: e.target.value==='' ? undefined : intInput(e.target.value)})} placeholder="ex: 1498" className={inputClass} /></div>
              </div>
            )}
            {['phev','electric','hydrogen'].includes(engineType) && (
              <div className="mt-3"><label className={labelClass}>Autonomia elétrica (km)</label><input type="number" value={initialState.autonomiaEletrica ?? ''} onChange={e=>onStateChange({...initialState, autonomiaEletrica: e.target.value==='' ? undefined : intInput(e.target.value)})} placeholder="ex: 60" className={inputClass} /></div>
            )}
            <div className="grid grid-cols-2 gap-3 mt-3">
              <div><label className={labelClass}>Uso profissional %</label><div className="flex items-center gap-2"><input type="range" min={0} max={100} value={initialState.usoPercentagem ?? 100} onChange={e=>onStateChange({...initialState, usoPercentagem: intInput(e.target.value)})} className="flex-1" /><span className="text-[13px] font-[700] w-10 text-right">{initialState.usoPercentagem ?? 100}%</span></div></div>
              <div><label className={labelClass}>Ano aquisição</label><input type="number" value={initialState.anoAquisicao ?? ''} onChange={e=>onStateChange({...initialState, anoAquisicao: e.target.value==='' ? undefined : intInput(e.target.value)})} placeholder="2026" className={inputClass} /></div>
            </div>
          </div>
          <div>
            <label className={labelClass}>Custo Aquisição (Base s/ IVA) <RequiredMark /> <Tip>O preço de compra da viatura (sem IVA). Determina os limites de dedução e amortização permitidos.</Tip></label>
            <div className="relative">
              <Euro className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-[#64748B]" />
              <input type="number" value={price === 0 ? '' : price} onChange={e=>setState({price: numInput(e.target.value)})} className={cn(inputClass, "campo-com-icone-lg")} />
            </div>
          </div>
          <div>
            <label className={labelClass}>Regime Fiscal da Aquisição <Tip>Se a empresa está no regime normal de IVA, pode recuperar parte do IVA pago na compra e manutenção do carro.</Tip></label>
            <select value={ivaRegime} onChange={e=>setState({ivaRegime: e.target.value})} className={inputClass}>
              <option value="normal">Compra Nova (Fatura c/ IVA)</option>
              <option value="second_hand">Regime Bens em 2ª Mão</option>
              <option value="leasing">Locação / Leasing / Renting</option>
            </select>
            <SeletorRegimeAquisicao value={ivaRegime} onChange={(v) => setState({ ivaRegime: v })} />
            {ivaRegime === 'leasing' && (
              <label className="flex items-center gap-2 mt-2 text-[12px]"><input type="checkbox" checked={initialState.rentingDiscriminada ?? true} onChange={e=>onStateChange({...initialState, rentingDiscriminada: e.target.checked})} /> Fatura separada (locação vs manutenção/seguro)</label>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className={labelClass}>Regime tributário</label><select value={(initialState as any).regimeTributario || 'irc'} onChange={e=>onStateChange({...initialState, regimeTributario: e.target.value as any})} className={inputClass}><option value="irc">Empresa — IRC</option><option value="irs">ENI — IRS</option></select></div>
            {engineType === 'phev' && (<div className="flex items-end"><label className="flex items-center gap-2 text-[12px] font-[600]"><input type="checkbox" checked={!!initialState.euro6eBis} onChange={e=>onStateChange({...initialState, euro6eBis: e.target.checked})} /> Euro 6e-bis (&lt;80g)</label></div>)}
          </div>
          <div>
            <label className={labelClass}>Serviço ou Atividade Associada <Tip>A atividade para que serve a viatura: escolas de condução, rent-a-car e transportes públicos têm deduções de IVA a 100%.</Tip></label>
            <select value={activity} onChange={e=>setState({activity: e.target.value as any})} className={inputClass}>
              <option value="other">Geral / Serviços / Comércio</option>
              {(category === 'comercial' || category === 'comercial_n1') && <option value="goods">Transporte Mercadorias (Alvará)</option>}
              <option value="public_transport">Transporte Público / Táxi</option>
              <option value="tvde">TVDE (Uber/Bolt)</option>
              <option value="rent_a_car">Rent-a-car / Comércio Automóvel</option>
              <option value="driving_school">Escola de Condução</option>
            </select>
          </div>
          <div className="p-5 border-2 border-[#E2E8F0] rounded-[16px] bg-[#F5F7FA]">
            <h3 className="text-[12px] font-[800] text-[#0F172A] mb-4">ENCARGOS ANUAIS (COM IVA) <Tip>Os custos anuais de operação da viatura (manutenção, seguro e combustível) com IVA incluído. São usados para calcular a base da Tributação Autónoma.</Tip></h3>
            <div className="space-y-[16px]">
              <div>
                <div className="text-[11px] font-[700] text-[#64748B] uppercase">Manutenção & Oficinas <Tip>O total gasto por ano em revisões, reparações, pneus e outros serviços de manutenção.</Tip><NaoAplicavel ativo={naCampos.includes('maintenanceCost')} onChange={v => setState(patchNaoAplicavel(initialState, 'maintenanceCost', v))} /></div>
                <input type="number" disabled={naCampos.includes('maintenanceCost')} value={naCampos.includes('maintenanceCost') || maintenanceCost === 0 ? '' : maintenanceCost} onChange={e=>setState({maintenanceCost: numInput(e.target.value)})} className={cn(inputClass, "py-[8px] px-[12px] mt-1", naCampos.includes('maintenanceCost') && "opacity-50")} />
              </div>
              <div>
                <div className="text-[11px] font-[700] text-[#64748B] uppercase">Seguro & Portagens <Tip>O prémio anual do seguro automóvel. Geralmente dedutível como gasto da empresa.</Tip><NaoAplicavel ativo={naCampos.includes('insuranceCost')} onChange={v => setState(patchNaoAplicavel(initialState, 'insuranceCost', v))} /></div>
                <input type="number" disabled={naCampos.includes('insuranceCost')} value={naCampos.includes('insuranceCost') || insuranceCost === 0 ? '' : insuranceCost} onChange={e=>setState({insuranceCost: numInput(e.target.value)})} className={cn(inputClass, "py-[8px] px-[12px] mt-1", naCampos.includes('insuranceCost') && "opacity-50")} />
              </div>
              <div>
                <div className="text-[11px] font-[700] text-[#64748B] uppercase">Combustível / Carga <Tip>O total gasto em combustível por ano. Parcialmente dedutível consoante o tipo de viatura.</Tip><NaoAplicavel ativo={naCampos.includes('fuelCost')} onChange={v => setState(patchNaoAplicavel(initialState, 'fuelCost', v))} /></div>
                <input type="number" disabled={naCampos.includes('fuelCost')} value={naCampos.includes('fuelCost') || fuelCost === 0 ? '' : fuelCost} onChange={e=>setState({fuelCost: numInput(e.target.value)})} className={cn(inputClass, "py-[8px] px-[12px] mt-1", naCampos.includes('fuelCost') && "opacity-50")} />
              </div>
            </div>
          </div>
          {category === 'passageiros' && (
            <label className="flex items-start gap-4 p-5 border-2 border-[#E2E8F0] rounded-[16px] cursor-pointer transition-colors hover:border-[#CBD5E1]">
              <input type="checkbox" checked={exemptTA} onChange={e=>setState({exemptTA: e.target.checked})} className="mt-1 w-5 h-5 rounded border-[#E2E8F0] text-[#0F172A] focus:ring-[#0F172A]" />
              <div>
                <span className="text-[14px] font-[700] text-[#0F172A] block">Dispensa de TA? <Tip>ISV é o Imposto sobre Veículos (antigo Imposto Automóvel). Certos veículos elétricos ou híbridos podem estar isentos.</Tip></span>
                <span className="text-[12px] text-[#64748B] font-[500] leading-snug mt-1 block">Existe acordo escrito p/ imputação dos custos aos rendimentos do colaborador em sede de IRS.</span>
              </div>
            </label>
          )}
          {category === 'passageiros' && !exemptTA && (
            <label className="flex items-start gap-4 p-5 border-2 border-[#E2E8F0] rounded-[16px] cursor-pointer transition-colors hover:border-[#CBD5E1]">
              <input type="checkbox" checked={!!initialState.agravamentoTA} onChange={e=>setState({agravamentoTA: e.target.checked})} className="mt-1 w-5 h-5 rounded border-[#E2E8F0] text-[#0F172A] focus:ring-[#0F172A]" />
              <div>
                <span className="text-[14px] font-[700] text-[#0F172A] block">Empresa com prejuízo fiscal? <Tip>Se a empresa apresentar prejuízo fiscal no período, as taxas de Tributação Autónoma sobem +10 pontos percentuais (CIRC art.88 n.14).</Tip></span>
                <span className="text-[12px] text-[#64748B] font-[500] leading-snug mt-1 block">Agrava a Tributação Autónoma em +10 p.p. (suspenso em 2026 se houver lucro num dos 3 períodos anteriores com declarações em dia, ou em início de atividade/2 períodos seguintes — LOE 2026 art. 95.º n.º 5)</span>
              </div>
            </label>
          )}
        </div>
  );

  if (flowMode) {
    return (
      <FlowWizard
        open={flowMode}
        onClose={exitFlow}
        title="Simulador Viaturas"
        icon={Car}
        steps={flowSteps}
        resultsStep={{ label: resultsStepDef.label, description: resultsStepDef.description, render: (!simulated || !ready) ? <SimGatePlaceholder view="vehicle" state={sState} simulated={simulated} /> : resultsStepDef.render(initialState, setState) }}
        state={initialState}
        setState={setState}
      />
    );
  }

  return (
    <SimTwoStep
      title="Simulador Viaturas"
      subtitle="Cálculo IVA e Tributação Autónoma — CIRC Art. 88.º"
      view="vehicle"
      state={sState}
      simulated={simulated}
      ready={ready}
      inputs={vehicleInputs}
      results={<VehicleResults state={initialState} results={results} onChange={(p) => onStateChange({ ...initialState, ...p })} />}
    />
  );
}
