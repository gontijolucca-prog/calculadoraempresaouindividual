/**
 * Cópia de segurança da contabilidade em JSON (arquivo/restauro).
 * Módulo puro: não usa localStorage nem APIs do browser, para poder ser usado
 * tanto na aplicação como no servidor (API de contabilidade).
 */
import {
  dataValida,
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
  const eq = c.exercicio as Partial<ContabilidadeEmpresa['exercicio']>;
  if (!['S', 'M', 'N', 'O'].includes(String(c.taxonomia))) erros.push('A cópia tem um referencial de taxonomia inválido.');
  if (typeof eq.ano !== 'number' || !Number.isInteger(eq.ano) || eq.ano < 2000 || eq.ano > 2100) erros.push('A cópia tem um ano fiscal inválido.');
  if (!dataValida(String(eq.inicio ?? '')) || !dataValida(String(eq.fim ?? ''))) erros.push('A cópia tem datas de exercício inválidas.');
  else if (String(eq.inicio) > String(eq.fim)) erros.push('A cópia tem o exercício invertido.');
  for (const campo of ['companyId', 'nif', 'nome', 'enderecoDetalhe', 'localidade', 'codigoPostal'] as const) {
    if (typeof eq[campo] !== 'string') { erros.push(`A cópia não tem o campo do exercício "${campo}".`); break; }
  }
  const cs = c.configSaft as Partial<ContabilidadeEmpresa['configSaft']> | undefined;
  if (!cs || typeof cs !== 'object' || typeof cs.productCompanyTaxID !== 'string'
    || typeof cs.productID !== 'string' || typeof cs.productVersion !== 'string'
    || typeof cs.softwareCertificateNumber !== 'number' || !Number.isInteger(cs.softwareCertificateNumber)
    || cs.softwareCertificateNumber < 0) {
    erros.push('A cópia tem a configuração SAF-T inválida.');
  }
  erros.push(...validarPlano(c.contas, c.taxonomia));
  erros.push(...validarDiarios(c.diarios));
  if (!c.saldosAbertura || typeof c.saldosAbertura !== 'object' || Array.isArray(c.saldosAbertura)) {
    erros.push('A cópia não contém os saldos de abertura.');
  } else {
    for (const [id, s] of Object.entries(c.saldosAbertura)) {
      if (!s || typeof s !== 'object' || !Number.isInteger(s.debito) || s.debito < 0 || !Number.isInteger(s.credito) || s.credito < 0) {
        erros.push(`A cópia tem um saldo de abertura inválido na conta ${id}.`);
        break;
      }
    }
    erros.push(...validarAbertura({ ...c, saldosAbertura: c.saldosAbertura }));
  }
  if (!c.periodosFechados || typeof c.periodosFechados !== 'object' || Array.isArray(c.periodosFechados)) {
    erros.push('A cópia não contém os períodos fechados.');
  } else {
    for (const [chave, f] of Object.entries(c.periodosFechados)) {
      if (!/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(chave) || !f || typeof f !== 'object'
        || typeof f.fechadoEm !== 'number' || typeof f.fechadoPor !== 'string') {
        erros.push(`A cópia tem um fecho inválido (${chave}).`);
        break;
      }
    }
  }
  if (!Array.isArray(c.auditoria)) {
    erros.push('A cópia não contém a trilha de auditoria.');
  } else {
    for (const ev of c.auditoria) {
      if (!ev || typeof ev.id !== 'string' || typeof ev.em !== 'number'
        || typeof ev.utilizador !== 'string' || typeof ev.acao !== 'string' || typeof ev.detalhe !== 'string') {
        erros.push('A cópia contém eventos de auditoria inválidos.');
        break;
      }
    }
  }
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
