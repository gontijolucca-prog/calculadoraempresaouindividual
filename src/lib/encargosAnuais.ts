/**
 * Encargos anuais do cliente — IUC e IMI.
 *
 * Regras verificadas (Decreto-Lei n.º 161/2026 + Código do IMI):
 *  - IUC 2026 e anteriores: vence no fim do mês do aniversário da matrícula.
 *  - IUC 2027 (transição): outubro, ou julho + outubro se o total > 500 €.
 *  - IUC 2028+: abril; abril + outubro (100–500 €); abril + julho + outubro (> 500 €).
 *  - IMI: maio (≤ 100 €); maio + novembro (100–500 €); maio + agosto + novembro (> 500 €).
 *
 * A AT não disponibiliza webservice de consulta de IUC/IMI — os avisos são
 * gerados por estas regras de calendário e pelos valores introduzidos.
 * (Os webservices WFA/WDT/WSE servem para ENVIAR faturas, guias e séries.)
 */
import type { EncargoAnual, GabineteCliente } from './gabinete';

/** Último dia do mês (1-12) do ano indicado, à meia-noite local. */
export function fimDoMes(ano: number, mes: number): number {
  return new Date(ano, mes, 0).getTime();
}

const IMI_LIMIAR_1 = 100;
const IMI_LIMIAR_2 = 500;
const IUC_LIMIAR_2027 = 500;
const IUC_LIMIAR_2028 = 500;
const IUC_LIMIAR_2028_1 = 100;

/** Meses de pagamento do IUC para o ano, dado o total anual do contribuinte. */
export function mesesIuc(ano: number, mesMatricula: number, total: number): number[] {
  if (ano <= 2026) return [Math.min(12, Math.max(1, mesMatricula))];
  if (ano === 2027) return total > IUC_LIMIAR_2027 ? [7, 10] : [10];
  if (total <= IUC_LIMIAR_2028_1) return [4];
  if (total <= IUC_LIMIAR_2028) return [4, 10];
  return [4, 7, 10];
}

/** Meses de pagamento do IMI para o ano, dado o total anual do contribuinte. */
export function mesesImi(total: number): number[] {
  if (total <= IMI_LIMIAR_1) return [5];
  if (total <= IMI_LIMIAR_2) return [5, 11];
  return [5, 8, 11];
}

export interface AlertaEncargo {
  /** Id determinístico: gerar duas vezes não duplica o alerta. */
  id: string;
  texto: string;
  vencimento: number;
}

const valorAtivo = (e: EncargoAnual): boolean => e.ativo !== false && !!e.descricao?.trim();
const soma = (lista: EncargoAnual[]): number => lista.reduce((n, e) => n + (Number(e.valor) || 0), 0);

/**
 * Alertas que este cliente deve ter no ano: um por prestação, com id estável.
 * Nunca cria alertas no passado distante — só do ano pedido.
 */
export function alertasDeEncargos(cliente: GabineteCliente, ano: number): AlertaEncargo[] {
  const encargos = (cliente.encargosAnuais || []).filter(valorAtivo);
  if (encargos.length === 0) return [];

  const iuc = encargos.filter(e => e.tipo === 'iuc');
  const imi = encargos.filter(e => e.tipo === 'imi');
  const out: AlertaEncargo[] = [];

  const totalIuc = soma(iuc);
  if (iuc.length > 0) {
    if (ano <= 2026) {
      // Até 2026 cada veículo paga no mês do aniversário da matrícula.
      for (const e of iuc) {
        const mes = mesesIuc(ano, Number(e.mesMatricula) || 1, totalIuc)[0];
        out.push({
          id: `alr_enc_${cliente.id}_${e.id}_${ano}_${mes}`,
          texto: `IUC ${ano} — ${e.descricao.trim()}`,
          vencimento: fimDoMes(ano, mes),
        });
      }
    } else {
      // 2027+: liquidação única por contribuinte — um alerta por prestação,
      // com todos os veículos (não três alertas por carro).
      const meses = mesesIuc(ano, 1, totalIuc);
      const nomes = iuc.map(e => e.descricao.trim()).join(', ');
      meses.forEach((mes, i) => {
        const parte = meses.length > 1 ? ` (${i + 1}/${meses.length})` : '';
        out.push({
          id: `alr_enc_${cliente.id}_iuc_${ano}_${mes}`,
          texto: `IUC ${ano}${parte} — ${nomes}`,
          vencimento: fimDoMes(ano, mes),
        });
      });
    }
  }

  const totalImi = soma(imi);
  if (imi.length > 0) {
    const meses = mesesImi(totalImi);
    const nomes = imi.map(e => e.descricao.trim()).join(', ');
    meses.forEach((mes, i) => {
      out.push({
        id: `alr_enc_${cliente.id}_imi_${ano}_${mes}`,
        texto: `IMI ${ano} (${i + 1}/${meses.length}) — ${nomes}`,
        vencimento: fimDoMes(ano, mes),
      });
    });
  }

  return out;
}

/** Prefixo dos alertas automáticos — o que sai da configuração é apagado. */
export function prefixoAlertasEncargos(clienteId: string): string {
  return `alr_enc_${clienteId}_`;
}
