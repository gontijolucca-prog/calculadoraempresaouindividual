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
  | 'aquisicao' | 'custos' | 'proposta' | 'contabilidade'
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
      { titulo: 'Procurar na carteira', corpo: 'A caixa de pesquisa filtra as empresas por nome ou NIF à medida que escreves — sem botão de pesquisa. Sem resultados, a lista diz que nenhuma empresa corresponde à pesquisa.', alvo: { texto: 'Procurar por nome ou NIF…' } },
      { titulo: 'Criar cliente à mão', corpo: 'Regista um cliente novo sem ficheiros: preenche o perfil (nome, NIF, atividade) e os simuladores ficam prontos a trabalhar.', alvo: { texto: 'Novo cliente' } },
      { titulo: 'Importar do SAF-T', corpo: 'Importa a contabilidade real do cliente a partir do ficheiro SAF-T. O perfil e campos como NIF, morada e atividade são preenchidos automaticamente.', alvo: { texto: 'Importar SAF-T' } },
      { titulo: 'Importar clientes', corpo: 'Há um só botão “Importar clientes”. Ligue pela API ao TOConline, Moloni ON, Moloni clássico, InvoiceXpress ou Vendus — cada um com o seu tutorial passo a passo — ou use o separador Ficheiro CSV/Excel para Primavera, Sage, PHC e outros. Os clientes já existentes por NIF não são repetidos; sem NIF, o nome evita duplicados e o NIF pode ser completado na ficha.', alvo: { texto: 'Importar clientes' } },
      { titulo: 'Importar em lote', corpo: 'No mesmo modal de novo cliente, Importar lote de SAF-Ts aceita vários ficheiros de uma vez (uma empresa por ficheiro); os NIFs já existentes na carteira são ignorados. No fim, o resumo diz quantas foram criadas, ignoradas e com erro.', alvo: { texto: 'Importar lote de SAF-Ts' } },
      { titulo: 'Abrir um cliente', corpo: 'Ao selecionar o cartão, carregas o perfil, o PreviSa e o estado de todos os simuladores daquele cliente — como ficaram na última sessão. O cartão fica destacado; os simuladores e o gabinete passam a trabalhar com ele.', alvo: { texto: 'Ficha do cliente' } },
      { titulo: 'Histórico de simulações', corpo: 'Cada simulação guardada fica no histórico do cliente e pode ser restaurada — útil para comparar cenários (ex: antes/depois de alterações).', alvo: { texto: 'Histórico de simulações' } },
      { titulo: 'Ações rápidas do cartão', corpo: 'Cada cartão tem atalhos: Simuladores abre o menu do cliente, Visão geral vai ao Gabinete, Ficha do cliente abre o perfil e Importar/Ler SAF-T trata do ficheiro daquela empresa. O selo “a trabalhar” marca o cliente ativo e “SAF-T associado” confirma o ficheiro.', alvo: { texto: 'Simuladores' } },
      { titulo: 'Reabrir ou eliminar simulações', corpo: 'No histórico do cartão, Abrir repõe a simulação guardada no seu simulador com os valores da altura. O lixo pede confirmação (“Confirmar?”) antes de apagar o registo do histórico.', alvo: { texto: 'Abrir' } },
      { titulo: 'Duas maneiras de começar', corpo: 'O modal Novo cliente pergunta “Como quer começar?”: Tenho o ficheiro SAF-T preenche os dados a partir do ficheiro; Preencher à mão pede só nome e NIF no arranque, o resto fica para depois. Tudo é editável a seguir.', alvo: { texto: 'Tenho o ficheiro SAF-T' } },
      { titulo: 'Eliminar um cliente', corpo: 'Eliminar exige escrever “eliminar” e confirmar — e remove perfil, simulações e documentos em todos os dispositivos da equipa, sem passar pela Lixeira. Não há volta a dar: exporta antes o que precisares.', alvo: { texto: 'para confirmar' } },
    ],
  },

  profile: {
    titulo: 'Perfil do Cliente',
    intro: 'Os dados fiscais do cliente que alimentam todos os simuladores. Preenche uma vez — os cálculos usam estes valores automaticamente.',
    acao: 'Preenche o NIF e a atividade do cliente para os simuladores usarem esses dados.',
    passos: [
      { titulo: 'Identificação do cliente', corpo: 'Nome, NIF, telefone, email e morada — são estes que identificam o cliente nas outras páginas; o NIF é validado com o dígito de controlo. O botão PDF da ficha, no topo, gera a ficha preenchida em documento.', alvo: { texto: 'Identificação do Cliente' } },
      { titulo: 'Dados empresariais', corpo: 'Tipo de Entidade (ENI, Lda, Unipessoal, S.A.), CAE (que sugere a atividade principal), faturação anual prevista, número de funcionários, Regime de IVA e Regime de Contabilidade, ano de início e atividade principal com a percentagem do coeficiente. A faturação condiciona o regime de IVA e o de contabilidade — os avisos aparecem quando um limiar é ultrapassado.', alvo: { texto: 'Dados Empresariais' } },
      { titulo: 'Fiscais e família', corpo: 'Idade, estado civil, dependentes, cônjuge com rendimentos e o Benefício Jovem IRS (≤35 anos): alimentam diretamente o simulador de IRS, o salário líquido e o enquadramento, sem voltares a preencher nas simulações.', alvo: { texto: 'Dados Fiscais e Família' } },
      { titulo: 'Custos e investimento', corpo: 'Custos Anuais (mercadorias, rendas, combustíveis, manutenção de viaturas, equipamentos, serviços externos, outros) e Investimento Inicial (equipamentos, viaturas, obras, stock) — os valores que o PreviSa e os documentos financeiros vão usar.', alvo: { texto: 'Custos Anuais (€)' } },
      { titulo: 'Viaturas, sócios, dívidas e balanço', corpo: 'Viaturas da empresa, estrutura societária (capital, sócios e gerência), distribuição de resultados preferida (salário, dividendos, reinvestir, misto) e situação fiscal atual (dívidas AT/SS, execuções). As Demonstrações Financeiras (Balanço) — ativo, capital próprio, passivo, resultados e fluxos — podem vir importadas do SAF-T e alimentam os documentos gerados.', alvo: { texto: 'Viaturas da Empresa' } },
      { titulo: 'Objetivos, intenções e documentos', corpo: 'Os objetivos do cliente (pagar menos impostos, crescer, investir, sucessão), as intenções a médio prazo (imóveis, viaturas, internacionalizar…) e os Documentos Disponíveis (declarações, balancete, IES, Modelo 22, extratos) preparam o enquadramento antes de simular.', alvo: { texto: 'Objetivos do Cliente' } },
      { titulo: 'Notas internas', corpo: 'Zona reservada ao contabilista: observações, pendências ou contexto do cliente. Não entra nos cálculos.', alvo: { texto: 'Análise Interna (notas do contabilista)' } },
      { titulo: 'Subsídio de refeição', corpo: 'Limites 2026 já pré-preenchidos: €10,46/dia em cartão e €6,15/dia em dinheiro. Usado no simulador de salários e nos custos da empresa.', alvo: { texto: 'Subsídio refeição 2026' } },
      { titulo: 'IRS Jovem', corpo: 'Indique se o cliente é elegível (Art. 12.º-B CIRS) e há quantos anos de atividade. Afeta o simulador de IRS e o salário líquido.', alvo: { texto: 'IRS Jovem (Art. 12º-B CIRS)' } },
      { titulo: 'Enquadramento de IVA', corpo: 'Regra do Art. 53.º CIVA (isenção até €15.000 de volume de negócios) ou regime normal. Os simuladores respeitam o regime escolhido.', alvo: { texto: 'Regra IVA (Art. 53º CIVA)' } },
      { titulo: 'Segurança Social', corpo: 'Regime de SS do cliente (independente/empresa) — usado no cálculo de custos e de salário líquido.', alvo: { texto: 'SS Independente' } },
      { titulo: 'Resumo de Parâmetros', corpo: 'O painel da direita é a conferência final: confirma regime de IVA, benefício jovem, limites de ticket e dados fiscais/familiares — e diz que “Estes valores são aplicados automaticamente nos simuladores”. Os cartões Tickets/Vales e SS aqui são só leitura.', alvo: { texto: 'Resumo de Parâmetros' } },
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
      { titulo: 'Custos do negócio', corpo: 'Folha 4 — Controlo de Custos: custos fixos por mês, custos de produção por ano e o custo da contabilidade como ENI e como sociedade (Lda). A derrama municipal entra aqui — se não souberes a taxa do teu concelho, deixa 0 e o aviso fica indicado no resultado.', alvo: { texto: 'Folha 4 — Controlo de Custos' } },
      { titulo: 'Resultados em direto', corpo: 'Com as folhas preenchidas, o resultado aparece e atualiza-se automaticamente a cada alteração — já não há botão Simular. Os campos com * são obrigatórios; enquanto faltar algum, o painel de resultados diz exatamente o que falta.', alvo: { texto: 'Resultados em direto' } },
      { titulo: 'Parecer e conclusão', corpo: 'Nos resultados, o Parecer & Conclusão diz qual regime rende mais por ano (Trabalhador Independente, ENI em contabilidade organizada ou Sociedade) e por quanto — é a leitura rápida antes do detalhe.', alvo: { texto: 'Parecer & Conclusão' } },
      { titulo: 'ENI simplificado', corpo: 'O cartão ENI — Simplificado mostra o IRS agravado, a Segurança Social de 21,4%, os custos e a contabilidade, e o líquido do primeiro ano. Os selos no cartão indicam limitações do regime, como o teto de faturação ou a existência de um só titular.', alvo: { texto: 'ENI — Simplificado' } },
      { titulo: 'Sociedade', corpo: 'O cartão da sociedade junta IRC, derrama municipal, TSU e custos de contabilidade, e o que fica no bolso (lucro + remuneração) versus o que fica retido na empresa — incluindo o líquido se distribuíres dividendos.', alvo: { texto: 'Lucro + Remuneração' } },
      { titulo: 'Parecer de IVA', corpo: 'O Parecer IVA lê o teu volume e o tipo de clientes e diz se a isenção do art. 53.º do CIVA está disponível e se compensa — com avisos, por exemplo de sazonalidade, quando o fundo de maneio pode não chegar nos trimestres sem vendas.', alvo: { texto: 'Parecer IVA' } },
      { titulo: 'Análise completa e documentos', corpo: 'A Análise completa de enquadramento 2026 valida os regimes legalmente possíveis e compara só cenários elegíveis. No fim, guarda ou descarrega o resultado — e usa o botão de impressão da página para levares o estudo em PDF com a marca do escritório.', alvo: { texto: 'Análise completa de enquadramento 2026' } },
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
      { titulo: 'Custo de aquisição', corpo: 'O Custo Aquisição (Base s/ IVA) é o preço sem IVA da viatura e é obrigatório. É sobre este valor que se aplicam os limites de depreciação e de dedução — confirma o número na fatura antes de simular.', alvo: { texto: 'Custo Aquisição (Base s/ IVA)' } },
      { titulo: 'Regime da compra', corpo: 'O Regime Fiscal da Aquisição distingue compra nova com fatura e IVA, bens em segunda mão e locação/leasing/renting. Se não souberes qual é o teu caso, abre a ajuda “Não sabe qual é o regime?” e responde às perguntas em linguagem simples.', alvo: { texto: 'Regime Fiscal da Aquisição' } },
      { titulo: 'Regime tributário e atividade', corpo: 'Empresa em IRC e ENI em IRS têm taxas de tributação autónoma diferentes. A atividade associada também conta: escolas de condução, transporte público, TVDE e rent-a-car têm regras próprias de IVA e de TA.', alvo: { texto: 'Regime tributário' } },
      { titulo: 'Dispensa e agravamento da TA', corpo: 'Nos ligeiros de passageiros, a dispensa de TA exige acordo escrito de imputação dos custos ao colaborador. Se a empresa tiver prejuízo fiscal, a TA agrava 10 pontos percentuais — o simulador mostra o aviso quando se aplica.', alvo: { texto: 'Dispensa de TA?' } },
      { titulo: 'IVA recuperável', corpo: 'Nos resultados, o IVA Recupérável Anual separa o IVA da aquisição do IVA dos encargos (manutenção e combustível). Nota: o seguro automóvel está isento de IVA, por isso não gera recuperação.', alvo: { texto: 'IVA Recupérável Anual' } },
      { titulo: 'Tributação autónoma a pagar', corpo: 'O cartão Tributação Autónoma a Pagar mostra a taxa aplicada, os limites de depreciação (há casos em que é ilimitado) e os encargos sujeitos a TA — o custo fiscal escondido da viatura, em euros.', alvo: { texto: 'Tributação Autónoma a Pagar' } },
      { titulo: 'Comparar aquisição', corpo: 'Em Comparar aquisição ajustas entrada, prazo, TAN e valor residual e vês compra, crédito, leasing e renting lado a lado, com o modo mais barato assinalado. Clicar num modo usa-o como referência no resultado principal.', alvo: { texto: 'Comparar aquisição' } },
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
      { titulo: 'Valor diário, dias e meses', corpo: 'No ticket de refeição, o Valor Diário, os dias úteis por mês e os meses por ano definem o custo anual. Se o valor exceder o limite isento da modalidade, o simulador assinala o excedente tributável logo no formulário.', alvo: { texto: 'Valor Diário (€)' } },
      { titulo: 'Notas legais do tipo', corpo: 'A caixa legal muda com o tipo de ticket: limites diários e anuais isentos, percentagem dedutível em IRC (no de refeição, 60% — art. 43.º do CIRC) e referências legais. Lê-a antes de prometer poupança ao cliente.', alvo: { texto: '60% dedutível em IRC' } },
      { titulo: 'Poupança anual', corpo: 'Nos resultados, a Poupança Anual vs. Equivalente Salarial mostra quanto a empresa (e o colaborador) poupam face a dar o mesmo valor em salário, por trabalhador e no total do ano.', alvo: { texto: 'Poupança Anual vs. Equivalente Salarial' } },
      { titulo: 'Poupança em Segurança Social', corpo: 'O cartão Poupança em Segurança Social separa a poupança patronal (23,75%) da do trabalhador (11%) — é aqui que se vê a maior parte do ganho do ticket face ao salário.', alvo: { texto: 'Poupança em Segurança Social' } },
      { titulo: 'Dedutibilidade em IRC', corpo: 'O cartão Dedutibilidade em IRC mostra o custo total dos tickets e quanto é dedutível na empresa, incluindo a majoração extra de 40% no ticket de infância quando se aplica.', alvo: { texto: 'Dedutibilidade em IRC' } },
      { titulo: 'Ticket vs. salário', corpo: 'O quadro final compara o custo com o ticket contra o custo equivalente como salário (com Segurança Social), o excedente tributável acima do limite e a taxa de poupança face ao equivalente salarial.', alvo: { texto: 'Ticket vs. Equivalente Salarial' } },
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
      { titulo: 'Rendimento mensal', corpo: 'Indica o Rendimento Mensal: para serviços são os honorários; para venda de bens, o lucro. É esta a base sobre a qual se aplicam os 70% ou os 20% e depois os 21,4%.', alvo: { texto: 'Rendimento Mensal (€)' } },
      { titulo: 'Tipo de rendimento', corpo: 'Prestação de Serviços usa base de 70% do rendimento; Venda de Bens usa apenas 20%. Escolher mal o tipo muda a contribuição para mais do triplo — confirma a atividade do cliente.', alvo: { texto: 'Tipo de Rendimento' } },
      { titulo: 'Ajuste da base', corpo: 'Se já contribuíste sobre base diferente, o Ajuste da base (%) sobe ou baixa a base entre −25% e +25%, em escalões de 5% — útil para simular escalões que a Segurança Social pode atribuir.', alvo: { texto: 'Ajuste da base (%)' } },
      { titulo: 'Acumulação com dependente', corpo: 'Quem acumula trabalho independente com trabalho por conta de outrem e tem rendimento relevante mensal igual ou superior a 4×IAS contribui só sobre o excesso — marca a opção neste caso.', alvo: { texto: 'Acumula com trabalho dependente' } },
      { titulo: 'Regras 2026', corpo: 'A caixa REGRAS 2026 resume tudo: bases de 70%/20%, mínimo de 20 €/mês mesmo sem rendimentos, teto de 12×IAS, pagamento trimestral (janeiro, abril, julho, outubro) e a isenção do primeiro ano.', alvo: { texto: 'REGRAS 2026 (CRCSPSS)' } },
      { titulo: 'Detalhes do cálculo', corpo: 'Nos resultados, Detalhes do Cálculo mostra base, taxa de 21,4%, mínimo, contribuição dedutível em IRS (100%, em Categoria B) e o líquido mensal e anual depois da contribuição.', alvo: { texto: 'Detalhes do Cálculo' } },
    ],
  },

  diagnostico: {
    titulo: 'Diagnóstico de Autonomia',
    intro: 'Rácios financeiros a partir dos dados do PreviSa: autonomia financeira, margem líquida e meses de autonomia — o "estado de saúde" da empresa.',
    acao: 'Abre o PreviSa do cliente — os rácios usam os dados de lá.',
    passos: [
      { titulo: 'Autonomia financeira', corpo: 'Percentagem do ativo financiada por capitais próprios. Quanto maior, menos dependente de dívida. Valores saudáveis acima de ~30%.', alvo: { texto: 'Autonomia Financeira' } },
      { titulo: 'Margem líquida', corpo: 'Resultado líquido sobre o volume de negócios — diz quanto sobra de cada euro vendido depois de todos os custos e impostos.', alvo: { texto: 'Rentabilidade' } },
      { titulo: 'Meses de autonomia', corpo: 'Quantos meses a empresa consegue operar só com a tesouraria atual, sem novas receitas — o clássico teste de sobrevivência. O painel de resultados em direto atualiza-se a cada número que escreves.', alvo: { texto: 'Resultados em direto' } },
      { titulo: 'Tesouraria', corpo: 'O pilar Tesouraria pede ativo corrente, passivo corrente, disponibilidades e custo fixo mensal. É daqui que sai a liquidez geral e os meses de autonomia.', alvo: { texto: 'Tesouraria' } },
      { titulo: 'Dependência', corpo: 'O pilar Dependência mede a faturação do maior cliente, o financiamento externo e o total de fontes de financiamento — concentrações acima de 40% num cliente acendem alerta.', alvo: { texto: 'Dependência' } },
      { titulo: 'Maturidade operacional', corpo: 'P5 não são números: processos documentados, software de gestão, equipa que opera sem o gerente, baixa dependência pessoal e reporting mensal. Marca só o que já está implementado.', alvo: { texto: 'Maturidade Operacional' } },
      { titulo: 'Score global e radar', corpo: 'Em direto, o radar e o Score Global (0 a 5) resumem os cinco pilares — Financeira, Tesouraria, Rentabilidade, Dependência e Operacional — com selo Forte, Moderado ou Fraco.', alvo: { texto: 'Score Global' } },
      { titulo: 'Alertas de risco', corpo: 'Quando um rácio passa o limite, surge um Alerta de Risco automático: tesouraria abaixo de 1, cliente dominante, autonomia abaixo de 25% ou score global inferior a 3/5, por exemplo.', alvo: { texto: 'Alertas de Risco' } },
      { titulo: 'Indicadores e conclusão', corpo: 'Indicadores Calculados lista autonomia, liquidez, margem, meses de autonomia, concentração e dependência com semáforo. A Análise Conclusiva fecha com a leitura final e os pilares onde intervir primeiro.', alvo: { texto: 'Indicadores Calculados' } },
    ],
  },

  imoveis: {
    titulo: 'Imóveis na Empresa',
    intro: 'Simula a aquisição de imóveis pela empresa (vs. pessoalmente) — com as vantagens de proteção patrimonial e os custos de transmissão.',
    acao: 'Introduz o valor do imóvel para comparar comprar na empresa vs a título pessoal.',
    passos: [
      { titulo: 'Valor e tipo de imóvel', corpo: 'Define o valor de aquisição e o tipo de imóvel (habitação, comércio/serviços, outros) — cada tipo tem regras de IMT e imposto de selo diferentes.', alvo: { texto: 'Valor do Imóvel (€)' } },
      { titulo: 'Proteção patrimonial', corpo: 'Imóvel da empresa fica protegido de credores pessoais do sócio — uma das grandes vantagens de comprar pela sociedade.', alvo: { texto: 'Tipo de Uso' } },
      { titulo: 'Custos de transmissão', corpo: 'O simulador compara em tempo real os custos (IMT, selo, registo) de comprar pela empresa vs. a título pessoal — o resultado muda assim que alteras o valor.', alvo: { texto: 'Resultados em direto' } },
      { titulo: 'Horizonte e setor', corpo: 'O Horizonte de Investimento (curto ou longo prazo) e o Setor de Atividade inclinam a recomendação: turismo e alojamento local pesam para arrendamento; prazos longos favorecem a entrada em espécie.', alvo: { texto: 'Horizonte de Investimento' } },
      { titulo: 'Preferências registadas', corpo: 'As opções sobre liquidez mensal das rendas, reforço dos capitais próprios e apoios PT2030 entram na ponderação — são elas que fazem a recomendação pender para um lado ou para o outro.', alvo: { texto: 'Precisa de liquidez mensal das rendas' } },
      { titulo: 'A recomendação', corpo: 'Em direto, o banner diz Recomendado: Arrendamento/Comodato ou Entrada em Espécie (ou análise neutra), sempre “Com base nas respostas acima” — muda as respostas e a recomendação muda.', alvo: { texto: 'Com base nas respostas acima' } },
      { titulo: 'Arrendamento ou comodato', corpo: 'O cartão Arrendamento/Comodato mostra custo inicial zero, renda anual estimada e IRS sobre rendas, com prós (sem custos de transmissão, flexibilidade) e contras (sem reforço de balanço, incerteza de renovação).', alvo: { texto: 'Arrendamento / Comodato' } },
      { titulo: 'Entrada em espécie', corpo: 'O cartão Entrada em Espécie soma IMT estimado, imposto de selo e custo inicial total, e mostra reforço de balanço e depreciação fiscal anual — com proteção do imóvel face a credores pessoais do sócio.', alvo: { texto: 'Entrada em Espécie' } },
      { titulo: 'Pontos a validar', corpo: 'Antes de decidir, percorre os Pontos a Validar Antes de Decidir: VPT, IMI, hipoteca, pacto social e IVA — e o aviso de restrições quando há apoios PT2030 ativos, que pode condicionar a transmissão.', alvo: { texto: 'Pontos a Validar Antes de Decidir' } },
    ],
  },

  imt: {
    titulo: 'Simulador de IMT',
    intro: 'Calcula o IMT e o Imposto de Selo na compra de imóveis, incluindo isenções (habitação própria e permanente, IMT Jovem) e prédios urbanos.',
    acao: 'Introduz o valor e a finalidade para ver o IMT e o imposto de selo.',
    passos: [
      { titulo: 'Valor e tipo de imóvel', corpo: 'Escolha o valor e a finalidade (habitação, comércio, terrenos…). As taxas de IMT são progressivas e por escalões.', alvo: { texto: 'Valor de Aquisição (€)' } },
      { titulo: 'Isenções', corpo: 'Isenção de IMT e selo na compra de habitação própria e permanente (com limites de valor) e reduções do IMT Jovem.', alvo: { texto: 'Primeira habitação (HPP)' } },
      { titulo: 'Resultado em direto', corpo: 'O simulador devolve automaticamente o IMT, o imposto de selo (0,8% + taxas adicionais conforme o caso) e o custo total da aquisição — atualiza-se a cada alteração.', alvo: { texto: 'Resultados em direto' } },
      { titulo: 'Tipo de imóvel', corpo: 'A categoria muda tudo: Habitação Própria e Permanente, habitação secundária/investimento, prédio urbano para comércio ou serviços e prédio rústico têm escalões e taxas diferentes.', alvo: { texto: 'Tipo de Imóvel' } },
      { titulo: 'Localização', corpo: 'Continente, Madeira e Açores não pagam o mesmo: nas regiões autónomas os escalões são 25% mais elevados. Escolhe onde fica o imóvel, não onde vives.', alvo: { texto: 'Localização' } },
      { titulo: 'Idade do comprador', corpo: 'Para o IMT Jovem importa a Idade do Comprador: até aos 35 anos, na primeira habitação própria e permanente, há isenção total ou redução parcial — o simulador assinala a elegibilidade.', alvo: { texto: 'Idade do Comprador' } },
      { titulo: 'IMT, selo e total', corpo: 'Nos resultados, os três cartões lado a lado — IMT (com a taxa ou “Isento”), Imposto de Selo e Total Impostos — são o número para apresentar ao cliente antes da escritura.', alvo: { texto: 'Total Impostos' } },
      { titulo: 'Detalhe e base legal', corpo: 'O Detalhe do Cálculo abre valor de aquisição, IMT, selo de 0,8% e valor total (sem notário, registos nem IMI). A Base Legal mostra o fundamento e os limites do IMT Jovem aplicáveis.', alvo: { texto: 'Detalhe do Cálculo' } },
      { titulo: 'Outros custos', corpo: 'A Estimativa de Outros Custos de Aquisição junta escritura, registo predial e comissão imobiliária estimados — para o cliente não confundir “total de impostos” com custo final da compra.', alvo: { texto: 'Estimativa de Outros Custos de Aquisição' } },
    ],
  },

  salario: {
    titulo: 'Simulador de Salário Líquido',
    intro: 'Do bruto ao líquido: IRS (retenção na fonte, com IRS Jovem e estado civil), Segurança Social (11%) e subsídios — incluindo o custo total para o empregador.',
    acao: 'Preenche o bruto anual e o estado civil para ver o líquido mês a mês.',
    passos: [
      { titulo: 'Salário e estado civil', corpo: 'Bruto mensal, Estado Civil (solteiro, casado — 1 titular ou casado — 2 titulares) e número de dependentes. Estes três campos definem a tabela de retenção aplicada — sem estado civil e dependentes certos, o líquido sai errado.', alvo: { texto: 'Salário Bruto Mensal (€)' } },
      { titulo: 'Localização', corpo: 'Continente, Madeira ou Açores: a região muda as tabelas de retenção. Nos Açores o resultado é uma estimativa assinalada como tal; na Madeira aplicam-se as tabelas próprias.', alvo: { texto: 'Localização' } },
      { titulo: 'Subsídios e duodécimos', corpo: 'Subsídios de férias e Natal (pagos juntos ou em duodécimos) alteram a retenção e o líquido mensal. Com duodécimos são 12 recibos em vez de 14, com retenção repartida pelos meses.', alvo: { texto: 'Duodécimos' } },
      { titulo: 'Subsídio de alimentação', corpo: 'Valor diário, dias por mês e tipo de pagamento (cartão eletrónico ou dinheiro/transferência): os limites isentos são diferentes — €10,46/dia em cartão e €6,15/dia em dinheiro. O excedente acima do limite entra para IRS e SS.', alvo: { texto: 'Subsídio de Alimentação' } },
      { titulo: 'Seguro de acidentes de trabalho', corpo: 'A taxa do Seguro Acidentes de Trabalho (%) ronda em média 1% do salário bruto e é obrigatória por lei. Entra no custo total para o empregador — ajustar aqui muda o custo real do colaborador.', alvo: { texto: 'Seguro Acidentes de Trabalho (%)' } },
      { titulo: 'Composição mensal', corpo: 'Nos resultados, a Composição Mensal abre o mês linha a linha: salário bruto, duodécimos de férias/Natal quando aplicável, SS do trabalhador (11%), retenção de IRS com a tabela usada e líquido final.', alvo: { texto: 'Composição Mensal' } },
      { titulo: 'Custo para o empregador', corpo: 'O Custo para o Empregador soma TSU patronal de 23,75%, seguro de acidentes e subsídio de alimentação (com a parte tributável assinalada) — o custo total mensal e anual real do colaborador.', alvo: { texto: 'Custo para o Empregador' } },
      { titulo: 'IRS Jovem e deficiência', corpo: 'Se elegível, o benefício do IRS Jovem (≤35 anos) reduz a retenção e aparece como linha própria no resultado. A Pessoa com deficiência e dependentes/cônjuge com deficiência aplicam tabelas e parcelas adicionais próprias.', alvo: { texto: 'IRS Jovem (≤35 anos)' } },
      { titulo: 'Líquido mensal em destaque', corpo: 'O Salário Líquido Mensal em destaque no topo dos resultados é o número do contrato — com o subsídio incluído, o equivalente anual e o número de recibos (12 ou 14).', alvo: { texto: 'Salário Líquido Mensal' } },
      { titulo: 'Perspectiva anual', corpo: 'A Perspectiva Anual (14 remunerações) resume bruto, SS anual, IRS retido anual e líquido anual em quatro cartões — para comparar propostas salariais anuais sem converter à mão.', alvo: { texto: 'Perspectiva Anual (14 remunerações)' } },
      { titulo: 'Exportar em PDF', corpo: 'O resultado atualiza-se sozinho à medida que alteras os valores; Descarregar PDF gera o documento da simulação com a identidade do escritório para entregar ao cliente (só disponível quando os dados obrigatórios estão completos).', alvo: { texto: 'Descarregar PDF' } },
    ],
  },

  irs: {
    titulo: 'Simulador de IRS',
    intro: 'Apuramento do IRS anual: rendimento coletável, coleta (escalões 2026), deduções à coleta, retenções e o resultado final (a pagar ou reembolso).',
    acao: 'Preenche os rendimentos para ver se fica a pagar ou com reembolso.',
    passos: [
      { titulo: 'Agregado familiar', corpo: 'Tributação individual ou conjunta, região fiscal, dependentes (com escalões até 3 anos e 4–6 anos), família monoparental e Concelho de residência — o concelho traz o benefício municipal automático, visível na dica do campo.', alvo: { texto: 'Agregado familiar' } },
      { titulo: 'Rendimento coletável', corpo: 'Por cada sujeito passivo: rendimento bruto de trabalho, contribuições obrigatórias e retenção na fonte. É sobre este rendimento que se aplicam as deduções específicas (ex: €4.587,09 na Categoria A em 2026) antes da coleta.', alvo: { texto: 'Rend. trabalho bruto (€)' } },
      { titulo: 'Categoria B', corpo: 'Se houver atividade independente, escolhe Categoria B — regime: simplificado com coeficiente (prestação de serviços difere de venda de bens) ou contabilidade organizada (Anexo C). No simplificado, as despesas documentadas só contam para a regra dos 15% acima de €27.360.', alvo: { texto: 'Categoria B — regime' } },
      { titulo: 'Deduções à coleta', corpo: 'Despesas de saúde, educação, habitação, lares e dependentes reduzem a coleta — até aos limites legais por categoria.', alvo: { texto: 'Despesas dedutíveis (anuais)' } },
      { titulo: 'Rendimentos adicionais', corpo: 'Nos anexos E/F/G: capitais e dividendos (englobados contam só 50%), prediais (rendas — taxa autónoma ou englobamento, com redução para habitação permanente) e mais-valias, com reinvestimento em habitação própria quando aplicável.', alvo: { texto: 'Rendimentos adicionais (anexos E/F/G)' } },
      { titulo: 'Retenções, PPC e perdas', corpo: 'O que já foi retido na fonte e os pagamentos por conta (€) abatem ao imposto devido. Junta ainda perdas a recuperar de rendimentos anteriores e, se precisares, o override do benefício municipal em vez do valor do concelho.', alvo: { texto: 'Pagamentos por conta (€)' } },
      { titulo: 'Resultado', corpo: 'Estimativa de reembolso ou IRS a pagar logo no topo, com o escalão que coube ao rendimento e a taxa efetiva — o número que o cliente quer saber, com as regras 2026.', alvo: { texto: 'Estimativa de reembolso' } },
      { titulo: 'Distribuição do rendimento', corpo: 'A barra Distribuição do rendimento global reparte o rendimento entre deduções, IRS e líquido — a fotografia rápida de para onde vai cada euro do rendimento global.', alvo: { texto: 'Distribuição do rendimento global' } },
      { titulo: 'Apuramento Modelo 3', corpo: 'O Apuramento — Modelo 3 abre o cálculo campo a campo, com código e descrição de cada linha; passar o rato sobre uma linha mostra a explicação. O fecho diz Valor a receber (reembolso) ou Imposto a pagar.', alvo: { texto: 'Apuramento — Modelo 3' } },
      { titulo: 'Resumo e simulação “E se…”', corpo: 'O Resumo junta rendimento global, coletável, coleta total, deduções, retenções, coleta líquida e consignação de 1%. Em E se…, os sliders (rendimento ajustado, dependentes adicionais, pensões) mostram Novo apurado e Variação em tempo real.', alvo: { texto: 'E se…' } },
      { titulo: 'Nota final', corpo: 'É uma estimativa segundo o CIRS 2026 — não substitui a liquidação oficial da Autoridade Tributária. Usa-a para planear com o cliente, não como declaração final.', alvo: { texto: 'não substitui a liquidação oficial' } },
    ],
  },

  previsa: {
    titulo: 'Simulador PreviSa (IRC)',
    intro: 'Previsão de IRC/Modelo 22 para o período: parte-se do resultado contabilístico, ajusta-se (acréscimos e deduções) e apura-se a matéria coletável e o imposto.',
    acao: 'Preenche o ponto de partida para apurar o IRC estimado do período.',
    passos: [
      { titulo: 'Identificação e regime', corpo: 'Separador Identificação: NIF, período e designação social da empresa. Logo abaixo, o Regime Fiscal — geral, Madeira, Açores ou interioridade — com PME (taxa reduzida nos primeiros €50.000), regime simplificado de IRC e a derrama municipal do concelho da sede.', alvo: { texto: 'Identificação da Empresa' } },
      { titulo: 'Rendimentos e RAI', corpo: 'No separador Rendimentos, ou calculas o RAI a partir da demonstração de resultados (contas de rendimentos 71–79 e gastos, com imposto diferido 8122) ou introduzes o 701 diretamente. O RAI calculado alimenta o campo 708 do Q07.', alvo: { texto: 'Rendimentos Contabilísticos' } },
      { titulo: 'Ponto de partida', corpo: 'Resultado contabilístico (ou lucro tributável do exercício anterior) + acréscimos e deduções extracontabilísticas — o coração do apuramento.', alvo: { texto: 'Q07 Apuramento' } },
      { titulo: 'Acréscimos e deduções Q07', corpo: 'Abre A Acrescer (campos 709–804) para lançares encargos não dedutíveis e outras correções extracontabilísticas, e A Deduzir (754–775) para os abatimentos legais. Os cartões finais mostram 778 — Lucro Tributável ou 777 — Prejuízo Fiscal.', alvo: { texto: 'Total acréscimos' } },
      { titulo: 'Matéria coletável', corpo: 'Sobre o lucro tributável aplicam-se os prejuízos fiscais dedutíveis (com limites) e a taxa de IRC por ano (2026: 20% continente + derrama).', alvo: { texto: 'Q09 Mat. Coletável' } },
      { titulo: 'Prejuízos fiscais em detalhe', corpo: 'O cartão PREJUÍZOS FISCAIS reconcilia o saldo na AT com o lucro antes da dedução, o limite legal (65% ou 75%) e o deduzido na simulação — por regime e, expandindo, por ano de origem (Ano, Apurado, Já deduzido, Saldo, Elegível). Os benefícios fiscais deduzidos na matéria coletável fecham o Q09.', alvo: { texto: 'PREJUÍZOS FISCAIS' } },
      { titulo: 'Prejuízos por ano de origem', corpo: 'Os prejuízos fiscais são deduzidos por ordem de antiguidade (regra FIFO) — o simulador respeita os limites por ano de origem.', alvo: { texto: 'TA' } },
      { titulo: 'TA de viaturas e outras', corpo: 'No separador TA, Adicionar viatura cria um cartão por viatura (combustível, custo histórico e encargos do período) com a TA calculada. Abaixo ficam as outras tributações autónomas — despesas não documentadas, representação, ajudas de custo, pagamentos a paraísos fiscais — e as retenções do art. 88.º n.º 12 que abatem ao total.', alvo: { texto: 'Adicionar viatura' } },
      { titulo: 'Imposto final', corpo: 'IRC + derrama estadual + derrama municipal, menos retenções e pagamentos por conta → IRC a pagar ou a recuperar.', alvo: { texto: 'Q10 Cálculo' } },
      { titulo: 'Pagamentos e correções Q10', corpo: 'Em Pagamentos e Deduções entram PEC (só saldo antigo dedutível), retenções na fonte, pagamentos por conta e adicionais (PAC) e DTJI por convenções. Outras Correções (IRC de períodos anteriores, reposição de benefícios, juros) fecha o cálculo até ao total a pagar (367) ou a recuperar (368).', alvo: { texto: 'Pagamentos e Deduções' } },
      { titulo: 'Alertas e validação', corpo: 'O PreviSa avisa quando há valores inconsistentes (ex: prejuízo que excede o limite). A secção Validação CIRC trata de RETGS, alterações de capital superiores a 50%, métodos indiretos e atividades parcialmente isentas antes de fechares o cenário.', alvo: { texto: 'Validação CIRC' } },
      { titulo: 'Resumo, PPC e documento', corpo: 'Em direto, o Resumo IRC reúne lucro, matéria coletável, coleta, derramas, deduções e total. O Gestor PPC estima as prestações do ano seguinte (e avisa quando o 3.º PPC deve ser suspenso); Descarregar PDF gera a folha única com a marca do escritório e Limpar simulação repõe os valores.', alvo: { texto: 'Resumo IRC' } },
    ],
  },

  legal: {
    titulo: 'Base Legal & Referências',
    intro: 'A fundamentação jurídica por trás de cada cálculo: artigos do CIRS, CIRC e CIVA com os valores aplicados. Para confirmares qualquer número.',
    acao: 'Procura o artigo que quiseres confirmar (CIRS, CIRC, CIVA).',
    passos: [
      { titulo: 'Enquadramentos e contabilidade organizada', corpo: 'Art. 28.º CIRS / Art. 86.º-A CIRC — limiar dos €200.000 que obriga a contabilidade organizada (ENI ou sociedade).', alvo: { texto: 'Art. 28.º CIRS / Art. 86.º-A CIRC' } },
      { titulo: 'Isenção de IVA', corpo: 'Art. 53.º CIVA — isenção até €15.000 de volume de negócios no ano anterior. Confirme se o cliente se enquadra. A secção de IVA junta ainda as taxas em vigor no continente e os limites de dedução em viaturas (art. 21.º).', alvo: { texto: 'Art. 53.º CIVA' } },
      { titulo: 'IRC', corpo: 'Art. 6.º CIRC — incidência e territorialidade do IRC, base de todo o PreviSa.', alvo: { texto: 'Art. 6.º CIRC' } },
      { titulo: 'Regimes de IVA, CAE e arquivo', corpo: 'Depois dos regimes de apuramento: Regimes de IVA e Resumo de Obrigações por Regime, o bloco CAE & Atividades Isentas (art. 9.º CIVA) e os Documentos Contabilísticos & Prazos de Arquivo — quanto tempo guardar o quê. O cartão do regime do cliente ativo fica marcado “Cliente Atual”.', alvo: { texto: 'Regimes de IVA' } },
      { titulo: 'IRS: escalões e deduções', corpo: 'Escalões de IRS 2026 (art. 68.º), IRS Jovem (art. 12.º-B), regime simplificado ENI (art. 31.º), dedução por dependentes (art. 78.º-A) e retenção na fonte de Categoria B — os artigos por trás do simulador de IRS.', alvo: { texto: 'Escalões de IRS 2026 (Art. 68.º CIRS)' } },
      { titulo: 'Taxas de IRC e TA', corpo: 'Taxas IRC (art. 87.º), Tributação Autónoma (art. 88.º) e Limites de Depreciação Fiscal (DR 25/2009 + OE 2026) — as taxas exatas que o PreviSa aplica a cada euro de matéria coletável e de viatura.', alvo: { texto: 'Taxas IRC — Art. 87.º CIRC' } },
      { titulo: 'Segurança Social', corpo: 'TSU dos trabalhadores por conta de outrem, SS independente (CRCSPSS), o Cálculo Trimestral na Prática, dívidas e planos prestacionais da AT/SS e o Resumo Comparativo de todos os tipos de contribuinte.', alvo: { texto: 'Segurança Social (SS)' } },
      { titulo: 'Tickets e benefícios', corpo: 'Um bloco por tipo — Restaurant, Infância, Educação, Saúde, Oferta e Car — com requisitos, limites diários/anuais e tratamento em IRS, SS e IRC de cada benefício laboral.', alvo: { texto: 'Tickets / Benefícios Laborais' } },
      { titulo: 'IMT e imposto de selo', corpo: 'Habitação Própria e Permanente no continente, outras taxas IMT (CIMT art. 17.º), IMT Jovem (art. 11.º-A, OE 2026) e Imposto de Selo (verba 1.1) — com os limites de valor de cada escalão.', alvo: { texto: 'IMT — Imposto Municipal sobre Transmissões (CIMT)' } },
      { titulo: 'Salário líquido e tabelas 2026', corpo: 'Taxas SS de TCO, as Tabelas de Retenção na Fonte 2026 integrais (continente e Madeira, expansíveis), subsídio de alimentação (art. 2.º n.º 3 CIRS), outros encargos obrigatórios do empregador e o Salário Mínimo Nacional 2026.', alvo: { texto: 'Salário Líquido — Trabalhador por Conta de Outrem' } },
      { titulo: 'Imóveis na empresa e fontes', corpo: 'Arrendamento/Comodato versus Entrada em Espécie com o respetivo regime fiscal. No fim, o Índice de Referências Legislativas e as Fontes Web Consultadas (validação OE 2026) — navega entre blocos pelo Índice Legal no lado esquerdo.', alvo: { texto: 'Imóveis na Empresa — Enquadramento Fiscal' } },
    ],
  },

  'office-settings': {
    titulo: 'Definições do Escritório',
    intro: 'A identidade e os custos do escritório: dados da empresa, contabilista responsável, funcionários e honorários. Usados nos documentos e propostas.',
    acao: 'Confirme os dados do escritório — entram automaticamente nos documentos.',
    passos: [
      { titulo: 'Dados do escritório', corpo: 'Nome, NIF, contactos e morada — aparecem automaticamente nos documentos e propostas gerados.', alvo: { texto: 'Dados do Escritório' } },
      { titulo: 'Contabilista responsável', corpo: 'Diretor técnico/contabilista certificado que assina — incluído na declaração de responsabilidade.', alvo: { texto: 'Contabilista' } },
      { titulo: 'Funcionários e honorários', corpo: 'No separador Tabela de Honorários: mensalidade base por tipo de entidade, colaboradores incluídos no valor base e acréscimo por funcionário adicional, majoração a partir de cada mínimo de faturação e o catálogo de serviços extra (os marcados Default entram por defeito na proposta).', alvo: { texto: 'Tabela de Honorários' } },
      { titulo: 'Logo e cor primária', corpo: 'Em Identidade Visual: carrega o logo (PNG, JPG, SVG ou WebP — o sistema otimiza automaticamente; fundo transparente recomendado), vê a pré-visualização, substitui ou remove. A Cor primária do branding personaliza cabeçalhos de propostas, contratos e PDFs. Sem logo, os documentos mostram o nome do escritório no canto (nunca um “360” genérico).', alvo: { texto: 'Cor primária do branding' } },
      { titulo: 'Apresentação do escritório', corpo: 'Ano de fundação e A sua história (2–4 frases) abrem a proposta comercial antes do preço — a apresentação que prepara o cliente no onboarding.', alvo: { texto: 'Apresentação do Escritório' } },
      { titulo: 'Identificação legal', corpo: 'Tipo de Outorgante (Contabilista Certificado a título individual ou Sociedade de Contabilidade) muda os rótulos: nome ou firma, NIF/NIPC, Nº Cédula Profissional e, nas sociedades, inscrição na OCC, representante legal e contabilista responsável.', alvo: { texto: 'Identificação Legal' } },
      { titulo: 'Contactos e sede', corpo: 'Morada / Sede Profissional, código postal, localidade, telefone, email e website — os contactos que saem nos documentos do escritório.', alvo: { texto: 'Contactos & Sede' } },
      { titulo: 'Pagamentos e foro', corpo: 'IBAN para Pagamento de Honorários (mostrado na proposta e na minuta) e Foro da Comarca (cláusula 9.ª do contrato). As alterações são guardadas automaticamente, sem botão de guardar.', alvo: { texto: 'Pagamentos & Jurídico' } },
      { titulo: 'Exportar a tabela de honorários', corpo: 'O botão Exportar tabela de honorários descarrega a tabela completa em Excel — mensalidades, escalões, serviços extra e exemplos por tipo de entidade — com a cor do escritório.', alvo: { texto: 'Exportar tabela de honorários' } },
      { titulo: 'Serviços extra', corpo: 'O Catálogo de Serviços Extra define nome, descrição e preço mensal de cada serviço adicional, com a coluna Default a marcar os que entram por defeito nas propostas. Adicionar junta uma linha nova ao catálogo.', alvo: { texto: 'Catálogo de Serviços Extra' } },
      { titulo: 'Exportar cópia de segurança', corpo: 'No separador Cópia de segurança, Exportar gabinete gera um único ficheiro com clientes, obrigações, tarefas, documentos e cofre — com o cofre cifrado — para guardar ou mudar de computador.', alvo: { texto: 'Exportar gabinete' } },
      { titulo: 'Restaurar uma cópia', corpo: 'Em Restaurar a partir de uma cópia: escolhe o ficheiro, confirma a prévia (nome e data de criação) e repõe os registos neste gabinete. Nada é apagado: o que já existe é substituído pelo conteúdo do ficheiro.', alvo: { texto: 'Restaurar a partir de uma cópia' } },
    ],
  },

  historico: {
    titulo: 'Histórico de Simulações',
    intro: 'Todas as simulações guardadas do cliente, com resumo e data — para comparar cenários ou restaurar um estado anterior.',
    acao: 'Restaura uma simulação anterior para comparar cenários.',
    passos: [
      { titulo: 'Simulações guardadas', corpo: 'Cada simulação guardada aparece aqui associada ao cliente selecionado, com o nome do simulador, a data, o resumo calculado e os valores-chave em chips. O selo Auto marca as guardadas automaticamente ao simular.', alvo: { sel: '[data-view="historico"]' } },
      { titulo: 'Restaurar', corpo: 'Abrir repõe a simulação no seu simulador: o perfil e o estado voltam ao momento em que foi guardada — ideal para comparar cenários antes/depois de uma alteração.', alvo: { sel: '[data-view="historico"]' } },
      { titulo: 'Eliminar do histórico', corpo: 'O lixo elimina o registo depois de pedires Confirmar? — a simulação sai do histórico deste cliente e não pode ser restaurada.', alvo: { texto: 'Confirmar?' } },
      { titulo: 'Ainda sem simulações', corpo: 'Se o cliente ainda não tem nada, a página vazia explica: ao preencheres um simulador, a simulação fica guardada automaticamente aqui.', alvo: { texto: 'Ainda não há simulações guardadas' } },
      { titulo: 'Sem cliente selecionado', corpo: 'Sem empresa aberta, o histórico não tem dono: abre uma empresa na Lista de Empresas para veres as simulações dela.', alvo: { texto: 'Sem cliente selecionado' } },
    ],
  },

  exportar: {
    titulo: 'Relatórios e Documentos',
    intro: 'Geração de documentos do cliente: escolhe a empresa, depois o documento (balanço, DR, fluxos, declaração, ata…) e exporta em Word/PDF ou Excel.',
    acao: 'Gera o primeiro documento — por exemplo, o Balanço ou a Demonstração de Resultados.',
    passos: [
      { titulo: '1 · Empresa', corpo: 'Escolha o cliente a que o documento diz respeito — os dados vêm do perfil e do PreviSa dele.', alvo: { texto: '1 · Empresa' } },
      { titulo: '2 · Documento', corpo: 'Seleciona o documento: em Demonstrações, Balanço, Demonstração dos Resultados por Naturezas, Alterações no Capital Próprio, Fluxos de Caixa e Síntese; em Encerramento, Ata de Assembleia Geral, Declaração de Responsabilidade e o PDF do Previsão.', alvo: { texto: '2 · Documento' } },
      { titulo: 'Categorias e estado real', corpo: 'As tabs Demonstrações, Encerramento e Pacote cliente trocam a lista de documentos. O selo em cada item (Preenchido, Parcial ou Modelo) reflete os dados reais da empresa escolhida — não é um adorno.', alvo: { texto: 'Pacote cliente' } },
      { titulo: 'Modelo 22', corpo: 'O PreviSa gera o resumo do Modelo 22 numa folha, com os resultados e valores finais — pronto a enviar para o cliente ou para a AT.', alvo: { texto: 'Imprimir / Guardar PDF' } },
      { titulo: 'Editar na folha', corpo: 'A pré-visualização é editável: Clica em qualquer texto da folha e edita diretamente antes de descarregar — nome, datas e notas saem como escreveres, sem voltares atrás.', alvo: { texto: 'Clica em qualquer texto da folha' } },
      { titulo: 'Descarregar o Previsão', corpo: 'No documento Previsão — Modelo 22 (PDF), Descarregar PDF gera a folha única com total de rendimentos, gastos, matéria coletável e IRC liquidado + TA. Sem valores no Previsão, o documento sai a zeros — o aviso tem o atalho Abrir o Previsão.', alvo: { texto: 'Descarregar PDF' } },
      { titulo: 'Branding do escritório', corpo: 'Se os dados do escritório estiverem incompletos, o aviso diz que os documentos saem com o branding genérico em vez do teu nome e logo — Preencher Definições do Escritório resolve em um minuto.', alvo: { texto: 'branding genérico' } },
      { titulo: 'Sem empresas', corpo: 'Sem empresas criadas, esta página não tem matéria: cria primeiro um cliente na Lista de Empresas e volta aqui para o documentar.', alvo: { texto: 'Ainda não há empresas' } },
    ],
  },

  hub: {
    titulo: 'Menu do Cliente',
    intro: 'O ponto de entrada do cliente ativo: acesso rápido ao perfil, simuladores, documentos e histórico.',
    acao: 'Escolha uma ferramenta e comece a trabalhar com o cliente.',
    passos: [
      { titulo: 'Navegação do cliente', corpo: 'A partir daqui saltas diretamente para qualquer ferramenta do cliente ativo — perfil, simuladores, histórico e documentos.', alvo: { sel: '[data-view="hub"]' } },
      { titulo: 'Voltar à lista', corpo: 'A lista de empresas continua a um clique — o menu do cliente é só um atalho, nunca uma página à parte.', alvo: { sel: '[data-view="hub"]' } },
      { titulo: 'Cliente ativo', corpo: 'O “A trabalhar em” e o nome grande confirmam em que cliente estás: tudo o que fizeres a partir daqui — simuladores, documentos, histórico — fica guardado neste cliente.', alvo: { texto: 'A trabalhar em' } },
      { titulo: 'Perfil do Cliente', corpo: 'O cartão grande abre a ficha completa: identificação, dados empresariais, fiscais & família, custos e objetivos — a base que alimenta todos os simuladores.', alvo: { texto: 'Perfil do Cliente' } },
      { titulo: 'Simuladores', corpo: 'A grelha Simuladores reúne as ferramentas do cliente ativo — do Enquadramento Fiscal ao Previsão (IRC), passando por viaturas, tickets, SS, diagnóstico, imóveis, IMT, salário e IRS.', alvo: { texto: 'Simuladores' } },
      { titulo: 'Escolher um simulador', corpo: 'Cada cartão abre o simulador correspondente já com o cliente carregado e o estado da última sessão. O resumo de cada cartão diz o que a ferramenta responde antes de abrires.', alvo: { texto: 'Enquadramento Fiscal' } },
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
      { titulo: 'Começar pelo essencial', corpo: 'Esta galeria é a porta de entrada do dia a dia do escritório: o cartão grande no topo abre o Mapa Fiscal, que costuma ser o primeiro quadro do dia. Tudo o que fizeres aqui fica sincronizado para toda a equipa.', alvo: { texto: 'Centro de operação' } },
      { titulo: 'Todas as funções', corpo: 'Por baixo tens a grelha completa — Visão geral do cliente, Mapa Geral, contabilidade, RH, Equipa, Tarefas, Agenda, Obrigações, Cofre e Lixeira. Cada cartão mostra um resumo do que a ferramenta faz antes de entrares.', alvo: { texto: 'Funções do Gabinete' } },
    ],
  },

  'gab-visao-geral': {
    titulo: 'Visão geral do cliente',
    intro: 'Ficha 360 do cliente: dados, situação, tarefas, prazos, alertas e histórico — tudo o que precisa para trabalhar com o cliente.',
    acao: 'Completa a ficha e acompanha as tarefas e prazos.',
    passos: [
      { titulo: 'Resumo', corpo: 'Dados do cliente, NIF, CAE, regime e equipa responsável. O cabeçalho da ficha tem ainda os botões PDF (a ficha completa em documento) e Editar — e as abas internas (Visão geral, Tarefas, Documentos, Contactos, Acessos, Obrigações, Histórico, Equipa, Notas) organizam o resto da página.', alvo: { texto: 'Resumo da empresa' } },
      { titulo: 'Situação', corpo: 'Estado documental, IVA, contabilidade e salários — com dots de estado.', alvo: { texto: 'Situação atual' } },
      { titulo: 'Alertas', corpo: 'Avisos de documentação e despesas a acompanhar — com o botão para adicionar novos alertas e Resolver quando estiverem tratados.', alvo: { texto: 'Alertas' } },
      { titulo: 'Obrigações do cliente', corpo: 'O cartão Obrigações lista as obrigações ativas deste cliente (ativas/total) com + Nova para acrescentar uma (ex.: Modelo 30). O que está marcado aqui aparece no Quadro e nos mapas — é daqui que nascem as colunas.', alvo: { texto: 'O que está marcado aparece no Quadro e nos mapas.' } },
      { titulo: 'IUC e IMI', corpo: 'Cada veículo/prédio no cartão IUC e IMI gera os alertas do ano pelas datas legais: tipo, matrícula ou prédio, mês de aniversário e valor anual. Os valores são os que introduzires — a AT não tem consulta por API — e o Subutilizador AT guarda-se no Cofre.', alvo: { texto: 'IUC e IMI' } },
      { titulo: 'Tarefas principais', corpo: 'As tarefas deste cliente no topo da ficha, com estado (Por fazer, Em curso, Atrasada, Concluída) e prazo. + Nova cria uma tarefa já ligada ao cliente; Ver todas abre o quadro de tarefas do gabinete.', alvo: { texto: 'Tarefas principais' } },
      { titulo: 'Próximos prazos', corpo: 'Os vencimentos que se aproximam, separados entre Em atraso e A seguir, com ações por linha: Resolver, Entregue ou Dispensar — e + Alerta para criar um prazo novo sem passar pelas Obrigações.', alvo: { texto: 'Próximos prazos' } },
      { titulo: 'Orientações à equipa', corpo: 'A faixa Orientações à equipa é a nota permanente do cliente para quem o vai tratar a seguir — contexto, cuidados e estado das coisas. Editar atualiza para toda a equipa.', alvo: { texto: 'Orientações à equipa' } },
      { titulo: 'Documentos, contactos e acessos', corpo: 'No fundo da ficha: Documentos importantes (ficheiros do cliente, até 25 MB), Contactos (nome, cargo, telefone e email) e Acessos — estes últimos só com permissão de cofre, com atalho para abrir o Cofre.', alvo: { texto: 'Documentos importantes' } },
      { titulo: 'Histórico de ocorrências', corpo: 'O Histórico / Últimas ocorrências regista o que foi acontecendo com o cliente (+ Ocorrência para registar um contacto, uma entrega ou um problema) — a memória do cliente quando muda de colaborador.', alvo: { texto: 'Histórico / Últimas ocorrências' } },
    ],
  },
  'gab-equipa': {
    titulo: 'Equipa do gabinete',
    intro: 'Gere quem trabalha no gabinete: cria o login, define a password inicial e associa a clientes.',
    acao: 'Cria o primeiro acesso e associa o colaborador a um cliente.',
    passos: [
      { titulo: 'Equipa', corpo: 'Vês todos os colaboradores do gabinete com nome, email, cargo e estado.', alvo: { texto: 'Equipa do gabinete' } },
      { titulo: 'Criar acesso', corpo: 'O dono ou administrador cria Nome completo, Utilizador de entrada (não precisa de ser email) e Password inicial (mínimo 8 caracteres, com letra e número) e escolhe o Cargo. Não é enviado nenhum email: as credenciais mostram-se uma vez no fim — Copiar credenciais e entregar ao colaborador. Depois, Repor password faz-se pelo ícone na tabela.', alvo: { texto: 'Criar acesso' } },
      { titulo: 'Associar a cliente', corpo: 'Escolha responsável, apoio e supervisor por cliente a partir da equipa.', alvo: { texto: 'Associações por cliente' } },
      { titulo: 'Pesquisar e filtrar', corpo: 'A caixa de pesquisa encontra colaboradores por nome, utilizador ou cargo, e o seletor filtra por cargo — incluindo os cargos personalizados criados no gabinete.', alvo: { texto: 'Todos os cargos' } },
      { titulo: 'A tabela da equipa', corpo: 'Colaborador, Utilizador, Cargo, Estado (Ativo ou A preparar — ainda sem primeiro acesso) e Ações: repor password, editar nome ou cargo e remover acesso, por ícones com ajuda ao passar o rato.', alvo: { texto: 'Colaborador' } },
      { titulo: 'Como funciona', corpo: 'A caixa Como funciona fecha a página: o dono cria o utilizador e a password, a pessoa entra diretamente neste gabinete — o email é opcional e só serve para recuperar acesso.', alvo: { texto: 'Como funciona:' } },
      { titulo: 'Gerir cargos', corpo: 'Gerir cargos cria, edita ou apaga cargos personalizados deste gabinete com as suas permissões — o contador mostra quantos colaboradores usa cada cargo. Novo cargo abre o editor de permissões.', alvo: { texto: 'Gerir cargos' } },
    ],
  },
  'gab-agenda': {
    titulo: 'Agenda',
    intro: 'Calendário mensal de tudo o que vence: tarefas e obrigações fiscais juntas. Clica num dia para ver o detalhe e criar novas tarefas.',
    acao: 'Navega no calendário e clica num dia com eventos para ver os detalhes.',
    passos: [
      { titulo: 'Calendário mensal', corpo: 'Vês o mês inteiro (semana de segunda a domingo) com os dias que têm tarefas (âmbar), obrigações (verde) e alertas (vermelho). O dia de hoje fica destacado; no computador os dias com movimento mostram os primeiros itens e “+N mais”, no telemóvel mostram a contagem de cada tipo.', alvo: { sel: '[data-guia="agenda-mes"]' } },
      { titulo: 'Detalhe do dia', corpo: 'Ao clicar num dia, vê à direita todas as tarefas, obrigações e alertas desse dia — com cliente, prioridade/tipo e estado. Sem itens, o painel convida a criar uma tarefa para esse dia.', alvo: { sel: '[data-guia="agenda-dia"]' } },
      { titulo: 'Navegação', corpo: 'Muda de mês com as setas ou volta a "Hoje" num clique. A agenda é live — outra colaboradora vê logo o que criares.', alvo: { texto: 'Hoje' } },
      { titulo: 'Legenda', corpo: 'A Legenda fecha a leitura: Tarefas, Obrigações fiscais e Alertas têm cada um a sua cor nos dias do calendário — para distinguires trabalho interno de vencimentos fiscais num olhar.', alvo: { texto: 'Legenda' } },
    ],
  },


  'gab-tarefas': {
    titulo: 'Tarefas',
    intro: 'O quadro Kanban do gabinete: A fazer / Em curso / Feito / Atrasada. Cada tarefa pode ter cliente, prazo, prioridade e responsável.',
    acao: 'Crie uma tarefa com prazo e mude-a de coluna — veja como fica instantâneo.',
    passos: [
      { titulo: 'A lista por urgência e estado', corpo: 'As tarefas são uma tabela ordenada por urgência e estado — Tarefa, Cliente, Prioridade, Estado, Vencimento, Ação. A linha de estado resume o mês e a contagem; os selos mostram o estado interno (todo, doing, done, atrasada) de cada tarefa.', alvo: { texto: 'Vencimento' } },
      { titulo: 'Criar tarefa', corpo: 'Nova tarefa abre o formulário: Título*, descrição, Cliente (ou “Sem cliente (gabinete)”), Vencimento, tipo (Tarefa, Obrigação ou Lembrete), prioridade e estado inicial. Guardar tarefa grava no gabinete e aparece logo na lista.', alvo: { texto: 'Nova tarefa' } },
      { titulo: 'Obrigações automáticas', corpo: 'As obrigações fiscais geradas dos clientes aparecem na lista com o selo Fiscal e prioridade “—”, marcáveis como Entregue — não precisas de as criar à mão.', alvo: { sel: '[data-guia="tarefas-board"]' } },
      { titulo: 'Pesquisar e filtrar', corpo: 'A pesquisa encontra tarefas por título ou cliente; os seletores filtram por cliente, estado (A fazer, Em curso, Feito, Atrasada) e prioridade (Urgente a Baixa). Sem resultados, o aviso manda limpar os filtros ou criar uma nova tarefa.', alvo: { texto: 'Todas prioridades' } },
      { titulo: 'Ações por linha e arquivadas', corpo: 'Cada linha muda de estado com os botões Feito, A fazer ou Em curso, e tem editar/apagar. Arquivar tira a tarefa da lista; em Arquivadas (n) podes Restaurar — as arquivadas não contam nos filtros das ativas.', alvo: { texto: 'Arquivar' } },
    ],
  },

  'gab-obrigacoes': {
    titulo: 'Obrigações',
    intro: 'O calendário fiscal do gabinete: IVA, PPC, IES e Modelo 22 por cliente e por mês — para nunca falhar uma entrega.',
    acao: 'Navega nos meses e marca uma obrigação como entregue.',
    passos: [
      { titulo: 'Mês e cliente', corpo: 'Escolhe o mês no seletor (AAAA-MM) — o contador diz quantos vencimentos há nesse mês — e filtra por cliente. A lista mostra só o mês do vencimento; o período em si vive nos mapas.', alvo: { texto: 'Todos clientes' } },
      { titulo: 'A tabela de vencimentos', corpo: 'Vencimento, Obrigação, Cliente, Tipo, Estado e Ação. Nas obrigações dos clientes, Entregue confirma a entrega e Dispensar marca ⊘ Não se aplica; nas linhas do calendário fiscal, o selo Referência apenas indica o prazo legal (sem botão).', alvo: { texto: 'Entregue' } },
      { titulo: 'Calendário fiscal', corpo: 'Cada cliente gera IVA, PPC, Modelo 22 e IES com prazos reais. Aqui vê-se o calendário com vencimento, obrigação, cliente, tipo e estado — dá para filtrar e marcar como entregue.', alvo: { texto: 'Calendário fiscal 2026' } },
      { titulo: 'De onde vêm os prazos', corpo: 'O calendário inclui as obrigações fiscais nacionais de 2026 importadas do ficheiro events (7).ics; as obrigações de cada cliente são geradas automaticamente ao criar ou editar a ficha. Tudo fica guardado e atualizado ao vivo para a equipa.', alvo: { texto: 'events (7).ics' } },
    ],
  },




  'gab-cofre': {
    titulo: 'Cofre',
    intro: 'Senhas e acessos do escritório, cifrados no browser. Revelar pede a passphrase do cofre — uma vez por sessão.',
    acao: 'Guarda o primeiro acesso.',
    passos: [
      { titulo: 'Guardar acesso', corpo: 'Título, categoria (AT/SS/Banco/…), cliente opcional, utilizador e password. A password é cifrada antes de sair do browser.', alvo: { texto: 'Adicionar' } },
      { titulo: 'Encontrar e revelar', corpo: 'Pesquisa por título, cliente ou utilizador. Para ver a password de uma entrada, usa o ícone do olho e introduz a passphrase: fica desbloqueado até fechar o separador. A vista fica registada na auditoria.', alvo: { texto: 'Pesquisar passwords' } },
      { titulo: 'O formulário do acesso', corpo: 'Ao adicionar ou editar: Título*, categoria (AT, SS, Banco, Email, E-fatura, Outro), cliente, Utilizador, Site / URL, Password (opcional se guardares imagem) e Nota. Sem cliente, o acesso é do gabinete inteiro.', alvo: { texto: 'Site / URL' } },
      { titulo: 'Detalhe e cópias rápidas', corpo: 'Ao selecionar uma entrada, o detalhe mostra Nome de utilizador, Site, Palavra-passe, Nota e a imagem associada — com copiar utilizador/password sem revelar, e Editar, Eliminar ou Partilhar no rodapé.', alvo: { texto: 'Palavra-passe' } },
      { titulo: 'Mapa de códigos cifrado', corpo: 'Em Mapa de códigos / imagem guardas a fotografia do cartão de códigos: é comprimida (máx. 300 KB) e cifrada com a passphrase do cofre antes de sair do browser, com Substituir e Eliminar na entrada.', alvo: { texto: 'Mapa de códigos / imagem' } },
      { titulo: 'Reciclagem de imagens', corpo: 'O botão Reciclagem abre as imagens eliminadas dos acessos: Restaurar repõe a imagem na entrada; apagar definitivo não tem volta. Entradas vazias antigas podem ser limpas em lote a partir da barra superior.', alvo: { texto: 'Reciclagem' } },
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
      { titulo: 'Motor', corpo: 'Gasóleo, gasolina, híbrido, híbrido plug-in, elétrico, hidrogénio, GPL ou GNV: o motor muda a taxa de tributação autónoma e a dedução do IVA do combustível — elétricos e plug-in têm regras próprias.', alvo: { texto: 'Motor' } },
      { titulo: 'Regime da compra', corpo: 'Compra nova com IVA, bens em 2.ª mão ou locação/leasing/renting — cada regime tem tratamento fiscal próprio de IVA e de custo aceite.', alvo: { texto: 'Regime de IVA' } },
      { titulo: 'Atividade e regime tributário', corpo: 'A Atividade (geral, transporte de mercadorias, táxi, TVDE, rent-a-car, escola de condução) e o Regime tributário (Empresa — IRC ou ENI — IRS) completam o enquadramento: há atividades com isenções próprias de IVA.', alvo: { texto: 'Atividade' } },
      { titulo: 'Preço', corpo: 'O Preço (s/ IVA) é o campo obrigatório: sem preço, o comparador fica em espera. Confirma se o valor é sem IVA — com IVA incluído por engano, todo o comparativo sai inflacionado.', alvo: { texto: 'Preço (s/ IVA)' } },
      { titulo: 'Encargos anuais', corpo: 'Manutenção, seguro e combustível anuais (com IVA) alimentam o custo total e a TA. O botão N/A desativa o encargo que não se aplica — no renting, manutenção e seguro podem já estar na mensalidade.', alvo: { texto: 'Encargos anuais (com IVA)' } },
      { titulo: 'IVA recuperável', corpo: 'O resultado mostra o IVA que a empresa recupera e o custo depois de impostos. (Aparece depois de indicar o preço.)', alvo: { sel: '[data-guia="aquisicao-resultado"]' } },
      { titulo: 'Comparar os quatro modos', corpo: 'Em Comparar aquisição ajustas entrada, prazo, TAN e valor residual e vês compra, crédito, leasing e renting: mensalidade, custo total, custo líquido após IVA, gasto aceite fiscalmente, IVA recuperável e TA — com o modo mais barato assinalado.', alvo: { texto: 'Comparar aquisição' } },
      { titulo: 'A recomendação', corpo: 'Quando há preço, a caixa Recomendação: indica o modo mais barato, o custo líquido após IVA e o gasto aceite fiscalmente. Clicar no nome de um modo usa-o como referência no resultado principal.', alvo: { texto: 'Recomendação:' } },
      { titulo: 'Exportar a comparação', corpo: 'O botão Descarregar PDF no topo gera a comparação completa com a identidade do escritório — está sempre ativo, mesmo antes de comparares os modos.', alvo: { texto: 'Descarregar PDF' } },
    ],
  },

  custos: {
    titulo: 'Custos Diferidos',
    intro: 'Reparte um gasto (ou um proveito) por vários anos: o simulador calcula o reconhecimento de cada ano e o saldo a 31 de dezembro.',
    acao: 'Introduza um seguro anual e veja o valor diferido no fim do ano.',
    passos: [
      { titulo: 'O que é um custo diferido', corpo: 'Gasto pago antecipadamente (ou proveito recebido antes) que pertence a mais do que um período contabilístico. Dá-lhe um nome na Descrição — ex.: “Seguro de responsabilidade civil 2026” — para reconheceres o contrato no mapa.', alvo: { texto: 'Descrição' } },
      { titulo: 'Gasto ou proveito', corpo: 'O Tipo decide o sinal contabilístico: Gasto pago antecipadamente gera um ativo por diferimento; Proveito recebido antecipadamente gera um passivo. Escolhe conforme o contrato real.', alvo: { texto: 'Gasto pago antecipadamente' } },
      { titulo: 'Datas do contrato', corpo: 'Data de início e Data de termo definem o período; a termo tem de ser posterior ao início. Se faltar alguma data, a caixa de aviso âmbar diz exatamente o que falta preencher.', alvo: { texto: 'Data de início' } },
      { titulo: 'Valor total', corpo: 'O Valor total (€) é o montante do contrato a repartir — sem valor, não há mapa. O cálculo é por dias corridos, com o primeiro e o último dia incluídos; o último ano absorve as diferenças de arredondamento.', alvo: { texto: 'Valor total (€)' } },
      { titulo: 'Totais do contrato', corpo: 'Os cartões no topo dos resultados mostram Total de dias do contrato, Valor por dia e Anos abrangidos — a conferência rápida antes de leres a tabela por ano.', alvo: { texto: 'Total de dias' } },
      { titulo: 'Mapa por ano', corpo: 'A tabela por ano mostra os dias em cada exercício e o valor Reconhecido nesse ano, com a linha de Total a fechar com o valor do contrato.', alvo: { texto: 'Reconhecido' } },
      { titulo: 'Saldo a diferir', corpo: 'A segunda tabela — Saldo a 31 de dezembro / Diferido — diz quanto fica por reconhecer no fim de cada ano ("Fim de {ano}"): é o valor que transita para o balanço do ano seguinte.', alvo: { texto: 'Saldo a 31 de dezembro' } },
      { titulo: 'Exportar', corpo: 'O botão Descarregar PDF leva o mapa com o cabeçalho do escritório.', alvo: { texto: 'Descarregar PDF' } },
    ],
  },

  proposta: {
    titulo: 'Proposta de Honorários',
    intro: 'A proposta comercial completa: gerar o texto a partir dos dados do cliente e da tabela de honorários, editar os cartões e publicar o link ou o PDF de uma página. Para o documento formal pronto a imprimir, usa o Pacote do cliente.',
    acao: 'Gera o texto, abre a proposta e publica o link para o cliente.',
    passos: [
      { titulo: 'Nova proposta', corpo: 'Começa em Nova proposta: o texto nasce dos dados do escritório, do cliente e da tabela de honorários. Para o documento pronto a imprimir, usa depois Pacote do Cliente → Proposta de Honorários.', alvo: { texto: 'Nova proposta' } },
      { titulo: 'Dados do escritório em falta', corpo: 'Se faltarem nome, NIF, cédula ou morada, o aviso diz que a proposta vai sair incompleta — Completar agora leva-te às Definições do Escritório antes de gerares.', alvo: { texto: 'Completar agora' } },
      { titulo: 'Cliente e as 4 perguntas', corpo: 'Escolhe o cliente (ou Versão geral do escritório, sem cliente) e responde às 4 perguntas ligadas a este cliente: setor, dimensão em pessoas, faturação anual e objetivo a 12 meses.', alvo: { texto: '4 perguntas — ficam ligadas a este cliente' } },
      { titulo: 'Gerar e copiar para o Gamma', corpo: 'Gerar texto monta a proposta; Copiar + abrir Gamma copia e abre o Gamma pronto a colar. O preço é sempre o da tabela de honorários — a nota fica por baixo dos botões.', alvo: { texto: 'Gerar texto' } },
      { titulo: 'As minhas propostas', corpo: 'Cada proposta gerada fica na lista com título, cliente, data e selo de link ativo quando publicado. Abrir entra no editor de cartões; Copiar link copia o endereço público se já existir.', alvo: { texto: 'As minhas propostas' } },
      { titulo: 'Publicar, Gamma ou PDF', corpo: 'Na barra do editor: o tema (Claro, Escuro, Marca) muda o aspeto; Publicar gera o link só-leitura (ou Atualizar link se já existir); PDF · 1 página imprime a síntese de uma folha; o menu Gamma copia o texto estruturado.', alvo: { texto: 'Publicar' } },
      { titulo: 'Lista de cards', corpo: 'À esquerda, os cards numerados por tipo — Capa, Secção, Lista, Números, Preço, Plano e Contacto. Arrasta para reordenar ou usa Subir/Descer; Adicionar card junta um bloco novo do tipo escolhido.', alvo: { texto: 'Adicionar card' } },
      { titulo: 'Editar o card', corpo: 'O inspector da direita edita o card ativo: Título, Subtítulo e Texto, mais os Itens (Juntar acrescenta rótulo, valor e nota). O centro mostra o card tal como sai no link e no PDF. O preço do card Preço é sempre o calculado pelos honorários.', alvo: { texto: 'Subtítulo' } },
      { titulo: 'O link publicado', corpo: 'Ao publicar, o modal Proposta publicada dá o link só-leitura com expiração: Copiar, Abrir link ou Enviar por email para o cliente — e Revogar link invalida-o quando quiseres.', alvo: { texto: 'Proposta publicada' } },
    ],
  },

  'gab-dashboard': {
    titulo: 'Mapa Fiscal',
    intro: 'Grelha JAN–DEZ por cliente: cada célula marca se a obrigação desse mês está concluída.',
    acao: 'Marque um mês como concluído e confirme que fica gravado.',
    passos: [
      { titulo: 'Filtros recolhíveis', corpo: 'A barra Filtros abre clientes e pesquisa, gestor, grupo, ano e obrigações — e recolhe quando não precisas dela, com o selo a mostrar quantos filtros estão ativos. O botão Limpar repõe tudo.', alvo: { texto: 'Filtros' } },
      { titulo: 'Uma linha por cliente', corpo: 'Cada cliente tem a sua linha, expansível (+/−) para mostrar as suas obrigações; as colunas são os 12 meses do ano. O ícone numa linha abre as obrigações só daquele cliente.', alvo: { sel: '[data-guia="dashboard-mapa"]' } },
      { titulo: 'Marcar o mês', corpo: 'Clicar na célula alterna: — neutro, ✓ concluído (verde) e ⊘ não se aplica. Grava logo no gabinete.', alvo: { texto: 'JAN' } },
      { titulo: 'Gerir as obrigações do quadro', corpo: 'O painel Gerir obrigações do quadro decide o que aparece: âmbito Todas as empresas (global) ou só uma empresa, adicionar obrigações novas (ex.: Modelo 30) e Repor. Adicionar/apagar é permanente e cada alteração fica gravada.', alvo: { texto: 'Gerir obrigações' } },
      { titulo: 'Expandir, imprimir e PDF', corpo: 'No rodapé: Imprimir e Exportar PDF levam o quadro tal como está no ecrã (com logo e cor do escritório); Expandir todos e Colapsar todos abrem ou fecham as obrigações de todos os clientes de uma vez.', alvo: { texto: 'Exportar PDF' } },
      { titulo: 'Legenda e gravação', corpo: 'A legenda fecha o ciclo: ✓ Concluído, ⊘ Não se aplica, — Sem registo. Cada clique grava logo em Firestore e atualiza ao vivo para toda a equipa; nas obrigações trimestrais, os meses fora de mar/jun/set/dez ficam bloqueados em ⊘.', alvo: { texto: 'Sem registo' } },
    ],
  },

  'gab-mapa-controlo': {
    titulo: 'Mapa de contabilidade',
    intro: 'As 7 fases da contabilidade por cliente, mês a mês: documento, vendas, compras, salários, AFT, reconciliação e balancete.',
    acao: 'Percorra o mapa de um cliente e marque a primeira fase como concluída.',
    passos: [
      { titulo: 'Nº Mapa e ano', corpo: 'O Nº Mapa é o número deste mapa no gabinete e o Ano escolhe o exercício. Logo ao lado, Imprimir e Exportar CSV no topo levam o mapa como está filtrado.', alvo: { texto: 'Nº Mapa' } },
      { titulo: 'Filtros', corpo: 'Trimestre (reduz as colunas de meses), pesquisa por cliente, Gestor e Grupo na segunda linha — e Limpar filtros para voltar a ver tudo. Os filtros vivem numa barra recolhível, como nos outros mapas.', alvo: { texto: 'Trimestre' } },
      { titulo: 'As 7 fases por cliente', corpo: 'Ao expandir um cliente, as linhas são os 7 pilares — Gestão de Documentos, Vendas, Compras, Salários, AFT, Banco e Balancete, cada um com a sua cor. Cada célula alterna — → ✓ → ⊘ e grava logo; pilares trimestrais bloqueiam os meses fora de mar/jun/set/dez em ⊘.', alvo: { texto: 'Tipo de tarefa' } },
      { titulo: 'Pilares à medida', corpo: 'Gerir pilares abre o painel global: nome curto e completo, Adicionar e Repor os 7 originais. Os pilares visíveis são um filtro global do mapa — cada alteração grava logo.', alvo: { texto: 'Gerir pilares' } },
      { titulo: 'Exportar', corpo: 'Imprimir e Exportar CSV levam o mapa tal como está no ecrã; no rodapé tens também Exportar PDF e Expandir todos / Colapsar todos para abrir todos os clientes de uma vez.', alvo: { texto: 'Exportar CSV' } },
      { titulo: 'Estado e regime de IVA', corpo: 'A terceira linha filtra por Estado (✓ Concluído, ⊘ Não se aplica) e por Regime IVA (Isenção 53, Trimestral, Mensal) — útil para encontrar só os clientes em falta num regime.', alvo: { texto: 'Regime IVA' } },
      { titulo: 'Pilares por empresa', corpo: 'Pilares por empresa abre o editor com Âmbito: Gabinete (todos os clientes) ou só uma empresa com pilares próprios. Gravar aplica de imediato — o contador “visíveis” confirma quantos pilares ficaram.', alvo: { texto: 'Pilares por empresa' } },
    ],
  },

  'gab-mapa-rh': {
    titulo: 'Mapa RH',
    intro: 'Controlo mensal de RH por cliente: salários, tickets, guia IRS, DMR-AT, DMR-SS e encargos.',
    acao: 'Escolha um cliente e marque uma entrega de RH do mês.',
    passos: [
      { titulo: 'Nº Mapa RH e ano', corpo: 'O Nº Mapa RH e o Ano abrem a barra, com Imprimir e Exportar CSV já no topo para levares o mapa filtrado como está no ecrã.', alvo: { texto: 'Nº Mapa RH' } },
      { titulo: 'Filtros', corpo: 'Trimestre, Pilar de RH, pesquisa por cliente, Gestor e Grupo reduzem a lista — com Limpar filtros para voltar ao mapa completo. A barra é recolhível, como nos outros mapas.', alvo: { texto: 'Pesquisar cliente' } },
      { titulo: 'Os 6 pilares de RH', corpo: 'Ao expandir um cliente, as linhas são as seis entregas de RH — Salários, Carregamento Ticket, Guia IRS, DMR-AT, DMR-SS e Pagamentos de encargos. As colunas são os meses; cada célula alterna — → ✓ → ⊘ e grava logo.', alvo: { texto: 'Gerir pilares' } },
      { titulo: 'Estado e regime de IVA do cliente', corpo: 'Filtra por Estado (✓ Concluído, ⊘ Não se aplica) e pelo Regime IVA do cliente para encontrares só as empresas com entregas de RH em falta num mês ou num regime.', alvo: { texto: 'Regime IVA do cliente' } },
      { titulo: 'Pilares por empresa', corpo: 'Gerir pilares altera a lista global do mapa (com Repor dos 6 originais); Pilares por empresa escolhe o Âmbito — gabinete inteiro ou só uma empresa — e grava de imediato.', alvo: { texto: 'Pilares por empresa' } },
      { titulo: 'Exportar', corpo: 'Imprimir, Exportar CSV e Exportar PDF (no rodapé) levam o mapa como está; Expandir todos e Colapsar todos abrem ou fecham todos os clientes de uma vez.', alvo: { texto: 'Exportar CSV' } },
    ],
  },

  'gab-mapa-geral': {
    titulo: 'Mapa Geral',
    intro: 'Uma tabela por mês com Fiscal, contabilidade e RH juntos.',
    acao: 'Escolha um mês, marque uma célula e confirme que fica gravado.',
    passos: [
      { titulo: 'Fiscal, Contabilidade e RH numa tabela', corpo: 'Clientes nas linhas; obrigações escolhidas do mês nas colunas, com os mesmos dados das tabs separadas.', alvo: { texto: 'Mapa Geral' } },
      { titulo: 'Um mês de cada vez', corpo: 'A tabela mostra só o mês escolhido. As setas avançam e recuam um mês, o seletor salta direto para qualquer mês e o campo de ano é editável — o título confirma sempre o “Mês de ano” em ecrã.', alvo: { texto: 'Janeiro' } },
      { titulo: 'Estados das células', corpo: 'Cada célula alterna: — neutro, ✓ concluído (verde) e ⊘ não se aplica. Nos meses trimestrais que não se aplicam, o ⊘ aparece automaticamente.', alvo: { texto: 'Sem registo' } },
      { titulo: 'Escolher obrigações', corpo: 'Os Filtros abrem a lista de obrigações a mostrar como colunas; a escolha fica gravada.', alvo: { texto: 'Filtros' } },
      { titulo: 'Todas ou nenhuma por área', corpo: 'No painel de Filtros, cada área (Fiscal, Contabilidade, RH) tem os botões Todas e Nenhuma — para montares o mês só com, por exemplo, as obrigações de RH sem percorrer obrigação a obrigação.', alvo: { texto: 'Nenhuma' } },
      { titulo: 'Imprimir o mês', corpo: 'O botão Imprimir no topo gera o mapa do mês em papel/PDF com o cabeçalho do escritório — a mesma tabela que vês, com os estados e a legenda.', alvo: { texto: 'Imprimir' } },
      { titulo: 'Sem obrigações escolhidas', corpo: 'Se desligares tudo, a tabela avisa: Nenhuma obrigação escolhida — abre os Filtros e escolhe as obrigações deste mês. Sem clientes para o filtro ativo, o aviso é Sem clientes para mostrar.', alvo: { texto: 'Nenhuma obrigação escolhida' } },
    ],
  },

  'gab-lixeira': {
    titulo: 'Lixeira',
    intro: 'Tudo o que é apagado fica aqui. Restaurar devolve o registo; apagar definitivamente é só para administradores.',
    acao: 'Restaure um registo apagado para confirmar que volta ao sítio.',
    passos: [
      { titulo: 'O que cai na lixeira', corpo: 'Clientes, tarefas, obrigações, contactos, alertas, ocorrências e documentos apagados ficam aqui — cada linha com o seu selo de Tipo — até serem restaurados ou purgados. Vazia, a página diz “Lixeira vazia — nada apagado.”', alvo: { texto: 'O que apagas fica aqui' } },
      { titulo: 'Ler a tabela', corpo: 'As colunas são Tipo, Registo, Cliente, Apagado (data) e Ações. O cliente aparece como “—” quando o registo era de gabinete e não de uma empresa.', alvo: { texto: 'Tipo' } },
      { titulo: 'Restaurar', corpo: 'Restaurar devolve o registo à lista original, com os dados como estavam quando foi apagado.', alvo: { texto: 'Restaurar' } },
      { titulo: 'Apagar definitivo', corpo: 'Só administradores podem apagar definitivamente, e não há volta a dar depois de confirmar.', alvo: { texto: 'Apagar definitivo' } },
      { titulo: 'Esvaziar e limpar órfãs', corpo: 'Esvaziar lixeira (só administradores e só com registos) purga tudo de uma vez. Limpar órfãs remove apenas os registos presos a clientes já apagados de vez — aparece quando há órfãs e tens permissão.', alvo: { texto: 'Esvaziar lixeira' } },
    ],
  },

  contabilidade: {
    titulo: 'Contabilidade',
    intro: 'Livro de lançamentos por empresa: plano de contas, balancete, fechos, auditoria, exportação SAF-T (PT) 1.04_01 e cópias de segurança.',
    acao: 'Configura o exercício, publica um lançamento equilibrado e descarrega o SAF-T.',
    passos: [
      { titulo: 'Novo lançamento', corpo: 'Escolhe o diário, a data, o tipo e o número do documento; preenche pelo menos uma linha a débito e uma a crédito com o mesmo total e publica. Campos com asterisco são obrigatórios.', alvo: { texto: 'Novo lançamento' } },
      { titulo: 'Movimentos publicados', corpo: 'Cada movimento publicado fica imutável. Para corrigir, usa Reverter movimento: é criado um novo movimento com os débitos e créditos trocados e o original mantém-se.', alvo: { texto: 'Movimentos publicados' } },
      { titulo: 'Balancete', corpo: 'O Balancete mostra abertura, movimentos e fechos por conta, com as integradoras a somar as subcontas. Podes mostrar só as contas com valores.', alvo: { texto: 'Balancete' } },
      { titulo: 'Plano de contas', corpo: 'O Plano de contas distingue GR (1.º grau), GA (integradora) e GM (movimento). Só contas GM recebem lançamentos e cada uma leva o código de taxonomia SNC.', alvo: { texto: 'Plano de contas' } },
      { titulo: 'Exercício e aberturas', corpo: 'Em Exercício e aberturas preenches os dados do cabeçalho SAF-T, os saldos de abertura (equilibrados) e fechas os meses que já não devem receber movimentos.', alvo: { texto: 'Exercício e aberturas' } },
      { titulo: 'Auditoria', corpo: 'A Auditoria guarda quem fez o quê e quando: publicações, reversões, fechos, configuração, exportações e restauros.', alvo: { texto: 'Trilha de auditoria' } },
      { titulo: 'SAF-T e arquivo', corpo: 'Em SAF-T e arquivo a aplicação valida tudo antes de deixar descarregar o XML 1.04_01. Também podes descarregar e restaurar cópias de segurança JSON.', alvo: { texto: 'Descarregar SAF-T (XML)' } },
    ],
  },
};
