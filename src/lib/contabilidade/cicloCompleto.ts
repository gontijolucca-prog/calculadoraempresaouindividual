/**
 * Ciclo contabilístico completo de exemplo (requisito i) da Portaria 293/2017).
 *
 * Exercício 2026 de uma sociedade de serviços: abertura, venda de serviços com
 * IVA, compra de serviços com IVA dedutível, recebimentos e pagamentos,
 * processamento de salários (remunerações, Segurança Social e retenção de IRS),
 * depreciação, lançamento errado + reversão, apuramento de IVA, imposto
 * estimado e encerramento de contas; todos os meses fechados e tentativa de
 * novo lançamento recusada. Depois transporta os saldos de fecho para 2027
 * (novo exercício) e gera os dois ficheiros SAF-T (PT) 1.04_01.
 *
 * Usado pelos testes e pelo script de validação contra o XSD oficial da AT.
 */
import {
  atualizarConfiguracao,
  calcularBalancete,
  criarContabilidadeInicial,
  definirSaldosAbertura,
  fecharPeriodo,
  publicarLancamento,
  reverterLancamento,
} from './motor';
import { gerarSaftXml } from './saft';
import type { ConfigSaft, ContabilidadeEmpresa, DadosExercicio, DadosNovoLancamento, EntradaLinha } from './tipos';

export const CICLO_NOME = 'Sociedade Ciclo Completo, Lda';
export const CICLO_NIF = '509123456';

export const CICLO_CONFIG_SAFT: ConfigSaft = {
  productCompanyTaxID: CICLO_NIF,
  productID: 'Estudo 360/Entidade Produtora (teste)',
  productVersion: '1.0.0',
  softwareCertificateNumber: 0,
};

const EXERCICIO_2026: DadosExercicio = {
  ano: 2026,
  inicio: '2026-01-01',
  fim: '2026-12-31',
  companyId: CICLO_NIF,
  nif: CICLO_NIF,
  nome: CICLO_NOME,
  enderecoDetalhe: 'Rua do Ciclo, 10, 2.º',
  localidade: 'Lisboa',
  codigoPostal: '1200-000',
  regiao: 'Lisboa',
};

const EXERCICIO_2027: DadosExercicio = {
  ...EXERCICIO_2026,
  ano: 2027,
  inicio: '2027-01-01',
  fim: '2027-12-31',
};

export interface CicloCompleto {
  contab2026: ContabilidadeEmpresa;
  contab2027: ContabilidadeEmpresa;
  xml2026: string;
  xml2027: string;
  /** Erros esperados ao tentar publicar num período já fechado. */
  errosPeriodoFechado: string[];
}

let relogio = 1_800_000_000_000;
const agora = () => (relogio += 1000);

function novo(ano: number, exercicio: DadosExercicio): ContabilidadeEmpresa {
  const base = criarContabilidadeInicial('emp_ciclo_svat', { ano, nome: exercicio.nome, nif: exercicio.nif });
  return atualizarConfiguracao(base, exercicio, 'S', CICLO_CONFIG_SAFT, 'svat.teste', agora());
}

function publicar(c: ContabilidadeEmpresa, dados: DadosNovoLancamento): ContabilidadeEmpresa {
  const r = publicarLancamento(c, dados, { utilizador: 'svat.teste', agora: agora() });
  if (!r.ok || !r.contab) {
    throw new Error(`Ciclo: falha em ${dados.docArquivo} (${dados.descricao}): ${(r.erros || []).join(' | ')}`);
  }
  return r.contab;
}

const linha = (contaId: string, debito: number, credito: number, descricao: string): EntradaLinha => ({
  contaId, debito, credito, descricao,
});

function saldosDeFecho(c: ContabilidadeEmpresa): ContabilidadeEmpresa['saldosAbertura'] {
  const bal = calcularBalancete(c);
  const saldos: ContabilidadeEmpresa['saldosAbertura'] = {};
  for (const l of bal.linhas) {
    if (l.categoria !== 'GM') continue;
    if (l.fechoDebito > 0) saldos[l.contaId] = { debito: l.fechoDebito, credito: 0 };
    else if (l.fechoCredito > 0) saldos[l.contaId] = { debito: 0, credito: l.fechoCredito };
  }
  return saldos;
}

