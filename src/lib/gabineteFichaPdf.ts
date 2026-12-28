import type {
  AlertaGabinete,
  ClienteRegimeIva,
  ContactoGabinete,
  GabineteCliente,
  Obrigacao,
  ObrigacaoEstado,
  Tarefa,
  TarefaEstado,
} from './gabinete';
import type { OfficeSettings } from './officeSettings';
import { RelatorioPdf } from './reportPdf';

/** Rótulos PT dos estados de obrigação (nunca enums crus nem o glifo ⊘). */
const ESTADO_OBRIGACAO: Record<ObrigacaoEstado, string> = {
  pendente: 'Pendente',
  entregue: 'Entregue',
  atrasada: 'Atrasada',
  dispensada: 'Dispensada',
  nao_aplica: 'Não se aplica',
};

/** Rótulos PT dos estados das tarefas. */
const ESTADO_TAREFA: Record<TarefaEstado, string> = {
  todo: 'Por fazer',
  doing: 'Em curso',
  done: 'Concluída',
  atrasada: 'Atrasada',
};

const REGIME_IVA: Record<ClienteRegimeIva, string> = {
  isencao53: 'Isenção — art. 53.º',
  trimestral: 'Trimestral',
  mensal: 'Mensal',
};

const REGIME_IRC: Record<string, string> = {
  geral: 'Regime geral',
  simplificado: 'Regime simplificado',
  transparencia: 'Transparência fiscal',
};

const REGIME_CONTAB: Record<string, string> = {
  simplificado: 'Contabilidade simplificada',
  organizada: 'Contabilidade organizada',
  nao_aplicavel: 'Não aplicável',
};

const TERRITORIO: Record<string, string> = {
  continente: 'Continente',
  madeira: 'Madeira',
  acores: 'Açores',
};

/** Rótulo de rodapé da ficha: é um documento interno (RGPD), não um cálculo. */
export const RODAPE_FICHA_GABINETE =
  'Documento interno do gabinete · dados pessoais tratados conforme o RGPD';

/**
 * Ficha interna do cliente do gabinete (uso da equipa, dados pessoais e
 * fiscais — RGPD). Sai em multi-página: nunca trunca obrigações, alertas,
 * contactos nem tarefas; o rodapé RGPD e "Página X de Y" repetem-se em todas
 * as páginas e o cabeçalho compacto (nome do escritório + título) nas 2+.
 *
 * Para mapas/quadros longos (matrizes) usar `criarRelatorioMapa` de
 * `reportPdf.ts` — mesma paginação real, cabeçalho de matriz repetido.
 */
