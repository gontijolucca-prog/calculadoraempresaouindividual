/**
 * Histórico de simulações — metadados e resumos (Funcionalidade D).
 *
 * Os simuladores são controlados pelo App (cada um recebe `initialState` +
 * `onStateChange`), por isso o estado de qualquer simulação vive no App e pode
 * ser fotografado (snapshot) para o histórico do cliente sem tocar nos
 * componentes. Este módulo concentra:
 *   • SIM_VIEWS / SIM_LABELS — que views são simuladores e o seu nome legível;
 *   • summarizeSimulacao() — uma frase-resumo derivada do estado, para a lista
 *     do histórico ser reconhecível mesmo sem o resultado calculado.
 *
 * Um simulador pode publicar um resumo MAIS preciso (o resultado calculado) via
 * useReportResumo() em SimulacaoSave.tsx; quando o faz, esse resumo tem
 * prioridade sobre o derivado aqui.
 */

import { salarioParamsFromState } from './salario';
import { rotuloEstadoCivil, rotuloLocalizacao, rotuloTipoSubsidio } from './rotulosDocumento';
import { imtResumo } from './imtResumo';

export const SIM_VIEWS = [
  'tax', 'vehicle', 'ticket', 'selfss', 'diagnostico',
  'imoveis', 'imt', 'salario', 'irs', 'previsa',
  'aquisicao', 'custos',
] as const;

export type SimView = typeof SIM_VIEWS[number];

export const SIM_LABELS: Record<SimView, string> = {
  tax: 'Simulador Fiscal',
  vehicle: 'Simulador de Viaturas',
  ticket: 'Tickets de Refeição',
  selfss: 'SS de Independente',
  diagnostico: 'Diagnóstico de Autonomia',
  imoveis: 'Imóveis na Empresa',
  imt: 'Simulador IMT',
  salario: 'Salário Líquido',
  irs: 'Simulador de IRS',
  previsa: 'Simulador Previsão',
  aquisicao: 'Aquisição de Viatura',
  custos: 'Custos Diferidos',
};

export function isSimView(v: string): v is SimView {
  return (SIM_VIEWS as readonly string[]).includes(v);
}