/** Constrói 2026 completo, fecha os períodos e transporta saldos para 2027. */
export function construirCicloCompleto(): CicloCompleto {
  // ── 2026 ──────────────────────────────────────────────────────────────────
  let c = novo(2026, EXERCICIO_2026);

  const abertura = definirSaldosAbertura(c, {
    '121': { debito: 4_700_000, credito: 0 },   // €47.000 em depósitos à ordem
    '433': { debito: 300_000, credito: 0 },     // €3.000 equipamento básico
    '511': { debito: 0, credito: 5_000_000 },   // €50.000 capital subscrito
  }, 'svat.teste', agora());
  if (!abertura.ok || !abertura.contab) throw new Error(`Ciclo: abertura inválida: ${(abertura.erros || []).join(' | ')}`);
  c = abertura.contab;

  // 1) Venda de serviços: €5.000 + IVA 23% (€1.150).
  c = publicar(c, {
    diarioId: 'V', dataDocumento: '2026-01-15', docArquivo: 'FT2026/1',
    descricao: 'Prestação de serviços — fatura 1/2026',
    linhas: [
      linha('2111', 615_000, 0, 'Cliente — fatura 1/2026'),
      linha('721', 0, 500_000, 'Prestações de serviços — serviço A'),
      linha('2433', 0, 115_000, 'IVA liquidado 23%'),
    ],
  });

  // 2) Compra de serviços: €1.000 + IVA 23% (€230).
  c = publicar(c, {
    diarioId: 'G', dataDocumento: '2026-01-20', docArquivo: 'F2026/1',
    descricao: 'Serviços de contabilidade — fatura fornecedor 1/2026',
    linhas: [
      linha('6224', 100_000, 0, 'Honorários'),
      linha('2431', 23_000, 0, 'IVA suportado 23%'),
      linha('2211', 0, 123_000, 'Fornecedor — fatura 1/2026'),
    ],
  });

  // 3) Recebimento do cliente e pagamento ao fornecedor.
  c = publicar(c, {
    diarioId: 'B', dataDocumento: '2026-02-05', docArquivo: 'RC2026/1',
    descricao: 'Recebimento da fatura 1/2026',
    linhas: [
      linha('121', 615_000, 0, 'Depósitos à ordem'),
      linha('2111', 0, 615_000, 'Cliente — liquidação'),
    ],
  });
  c = publicar(c, {
    diarioId: 'B', dataDocumento: '2026-02-10', docArquivo: 'PG2026/1',
    descricao: 'Pagamento ao fornecedor — fatura 1/2026',
    linhas: [
      linha('2211', 123_000, 0, 'Fornecedor — liquidação'),
      linha('121', 0, 123_000, 'Depósitos à ordem'),
    ],
  });

  // 4) Salários de março/2026: bruto €2.000, SS patronal 23,75%, SS trabalhador
  //    11% e retenção IRS 15%.
  c = publicar(c, {
    diarioId: 'S', dataDocumento: '2026-03-25', docArquivo: 'SAL2026/03',
    descricao: 'Processamento de salários — março 2026',
    linhas: [
      linha('632', 200_000, 0, 'Remunerações do pessoal'),
      linha('635', 47_500, 0, 'Encargos sobre remunerações — SS patronal 23,75%'),
      linha('2312', 52_000, 0, 'Retenções — SS 11% (€220) e IRS 15% (€300)'),
      linha('2312', 0, 200_000, 'Remunerações a pagar ao pessoal'),
      linha('245', 0, 69_500, 'Contribuições para a Segurança Social a pagar'),
      linha('242', 0, 30_000, 'Retenção de IRS a pagar'),
    ],
  });
  c = publicar(c, {
    diarioId: 'B', dataDocumento: '2026-03-31', docArquivo: 'PSAL2026/03',
    descricao: 'Pagamento de salários líquidos — março 2026',
    linhas: [
      linha('2312', 148_000, 0, 'Remunerações a pagar — liquidação'),
      linha('121', 0, 148_000, 'Depósitos à ordem'),
    ],
  });
  c = publicar(c, {
    diarioId: 'B', dataDocumento: '2026-04-10', docArquivo: 'PSS2026/03',
    descricao: 'Pagamento à Segurança Social — março 2026',
    linhas: [
      linha('245', 69_500, 0, 'Contribuições para a SS — liquidação'),
      linha('121', 0, 69_500, 'Depósitos à ordem'),
    ],
  });
  c = publicar(c, {
    diarioId: 'B', dataDocumento: '2026-04-15', docArquivo: 'PIRS2026/03',
    descricao: 'Pagamento da retenção de IRS — março 2026',
    linhas: [
      linha('242', 30_000, 0, 'Retenção de IRS — liquidação'),
      linha('121', 0, 30_000, 'Depósitos à ordem'),
    ],
  });

  // 5) Depreciação anual do equipamento básico: €1.000.
  c = publicar(c, {
    diarioId: 'G', dataDocumento: '2026-12-31', docArquivo: 'DEP2026/12',
    descricao: 'Depreciação do exercício — equipamento básico',
    linhas: [
      linha('642', 100_000, 0, 'Depreciação — ativos fixos tangíveis'),
      linha('438', 0, 100_000, 'Depreciações acumuladas — equipamento básico'),
    ],
  });

  // 6) Lançamento errado + reversão (o original mantém-se; a reversão anula).
  c = publicar(c, {
    diarioId: 'G', dataDocumento: '2026-05-10', docArquivo: 'F2026/ERRO',
    descricao: 'Serviços diversos — lançamento duplicado por engano',
    linhas: [
      linha('6224', 50_000, 0, 'Honorários — lançamento errado'),
      linha('2211', 0, 50_000, 'Fornecedor — lançamento errado'),
    ],
  });
  const errado = c.lancamentos[c.lancamentos.length - 1];
  const rev = reverterLancamento(c, errado.id, { utilizador: 'svat.teste', agora: agora() });
  if (!rev.ok || !rev.contab) throw new Error(`Ciclo: falha na reversão: ${(rev.erros || []).join(' | ')}`);
  c = rev.contab;

  // 7) Apuramento de IVA de dezembro/2026 (período 13, tipo A) e pagamento
  //    em janeiro de 2027 (fica como passivo no fecho de 2026).
  c = publicar(c, {
    diarioId: 'G', dataDocumento: '2026-12-31', periodo: 13, tipo: 'A', docArquivo: 'IVA2026/12',
    descricao: 'Apuramento de IVA — dezembro 2026',
    linhas: [
      linha('2433', 115_000, 0, 'IVA liquidado — saldo devedor apurado'),
      linha('2431', 0, 23_000, 'IVA suportado — saldo credor apurado'),
      linha('2436', 0, 92_000, 'IVA a pagar'),
    ],
  });

  // 8) Encerramento de contas de 2026 (período 13, tipo A).
  //    Rendimentos €5.000; gastos €4.475 (FSE €1.000 + pessoal €2.475 + depreciação €1.000).
  const resultadoAntesImposto = 500_000 - 447_500; // 52_500 cêntimos = €525
  const impostoEstimado = Math.round((resultadoAntesImposto * 15) / 100); // PME: 15% => €78,75
  const resultadoLiquido = resultadoAntesImposto - impostoEstimado; // €446,25

  c = publicar(c, {
    diarioId: 'G', dataDocumento: '2026-12-31', periodo: 13, tipo: 'A', docArquivo: 'ENC-REC26',
    descricao: 'Encerramento — contas de rendimentos',
    linhas: [
      linha('721', 500_000, 0, 'Encerramento de prestações de serviços'),
      linha('811', 0, 500_000, 'Resultado antes de impostos'),
    ],
  });
  c = publicar(c, {
    diarioId: 'G', dataDocumento: '2026-12-31', periodo: 13, tipo: 'A', docArquivo: 'ENC-GAS26',
    descricao: 'Encerramento — contas de gastos',
    linhas: [
      linha('811', 447_500, 0, 'Resultado antes de impostos'),
      linha('6224', 0, 100_000, 'Encerramento de fornecimentos e serviços externos'),
      linha('632', 0, 200_000, 'Encerramento de gastos com pessoal'),
      linha('635', 0, 47_500, 'Encerramento de encargos sobre remunerações'),
      linha('642', 0, 100_000, 'Encerramento de depreciações'),
    ],
  });
  c = publicar(c, {
    diarioId: 'G', dataDocumento: '2026-12-31', periodo: 13, tipo: 'A', docArquivo: 'IRC-EST26',
    descricao: 'Estimativa de imposto sobre o rendimento (IRC) — 2026',
    linhas: [
      linha('8121', impostoEstimado, 0, 'Imposto estimado para o período'),
      linha('241', 0, impostoEstimado, 'Imposto sobre o rendimento a pagar'),
    ],
  });
  c = publicar(c, {
    diarioId: 'G', dataDocumento: '2026-12-31', periodo: 13, tipo: 'A', docArquivo: 'ENC-81126',
    descricao: 'Encerramento — resultado antes de impostos para resultado líquido',
    linhas: [
      linha('811', resultadoAntesImposto, 0, 'Resultado antes de impostos — saldo'),
      linha('818', 0, resultadoAntesImposto, 'Resultado líquido do período'),
    ],
  });
  c = publicar(c, {
    diarioId: 'G', dataDocumento: '2026-12-31', periodo: 13, tipo: 'A', docArquivo: 'ENC-81226',
    descricao: 'Encerramento — imposto sobre o rendimento para resultado líquido',
    linhas: [
      linha('818', impostoEstimado, 0, 'Resultado líquido do período'),
      linha('8121', 0, impostoEstimado, 'Encerramento do imposto estimado'),
    ],
  });
  c = publicar(c, {
    diarioId: 'G', dataDocumento: '2026-12-31', periodo: 13, tipo: 'A', docArquivo: 'ENC-81826',
    descricao: 'Encerramento — transferência do resultado líquido para resultados transitados',
    linhas: [
      linha('818', resultadoLiquido, 0, 'Resultado líquido do período — saldo'),
      linha('561', 0, resultadoLiquido, 'Resultados transitados'),
    ],
  });

  // 9) Fechar todos os períodos mensais de 2026 e confirmar que um novo
  //    lançamento num período fechado é recusado.
  for (let mes = 1; mes <= 12; mes++) {
    const f = fecharPeriodo(c, 2026, mes, 'svat.teste', agora());
    if (!f.ok || !f.contab) throw new Error(`Ciclo: falha ao fechar ${mes}/2026: ${(f.erros || []).join(' | ')}`);
    c = f.contab;
  }
  const tentativa = publicarLancamento(c, {
    diarioId: 'G', dataDocumento: '2026-06-15', docArquivo: 'POS-FECHO',
    descricao: 'Tentativa de lançamento após fecho de junho',
    linhas: [
      linha('6224', 1000, 0, 'Gasto de teste'),
      linha('2211', 0, 1000, 'Fornecedor de teste'),
    ],
  }, { utilizador: 'svat.teste', agora: agora() });
  const errosPeriodoFechado = tentativa.ok ? [] : (tentativa.erros || []);
  if (tentativa.ok) throw new Error('Ciclo: período fechado aceitou um lançamento novo');

  // ── 2027 (transporte dos saldos de fecho) ─────────────────────────────────
  let c27 = novo(2027, EXERCICIO_2027);
  const abertura27 = definirSaldosAbertura(c27, saldosDeFecho(c), 'svat.teste', agora());
  if (!abertura27.ok || !abertura27.contab) throw new Error(`Ciclo: abertura de 2027 inválida: ${(abertura27.erros || []).join(' | ')}`);
  c27 = abertura27.contab;

  // Pagamento do IVA de dezembro/2026 em janeiro/2027.
  c27 = publicar(c27, {
    diarioId: 'B', dataDocumento: '2027-01-20', docArquivo: 'PIVA2026/12',
    descricao: 'Pagamento do IVA de dezembro de 2026',
    linhas: [
      linha('2436', 92_000, 0, 'IVA a pagar — liquidação'),
      linha('121', 0, 92_000, 'Depósitos à ordem'),
    ],
  });
  // Venda de serviços de 2027: €2.000 + IVA 23% (€460).
  c27 = publicar(c27, {
    diarioId: 'V', dataDocumento: '2027-02-15', docArquivo: 'FT2027/1',
    descricao: 'Prestação de serviços — fatura 1/2027',
    linhas: [
      linha('2111', 246_000, 0, 'Cliente — fatura 1/2027'),
      linha('721', 0, 200_000, 'Prestações de serviços — serviço A'),
      linha('2433', 0, 46_000, 'IVA liquidado 23%'),
    ],
  });
  // Compra de serviços de 2027: €500 + IVA 23% (€115).
  c27 = publicar(c27, {
    diarioId: 'G', dataDocumento: '2027-03-01', docArquivo: 'F2027/1',
    descricao: 'Serviços de contabilidade — fatura fornecedor 1/2027',
    linhas: [
      linha('6224', 50_000, 0, 'Honorários'),
      linha('2431', 11_500, 0, 'IVA suportado 23%'),
      linha('2211', 0, 61_500, 'Fornecedor — fatura 1/2027'),
    ],
  });
  // Apuramento de IVA de 2027 (período 13, tipo A).
  c27 = publicar(c27, {
    diarioId: 'G', dataDocumento: '2027-12-31', periodo: 13, tipo: 'A', docArquivo: 'IVA2027/12',
    descricao: 'Apuramento de IVA — dezembro 2027',
    linhas: [
      linha('2433', 46_000, 0, 'IVA liquidado — saldo devedor apurado'),
      linha('2431', 0, 11_500, 'IVA suportado — saldo credor apurado'),
      linha('2436', 0, 34_500, 'IVA a pagar'),
    ],
  });

  const r26 = gerarSaftXml(c, { dataCriacao: '2027-01-31' });
  if (!r26.ok || !r26.xml) throw new Error(`Ciclo: SAF-T 2026 inválido: ${(r26.erros || []).join(' | ')}`);
  const r27 = gerarSaftXml(c27, { dataCriacao: '2028-01-31' });
  if (!r27.ok || !r27.xml) throw new Error(`Ciclo: SAF-T 2027 inválido: ${(r27.erros || []).join(' | ')}`);

  return {
    contab2026: c,
    contab2027: c27,
    xml2026: r26.xml,
    xml2027: r27.xml,
    errosPeriodoFechado,
  };
}
