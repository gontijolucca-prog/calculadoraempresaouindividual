/**
 * Plano de contas inicial (SNC base) e diários.
 *
 * Inclui as contas de 1.º grau (GR), contas integradoras (GA) e contas de
 * movimento (GM) mais usadas no dia a dia. Cada conta de movimento tem o
 * TaxonomyCode oficial da Taxonomia S (Anexo II da Portaria n.º 302/2016).
 * O utilizador pode acrescentar contas de movimento com o código de taxonomia
 * que consta nessa tabela oficial.
 */
import type { ContaContabil, DiarioContabil } from './tipos';

type SementeConta = [id: string, descricao: string, categoria: 'GR' | 'GA' | 'GM', agrupadora?: string, taxonomia?: string];

const SEMENTES: SementeConta[] = [
  // Meios financeiros líquidos
  ['11', 'Caixa', 'GR'],
  ['111', 'Caixa', 'GM', '11', '1'],
  ['12', 'Depósitos à ordem', 'GR'],
  ['121', 'Depósitos à ordem', 'GM', '12', '2'],
  ['13', 'Outros depósitos bancários', 'GR'],
  ['131', 'Outros depósitos bancários', 'GM', '13', '3'],
  // Clientes
  ['21', 'Clientes', 'GR'],
  ['211', 'Clientes — conta corrente', 'GA', '21'],
  ['2111', 'Clientes gerais', 'GM', '211', '10'],
  ['218', 'Adiantamentos de clientes', 'GM', '21', '23'],
  // Fornecedores
  ['22', 'Fornecedores', 'GR'],
  ['221', 'Fornecedores — conta corrente', 'GA', '22'],
  ['2211', 'Fornecedores gerais', 'GM', '221', '37'],
  ['228', 'Adiantamentos a fornecedores', 'GM', '22', '51'],
  // Estado e outros entes públicos
  ['23', 'Pessoal', 'GR'],
  ['231', 'Remunerações a pagar', 'GA', '23'],
  ['2311', 'Remunerações a pagar — aos órgãos sociais', 'GM', '231', '53'],
  ['2312', 'Remunerações a pagar — ao pessoal', 'GM', '231', '54'],
  ['24', 'Estado e outros entes públicos', 'GR'],
  ['241', 'Imposto sobre o rendimento', 'GM', '24', '71'],
  ['242', 'Retenção de impostos sobre rendimentos', 'GM', '24', '72'],
  ['243', 'IVA', 'GA', '24'],
  ['2431', 'IVA suportado', 'GM', '243', '73'],
  ['2432', 'IVA dedutível', 'GM', '243', '74'],
  ['2433', 'IVA liquidado', 'GM', '243', '75'],
  ['2436', 'IVA a pagar', 'GM', '243', '78'],
  ['2437', 'IVA a recuperar', 'GM', '243', '79'],
  ['244', 'Outros impostos', 'GM', '24', '82'],
  ['245', 'Contribuições para a Segurança Social', 'GM', '24', '83'],
  // Existências e compras
  ['31', 'Compras', 'GR'],
  ['311', 'Compras — mercadorias', 'GM', '31', '156'],
  ['312', 'Compras — matérias-primas e subsidiárias', 'GM', '31', '157'],
  ['32', 'Mercadorias', 'GR'],
  ['325', 'Mercadorias em trânsito', 'GM', '32', '166'],
  ['33', 'Matérias-primas, subsidiárias e de consumo', 'GR'],
  ['331', 'Matérias-primas', 'GM', '33', '171'],
  ['34', 'Produtos acabados e intermédios', 'GR'],
  ['346', 'Produtos em poder de terceiros', 'GM', '34', '184'],
  // Ativos fixos e intangíveis
  ['43', 'Ativos fixos tangíveis', 'GR'],
  ['432', 'Edifícios e outras construções', 'GM', '43', '269'],
  ['433', 'Equipamento básico', 'GM', '43', '270'],
  ['434', 'Equipamento de transporte', 'GM', '43', '271'],
  ['435', 'Equipamento administrativo', 'GM', '43', '272'],
  ['438', 'Depreciações acumuladas — ativos fixos tangíveis', 'GM', '43', '275'],
  ['44', 'Ativos intangíveis', 'GR'],
  ['443', 'Programas de computador', 'GM', '44', '291'],
  ['448', 'Amortizações acumuladas — ativos intangíveis', 'GM', '44', '294'],
  ['45', 'Investimentos em curso', 'GR'],
  ['453', 'Ativos fixos tangíveis em curso', 'GM', '45', '306'],
  // Capital próprio
  ['51', 'Capital', 'GR'],
  ['511', 'Capital subscrito', 'GM', '51', '331'],
  ['55', 'Reservas', 'GR'],
  ['551', 'Reservas legais', 'GM', '55', '336'],
  ['552', 'Outras reservas', 'GM', '55', '337'],
  ['56', 'Resultados transitados', 'GR'],
  ['561', 'Resultados transitados', 'GM', '56', '338'],
  // Gastos
  ['61', 'Custo das mercadorias vendidas e das matérias consumidas', 'GR'],
  ['611', 'CMVMC — mercadorias', 'GM', '61', '353'],
  ['612', 'CMVMC — matérias-primas', 'GM', '61', '354'],
  ['62', 'Fornecimentos e serviços externos', 'GR'],
  ['621', 'Subcontratos', 'GM', '62', '356'],
  ['622', 'Serviços especializados', 'GA', '62'],
  ['6221', 'Trabalhos especializados', 'GM', '622', '357'],
  ['6224', 'Honorários', 'GM', '622', '360'],
  ['624', 'Energia e fluidos', 'GA', '62'],
  ['6241', 'Eletricidade', 'GM', '624', '369'],
  ['626', 'Serviços diversos', 'GA', '62'],
  ['6261', 'Rendas e alugueres', 'GM', '626', '377'],
  ['6262', 'Comunicação', 'GM', '626', '378'],
  ['63', 'Gastos com o pessoal', 'GR'],
  ['631', 'Remunerações dos órgãos sociais', 'GM', '63', '385'],
  ['632', 'Remunerações do pessoal', 'GM', '63', '386'],
  ['635', 'Encargos sobre remunerações', 'GM', '63', '390'],
  ['64', 'Gastos de depreciação e de amortização', 'GR'],
  ['641', 'Depreciação — propriedades de investimento', 'GM', '64', '394'],
  ['642', 'Depreciação — ativos fixos tangíveis', 'GM', '64', '397'],
  ['65', 'Perdas por imparidade', 'GR'],
  ['652', 'Perdas por imparidade — mercadorias', 'GM', '65', '415'],
  ['67', 'Provisões do período', 'GR'],
  ['671', 'Provisões do período — impostos', 'GM', '67', '463'],
  ['68', 'Outros gastos', 'GR'],
  ['682', 'Descontos de pronto pagamento concedidos', 'GM', '68', '474'],
  // Rendimentos
  ['71', 'Vendas', 'GR'],
  ['711', 'Vendas — mercadorias', 'GM', '71', '506'],
  ['712', 'Vendas — produtos acabados e intermédios', 'GM', '71', '507'],
  ['72', 'Prestações de serviços', 'GR'],
  ['721', 'Prestações de serviços — serviço A', 'GM', '72', '513'],
  ['725', 'Prestações de serviços — serviços secundários', 'GM', '72', '516'],
  ['75', 'Subsídios à exploração', 'GR'],
  ['751', 'Subsídios das entidades públicas', 'GM', '75', '527'],
  ['78', 'Outros rendimentos', 'GR'],
  ['782', 'Descontos de pronto pagamento obtidos', 'GM', '78', '609'],
  ['783', 'Recuperação de dívidas a receber', 'GM', '78', '610'],
  ['79', 'Juros, dividendos e outros rendimentos similares', 'GR'],
  ['793', 'Diferenças de câmbio favoráveis', 'GM', '79', '641'],
  ['798', 'Outros rendimentos similares', 'GM', '79', '642'],
  // Apuramento de resultados e imposto sobre o rendimento (SNC / Taxonomia S)
  ['81', 'Resultado líquido do período', 'GR'],
  ['811', 'Resultado antes de impostos', 'GM', '81', '643'],
  ['812', 'Imposto sobre o rendimento do período', 'GA', '81'],
  ['8121', 'Imposto estimado para o período', 'GM', '812', '644'],
  ['818', 'Resultado líquido', 'GM', '81', '646'],
];

export const CONTAS_BASE: ContaContabil[] = SEMENTES.map(([id, descricao, categoria, agrupadora, taxonomia]) => ({
  id,
  descricao,
  categoria,
  ...(agrupadora ? { agrupadora } : {}),
  ...(taxonomia ? { taxonomia } : {}),
}));

export const DIARIOS_BASE: DiarioContabil[] = [
  { id: 'G', descricao: 'Operações diversas' },
  { id: 'B', descricao: 'Bancos' },
  { id: 'C', descricao: 'Compras' },
  { id: 'V', descricao: 'Vendas' },
  { id: 'S', descricao: 'Salários' },
];
