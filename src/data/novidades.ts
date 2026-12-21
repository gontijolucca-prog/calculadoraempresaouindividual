/**
 * Novidades da aplicação — o que aparece no painel "O que mudou".
 *
 * REGRA: a entrada 0 do array é SEMPRE a versão mais recente.
 * Ao fazer push com alterações visíveis, acrescentar UMA entrada nova no topo
 * (ver docs/COMO-ESCREVER-NOVIDADES.md). Nada aqui é técnico: cada item diz
 * o que estava a acontecer antes e como funciona agora, em frases curtas.
 */
import { loadFromStorage, saveToStorage } from '../lib/storage';

export type TipoNovidade = 'nova' | 'correcao' | 'melhoria';

export interface DestinoNovidade {
  /** Texto do botão, ex. "Ver no simulador". */
  rotulo: string;
  /** Vista da app (ViewType do App.tsx), ex. "tax". */
  vista: string;
}

export interface ItemNovidade {
  titulo: string;
  /** O que a pessoa via / o que corria mal. 1–2 frases. */
  antes: string;
  /** Como funciona agora. 1–2 frases. */
  agora: string;
  tipo: TipoNovidade;
  onde?: DestinoNovidade;
}

export interface VersaoNovidades {
  /** Id único, ex. "2026-12-10-novidades". Usado para "não mostrar novamente". */
  id: string;
  /** Data ISO para mostrar no rodapé, ex. "2026-12-10". */
  data: string;
  titulo: string;
  resumo: string;
  itens: ItemNovidade[];
}

