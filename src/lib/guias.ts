/**
 * Guias interativos do Estudo 360 — conteúdo por ferramenta.
 *
 * Cada guia é opcional: abre-se pela pill "Aprender esta página" e percorre-se
 * com Anterior / Seguinte até Concluir (ou Esc para fechar).
 *
 * Conteúdo validado contra os textos reais da app (agosto 2026, OE 2026).
 */

export type ViewKey =
  | 'empresas' | 'profile' | 'tax' | 'vehicle' | 'ticket' | 'selfss'
  | 'diagnostico' | 'imoveis' | 'imt' | 'salario' | 'irs' | 'previsa'
  | 'legal' | 'office-settings' | 'historico' | 'exportar' | 'hub'
  | 'gabinete' | 'gab-visao-geral' | 'gab-equipa' | 'gab-agenda' | 'gab-tarefas' | 'gab-obrigacoes' | 'gab-cofre'
  | 'aquisicao' | 'custos' | 'proposta'
  | 'gab-dashboard' | 'gab-mapa-controlo' | 'gab-mapa-rh' | 'gab-mapa-geral' | 'gab-lixeira';

export interface GuiaPasso {
  titulo: string;
  corpo: string;
  /** Alvo do destaque: seletor CSS ou texto visível (contém). */
  alvo: { sel?: string; texto?: string };
}

export interface Guia {
  titulo: string;
  intro: string;
  /** Próxima ação sugerida no fim do tour (ativação — nunca acabar em beco). */
  acao: string;
  passos: GuiaPasso[];
}

// ── Flags (localStorage) ────────────────────────────────────────────────
const P = 'estudo360:guias:';

export function guiaDesativado(v: ViewKey): boolean {
  try { return localStorage.getItem(P + 'off:' + v) === '1'; } catch { return false; }
}
export function marcarGuiaDesativado(v: ViewKey): void {
  try { localStorage.setItem(P + 'off:' + v, '1'); } catch { /* noop */ }
}
export function reativarGuias(): void {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(P)) localStorage.removeItem(k);
    }
    // também limpa os avisos de sessão (perguntar de novo já)
    try { sessionStorage.clear(); } catch { /* noop */ }
  } catch { /* noop */ }
}

// ── Conteúdo ────────────────────────────────────────────────────────────

