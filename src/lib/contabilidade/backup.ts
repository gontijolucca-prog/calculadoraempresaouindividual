/**
 * Cópia de segurança da contabilidade em JSON (arquivo/restauro).
 * Módulo puro: não usa localStorage nem APIs do browser, para poder ser usado
 * tanto na aplicação como no servidor (API de contabilidade).
 */
import {
  novoId,
  validarAbertura,
  validarDiarios,
  validarLancamento,
  validarPlano,
} from './motor';
import type { ContabilidadeEmpresa, LancamentoContabil } from './tipos';
import { VERSAO_CONTABILIDADE } from './tipos';

export interface ResultadoRestauro {
  ok: boolean;
  contab?: ContabilidadeEmpresa;
  erros?: string[];
}

export function exportarBackupJson(contab: ContabilidadeEmpresa): string {
  return JSON.stringify({
    formato: 'estudo360-contabilidade-backup',
    versao: 1,
    exportadoEm: new Date().toISOString(),
    contabilidade: contab,
  }, null, 2);
}

export function validarBackupJson(texto: string): ResultadoRestauro {
  let dados: unknown;
  try { dados = JSON.parse(texto); } catch { return { ok: false, erros: ['O ficheiro não é um JSON válido.'] }; }
  const pacote = dados as { formato?: string; versao?: number; contabilidade?: ContabilidadeEmpresa } | null;
  if (!pacote || pacote.formato !== 'estudo360-contabilidade-backup' || pacote.versao !== 1) {
    return { ok: false, erros: ['Este ficheiro não é uma cópia de segurança da contabilidade do Estudo360.'] };
  }
  const c = pacote.contabilidade;
  if (!c || c.versao !== VERSAO_CONTABILIDADE || !c.exercicio || !Array.isArray(c.contas) || !Array.isArray(c.diarios) || !Array.isArray(c.lancamentos)) {
    return { ok: false, erros: ['A cópia de segurança está incompleta ou foi criada por outra versão.'] };
  }
  const erros: string[] = [];
  erros.push(...validarPlano(c.contas, c.taxonomia));
  erros.push(...validarDiarios(c.diarios));
  if (!c.saldosAbertura || typeof c.saldosAbertura !== 'object' || Array.isArray(c.saldosAbertura)) {
    erros.push('A cópia não contém os saldos de abertura.');
  } else {
    erros.push(...validarAbertura({ ...c, saldosAbertura: c.saldosAbertura }));
  }
  if (!c.periodosFechados || typeof c.periodosFechados !== 'object' || Array.isArray(c.periodosFechados)) {
    erros.push('A cópia não contém os períodos fechados.');
  }
  if (!Array.isArray(c.auditoria)) erros.push('A cópia não contém a trilha de auditoria.');
  if (!c.configSaft || typeof c.configSaft !== 'object') erros.push('A cópia não contém a configuração SAF-T.');
  // Cada movimento é revalidado contra o plano, o exercício e os restantes
  // movimentos (inclui TransactionID único, equilíbrio, contas GM e datas).
  const vistos = new Set<string>();
  for (const l of c.lancamentos) {
    if (!l || typeof l.id !== 'string' || !l.id || vistos.has(l.id) || typeof l.transactionId !== 'string' || !Array.isArray(l.linhas)) {
      erros.push('A cópia contém movimentos inválidos ou duplicados.');
      break;
    }
    vistos.add(l.id);
    const errosL = validarLancamento(c, l as LancamentoContabil, undefined, { permitirPeriodoFechado: true });
    if (errosL.length) {
      erros.push(...errosL.map((e) => `Cópia: ${e}`));
      break;
    }
  }
  if (erros.length) return { ok: false, erros: [...new Set(erros)] };
  return { ok: true, contab: c };
}

export function restaurarBackup(
  contabAtual: ContabilidadeEmpresa,
  backup: ContabilidadeEmpresa,
  utilizador: string,
  agoraMs: number = Date.now(),
): ContabilidadeEmpresa {
  const restaurada: ContabilidadeEmpresa = {
    ...backup,
    empresaId: contabAtual.empresaId,
    periodosFechados: backup.periodosFechados ?? {},
    auditoria: backup.auditoria ?? [],
    saldosAbertura: backup.saldosAbertura ?? {},
    atualizadoEm: agoraMs,
  };
  const evento = {
    id: novoId('ev_'),
    em: agoraMs,
    utilizador: utilizador || 'utilizador',
    acao: 'restaurar_backup',
    detalhe: `Cópia de segurança restaurada (${backup.lancamentos.length} movimentos, exercício ${backup.exercicio?.ano ?? '?'}).`,
  };
  return { ...restaurada, auditoria: [...restaurada.auditoria, evento] };
}