export function exportarFichaGabinetePdf(input: {
  cliente: GabineteCliente | null;
  contactos: ContactoGabinete[];
  alertas: AlertaGabinete[];
  tarefas: Tarefa[];
  obrigacoes: Obrigacao[];
  office: OfficeSettings;
}): boolean {
  const { cliente, contactos, alertas, tarefas, obrigacoes, office } = input;
  if (!cliente) return false;
  const fmtData = (ms?: number) => (ms ? new Intl.DateTimeFormat('pt-PT').format(new Date(ms)) : '—');
  // `inicioAtividade` é um ANO (ex.: 2026) em perfis importados; só datas em ms
  // plausíveis (fora do intervalo de anos) são formatadas como data.
  const fmtInicio = (v?: number) => {
    if (!v) return '—';
    if (Number.isInteger(v) && v >= 1900 && v <= 2100) return String(v);
    return fmtData(v);
  };
  const pdf = new RelatorioPdf({
    titulo: 'Ficha do cliente',
    subtitulo: 'Resumo operacional do gabinete',
    cliente: cliente.nome,
    nif: cliente.nif,
    escritorio: { nome: office.nome, corPrimaria: office.corPrimaria, logoDataUrl: office.logoDataUrl },
    nomeFicheiro: `Ficha-${cliente.nome}`,
    rodape: RODAPE_FICHA_GABINETE,
    multipagina: true,
  });
  pdf.seccao('Identificação').tabela([
    { label: 'Nome', valor: cliente.nome },
    { label: 'NIF', valor: cliente.nif || '—' },
    { label: 'Tipo de entidade', valor: cliente.tipoEntidade || '—' },
    { label: 'CAE', valor: cliente.caes ? `${cliente.caes}${cliente.caeDescricao ? ` – ${cliente.caeDescricao}` : ''}` : '—' },
    { label: 'Regime de IVA', valor: cliente.regimeIva ? (REGIME_IVA[cliente.regimeIva] ?? cliente.regimeIva) : '—' },
    { label: 'IRC', valor: cliente.regimeIrc ? (REGIME_IRC[cliente.regimeIrc] ?? cliente.regimeIrc) : '—' },
    { label: 'Regime de contabilidade', valor: cliente.regimeContab ? (REGIME_CONTAB[cliente.regimeContab] ?? cliente.regimeContab) : '—' },
    { label: 'Território', valor: cliente.territorio ? (TERRITORIO[cliente.territorio] ?? cliente.territorio) : '—' },
    { label: 'Concelho', valor: cliente.municipio || '—' },
    { label: 'Tipo de sociedade', valor: cliente.tipoSociedade || '—' },
    { label: 'Início de atividade', valor: fmtInicio(cliente.inicioAtividade) },
    { label: 'N.º trabalhadores', valor: cliente.nrTrabalhadores != null ? String(cliente.nrTrabalhadores) : '—' },
    { label: 'Gerentes', valor: Array.isArray(cliente.gerentes) && cliente.gerentes.length ? cliente.gerentes.join(', ') : '—' },
    { label: 'Responsável interno', valor: cliente.responsavelInterno?.nome || '—' },
    { label: 'Supervisor', valor: cliente.supervisor?.nome || '—' },
    { label: 'Apoio administrativo', valor: cliente.apoioAdministrativo?.nome || '—' },
    { label: 'Email', valor: cliente.email || '—' },
    { label: 'Telefone', valor: cliente.telefone || '—' },
  ]);
  const obrs = obrigacoes
    .filter((o) => o.clienteId === cliente.id && !o.deletedAt)
    .sort((a, b) => a.vencimento - b.vencimento);
  pdf.seccao('Obrigações').tabela(obrs.map((o) => ({
    label: `${fmtData(o.vencimento)} · ${o.titulo}`,
    valor: ESTADO_OBRIGACAO[o.estado] ?? 'Pendente',
  })));
  const abertos = alertas.filter((a) => a.clienteId === cliente.id && !a.deletedAt && (a.estado ?? 'aberto') === 'aberto');
  pdf.seccao('Alertas abertos').tabela(abertos.map((a) => ({
    label: a.texto,
    valor: a.vencimento ? fmtData(a.vencimento) : 'sem prazo',
  })));
  pdf.seccao('Contactos').tabela(contactos.filter((c) => c.clienteId === cliente.id && !c.deletedAt).map((c) => ({
    label: `${c.nome}${c.cargo ? ` · ${c.cargo}` : ''}`,
    valor: [c.telefone, c.email].filter(Boolean).join(' · ') || '—',
  })));
  // Tarefas em aberto: concluídas (estado `done`) e arquivadas ficam de fora.
  const abertas = tarefas.filter((t) => t.clienteId === cliente.id && !t.deletedAt && !t.arquivada && t.estado !== 'done');
  pdf.seccao('Tarefas em aberto').tabela(abertas.map((t) => ({
    label: t.titulo,
    valor: t.dataVencimento ? fmtData(t.dataVencimento) : (ESTADO_TAREFA[t.estado] ?? 'Por fazer'),
  })));
  if (cliente.situacaoAtual?.length) {
    pdf.seccao('Situação atual').tabela(cliente.situacaoAtual.map((s) => ({ label: s.texto, valor: '' })));
  }
  if (cliente.orientacoes?.trim()) pdf.seccao('Orientações à equipa').paragrafo(cliente.orientacoes);
  pdf.nota('Documento interno do gabinete. Dados pessoais e fiscais - trate conforme o RGPD.');
  pdf.save();
  return true;
}