export const GUIAS: Record<ViewKey, Guia> = {
  empresas: {
    titulo: 'Lista de Empresas',
    intro: 'A carteira de clientes do escritório. Cada empresa guarda o seu perfil fiscal, os simuladores, o SAF-T e o histórico de simulações.',
    acao: 'Crie o primeiro cliente à mão ou importe um SAF-T — leva menos de 1 minuto.',
    passos: [
      { titulo: 'A carteira de clientes', corpo: 'Aqui estão todas as empresas do escritório. Cada uma tem o seu perfil e os seus dados — não há mistura entre clientes.', alvo: { texto: 'CRM · Carteira' } },
      { titulo: 'Criar cliente à mão', corpo: 'Regista um cliente novo sem ficheiros: preenche o perfil (nome, NIF, atividade) e os simuladores ficam prontos a trabalhar.', alvo: { texto: 'Novo cliente' } },
      { titulo: 'Importar do SAF-T', corpo: 'Importa a contabilidade real do cliente a partir do ficheiro SAF-T. O perfil e campos como NIF, morada e atividade são preenchidos automaticamente.', alvo: { texto: 'Importar SAF-T' } },
      { titulo: 'Abrir um cliente', corpo: 'Ao selecionar o cartão, carregas o perfil, o PreviSa e o estado de todos os simuladores daquele cliente — como ficaram na última sessão. O cartão fica destacado; os simuladores e o gabinete passam a trabalhar com ele.', alvo: { texto: 'Ficha do cliente' } },
      { titulo: 'Histórico de simulações', corpo: 'Cada simulação guardada fica no histórico do cliente e pode ser restaurada — útil para comparar cenários (ex: antes/depois de alterações).', alvo: { texto: 'Histórico de simulações' } },
    ],
  },

  profile: {
    titulo: 'Perfil do Cliente',
    intro: 'Os dados fiscais do cliente que alimentam todos os simuladores. Preenche uma vez — os cálculos usam estes valores automaticamente.',
    acao: 'Preenche o NIF e a atividade do cliente para os simuladores usarem esses dados.',
    passos: [
      { titulo: 'Notas internas', corpo: 'Zona reservada ao contabilista: observações, pendências ou contexto do cliente. Não entra nos cálculos.', alvo: { texto: 'Análise Interna (notas do contabilista)' } },
      { titulo: 'Subsídio de refeição', corpo: 'Limites 2026 já pré-preenchidos: €10,46/dia em cartão e €6,15/dia em dinheiro. Usado no simulador de salários e nos custos da empresa.', alvo: { texto: 'Subsídio refeição 2026' } },
      { titulo: 'IRS Jovem', corpo: 'Indique se o cliente é elegível (Art. 12.º-B CIRS) e há quantos anos de atividade. Afeta o simulador de IRS e o salário líquido.', alvo: { texto: 'IRS Jovem (Art. 12º-B CIRS)' } },
      { titulo: 'Enquadramento de IVA', corpo: 'Regra do Art. 53.º CIVA (isenção até €15.000 de volume de negócios) ou regime normal. Os simuladores respeitam o regime escolhido.', alvo: { texto: 'Regra IVA (Art. 53º CIVA)' } },
      { titulo: 'Segurança Social', corpo: 'Regime de SS do cliente (independente/empresa) — usado no cálculo de custos e de salário líquido.', alvo: { texto: 'SS Independente' } },
    ],
  },

  tax: {
    titulo: 'Simulador Fiscal',
    intro: 'Compara enquadramentos (ENI vs sociedade) e estima a carga fiscal total do negócio. O ponto de partida de qualquer estudo.',
    acao: 'Preenche o volume de negócios e compara o ENI com a sociedade.',
    passos: [
      { titulo: 'O promotor', corpo: 'Folha 1: quem é o cliente, o que faz hoje e quanto ganha. Serve para comparar o que tem com o que pode vir a ter.', alvo: { texto: 'Folha 1 — Dados do Promotor' } },
      { titulo: 'O negócio', corpo: 'Folha 2: o volume de vendas, o que vende (bens ou serviços) e o público. É daqui que sai a faturação prevista do primeiro ano.', alvo: { texto: 'Folha 2 — O Negócio' } },
      { titulo: 'Investimento inicial', corpo: 'Folha 3: quanto custa arrancar — obras, equipamento, stock. Entra no cálculo do dinheiro necessário.', alvo: { texto: 'Folha 3 — Investimento Inicial' } },
      { titulo: 'Custos do negócio', corpo: 'Folha 4: contabilidade, seguros e outros custos fixos. No fim, carregar em Simular compara o custo total como independente e como sociedade.', alvo: { texto: 'Simular' } },
    ],
  },

  vehicle: {
    titulo: 'Simulador de Viaturas',
    intro: 'Tributação autónoma (TA) e deduções de IVA de viaturas da empresa. As regras mudam consoante o tipo de viatura, o valor e o combustível.',
    acao: 'Escolha o tipo de viatura e veja a tributação autónoma na hora.',
    passos: [
      { titulo: 'Tipo de viatura', corpo: 'Escolha a viatura (ligeira, elétrica, PHEV, comercial…) — a taxa de tributação autónoma e o limite de dedução de IVA dependem disto.', alvo: { texto: 'Categoria do Veículo' } },
      { titulo: 'Motor e combustível', corpo: 'Gasolina, gasóleo, elétrico ou híbrido: cada um tem tratamento diferente na TA e na dedução do IVA do combustível (o gasóleo tem limites próprios).', alvo: { texto: 'Motor / Combustível' } },
      { titulo: 'Custos anuais', corpo: 'Seguro, portagens, manutenção e combustível com IVA — o simulador separa o que é dedutível e aplica a TA sobre o valor de aquisição.', alvo: { texto: 'ENCARGOS ANUAIS (COM IVA)' } },
      { titulo: 'Resultados', corpo: 'Vês a TA devida, o IVA dedutível e o custo fiscal real da viatura — incluindo limites de depreciação (ex: €25.000/€50.000 consoante o tipo).', alvo: { texto: 'Simular' } },
    ],
  },

  ticket: {
    titulo: 'Simulador de Tickets',
    intro: 'Compara o custo de atribuir tickets de refeição/educação/saúde aos colaboradores com o equivalente em salário. O ticket é isento de IRS e SS (dentro dos limites).',
    acao: 'Indique o número de funcionários e compare ticket vs salário.',
    passos: [
      { titulo: 'Equipa', corpo: 'Indique o número de funcionários e o número de viaturas (para o caso de optar por outra forma de compensação).', alvo: { texto: 'Número de funcionários' } },
      { titulo: 'Tipo de ticket', corpo: 'Ticket Restaurant, Educação, Infância, Saúde, Oferta ou Car — cada um tem regras próprias de isenção e beneficiários.', alvo: { texto: 'Tipo de Ticket' } },
      { titulo: 'Comparação salarial', corpo: 'A grande mais-valia: o custo para a empresa do ticket vs. o custo de dar o mesmo valor em salário (com IRS e SS).', alvo: { texto: 'Modalidade de Pagamento' } },
      { titulo: 'Resultados', corpo: 'Vês o custo anual total e a poupança por colaborador. Os valores respeitam os limites 2026 (ex: €10,46/dia em cartão).', alvo: { texto: 'Simular' } },
    ],
  },

  selfss: {
    titulo: 'Simulador de SS de Independente',
    intro: 'Segurança Social dos trabalhadores independentes: escalões, taxa (21,4% em 2026) e o benefício do primeiro ano de atividade.',
    acao: 'Indique o rendimento mensal para ver o escalão de SS a pagar.',
    passos: [
      { titulo: 'Primeiro ano', corpo: 'No primeiro ano de atividade há redução: o rendimento relevante é calculado sobre metade do valor (ou isenção nos primeiros 12 meses, conforme o caso).', alvo: { texto: 'Primeiro Ano de Atividade' } },
      { titulo: 'Rendimento relevante', corpo: 'A SS incide sobre o rendimento relevante (70% do rendimento, com regras para prestação de serviços e para quem tem atividade comercial).', alvo: { sel: '[data-view="selfss"]' } },
      { titulo: 'Resultado mensal', corpo: 'O simulador devolve o escalão aplicável e a contribuição mensal — útil para o cliente saber quanto descontar por mês.', alvo: { sel: '[data-view="selfss"]' } },
    ],
  },

  diagnostico: {
    titulo: 'Diagnóstico de Autonomia',
    intro: 'Rácios financeiros a partir dos dados do PreviSa: autonomia financeira, margem líquida e meses de autonomia — o "estado de saúde" da empresa.',
    acao: 'Abre o PreviSa do cliente — os rácios usam os dados de lá.',
    passos: [
      { titulo: 'Autonomia financeira', corpo: 'Percentagem do ativo financiada por capitais próprios. Quanto maior, menos dependente de dívida. Valores saudáveis acima de ~30%.', alvo: { texto: 'Autonomia Financeira' } },
      { titulo: 'Margem líquida', corpo: 'Resultado líquido sobre o volume de negócios — diz quanto sobra de cada euro vendido depois de todos os custos e impostos.', alvo: { texto: 'Rentabilidade' } },
      { titulo: 'Meses de autonomia', corpo: 'Quantos meses a empresa consegue operar só com a tesouraria atual, sem novas receitas — o clássico teste de sobrevivência.', alvo: { texto: 'Simular' } },
    ],
  },

  imoveis: {
    titulo: 'Imóveis na Empresa',
    intro: 'Simula a aquisição de imóveis pela empresa (vs. pessoalmente) — com as vantagens de proteção patrimonial e os custos de transmissão.',
    acao: 'Introduz o valor do imóvel para comparar comprar na empresa vs a título pessoal.',
    passos: [
      { titulo: 'Valor e tipo de imóvel', corpo: 'Define o valor de aquisição e o tipo de imóvel (habitação, comércio/serviços, outros) — cada tipo tem regras de IMT e imposto de selo diferentes.', alvo: { texto: 'Valor do Imóvel (€)' } },
      { titulo: 'Proteção patrimonial', corpo: 'Imóvel da empresa fica protegido de credores pessoais do sócio — uma das grandes vantagens de comprar pela sociedade.', alvo: { texto: 'Tipo de Uso' } },
      { titulo: 'Custos de transmissão', corpo: 'O simulador compara os custos (IMT, selo, registo) de comprar pela empresa vs. a título pessoal.', alvo: { texto: 'Simular' } },
    ],
  },

  imt: {
    titulo: 'Simulador de IMT',
    intro: 'Calcula o IMT e o Imposto de Selo na compra de imóveis, incluindo isenções (habitação própria e permanente, IMT Jovem) e prédios urbanos.',
    acao: 'Introduz o valor e a finalidade para ver o IMT e o imposto de selo.',
    passos: [
      { titulo: 'Valor e tipo de imóvel', corpo: 'Escolha o valor e a finalidade (habitação, comércio, terrenos…). As taxas de IMT são progressivas e por escalões.', alvo: { texto: 'Valor de Aquisição (€)' } },
      { titulo: 'Isenções', corpo: 'Isenção de IMT e selo na compra de habitação própria e permanente (com limites de valor) e reduções do IMT Jovem.', alvo: { texto: 'Primeira habitação (HPP)' } },
      { titulo: 'Resultado', corpo: 'O simulador devolve o IMT, o imposto de selo (0,8% + taxas adicionais conforme o caso) e o custo total da aquisição.', alvo: { texto: 'Simular' } },
    ],
  },

  salario: {
    titulo: 'Simulador de Salário Líquido',
    intro: 'Do bruto ao líquido: IRS (retenção na fonte, com IRS Jovem e estado civil), Segurança Social (11%) e subsídios — incluindo o custo total para o empregador.',
    acao: 'Preenche o bruto anual e o estado civil para ver o líquido mês a mês.',
    passos: [
      { titulo: 'Salário e estado civil', corpo: 'Bruto anual, estado civil (1 ou 2 titulares) e dependentes — a retenção de IRS depende de tudo isto.', alvo: { texto: 'Salário Bruto Mensal (€)' } },
      { titulo: 'Subsídios e duodécimos', corpo: 'Subsídios de férias e Natal (pagos juntos ou em duodécimos) alteram a retenção e o líquido mensal.', alvo: { texto: 'Duodécimos' } },
      { titulo: 'Composição mensal', corpo: 'Repartição mês a mês: bruto, IRS retido, SS (11% para o trabalhador) e líquido final.', alvo: { texto: 'Simular' } },
      { titulo: 'Custo para o empregador', corpo: 'A empresa paga mais 23,75% de TSU sobre o bruto (+ seguro de trabalho). Vês o custo total real do colaborador.', alvo: { texto: 'Simular' } },
      { titulo: 'IRS Jovem', corpo: 'Se elegível, o benefício do IRS Jovem reduz a retenção — o simulador mostra o efeito mensal.', alvo: { texto: 'IRS Jovem (≤35 anos)' } },
    ],
  },

  irs: {
    titulo: 'Simulador de IRS',
    intro: 'Apuramento do IRS anual: rendimento coletável, coleta (escalões 2026), deduções à coleta, retenções e o resultado final (a pagar ou reembolso).',
    acao: 'Preenche os rendimentos para ver se fica a pagar ou com reembolso.',
    passos: [
      { titulo: 'Rendimento coletável', corpo: 'Parte do rendimento que é efetivamente tributada, depois das deduções específicas (ex: €4.587,09 na Categoria A em 2026).', alvo: { texto: 'Rend. trabalho bruto (€)' } },
      { titulo: 'Deduções à coleta', corpo: 'Despesas de saúde, educação, habitação, lares e dependentes reduzem a coleta — até aos limites legais por categoria.', alvo: { texto: 'Despesas dedutíveis (anuais)' } },
      { titulo: 'Retenções e PPC', corpo: 'O que já foi retido na fonte (e pagamentos por conta) abate ao imposto devido no fim do ano.', alvo: { texto: 'Pagamentos por conta (€)' } },
      { titulo: 'Resultado', corpo: 'A pagar ou reembolso — o número que o cliente quer saber. Inclui estimativa com as regras 2026.', alvo: { texto: 'Simular' } },
    ],
  },

  previsa: {
    titulo: 'Simulador PreviSa (IRC)',
    intro: 'Previsão de IRC/Modelo 22 para o período: parte-se do resultado contabilístico, ajusta-se (acréscimos e deduções) e apura-se a matéria coletável e o imposto.',
    acao: 'Preenche o ponto de partida para apurar o IRC estimado do período.',
    passos: [
      { titulo: 'Ponto de partida', corpo: 'Resultado contabilístico (ou lucro tributável do exercício anterior) + acréscimos e deduções extracontabilísticas — o coração do apuramento.', alvo: { texto: 'Q07 Apuramento' } },
      { titulo: 'Matéria coletável', corpo: 'Sobre o lucro tributável aplicam-se os prejuízos fiscais dedutíveis (com limites) e a taxa de IRC por ano (2026: 20% continente + derrama).', alvo: { texto: 'Q09 Mat. Coletável' } },
      { titulo: 'Prejuízos por ano de origem', corpo: 'Os prejuízos fiscais são deduzidos por ordem de antiguidade (regra FIFO) — o simulador respeita os limites por ano de origem.', alvo: { texto: 'TA' } },
      { titulo: 'Imposto final', corpo: 'IRC + derrama estadual + derrama municipal, menos retenções e pagamentos por conta → IRC a pagar ou a recuperar.', alvo: { texto: 'Q10 Cálculo' } },
      { titulo: 'Alertas de validação', corpo: 'O PreviSa avisa quando há valores inconsistentes (ex: prejuízo que excede o limite) antes de fechares o cenário.', alvo: { texto: 'Simular' } },
    ],
  },

  legal: {
    titulo: 'Base Legal & Referências',
    intro: 'A fundamentação jurídica por trás de cada cálculo: artigos do CIRS, CIRC e CIVA com os valores aplicados. Para confirmares qualquer número.',
    acao: 'Procura o artigo que quiseres confirmar (CIRS, CIRC, CIVA).',
    passos: [
      { titulo: 'Enquadramentos e contabilidade organizada', corpo: 'Art. 28.º CIRS / Art. 86.º-A CIRC — limiar dos €200.000 que obriga a contabilidade organizada (ENI ou sociedade).', alvo: { texto: 'Art. 28.º CIRS / Art. 86.º-A CIRC' } },
      { titulo: 'Isenção de IVA', corpo: 'Art. 53.º CIVA — isenção até €15.000 de volume de negócios no ano anterior. Confirme se o cliente se enquadra.', alvo: { texto: 'Art. 53.º CIVA' } },
      { titulo: 'IRC', corpo: 'Art. 6.º CIRC — incidência e territorialidade do IRC, base de todo o PreviSa.', alvo: { texto: 'Art. 6.º CIRC' } },
    ],
  },

  'office-settings': {
    titulo: 'Definições do Escritório',
    intro: 'A identidade e os custos do escritório: dados da empresa, contabilista responsável, funcionários e honorários. Usados nos documentos e propostas.',
    acao: 'Confirme os dados do escritório — entram automaticamente nos documentos.',
    passos: [
      { titulo: 'Dados do escritório', corpo: 'Nome, NIF, contactos e morada — aparecem automaticamente nos documentos e propostas gerados.', alvo: { texto: 'Dados do Escritório' } },
      { titulo: 'Contabilista responsável', corpo: 'Diretor técnico/contabilista certificado que assina — incluído na declaração de responsabilidade.', alvo: { texto: 'Contabilista' } },
      { titulo: 'Funcionários e honorários', corpo: 'Custo mensal por funcionário e catálogo de serviços com preços — usados para estimar honorários nas propostas.', alvo: { texto: 'Tabela de Honorários' } },
      { titulo: 'Branding', corpo: 'A cor principal personaliza os documentos gerados com a identidade do escritório.', alvo: { texto: 'Cor primária do branding' } },
    ],
  },

  historico: {
    titulo: 'Histórico de Simulações',
    intro: 'Todas as simulações guardadas do cliente, com resumo e data — para comparar cenários ou restaurar um estado anterior.',
    acao: 'Restaura uma simulação anterior para comparar cenários.',
    passos: [
      { titulo: 'Simulações guardadas', corpo: 'Cada simulação guardada pelo botão flutuante aparece aqui com o seu resumo e data.', alvo: { sel: '[data-view="historico"]' } },
      { titulo: 'Restaurar', corpo: 'Ao restaurar, o perfil e o estado dos simuladores voltam ao momento em que a simulação foi guardada.', alvo: { sel: '[data-view="historico"]' } },
    ],
  },

  exportar: {
    titulo: 'Relatórios e Documentos',
    intro: 'Geração de documentos do cliente: escolhe a empresa, depois o documento (balanço, DR, fluxos, declaração, ata…) e exporta em Word/PDF ou Excel.',
    acao: 'Gera o primeiro documento — por exemplo, o Balanço ou a Demonstração de Resultados.',
    passos: [
      { titulo: '1 · Empresa', corpo: 'Escolha o cliente a que o documento diz respeito — os dados vêm do perfil e do PreviSa dele.', alvo: { texto: '1 · Empresa' } },
      { titulo: '2 · Documento', corpo: 'Seleciona o documento (Demonstração de Resultados, Balanço, Fluxos de Caixa, Ata de AG, Declaração de Responsabilidade…) e exporta.', alvo: { texto: '2 · Documento' } },
      { titulo: 'Modelo 22', corpo: 'O PreviSa gera o resumo do Modelo 22 numa folha, com os resultados e valores finais — pronto a enviar para o cliente ou para a AT.', alvo: { texto: 'Imprimir / Guardar PDF' } },
    ],
  },

  hub: {
    titulo: 'Menu do Cliente',
    intro: 'O ponto de entrada do cliente ativo: acesso rápido ao perfil, simuladores, documentos e histórico.',
    acao: 'Escolha uma ferramenta e comece a trabalhar com o cliente.',
    passos: [
      { titulo: 'Navegação do cliente', corpo: 'A partir daqui saltas diretamente para qualquer ferramenta do cliente ativo — perfil, simuladores, histórico e documentos.', alvo: { sel: '[data-view="hub"]' } },
      { titulo: 'Voltar à lista', corpo: 'A lista de empresas continua a um clique — o menu do cliente é só um atalho, nunca uma página à parte.', alvo: { sel: '[data-view="hub"]' } },
    ],
  },

  gabinete: {
    titulo: 'Gabinete',
    intro: 'A gestão do dia do escritório: tarefas, obrigações dos clientes, cofre de senhas e visão do que está atrasado — tudo num só sítio, sempre atualizado.',
    acao: 'Crie a primeira tarefa ou guarde o primeiro acesso no cofre.',
    passos: [
      { titulo: 'Mapa Fiscal', corpo: 'O quadro cruza clientes (linhas) com os meses do ano (colunas). Cada célula guarda uma obrigação: clicar alterna entre vazio, concluído (✓) e não concluído (✕).', alvo: { texto: 'Mapa Fiscal' } },
      { titulo: 'Mapa de contabilidade', corpo: 'Separador próprio, com as 7 fases da contabilidade por cliente e o ano inteiro colorido por fase — do documento em falta ao balancete.', alvo: { texto: 'Mapa de contabilidade' } },
      { titulo: 'Cofre e equipa', corpo: 'Cada cartão abre uma ferramenta: cofre de senhas, equipa, tarefas e obrigações. Os filtros e o detalhe de cada uma estão explicados dentro dela.', alvo: { texto: 'Cofre' } },
    ],
  },

  'gab-visao-geral': {
    titulo: 'Visão geral do cliente',
    intro: 'Ficha 360 do cliente: dados, situação, tarefas, prazos, alertas e histórico — tudo o que precisa para trabalhar com o cliente.',
    acao: 'Completa a ficha e acompanha as tarefas e prazos.',
    passos: [
      { titulo: 'Resumo', corpo: 'Dados do cliente, NIF, CAE, regime e equipa responsável.', alvo: { texto: 'Resumo da empresa' } },
      { titulo: 'Situação', corpo: 'Estado documental, IVA, contabilidade e salários — com dots de estado.', alvo: { texto: 'Situação atual' } },
      { titulo: 'Alertas', corpo: 'Avisos de documentação e despesas a acompanhar.', alvo: { texto: 'Alertas' } },
    ],
  },
  'gab-equipa': {
    titulo: 'Equipa do gabinete',
    intro: 'Gere quem trabalha no gabinete: cria o login, define a password inicial e associa a clientes.',
    acao: 'Cria o primeiro acesso e associa o colaborador a um cliente.',
    passos: [
      { titulo: 'Equipa', corpo: 'Vês todos os colaboradores do gabinete com nome, email, cargo e estado.', alvo: { texto: 'Equipa do gabinete' } },
      { titulo: 'Criar acesso', corpo: 'O dono define o email e uma password. Não é enviado nenhum email.', alvo: { texto: 'Criar acesso' } },
      { titulo: 'Associar a cliente', corpo: 'Escolha responsável, apoio e supervisor por cliente a partir da equipa.', alvo: { texto: 'Associações por cliente' } },
    ],
  },
  'gab-agenda': {
    titulo: 'Agenda',
    intro: 'Calendário mensal de tudo o que vence: tarefas e obrigações fiscais juntas. Clica num dia para ver o detalhe e criar novas tarefas.',
    acao: 'Navega no calendário e clica num dia com eventos para ver os detalhes.',
    passos: [
      { titulo: 'Calendário mensal', corpo: 'Vês o mês inteiro com os dias que têm tarefas (âmbar) e obrigações (verde). O dia de hoje fica destacado.', alvo: { sel: '[data-guia="agenda-mes"]' } },
      { titulo: 'Detalhe do dia', corpo: 'Ao clicar num dia, vê à direita todas as tarefas e obrigações desse dia — com cliente, prioridade e estado.', alvo: { sel: '[data-guia="agenda-dia"]' } },
      { titulo: 'Navegação', corpo: 'Muda de mês com as setas ou volta a "Hoje" num clique. A agenda é live — outra colaboradora vê logo o que criares.', alvo: { texto: 'Hoje' } },
    ],
  },


  'gab-tarefas': {
    titulo: 'Tarefas',
    intro: 'O quadro Kanban do gabinete: A fazer / Em curso / Feito / Atrasada. Cada tarefa pode ter cliente, prazo, prioridade e responsável.',
    acao: 'Crie uma tarefa com prazo e mude-a de coluna — veja como fica instantâneo.',
    passos: [
      { titulo: 'Colunas do Kanban', corpo: 'Arrasta o trabalho pela vida útil: A fazer → Em curso → Feito. A coluna Atrasada marca o que passou do prazo.', alvo: { texto: 'A fazer' } },
      { titulo: 'Criar tarefa', corpo: 'Título, cliente (opcional), prazo, prioridade e tipo. O botão "Feito" fecha a tarefa com registo de data.', alvo: { texto: 'Nova tarefa' } },
      { titulo: 'Obrigações automáticas', corpo: 'As obrigações fiscais geradas dos clientes aparecem aqui como tarefas do tipo obrigação — não precisa de as criar à mão.', alvo: { sel: '[data-guia="tarefas-board"]' } },
    ],
  },

  'gab-obrigacoes': {
    titulo: 'Obrigações',
    intro: 'O calendário fiscal do gabinete: IVA, PPC, IES e Modelo 22 por cliente e por mês — para nunca falhar uma entrega.',
    acao: 'Navega nos meses e marca uma obrigação como entregue.',
    passos: [
      { titulo: 'Mês e cliente', corpo: 'Escolha o mês (YYYY-MM) e filtre por cliente. As obrigações listam vencimento, tipo e estado.', alvo: { texto: 'Todos clientes' } },
      { titulo: 'Estados', corpo: 'Pendente (âmbar), Entregue (verde), Atrasada (vermelho) ou Dispensada — atualizas com um clique.', alvo: { texto: 'Entregue' } },
      { titulo: 'Calendário fiscal', corpo: 'Cada cliente gera IVA, PPC, Modelo 22 e IES com prazos reais. Aqui vê-se o calendário com vencimento, obrigação, cliente, tipo e estado — dá para filtrar e marcar como entregue.', alvo: { texto: 'Calendário fiscal 2026' } },
    ],
  },




  'gab-cofre': {
    titulo: 'Cofre',
    intro: 'Senhas e acessos do escritório, cifrados no browser. Revelar pede a passphrase do cofre — uma vez por sessão.',
    acao: 'Guarda o primeiro acesso.',
    passos: [
      { titulo: 'Guardar acesso', corpo: 'Título, categoria (AT/SS/Banco/…), cliente opcional, utilizador e password. A password é cifrada antes de sair do browser.', alvo: { texto: 'Adicionar' } },
      { titulo: 'Encontrar e revelar', corpo: 'Pesquisa por título, cliente ou utilizador. Para ver a password de uma entrada, usa o ícone do olho e introduz a passphrase: fica desbloqueado até fechar o separador. A vista fica registada na auditoria.', alvo: { texto: 'Pesquisar passwords' } },
    ],
  },

  // ── Faltavam: vistas que existiam na app sem guia próprio ──────────────
  aquisicao: {
    titulo: 'Aquisição de viatura',
    intro: 'Compra de viatura pela empresa: IVA recuperável, tributação autónoma e custo real, conforme a categoria e o regime da compra.',
    acao: 'Compare uma viatura ligeira com uma comercial para ver a diferença no IVA.',
    passos: [
      { titulo: 'Dados da viatura', corpo: 'Comece pela categoria e pelo motor. É daqui que saem o IVA recuperável e a tributação autónoma.', alvo: { texto: 'Dados da viatura' } },
      { titulo: 'Categoria', corpo: 'Ligeiros de passageiros, comerciais e motas têm regras diferentes de dedução de IVA e de tributação autónoma.', alvo: { texto: 'Categoria' } },
      { titulo: 'Regime da compra', corpo: 'Compra nova com IVA, bens em 2.ª mão ou locação/leasing/renting — cada regime tem tratamento fiscal próprio.', alvo: { texto: 'Regime de IVA' } },
      { titulo: 'IVA recuperável', corpo: 'O resultado mostra o IVA que a empresa recupera e o custo depois de impostos. (Aparece depois de indicar o preço.)', alvo: { sel: '[data-guia="aquisicao-resultado"]' } },
    ],
  },

  custos: {
    titulo: 'Custos Diferidos',
    intro: 'Reparte um gasto (ou um proveito) por vários anos: o simulador calcula o reconhecimento de cada ano e o saldo a 31 de dezembro.',
    acao: 'Introduza um seguro anual e veja o valor diferido no fim do ano.',
    passos: [
      { titulo: 'O que é um custo diferido', corpo: 'Gasto pago antecipadamente (ou proveito recebido antes) que pertence a mais do que um período contabilístico.', alvo: { texto: 'Descrição' } },
      { titulo: 'Datas e valor', corpo: 'Data de início, data de termo e valor total definem o número de dias e a repartição diária.', alvo: { texto: 'Data de início' } },
      { titulo: 'Mapa por ano', corpo: 'A tabela mostra dias, valor reconhecido e o que fica diferido em cada ano.', alvo: { texto: 'Valor total (€)' } },
      { titulo: 'Exportar', corpo: 'O botão Descarregar PDF leva o mapa com o cabeçalho do escritório.', alvo: { texto: 'Descarregar PDF' } },
    ],
  },

  proposta: {
    titulo: 'Proposta de Honorários',
    intro: 'A proposta comercial do cliente: mensalidade, serviços incluídos e extra, condições e prazos — pronta a imprimir.',
    acao: 'Gere a proposta de um cliente e envia-lhe o PDF.',
    passos: [
      { titulo: 'Mensalidade', corpo: 'A mensalidade sem IVA e o total com IVA aparecem no topo; o equivalente anual ajuda o cliente a comparar.', alvo: { texto: 'Nova proposta' } },
      { titulo: 'Serviços extra', corpo: 'As linhas a zero passam para serviços extra opcionais; as restantes entram na mensalidade.', alvo: { texto: 'As minhas propostas' } },
      { titulo: 'Imprimir', corpo: 'Imprimir proposta gera o PDF final com o branding do escritório.', alvo: { texto: 'Completar agora' } },
    ],
  },

  'gab-dashboard': {
    titulo: 'Mapa Fiscal',
    intro: 'Grelha JAN–DEZ por cliente: cada célula marca se a obrigação desse mês está concluída.',
    acao: 'Marque um mês como concluído e confirme que fica gravado.',
    passos: [
      { titulo: 'Uma linha por cliente', corpo: 'Cada cliente tem a sua linha; as colunas são os 12 meses do ano.', alvo: { sel: '[data-guia="dashboard-mapa"]' } },
      { titulo: 'Marcar o mês', corpo: 'Clicar na célula alterna: — neutro, ✓ concluído (verde) e ⊘ não se aplica. Grava logo no gabinete.', alvo: { texto: 'JAN' } },
      { titulo: 'Gerir as obrigações do quadro', corpo: 'Escolha que obrigações aparecem como colunas do quadro.', alvo: { texto: 'Gerir obrigações' } },
    ],
  },

  'gab-mapa-controlo': {
    titulo: 'Mapa de contabilidade',
    intro: 'As 7 fases da contabilidade por cliente, mês a mês: documento, vendas, compras, salários, AFT, reconciliação e balancete.',
    acao: 'Percorra o mapa de um cliente e marque a primeira fase como concluída.',
    passos: [
      { titulo: 'Filtros', corpo: 'Ano, trimestre, cliente, gestor e grupo reduzem o mapa ao que quer ver.', alvo: { texto: 'Trimestre' } },
      { titulo: 'As 7 fases', corpo: 'Cada linha é um pilar; cada célula tem três estados (—, ✓, ⊘).', alvo: { texto: 'Tipo de tarefa' } },
      { titulo: 'Pilares à medida', corpo: 'Gerir pilares permite acrescentar ou remover fases do mapa.', alvo: { texto: 'Gerir pilares' } },
      { titulo: 'Exportar', corpo: 'Imprimir e Exportar CSV levam o mapa tal como está no ecrã.', alvo: { texto: 'Exportar CSV' } },
    ],
  },

  'gab-mapa-rh': {
    titulo: 'Mapa RH',
    intro: 'Controlo mensal de RH por cliente: salários, tickets, guia IRS, DMR-AT, DMR-SS e encargos.',
    acao: 'Escolha um cliente e marque uma entrega de RH do mês.',
    passos: [
      { titulo: 'Filtros', corpo: 'Ano, trimestre, cliente e responsável reduzem a lista.', alvo: { texto: 'Pesquisar cliente' } },
      { titulo: 'As 6 colunas', corpo: 'Cada coluna é uma entrega de RH e a célula regista se está feita.', alvo: { texto: 'Gerir pilares' } },
      { titulo: 'Exportar', corpo: 'Imprimir e Exportar CSV levam o mapa como está.', alvo: { texto: 'Exportar CSV' } },
    ],
  },

  'gab-mapa-geral': {
    titulo: 'Mapa Geral',
    intro: 'Os 3 mapas juntos numa página: Fiscal, contabilidade e RH, pela mesma ordem das tabs separadas.',
    acao: 'Salte entre os mapas com os atalhos no topo e marque uma célula.',
    passos: [
      { titulo: 'Os 3 mapas juntos', corpo: 'Mapa Fiscal, Mapa de contabilidade e Mapa RH na mesma página, com os mesmos dados das tabs separadas.', alvo: { texto: 'Mapa Geral' } },
      { titulo: 'Saltar entre mapas', corpo: 'Os atalhos no topo levam-no diretamente a cada mapa, sem trocar de tab.', alvo: { texto: 'Mapa Fiscal' } },
      { titulo: 'Estados das células', corpo: 'Cada célula alterna: — neutro, ✓ concluído (verde) e ⊘ não se aplica. Nos meses trimestrais que não se aplicam, o ⊘ aparece automaticamente.', alvo: { texto: 'Mapa RH' } },
      { titulo: 'Filtros recolhíveis', corpo: 'O botão Filtros recolhe e expande os filtros de cada mapa; o número mostra quantos estão ativos.', alvo: { texto: 'Filtros' } },
    ],
  },

  'gab-lixeira': {
    titulo: 'Lixeira',
    intro: 'Tudo o que é apagado fica aqui. Restaurar devolve o registo; apagar definitivamente é só para administradores.',
    acao: 'Restaure um registo apagado para confirmar que volta ao sítio.',
    passos: [
      { titulo: 'O que cai na lixeira', corpo: 'Clientes, tarefas, obrigações, contactos, alertas, ocorrências e documentos apagados ficam aqui até serem restaurados ou purgados.', alvo: { texto: 'O que apagas fica aqui' } },
      { titulo: 'Restaurar', corpo: 'Restaurar devolve o registo à lista original.', alvo: { texto: 'Restaurar' } },
      { titulo: 'Apagar definitivo', corpo: 'Só administradores podem apagar definitivamente, e não há volta a dar depois de confirmar.', alvo: { texto: 'Apagar definitivo' } },
    ],
  },
};
