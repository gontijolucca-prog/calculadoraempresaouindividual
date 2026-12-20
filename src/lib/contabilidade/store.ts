/**
 * Persistência da contabilidade por empresa (cache local) + cópias de
 * segurança em JSON (arquivo/restauro) e registo de auditoria das operações.
 */
import { loadFromStorage, saveToStorage } from '../storage';
import { getEmpresa } from '../empresas';
import {
  criarContabilidadeInicial,
  novoId,
  validarAbertura,
  validarDiarios,
  validarPlano,
} from './motor';
import type { ConfigSaft, ContabilidadeEmpresa, DadosExercicio, TaxonomiaSaft } from './tipos';
import { VERSAO_CONTABILIDADE } from './tipos';

function chave(empresaId: string): string {
  return `contab:${empresaId}`;
}

export function carregarContabilidade(empresaId: string): ContabilidadeEmpresa {
  const existente = loadFromStorage<ContabilidadeEmpresa | null>(chave(empresaId), null);
  if (existente && existente.versao === VERSAO_CONTABILIDADE && Array.isArray(existente.contas) && Array.isArray(existente.lancamentos)) {
    return {
      ...existente,
      periodosFechados: existente.periodosFechados ?? {},
      auditoria: existente.auditoria ?? [],
      saldosAbertura: existente.saldosAbertura ?? {},
    };
  }
  const emp = getEmpresa(empresaId);
  return criarContabilidadeInicial(empresaId, { nome: emp?.nome, nif: emp?.nif });
}

export function guardarContabilidade(contab: ContabilidadeEmpresa): boolean {
  return saveToStorage(chave(contab.empresaId), contab);
}

export function removerContabilidadeLocal(empresaId: string): void {
  try {
    // Chave com o envelope usado pelo módulo storage; remove só a cópia local.
    window.localStorage.removeItem(`estudo360:v1:${chave(empresaId)}`);
  } catch { /* sem storage */ }
}

export function atualizarConfiguracao(
  contab: ContabilidadeEmpresa,
  exercicio: DadosExercicio,
  taxonomia: TaxonomiaSaft,
  configSaft: ConfigSaft,
  utilizador: string,
  agoraMs: number = Date.now(),
): ContabilidadeEmpresa {
  const evento = {
    id: novoId('ev_'),
    em: agoraMs,
    utilizador: utilizador || 'utilizador',
    acao: 'alterar_configuracao',
    detalhe: 'Atualizados os dados do exercício, do cabeçalho SAF-T ou do referencial de taxonomia.',
  };
  return {
    ...contab,
    exercicio: { ...exercicio },
    taxonomia,
    configSaft: { ...configSaft },
    auditoria: [...contab.auditoria, evento],
    atualizadoEm: agoraMs,
  };
}

export function registarExportacaoSaft(
  contab: ContabilidadeEmpresa,
  utilizador: string,
  detalhe: string,
  agoraMs: number = Date.now(),
): ContabilidadeEmpresa {
  const evento = {
    id: novoId('ev_'),
    em: agoraMs,
    utilizador: utilizador || 'utilizador',
    acao: 'exportar_saft',
    detalhe: detalhe.slice(0, 400),
  };
  return { ...contab, auditoria: [...contab.auditoria, evento], atualizadoEm: agoraMs };
}

export function exportarBackupJson(contab: ContabilidadeEmpresa): string {
  return JSON.stringify({
    formato: 'estudo360-contabilidade-backup',
    versao: 1,
    exportadoEm: new Date().toISOString(),
    contabilidade: contab,
  }, null, 2);
}

export interface ResultadoRestauro {
  ok: boolean;
  contab?: ContabilidadeEmpresa;
  erros?: string[];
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
  erros.push(...validarAbertura(c));
  for (const l of c.lancamentos) {
    if (!l || typeof l.id !== 'string' || typeof l.transactionId !== 'string' || !Array.isArray(l.linhas)) {
      erros.push('A cópia contém movimentos inválidos.');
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