export const NOVIDADES: VersaoNovidades[] = [
  {
    id: '2026-12-21-marca-documentos-gabinete',
    data: '2026-12-21',
    titulo: 'Documentos com o logo ou o nome do gabinete',
    resumo:
      'O canto dos documentos deixa de mostrar um “360” genérico: passa a mostrar o logo do gabinete ou, se não houver, o nome do escritório.',
    itens: [
      {
        titulo: 'Logo do gabinete ou o nome do escritório no canto',
        antes:
          'Sem logo carregado, a Proposta de Honorários, os relatórios, as simulações e o Excel de honorários mostravam “360” ou “Estudo 360” no canto.',
        agora:
          'Em todos os documentos, o canto mostra o logo do gabinete; se não houver logo, mostra o nome do escritório (e, sem nome nas Definições, o nome do gabinete). As menções genéricas “Estudo 360” saíram dos documentos.',
        tipo: 'correcao',
      },
    ],
  },
  {
    id: '2026-12-21-link-tickets-telemovel',
    data: '2026-12-21',
    titulo: 'Tickets abrem por link no telemóvel',
    resumo:
      'A página de tickets passa a abrir com um link com chave em qualquer dispositivo, sem exigir conta de administração.',
    itens: [
      {
        titulo: 'Abrir os tickets no telemóvel',
        antes:
          'A página de tickets só abria com conta de administração; no telemóvel mostrava “Sem acesso à lista de sugestões”.',
        agora:
          'Com o link com chave (?k=…), a página abre em qualquer dispositivo e mostra tickets, filtros e erros recentes. Sem a chave, continua a exigir administração.',
        tipo: 'melhoria',
      },
    ],
  },
  {
    id: '2026-12-21-apagar-tickets',
    data: '2026-12-21',
    titulo: 'Apagar tickets permanentemente',
    resumo:
      'A página de tickets passa a deixar apagar um ticket de vez, com confirmação antes de remover.',
    itens: [
      {
        titulo: 'Apagar tickets na página de administração',
        antes:
          'Na página de tickets só era possível mudar o estado (novo, visto ou feito); não havia forma de apagar um ticket pela app.',
        agora:
          'Cada ticket tem um botão “Apagar”. Pede confirmação e remove o ticket e os anexos de vez; só contas de administração podem apagar.',
        tipo: 'nova',
      },
    ],
  },
  {
    id: '2026-12-21-importar-clientes-api',
    data: '2026-12-21',
    titulo: 'Importar clientes: um botão, APIs e tutoriais',
    resumo:
      'A importação de clientes passa a ter um só botão, com ligação direta por API a mais softwares e um tutorial específico para cada um.',
    itens: [
      {
        titulo: 'Um só botão para importar clientes',
        antes:
          'A Lista de Empresas tinha dois botões separados: “Importar TOConline” e “Importar de outro software”.',
        agora:
          'Há um só botão “Importar clientes”. Dentro dele escolhe o software e o método: ligação direta pela API ou ficheiro CSV/Excel.',
        tipo: 'melhoria',
      },
      {
        titulo: 'Ligação direta a Moloni, InvoiceXpress e Vendus',
        antes:
          'Só o TOConline é que ligava pela API; os outros softwares entravam apenas por ficheiro CSV ou Excel.',
        agora:
          'Além do TOConline, pode ligar pela API ao Moloni ON, Moloni clássico, InvoiceXpress e Vendus. As credenciais ficam guardadas só neste computador, ligadas ao gabinete.',
        tipo: 'nova',
      },
      {
        titulo: 'Tutorial próprio para cada software',
        antes:
          'O ecrã de importação dava uma indicação genérica e cada pessoa tinha de descobrir onde estava a chave ou a exportação.',
        agora:
          'Cada software mostra os passos certos: onde encontrar a chave/API (ex.: Conta → API no Moloni ON e no InvoiceXpress; Definições → Acessos → API no Vendus) ou como exportar clientes no Primavera, Sage e PHC.',
        tipo: 'nova',
      },
    ],
  },
  {
    id: '2026-12-18-feedback-tutoriais',
    data: '2026-12-18',
    titulo: 'A tua opinião conta — e aprendes a app inteira',
    resumo:
      'O assistente passa a perguntar-te de tempos em tempos como está a correr, os tutoriais ensinam cada página por completo e todos os documentos saem com o logo e as cores do teu escritório.',
    itens: [
      {
        titulo: 'O assistente pergunta-te de tempos em tempos',
        antes:
          'Só encontravas onde sugerir ou reportar se abrisses o assistente e fosses à procura.',
        agora:
          'De tempos em tempos, o assistente pergunta — com um aviso sonoro — se está tudo bem. Podes sugerir uma melhoria, reportar um problema (com print ou PDF anexado) ou ver o tutorial da página em que estás.',
        tipo: 'nova',
      },
      {
        titulo: 'Vês o estado dos teus pedidos',
        antes:
          'Enviavas uma sugestão ou um relatório e nunca mais sabias dele.',
        agora:
          'Em “Os meus pedidos”, no assistente, vês tudo o que enviaste e o estado de cada pedido: novo, visto ou feito pela equipa.',
        tipo: 'nova',
      },
      {
        titulo: 'Tutoriais que ensinam a página inteira',
        antes:
          'A visita guiada de cada página mostrava só algumas funções.',
        agora:
          'Cada página passa a ter a visita completa, passo a passo — filtros, exportações, definições e atalhos menos visíveis incluídos.',
        tipo: 'melhoria',
      },
      {
        titulo: 'Logo e cores do escritório em todos os documentos',
        antes:
          'Alguns documentos — sobretudo os mais antigos — saíam com o azul por omissão e sem o logo, que ficava invisível quando era SVG.',
        agora:
          'Todos os PDFs, documentos, mapas e o Excel de honorários saem com o logo e a cor do escritório. Logos antigos em SVG são convertidos automaticamente.',
        tipo: 'correcao',
      },
      {
        titulo: 'Aviso de nova versão ao centro do ecrã',
        antes:
          'O aviso de atualização aparecia num canto, por cima do botão de ajuda, e a página recarregava sozinha ao fim de dois segundos.',
        agora:
          'O aviso aparece ao centro do ecrã, com um botão Atualizar agora. A página só recarrega quando carregas no botão.',
        tipo: 'melhoria',
      },
      {
        titulo: 'Atualizar agora volta mesmo a carregar a página',
        antes:
          'O botão Atualizar agora não respondia: recarregar para o mesmo endereço não fazia nada e ficavas preso na versão antiga.',
        agora:
          'O botão força um carregamento novo com cache limpo e a página entra na versão mais recente. O aviso aparece por cima de tudo e mostra “A atualizar…”.',
        tipo: 'correcao',
      },
      {
        titulo: 'As atualizações chegam sozinhas a todos os computadores',
        antes:
          'Era preciso recarregar a página à mão em cada computador para apanhar uma versão nova — quem tinha um separador antigo ficava preso no aviso.',
        agora:
          'Cada separador aberto compara a sua versão com a do servidor e recarrega sozinho, sem cache, assim que há uma atualização. Se houver um documento em edição por guardar, o aviso espera que carregues em Atualizar agora.',
        tipo: 'melhoria',
      },
    ],
  },
  {
    id: '2026-12-11-contas-certas',
    data: '2026-12-11',
    titulo: 'Contas certas no enquadramento fiscal',
    resumo:
      'Corrigimos os erros encontrados nas análises de três empresas reais. O simulador deixa de tratar faturação como lucro e os dois ecrãs passam a concordar.',
    itens: [
      {
        titulo: 'O lucro passou a descontar os gastos, sempre',
        antes:
          'Uma empresa que faturava 672 695 € aparecia com 125 812 € de IRC, mesmo gastando mais de 600 000 €. A faturação estava a ser tratada como lucro.',
        agora:
          'O lucro é sempre faturação menos gastos. Os gastos reais da empresa entram automaticamente a partir do SAF-T.',
        tipo: 'correcao',
        onde: { rotulo: 'Ver no simulador', vista: 'tax' },
      },
      {
        titulo: 'Sem pagamentos por conta no primeiro ano',
        antes:
          'O simulador mostrava pagamentos por conta logo no ano 1 — por vezes mais do que o próprio imposto — e retenção de 11,5% até a uma fábrica.',
        agora:
          'Não há pagamentos por conta no primeiro ano nem quando o imposto de referência é pequeno. A retenção só aparece nas atividades a que se aplica.',
        tipo: 'correcao',
        onde: { rotulo: 'Ver no simulador', vista: 'tax' },
      },
      {
        titulo: 'Empresas que já operam: primeiro, estar em regra',
        antes:
          'Uma empresa com IVA mensal obrigatório aparecia em trimestral, escondido no meio de uma lista. E o simulador recomendava passar a empresário em nome individual a uma sociedade com dois sócios.',
        agora:
          'Se o regime atual estiver incorreto, vês um aviso em destaque logo no início. A mudança de forma jurídica só aparece como cenário opcional.',
        tipo: 'melhoria',
        onde: { rotulo: 'Ver no simulador', vista: 'tax' },
      },
      {
        titulo: 'Em atraso e a seguir, separados',
        antes:
          'Em dezembro, os "próximos prazos" mostravam prazos de fevereiro como se fossem os próximos.',
        agora:
          'Os prazos em atraso aparecem primeiro, marcados como "Em atraso". Os próximos são só os que ainda estão para vir.',
        tipo: 'correcao',
        onde: { rotulo: 'Ver prazos', vista: 'gabinete' },
      },
      {
        titulo: 'PDF, proposta e histórico com os mesmos números',
        antes:
          'O PDF do cliente, a proposta e o histórico calculavam por conta própria — e podiam mostrar valores diferentes do simulador.',
        agora:
          'Todos usam o mesmo motor de cálculo do simulador. O que vês no ecrã é o que vai para o cliente.',
        tipo: 'melhoria',
      },
    ],
  },
  {
    id: '2026-12-10-novidades',
    data: '2026-12-10',
    titulo: 'Passas a ver o que mudou',
    resumo:
      'Sempre que entras, este painel mostra as últimas atualizações em linguagem simples: o que estava a acontecer e como funciona agora.',
    itens: [
      {
        titulo: 'As atualizações deixam de passar despercebidas',
        antes:
          'As correções chegavam sem aviso. Só davas por elas se fosses ao ecrã certo.',
        agora:
          'Ao entrar, vês logo o que mudou, com frases curtas e um botão para ir ao ecrã certo.',
        tipo: 'nova',
      },
      {
        titulo: 'Tu decides se voltas a ver',
        antes: 'Não havia forma de dispensar um aviso já lido.',
        agora:
          'Se marcares "não mostrar novamente esta atualização", essa versão deixa de aparecer. A próxima atualização volta a aparecer.',
        tipo: 'melhoria',
      },
      {
        titulo: 'A seguir: contas certas no enquadramento',
        antes:
          'Uma empresa que faturava 672 695 € aparecia com 125 812 € de IRC, mesmo gastando mais de 600 000 €. A faturação estava a ser tratada como lucro.',
        agora:
          'Correção feita na atualização seguinte (11 dez 2026), logo acima desta.',
        tipo: 'correcao',
        onde: { rotulo: 'Ver no simulador', vista: 'tax' },
      },
    ],
  },
];

/** A versão mais recente (índice 0). */
export function ultimaNovidade(): VersaoNovidades {
  return NOVIDADES[0];
}

const CHAVE_OCULTAS = 'novidades-ocultas';

/** Ids de versões que o utilizador marcou como "não mostrar novamente". */
export function idsOcultos(): string[] {
  const v = loadFromStorage<string[] | null>(CHAVE_OCULTAS, null);
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

/** Verdadeiro quando esta atualização já foi dispensada neste computador. */
export function foiOculta(id: string): boolean {
  return idsOcultos().includes(id);
}

/** Marca esta atualização como "não mostrar novamente" neste computador. */
export function ocultarNovidade(id: string): void {
  const atual = idsOcultos();
  if (!atual.includes(id)) saveToStorage(CHAVE_OCULTAS, [...atual, id]);
}