const eur = (n: unknown): string => {
  const v = typeof n === 'number' && Number.isFinite(n) ? n : 0;
  return new Intl.NumberFormat('pt-PT', {
    style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(v);
};

/** Euros com separador de milhares também em 4 dígitos ("2 500,00 €") — parâmetros de salário. */
const eurAgrupado = (n: number): string =>
  new Intl.NumberFormat('pt-PT', {
    style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: true,
  }).format(Number.isFinite(n) ? n : 0);

const taxaPct = (fracao: number): string =>
  `${new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 2 }).format(Number.isFinite(fracao) ? fracao * 100 : 0)} %`;

const pick = <T,>(map: Record<string, T>, key: unknown, fallback: T): T =>
  (typeof key === 'string' && key in map ? map[key] : fallback);

/**
 * Resumo de uma linha derivado do estado do simulador. Não recalcula o
 * resultado (a lógica vive em cada componente) — destila os inputs-chave numa
 * frase que torna a simulação reconhecível na lista do histórico.
 */
export function summarizeSimulacao(tipo: string, state: unknown): string {
  const s = (state ?? {}) as Record<string, any>;
  switch (tipo) {
    case 'tax':
      return `${eur(s.rev)} de faturação · ${s.isServices ? 'serviços' : 'bens'} · ENI vs Lda`;
    case 'vehicle':
      return `${pick({ passageiros: 'Ligeiro de passageiros', comercial: 'Comercial' }, s.category, 'Viatura')} · ` +
        `${pick({ diesel: 'gasóleo', gasolina: 'gasolina', eletrico: 'elétrico', hibrido: 'híbrido', phev: 'híbrido plug-in' }, s.engineType, String(s.engineType ?? ''))} · ${eur(s.price)}`;
    case 'ticket':
      return `${s.employees ?? 0} colaborador${(s.employees ?? 0) === 1 ? '' : 'es'} · ` +
        `subsídio ${eur(s.ticketValue)}/dia`;
    case 'selfss':
      return `Rendimento ${eur(s.income)}/mês · ${pick({ servicos: 'serviços', bens: 'bens' }, s.tipoRendimento, 'serviços')}`;
    case 'diagnostico':
      return `Volume de negócios ${eur(s.volumeNegocios)} · ${pick({ positivo: 'EBITDA positivo', negativo: 'EBITDA negativo' }, s.ebitda, 'diagnóstico')}`;
    case 'imoveis':
      return `Imóvel ${eur(s.valorImovel)} · ${pick({ comercial: 'uso comercial', habitacao: 'habitação', misto: 'uso misto' }, s.tipoUso, 'uso comercial')}`;
    case 'imt':
      return `${pick({
        hpp: 'Habitação própria e permanente (HPP)',
        habitacao: 'Habitação secundária',
        rustico: 'Prédio rústico',
        urbano_outros: 'Prédio urbano — outros fins',
        outros: 'Outros / genérico',
      }, s.tipo, 'Imóvel')} · ` +
        `${eurAgrupado(num(s.valor))} · ${pick({ continente: 'Continente', madeira: 'Madeira', acores: 'Açores' }, s.localizacao, 'Continente')}`;
    case 'salario':
      return `Bruto ${eur(s.salarioBruto)}/mês · ` +
        `${pick({ solteiro: 'solteiro', casado_1titular: 'casado (1 titular)', casado_2titulares: 'casado (2 titulares)' }, s.estadoCivil, 'solteiro')} · ` +
        `${s.nrDependentes ?? 0} dep.`;
    case 'irs': {
      const ag = Array.isArray(s.agregado) ? s.agregado : [];
      const rend = ag.reduce((t: number, p: any) => t + (Number(p?.rendTrabalho) || 0), 0);
      return `${s.cenario === 'conjunto' ? 'Tributação conjunta' : 'Tributação individual'} · ` +
        `${ag.length} titular${ag.length === 1 ? '' : 'es'} · rendimento ${eur(rend)}`;
    }
    case 'previsa': {
      const nome = (s.designacao || '').trim();
      return `IRC Modelo 22${s.periodo ? ` · ${s.periodo}` : ''}${nome ? ` · ${nome}` : ''} · VN ${eur(s.volumeNegocios)}`;
    }
    case 'aquisicao':
      return `${pick({ compra: 'Compra', credito: 'Crédito', leasing: 'Leasing', renting: 'Renting' }, s.modoAquisicao, 'Aquisição')} · ${eur(s.price)}`;
    case 'custos': {
      const nome = (s.descricao || '').trim() || (s.tipo === 'proveito' ? 'Proveito diferido' : 'Custo diferido');
      return `${nome} · ${eur(s.valor)} · ${s.inicio || '?'} → ${s.termo || '?'}`;
    }
    default:
      return 'Simulação guardada';
  }
}

const num = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? n : 0);

/**
 * O simulador tem dados reais introduzidos? Evita guardar automaticamente
 * simulações vazias (campos todos a zero) no histórico.
 */
export function simHasData(tipo: string, state: unknown): boolean {
  const s = (state ?? {}) as Record<string, any>;
  switch (tipo) {
    case 'tax':        return num(s.rev) > 0 || num(s.currentInc) > 0 || num(s.monthlyNeed) > 0;
    case 'vehicle':    return num(s.price) > 0;
    case 'ticket':     return num(s.employees) > 0 && num(s.ticketValue) > 0;
    case 'selfss':     return num(s.income) > 0;
    case 'diagnostico':return num(s.volumeNegocios) > 0 || num(s.custoFixoMensal) > 0;
    case 'imoveis':    return num(s.valorImovel) > 0;
    case 'imt':        return num(s.valor) > 0;
    case 'salario':    return num(s.salarioBruto) > 0;
    case 'irs': {
      const ag = Array.isArray(s.agregado) ? s.agregado : [];
      return ag.some((p: any) => num(p?.rendTrabalho) > 0 || num(p?.rendEmpresarial) > 0);
    }
    case 'previsa':
      return num(s.volumeNegocios) > 0 || !!(s.designacao || '').trim() ||
        ['rai_711','rai_712','rai_72','rai_74','rai_75','rai_76','rai_77','rai_78','rai_79','c701_rai']
          .some(k => num(s[k]) > 0);
    case 'aquisicao':
      return num(s.price) > 0;
    case 'custos':
      return num(s.valor) > 0 && !!(s.inicio || '').trim() && !!(s.termo || '').trim();
    default: return false;
  }
}

/**
 * Detalhes-chave (label→valor) de uma simulação, para comparar no histórico
 * sem ter de a reabrir. Destila os inputs/pressupostos mais relevantes por tipo.
 */
export function detailSimulacao(tipo: string, state: unknown): { label: string; valor: string }[] {
  const s = (state ?? {}) as Record<string, any>;
  const out: { label: string; valor: string }[] = [];
  const add = (label: string, valor: string | number) => out.push({ label, valor: typeof valor === 'number' ? eur(valor) : valor });
  switch (tipo) {
    case 'tax':
      add('Faturação', num(s.rev));
      add('Atividade', s.isServices ? 'Serviços' : 'Bens');
      add('Mercado', s.b2b ? 'B2B' : 'B2C');
      add('Necessidade mensal', num(s.monthlyNeed));
      if (num(s.invEquip) + num(s.invLic) + num(s.invWorks) + num(s.invFundo) > 0)
        add('Investimento', num(s.invEquip) + num(s.invLic) + num(s.invWorks) + num(s.invFundo));
      break;
    case 'vehicle':
      add('Preço', num(s.price));
      add('Categoria', pick({ passageiros: 'Passageiros', comercial: 'Comercial' }, s.category, '—'));
      add('Motor', String(s.engineType ?? '—'));
      add('Regime IVA', String(s.ivaRegime ?? '—'));
      break;
    case 'ticket':
      add('Colaboradores', String(num(s.employees)));
      add('Valor/dia', num(s.ticketValue));
      add('Dias/mês', String(num(s.daysPerMonth)));
      add('Meses', String(num(s.months)));
      break;
    case 'selfss':
      add('Rendimento/mês', num(s.income));
      add('Tipo', pick({ servicos: 'Serviços', bens: 'Bens' }, s.tipoRendimento, '—'));
      add('Regime', pick({ general: 'Geral', simplified: 'Simplificado' }, s.regime, '—'));
      break;
    case 'salario': {
      // Parâmetros completos e legíveis (os mesmos que alimentam o cálculo).
      const p = salarioParamsFromState(s);
      out.push({ label: 'Bruto mensal (€)', valor: eurAgrupado(p.salarioBruto) });
      add('Estado civil', rotuloEstadoCivil(p.estadoCivil));
      add('Dependentes', String(p.nrDependentes));
      add('Localização', rotuloLocalizacao(p.localizacao));
      add('Duodécimos', p.duodecimos ? 'Sim — 12 recibos/ano' : 'Não — 14 recibos/ano');
      if (p.subsidioAlimentacaoDiario > 0) {
        add(
          'Subsídio de alimentação',
          `${eurAgrupado(p.subsidioAlimentacaoDiario)}/dia × ${p.diasSubsidio} ${p.diasSubsidio === 1 ? 'dia' : 'dias'} · ${rotuloTipoSubsidio(p.tipoSubsidio)}`,
        );
      }
      if (p.irsJovem) {
        const partes: string[] = [];
        if (p.idade > 0) partes.push(`${p.idade} anos`);
        partes.push(`${p.anosAtividade} ${p.anosAtividade === 1 ? 'ano' : 'anos'} de atividade`);
        add('IRS Jovem', `Sim — ${partes.join(', ')}`);
      } else {
        add('IRS Jovem', 'Não');
      }
      add('Seguro de acidentes de trabalho', taxaPct(p.taxaSeguroTrabalho));
      if (p.deficiente) add('Titular com deficiência', 'Sim');
      if ((p.dependentesDeficientes ?? 0) > 0) {
        add('Dependentes com deficiência', String(p.dependentesDeficientes));
      }
      if (p.conjugeDeficiente) add('Cônjuge com deficiência', 'Sim');
      break;
    }
    case 'imt':
      // Fonte única (imtResumo): todos os parâmetros em PT-PT, sem códigos
      // internos e sem o filtro genérico que apagava «0,00 €»/«Não aplicável».
      return imtResumo(s)?.inputs ?? [];
    case 'imoveis':
      add('Valor imóvel', num(s.valorImovel));
      add('Uso', String(s.tipoUso ?? '—'));
      break;
    case 'irs': {
      const ag = Array.isArray(s.agregado) ? s.agregado : [];
      const rend = ag.reduce((t: number, p: any) => t + num(p?.rendTrabalho), 0);
      add('Cenário', s.cenario === 'conjunto' ? 'Conjunta' : 'Individual');
      add('Titulares', String(ag.length));
      add('Rendimento trabalho', rend);
      break;
    }
    case 'previsa':
      if ((s.designacao || '').trim()) add('Empresa', String(s.designacao).trim());
      if (s.periodo) add('Período', String(s.periodo));
      add('Volume de negócios', num(s.volumeNegocios));
      add('Regime', String(s.regime ?? '—'));
      add('Território', String(s.territorio ?? '—'));
      break;
    case 'aquisicao':
      add('Preço', num(s.price));
      add('Modo', String(s.modoAquisicao ?? '—'));
      add('Categoria', String(s.categoria ?? '—'));
      break;
    case 'custos':
      add('Valor total', num(s.valor));
      add('Tipo', s.tipo === 'proveito' ? 'Proveito' : 'Gasto');
      if (s.inicio) add('Início', String(s.inicio));
      if (s.termo) add('Termo', String(s.termo));
      break;
  }
  return out.filter(d => d.valor !== '' && d.valor !== '—' && d.valor !== eur(0));
}
