import type { ClientProfile } from '../ClientProfile';

/**
 * Perfil por omissão — EXTRAÍDO de ClientProfile.tsx de propósito:
 * o App e a normalização importam isto em todo o arranque; se vivesse
 * no ClientProfile, o componente inteiro (1.700 linhas) entrava no
 * bundle inicial e não podia ser carregado preguiçosamente (lazy).
 */
export const defaultProfile: ClientProfile = {
  nomeCliente: '',
  nif: '',
  email: '',
  telefone: '',
  morada: '',
  codigoPostal: '',
  localidade: '',
  regimeIva: 'normal_trimestral',
  regimeContabilidade: 'simplificado',
  cae: '',
  inicioAtividade: 0,
  atividadePrincipal: 'servicos',
  isSazonal: false,
  idade: 0,
  estadoCivil: 'solteiro',
  cônjugeRendimentos: false,
  nrDependentes: 0,
  beneficioJovem: false,
  tipoEntidade: 'eni',
  eniPerfil: 'liberal',
  faturaçaoAnualPrevista: 0,
  nrFuncionarios: 0,
  veiculos: [],
  tipoVale: 'refeicao',
  valorTicket: 0,
  limiteDeducao: 0,
  setorTicket: 'normal',
  rendimentoMensalEni: 0,
  regimeSs: 'general',
  tipoRendimentoSs: 'servicos',
  custos: { mercadorias: 0, rendas: 0, combustiveis: 0, viaturas: 0, equipamentos: 0, servicosExternos: 0, outros: 0 },
  investimento: { equipamentos: 0, viaturas: 0, obras: 0, stock: 0, outro: 0 },
  viaturasDiag: { tem: '', tipo: { comercial: false, passageiros: false, eletrico: false, hibrido: false }, valor: 0 },
  societaria: {
    capitalSocial: 0, numeroSocios: 1, socios: [{ nome: '', percentagem: 100 }], gerencia: '', gerenteNome: '', gerentes: [],
    actaData: '', actaHora: '', actaNumero: '', actaPresidente: '',
    actaDispensaConvocatoria: '', actaDataConvocatoria: '',
    actaVotacao: '', actaAplicacao: '', actaAplicacaoDetalhe: '', actaPresencas: '',
  },
  contabilidade: {
    ativoFixoTangivel: 0, ativoIntangivel: 0, investimentosFinanceiros: 0, inventarios: 0,
    clientes: 0, estadoOutrosAtivo: 0, outrosAtivosCorrentes: 0, caixaDepositos: 0,
    capitalRealizado: 0, reservasResultadosTransitados: 0, resultadoLiquido: 0, outrasVariacoesCapital: 0,
    financiamentosObtidos: 0, fornecedores: 0, estadoOutrosPassivo: 0, outrosPassivos: 0, provisoes: 0,
    impostoRendimento: 0, caixaInicio: 0, saftImportado: false,
  },
  distribuicao: { salario: false, dividendos: false, reinvestir: false, misto: false },
  fiscalAtual: { dividasFiscais: '', dividasSS: '', execucoesFiscais: '' },
  objetivos: { menosImpostos: false, crescer: false, imobiliario: false, variasEmpresas: false, planeamentoFamiliar: false },
  intencoes: { imoveis: false, viaturasEmpresa: false, ativosFinanceiros: false, grupoEmpresas: false, internacionalizar: false },
  documentos: { irs: false, balancete: false, ies: false, modelo22: false, dec_iva: false, contratos: false, extratos: false },
  analiseInterna: { eniVsLda: '', simplifVsOrganizada: '', art53VsNormal: '', salarioVsDividendos: '', planeamento: '', observacoes: '', recomendacoes: '' },
};
