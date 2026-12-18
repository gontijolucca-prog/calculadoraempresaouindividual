/**
 * Dicionário de explicações curtas para o rato passar por cima (GlobalTips).
 *
 * Regras de escrita (pedido do Lucca): português de Portugal claro, direto —
 * a frase explica a coisa sem jargão desnecessário e sem qualquer rótulo
 * sobre quem está a ler. Cada entrada é UMA frase curta que responde a
 * "o que é isto / para que serve".
 *
 * A procura é tolerante: ignora maiúsculas, acentos e pontuação, e casa
 * por palavras completas (a chave mais longa ganha).
 */

export const REQUIRED_TIP = 'Campo obrigatório: tens de preencher para continuar.';
export const DISABLED_GENERIC_TIP = 'Ainda não dá para usar. Primeiro completa o que falta nesta parte.';
export const GREYED_TIP = 'Está esbatido de propósito: ganha destaque quando passares o rato por cima ou quando fizer sentido usar. Mesmo assim, podes interagir com ele.';

export function normalizeTipText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9%./-]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export const TIP_ENTRIES: ReadonlyArray<readonly [string, string]> = [
  // ── Impostos e valores ──
  ['iva', 'Imposto sobre o consumo pago em quase tudo o que se compra e vende. A empresa cobra-o nas vendas e pode abater o que pagou nas compras.'],
  ['iva dedutível', 'Parte do IVA pago nas compras que a empresa pode abater ao IVA das vendas, conforme as regras do tipo de bem ou serviço.'],
  ['iva recuperável', 'IVA que a empresa pode recuperar (abater) nas compras e encargos, conforme o tipo de bem, serviço ou viatura.'],
  ['irs', 'Imposto anual sobre o rendimento das pessoas: salários, pensões e outros rendimentos pessoais.'],
  ['irc', 'Imposto anual sobre o lucro das empresas. Calcula-se depois de gastos e correções previstos na lei.'],
  ['imt', 'Imposto pago quando se compra um imóvel. Calcula-se sobre o preço de compra, com taxas diferentes por tipo e valor.'],
  ['imposto de selo', 'Imposto que aparece em contratos, compras de imóveis e outros atos. Na compra de casa é normalmente 0,8% do valor.'],
  ['iuc', 'Imposto anual sobre veículos. Paga-se por cada viatura, conforme emissões e cilindrada.'],
  ['imi', 'Imposto anual sobre imóveis. Incide sobre o valor patrimonial do prédio, definido pela AT.'],
  ['tsu', 'Contribuição da empresa para a Segurança Social por cada trabalhador. Junta-se ao salário para dar o custo total.'],
  ['segurança social', 'Sistema que recebe contribuições e paga pensões e apoios. Empresas e trabalhadores contribuem sobre os salários ou rendimentos.'],
  ['tributação autónoma', 'Imposto extra sobre certos gastos da empresa, como viaturas de passageiros. É um custo acrescido, não um gasto normal dedutível.'],
  ['ta', 'Abreviatura de tributação autónoma: imposto extra sobre certos gastos da empresa, como viaturas de passageiros.'],
  ['ppc', 'Pagamentos por conta: adiantamentos do imposto feitos durante o ano, em julho, setembro e dezembro. Abatem ao imposto final.'],
  ['pagamentos por conta', 'Adiantamentos do imposto feitos durante o ano. Depois são descontados no imposto final da declaração.'],
  ['pac', 'Pagamento adicional por conta, para empresas com volume de negócios elevado. É mais um adiantamento do imposto.'],
  ['modelo 22', 'Declaração anual do IRC da empresa, onde se apura o imposto final do ano.'],
  ['modelo 3', 'Declaração anual de IRS das pessoas, onde se juntam rendimentos, deduções e retenções.'],
  ['anexo c', 'Parte da declaração de IRS para rendimentos de trabalho independente em contabilidade organizada.'],
  ['categoria a', 'Rendimentos de trabalho por conta de outrem: o salário mensal de quem trabalha para uma empresa.'],
  ['categoria b', 'Rendimentos de trabalho independente, como recibos verdes ou empresa em nome individual.'],
  ['categoria e', 'Rendimentos de capitais, como juros e dividendos.'],
  ['categoria f', 'Rendimentos de prédios, como rendas recebidas.'],
  ['categoria g', 'Mais-valias e outros ganhos, como o lucro da venda de um bem.'],
  ['habitação própria permanente', 'Casa onde a pessoa vive habitualmente. Tem regras e isenções próprias em IMT e IRS.'],
  ['hpp', 'Habitação própria permanente: a casa onde vives. Tem regras próprias de IMT e de dedução.'],
  ['rai', 'Resultado antes de impostos. É o ponto de partida do cálculo do IRC no PreviSa.'],
  ['lucro tributável', 'Lucro sobre o qual se calcula o IRC, depois das correções previstas na lei.'],
  ['matéria coletável', 'Base final sobre a qual se aplica a taxa de IRC, já depois de prejuízos e benefícios deduzidos.'],
  ['coleta', 'Imposto calculado antes de abater retenções e pagamentos por conta.'],
  ['liquidação', 'Resultado final depois de abater retenções e pagamentos. Pode ser valor a pagar ou a recuperar.'],
  ['retenção na fonte', 'Imposto logo descontado quando recebes. Depois abate ao imposto final na declaração anual.'],
  ['derrama municipal', 'Taxa municipal sobre o lucro da empresa. A percentagem muda com o concelho da sede.'],
  ['derrama estadual', 'Taxa estadual adicional para lucros elevados, prevista no artigo 87.º-A do CIRC.'],
  ['prejuízos fiscais', 'Prejuízos de anos anteriores que podem abater lucros futuros, dentro de limites e prazos.'],
  ['benefícios fiscais', 'Vantagens previstas na lei, como deduções ou taxas reduzidas, quando se cumprem certas condições.'],
  ['regime simplificado', 'Forma de apurar o imposto com coeficientes sobre vendas ou serviços, sem contabilidade completa dos gastos.'],
  ['contabilidade organizada', 'Contabilidade completa de receitas e gastos. O imposto incide sobre o lucro apurado nos livros.'],
  ['transparência fiscal', 'Modelo em que o lucro da sociedade é tributado pessoalmente pelos sócios, e não na empresa.'],
  ['retgs', 'Regime especial para grupos de empresas ligadas, que apuram o IRC em conjunto.'],
  ['regime de iva', 'Forma como a empresa trata o IVA: isenta, normal mensal ou normal trimestral.'],
  ['normal trimestral', 'Regime de IVA com declaração e pagamento de três em três meses.'],
  ['normal mensal', 'Regime de IVA com declaração e pagamento todos os meses.'],
  ['pequenos retalhistas', 'Regime especial de IVA para retalhistas, com regras próprias de compras e vendas.'],
  ['isenção', 'Não se paga aquele imposto naquela situação, porque a lei assim prevê.'],
  ['isento', 'Sem esse imposto naquela situação, por previsão da lei.'],
  ['cae', 'Código que identifica a atividade principal da empresa, usado em estatísticas e enquadramentos.'],
  ['atividade principal', 'Atividade mais importante da empresa, declarada para fins fiscais e estatísticos.'],
  ['nif', 'Número fiscal da pessoa ou empresa. Identifica o contribuinte perante a AT.'],
  ['iban', 'Número da conta bancária no formato europeu, usado para receber e enviar pagamentos.'],
  ['saf-t', 'Ficheiro com a contabilidade exportada do programa. Permite importar os dados do cliente rapidamente.'],
  ['saft', 'Ficheiro com a contabilidade exportada do programa. Permite importar os dados do cliente rapidamente.'],
  ['balancete', 'Lista de saldos de todas as contas num momento. Serve para conferir a contabilidade e preparar declarações.'],
  ['depreciação', 'Perda de valor de um bem ao longo do tempo, como um carro ou equipamento. Parte pode ser gasto fiscal aceite.'],
  ['limite de depreciação', 'Teto do valor que a lei aceita como gasto anual por um bem, como uma viatura.'],
  ['custo de aquisição', 'Preço de compra sem IVA, usado como base para limites e depreciações.'],
  ['valor de aquisição', 'Preço de compra do imóvel ou bem, antes de impostos e custos extra.'],
  ['base de cálculo', 'Valor sobre o qual se aplica uma taxa ou percentagem.'],
  ['encargos', 'Custos ao longo do ano, como manutenção, seguros e combustível.'],
  ['ebitda', 'Resultado operacional antes de juros, impostos, depreciações e amortizações. Mostra a capacidade de gerar dinheiro da atividade.'],
  ['ativo total', 'Tudo o que a empresa possui: dinheiro, equipamentos, imóveis e valores a receber.'],
  ['passivo total', 'Tudo o que a empresa deve: empréstimos, fornecedores e impostos por pagar.'],
  ['capitais próprios', 'Parte da empresa financiada pelos sócios e pelos lucros guardados, sem dívida a terceiros.'],
  ['liquidez', 'Capacidade de pagar contas a curto prazo com o dinheiro disponível.'],
  ['autonomia financeira', 'Parte da empresa financiada pelos sócios e lucros guardados, sem recorrer tanto a dívidas.'],
  ['margem líquida', 'Lucro que sobra de cada euro vendido, depois de gastos e impostos.'],
  ['fluxo de caixa', 'Entradas e saídas de dinheiro num período. Mostra se a empresa tem dinheiro para as contas.'],
  ['fluxos de caixa', 'Entradas e saídas de dinheiro num período. Mostra se a empresa tem dinheiro para as contas.'],
  ['volume de negócios', 'Total de vendas e serviços faturados num período, antes de impostos.'],
  ['faturação', 'Valor total vendido ou prestado num período.'],
  ['rendimento mensal', 'Dinheiro que entra por mês antes de impostos e descontos, conforme o tipo de rendimento.'],
  ['rendimento relevante', 'Base usada para calcular as contribuições da Segurança Social de independentes.'],
  ['coeficiente', 'Percentagem aplicada às vendas ou serviços no regime simplificado para estimar a parte tributável.'],
  ['duodécimos', 'Subsídios de férias e Natal pagos aos poucos, somados a cada mês, em vez de duas vezes por ano.'],
  ['subsídio de alimentação', 'Valor para refeições. Tem limites isentos em IRS e Segurança Social; o excesso é tributado.'],
  ['eni', 'Empresário em nome individual: a pessoa e o negócio são, para impostos, a mesma pessoa.'],
  ['unipessoal lda', 'Sociedade com um só sócio. A empresa e a pessoa são separadas para efeitos legais e fiscais.'],
  ['lda', 'Sociedade por quotas, com um ou mais sócios. Empresa e pessoas são separadas para efeitos legais.'],
  ['phev', 'Veículo híbrido que também carrega na tomada. Tem regras próprias de IVA e de tributação autónoma.'],
  ['gpl', 'Gás de petróleo liquefeito usado como combustível. Tem tratamento fiscal próprio nas viaturas.'],
  ['não residente', 'Pessoa ou empresa fora de Portugal para efeitos fiscais, com regras próprias de imposto.'],
  ['cifrado', 'Texto escondido com uma chave secreta. Sem a chave certa, ninguém consegue lê-lo.'],
  ['cifrada', 'Texto escondido com uma chave secreta. Sem a chave certa, ninguém consegue lê-lo.'],
  ['passphrase', 'Frase secreta que desbloqueia o cofre. Se a perderes, ninguém consegue abrir esses registos.'],
  ['password', 'Texto secreto para entrar. Não o partilhes: serve para abrir a tua conta ou o cofre.'],
  ['palavra-passe', 'Texto secreto para entrar. Não o partilhes: serve para abrir a tua conta ou o cofre.'],
  ['api', 'Ligação automática entre programas para trocar dados sem copiar à mão.'],
  ['nuvem', 'Dados guardados online, acessíveis em qualquer computador com a tua conta.'],
  ['sincronizado', 'Os dados estão iguais em todos os dispositivos da equipa.'],
  ['modelo', 'Texto base já preparado que a app preenche com os dados do cliente.'],
  ['rascunho', 'Versão ainda não final. Podes continuar a editar antes de guardar ou enviar.'],
  ['link ativo', 'Endereço que continua a funcionar para abrir este conteúdo.'],
  ['revogar', 'Cancela o acesso ou o link. Quem o tinha deixa de conseguir abrir.'],
  ['expira', 'Deixa de funcionar depois do prazo indicado.'],

  // ── Palavras do ecrã e ações ──
  ['obrigatório', REQUIRED_TIP],
  ['simular', 'Calcula com os valores que escreveste. Os campos com * são obrigatórios para poderes avançar.'],
  ['atualizar simulação', 'Volta a calcular com os valores que alteraste entretanto.'],
  ['guardar', 'Guarda as alterações feitas neste ecrã.'],
  ['gravar', 'Guarda as alterações feitas neste ecrã.'],
  ['adicionar', 'Cria um registo novo na lista.'],
  ['criar', 'Começa um registo novo.'],
  ['eliminar', 'Apaga de forma definitiva. Não há botão para desfazer depois.'],
  ['apagar', 'Remove o registo. Em muitos ecrãs vai primeiro para a lixeira ou reciclagem; confirma sempre antes de apagar de vez.'],
  ['remover', 'Tira daqui. Em alguns casos apenas sai da lista, sem apagar o conteúdo guardado noutro sítio.'],
  ['editar', 'Abre o formulário para alterares estas informações.'],
  ['concluir', 'Marca como feito ou termina este passo.'],
  ['arquivar', 'Tira da lista principal sem apagar. Fica guardado para poderes repor.'],
  ['restaurar', 'Repõe o registo como estava antes de ser apagado.'],
  ['cancelar', 'Fecha sem guardar as alterações.'],
  ['fechar', 'Fecha esta janela sem aplicar alterações novas.'],
  ['copiar', 'Guarda uma cópia na área de transferência, para colares onde quiseres.'],
  ['mostrar password', 'Mostra a palavra-passe escrita, só para conferires. Volta a esconder quando acabares.'],
  ['ocultar password', 'Esconde a palavra-passe escrita.'],
  ['mostrar passwords', 'Mostra as palavras-passe escritas, só para conferires. Volta a escondê-las quando acabares.'],
  ['ocultar passwords', 'Esconde as palavras-passe escritas.'],
  ['pesquisar', 'Escreve parte do nome ou da palavra para encontrares mais depressa.'],
  ['procurar', 'Escreve parte do nome ou da palavra para encontrares mais depressa.'],
  ['filtros', 'Mostra só os registos que cumprem o que escolheste.'],
  ['filtrar', 'Mostra só os registos que cumprem o que escolheste.'],
  ['exportar', 'Cria um ficheiro com estes dados, para guardares ou partilhares.'],
  ['importar', 'Traz dados de um ficheiro ou de outro programa para dentro da app.'],
  ['imprimir', 'Abre a impressão ou guarda em PDF, conforme o browser.'],
  ['descarregar', 'Guarda o ficheiro neste dispositivo.'],
  ['repor', 'Volta ao estado original ou repõe o que foi apagado, conforme o ecrã.'],
  ['expandir', 'Abre o detalhe para veres mais informação.'],
  ['recolher', 'Fecha o detalhe para veres só o resumo.'],
  ['ampliar', 'Aumenta o tamanho para veres melhor.'],
  ['reduzir', 'Diminui o tamanho.'],
  ['selecionar', 'Marca a opção que queres usar.'],
  ['escolher', 'Marca a opção que queres usar.'],
  ['confirmar', 'Confirma a ação e segue em frente.'],
  ['publicar', 'Torna o conteúdo visível ou partilhável, conforme o ecrã.'],
  ['estado', 'Situação atual do registo: por tratar, em curso ou já feito.'],
  ['prioridade', 'Indica o que deve ser tratado primeiro.'],
  ['vencimento', 'Data limite para tratar ou entregar.'],
  ['prazo', 'Data limite para tratar ou entregar.'],
  ['alerta', 'Aviso para não esqueceres um prazo, documento ou pagamento.'],
  ['tarefa', 'Um trabalho para fazer, com responsável e prazo quando aplicável.'],
  ['obrigação', 'Entrega fiscal ou legal com prazo, como uma declaração ou um pagamento.'],
  ['a trabalhar', 'Cliente selecionado neste momento. Os simuladores e documentos usam os dados dele.'],
  ['cliente ativo', 'Cliente selecionado neste momento. Os simuladores e documentos usam os dados dele.'],
  ['pilar', 'Uma fase ou entrega de trabalho dentro de um mapa, como salários ou balancete.'],
  ['mapa fiscal', 'Quadro por cliente e mês das obrigações fiscais e se já foram entregues.'],
  ['cofre', 'Sítio protegido para guardar palavras-passe e códigos, com o texto escondido.'],
  ['reciclagem', 'Imagens apagadas dos acessos, guardadas para poderes repor ou apagar de vez.'],
  ['lixeira', 'Registos apagados que ainda podem ser repostos. Apagar definitivamente não tem volta.'],
  ['anexo', 'Ficheiro junto ao pedido, como um print do ecrã ou um PDF, para explicar melhor.'],
  ['n/a', 'Não se aplica. Ao marcar, o campo fica desativado porque esse valor não entra no cálculo.'],
  ['não se aplica', 'Não se aplica a este mês ou cliente. Não conta como atraso.'],
  ['sem registo', 'Ainda não foi marcado. Clica para registar o estado.'],
  ['concluído', 'Já está feito ou entregue.'],
];

const SORTED = TIP_ENTRIES
  .map(([k, v]) => ({ k: normalizeTipText(k), v }))
  .filter((e) => e.k.length > 0)
  .sort((a, b) => b.k.length - a.k.length);

/** Explicação para um símbolo isolado (✓, ⊘, —), que a normalização apagaria. */
const SYMBOL_TIPS: Record<string, string> = {
  '✓': 'Já está feito ou entregue.',
  '⊘': 'Não se aplica a este mês ou cliente. Não conta como atraso.',
  '—': 'Ainda não foi marcado. Clica para registar o estado.',
};

/** Procura a explicação mais longa que casa por palavras completas no texto dado. */
export function explainTipForText(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (SYMBOL_TIPS[trimmed]) return SYMBOL_TIPS[trimmed];
  const padded = ` ${normalizeTipText(raw)} `;
  if (padded.trim().length === 0) return undefined;
  for (const e of SORTED) {
    if (padded.includes(` ${e.k} `)) return e.v;
  }
  return undefined;
}

/** Texto para elementos desativados (esbatidos), conforme o botão/campo. */
export function explainDisabledFor(label: string): string {
  const t = ` ${normalizeTipText(label)} `;
  if (t.includes(' simular ')) {
    return 'Ainda não dá para simular. Preenche primeiro os campos assinalados com *.';
  }
  if (/( guardar | gravar | adicionar | criar | confirmar | enviar | submeter )/.test(t)) {
    return 'Falta preencher o que está assinalado com * para poderes continuar.';
  }
  return DISABLED_GENERIC_TIP;
}
