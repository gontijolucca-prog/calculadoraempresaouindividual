import React from 'react';
import { motion } from 'motion/react';
import { tabGabineteVisivel } from './lib/gabineteTabs';
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  CheckSquare,
  Clock,
  ListChecks,
  LayoutDashboard,
  Lock,
  Play,
  Trash2,
  Users,
  Table2,
  FileSpreadsheet,
  LayoutGrid,
} from 'lucide-react';

/** Tabs funcionais do Gabinete. `gallery` é apenas a porta de entrada visual. */
export type GabTab = 'mapa-geral' | 'dashboard' | 'mapa-controlo' | 'mapa-rh' | 'visao-geral' | 'equipa' | 'tarefas' | 'cofre' | 'agenda' | 'obrigacoes' | 'lixeira';

export type GabineteTab = GabTab | 'gallery';

export interface GabineteFunction {
  id: GabTab;
  label: string;
  icon: React.ElementType;
  desc: string;
}

export interface GabineteIntroDef {
  titulo: string;
  Icon: React.ElementType;
  resumo: string;
  dados: string[];
  resultado: string;
}

/**
 * Catálogo completo (ordem, texto, ícones) — inclui abas que podem estar
 * ocultas na navegação. As ocultas vivem em `TABS_GABINETE_OCULTAS`
 * (lib/gabineteTabs.ts); restaurar = tirá-las de lá.
 */
export const GABINET_FUNCTIONS_TODAS: GabineteFunction[] = [
  { id: 'visao-geral', label: 'Visão geral', icon: LayoutDashboard, desc: 'Ficha 360' },
  { id: 'mapa-geral', label: 'Mapa Geral', icon: LayoutGrid, desc: 'Tabela por mês: Fiscal · Contabilidade · RH' },
  { id: 'dashboard', label: 'Mapa Fiscal', icon: Calendar, desc: 'JAN-DEZ por cliente: ✓ Concluído · ⊘ Não se aplica · — Sem registo' },
  { id: 'mapa-controlo', label: 'Mapa de contabilidade', icon: Table2, desc: '7 fases · JAN-DEZ colorido — Doc. Falta → Balancete' },
  { id: 'mapa-rh', label: 'Mapa RH', icon: Users, desc: '6 colunas RH - Salários, Ticket, IRS, DMR-AT/SS, Encargos' },
  { id: 'equipa', label: 'Equipa', icon: Users, desc: 'Colaboradores' },
  { id: 'tarefas', label: 'Tarefas', icon: CheckSquare, desc: 'Lista por urgência e estado' },
  { id: 'agenda', label: 'Agenda', icon: Clock, desc: 'Calendário mensal: tarefas, lembretes, obrigações e alertas' },
  { id: 'obrigacoes', label: 'Obrigações', icon: ListChecks, desc: 'Entregas, prazos e referências fiscais' },
  { id: 'cofre', label: 'Cofre', icon: Lock, desc: 'Acessos protegidos' },
  { id: 'lixeira', label: 'Lixeira', icon: Trash2, desc: 'Restaurar registos apagados' },
];

/** Só as abas visíveis — galeria, header e navegação usam esta lista. */
export const GABINET_FUNCTIONS: GabineteFunction[] = GABINET_FUNCTIONS_TODAS.filter((f) => tabGabineteVisivel(f.id));

/**
 * Informação mostrada antes de entrar em cada função — o equivalente do
 * `SIM_INTROS` dos simuladores. Mantém o Gabinete explicável para quem entra
 * pela primeira vez, em vez de aterrar diretamente num ecrã vazio.
 */
export const GABINET_INTROS: Record<GabTab, GabineteIntroDef> = {
  'mapa-geral': {
    titulo: 'Mapa Geral',
    Icon: LayoutGrid,
    resumo: 'Uma tabela por mês: clientes nas linhas e obrigações do Fiscal, Contabilidade e RH nas colunas. Editar aqui edita os mapas separados — são as mesmas células.',
    dados: ['Cliente + NIF', 'Mês e ano', 'Estados dos 3 mapas'],
    resultado: 'Fiscal, contabilidade e RH numa só tabela mensal, pronta a imprimir.',
  },
  'mapa-rh': {
    titulo: 'Mapa RH',
    Icon: Users,
    resumo: '6 colunas de RH por mês: Salários, Ticket, Guia IRS/Retenções, DMR-AT, DMR-SS e Pagamentos Encargos (SS+Retenções). ✓ verde feito · ⊘ não se aplica · — neutro.',
    dados: ['Cliente + NIF', 'Mês e ano', '6 tipos RH com 3 estados (— ✓ ⊘)'],
    resultado: 'Controlo mensal RH com filtros e exportação - por gabinete.',
  },
  'mapa-controlo': {
    titulo: 'Mapa de contabilidade',
    Icon: Table2,
    resumo: '7 fases da contabilidade por cliente e por mês/trimestre: Gestão Doc., Vendas/Receb., Compras/Pagam., Salários, AFT, Rec. Bancária e Balancete. Cores vivas por fase; clica para alternar estado.',
    dados: ['Cliente + NIF', 'Ano e trimestre', '7 fases com 3 estados (— ✓ ⊘)'],
    resultado: 'Controlo mensal/trim. com filtros, exportação e cores por fase - sincronizado por gabinete.',
  },
  dashboard: {
    titulo: 'Mapa Fiscal',
    Icon: Calendar,
    resumo: 'Quadro cliente × mês (JAN-DEZ): clica na célula para alternar — neutro → ✓ Concluído (verde) → ⊘ Não se aplica. Filtra por cliente, gestor, ano e obrigação; expande/colapsa.',
    dados: ['Cliente + tipo de obrigação', 'Mês e ano', 'Estado (— ✓ ⊘)'],
    resultado: 'Visão completa do cumprimento por cliente e mês, com filtros e exportação - guarda automaticamente em Firestore.',
  },
  'visao-geral': {
    titulo: 'Visão geral do cliente',
    Icon: LayoutDashboard,
    resumo: 'Ficha completa do cliente: dados, situação, tarefas, prazos, alertas, documentos, contactos e histórico.',
    dados: ['NIF e CAE', 'Gerentes e trabalhadores', 'Contactos e acessos'],
    resultado: 'Painel 360 com tudo o que precisa para trabalhar com o cliente.',
  },
  equipa: {
    titulo: 'Equipa do gabinete',
    Icon: Users,
    resumo: 'Gere quem trabalha no gabinete: cria o login, define a password inicial e o cargo.',
    dados: ['Nome e email', 'Password inicial', 'Cargo e estado'],
    resultado: 'Equipa com acessos controlados, pronta a associar a clientes.',
  },
  tarefas: {
    titulo: 'Tarefas',
    Icon: CheckSquare,
    resumo: 'Transforma o trabalho do escritório numa lista clara: cria tarefas, atribui responsáveis, define prazos e acompanha o estado.',
    dados: ['Título e cliente associado', 'Estado (por fazer/em curso/feito/concluído)', 'Prioridade (baixa/normal/alta/urgente)'],
    resultado: 'Lista operacional filtrável - sem Kanban, direta e sincronizada.',
  },
  agenda: {
    titulo: 'Agenda',
    Icon: Clock,
    resumo: 'Calendário mensal com tudo o que tem data: tarefas, obrigações dos clientes e alertas abertos. Clica num dia para ver os itens.',
    dados: ['Tarefas com prazo', 'Obrigações do mês', 'Alertas com vencimento'],
    resultado: 'Visão do mês com o que está marcado, por dia - sincronizada com os restantes módulos.',
  },
  obrigacoes: {
    titulo: 'Obrigações',
    Icon: ListChecks,
    resumo: 'Lista de obrigações do mês por cliente: marca Entregue ou Dispensar; inclui o calendário fiscal nacional como referência.',
    dados: ['Vencimento e cliente', 'Tipo de obrigação', 'Estado: pendente, entregue, dispensada'],
    resultado: 'Controlo mensal de entregas - os estados alimentam o Quadro, os mapas e a Visão geral.',
  },
  cofre: {
    titulo: 'Cofre de Acessos',
    Icon: Lock,
    resumo: 'Guarda referências de acessos do cliente com proteção local e registo de quem consultou cada entrada.',
    dados: ['Serviço ou entidade', 'Utilizador e segredo', 'Cliente associado'],
    resultado: 'Cofre protegido com desbloqueio por palavra-passe e auditoria de visualizações.',
  },
  lixeira: {
    titulo: 'Lixeira',
    Icon: Trash2,
    resumo: 'Tudo o que é apagado fica aqui: clientes, tarefas, obrigações, contactos, alertas, ocorrências e documentos. Restaurar repõe no módulo original.',
    dados: ['Tipo e nome do registo', 'Quem apagou e quando', 'Restaurar ou apagar definitivamente'],
    resultado: 'Nada se perde por engano - apagar definitivamente é só para admin.',
  },
};

export function GabineteGallery({ onOpen }: { onOpen: (tab: GabTab) => void }) {
  const dashboard = GABINET_INTROS.dashboard;
  const DashboardIcon = dashboard.Icon;
  const functions = GABINET_FUNCTIONS.filter((item) => item.id !== 'dashboard');

  return (
    <div className="min-h-[calc(100vh-140px)] overflow-y-auto bg-[#F8FAFC] px-4 py-8 sm:px-6 sm:py-10">
      <div className="mx-auto max-w-5xl">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25 }}
        >
          <p className="text-[10px] font-[800] uppercase tracking-[2px] text-[var(--accent)]">Centro de operação</p>
          <h1 className="mt-1 text-[28px] font-[800] tracking-[-0.6px] text-[#0B1D2D] sm:text-[34px]">Gabinete</h1>
          <p className="mt-1.5 max-w-2xl text-[13.5px] font-[500] leading-relaxed text-slate-500">
            Escolha por onde começar — cada função ajuda a organizar o escritório e fica sincronizada para toda a equipa.
          </p>
        </motion.div>

        {/* Função principal, no mesmo formato destacado do Perfil do Cliente. */}
        <motion.button
          type="button"
          onClick={() => onOpen('dashboard')}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, delay: 0.05 }}
          className="group mt-7 flex w-full items-center gap-4 rounded-[18px] border border-[#E2E8F0] bg-white p-5 text-left shadow-sm transition-all hover:border-[var(--accent)]/50 hover:shadow-md sm:p-6"
        >
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[14px] bg-[var(--accent)]/10">
            <DashboardIcon className="h-6 w-6 text-[var(--accent)]" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-[16px] font-[800] leading-tight text-[#0B1D2D]">{dashboard.titulo}</h2>
            <p className="mt-0.5 text-[12.5px] font-[500] leading-relaxed text-slate-500">{dashboard.resumo}</p>
          </div>
          <ArrowRight className="h-5 w-5 shrink-0 text-slate-300 transition-all group-hover:translate-x-0.5 group-hover:text-[var(--accent)]" />
        </motion.button>

        <p className="mb-3 mt-8 text-[11px] font-[800] uppercase tracking-[1.5px] text-slate-400">Funções do Gabinete</p>
        <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
          {functions.map((item, i) => {
            const Icon = item.icon;
            const def = GABINET_INTROS[item.id];
            return (
              <motion.button
                key={item.id}
                type="button"
                onClick={() => onOpen(item.id)}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: 0.08 + i * 0.03 }}
                className="group flex flex-col rounded-[16px] border border-[#E2E8F0] bg-white p-[18px] text-left shadow-sm transition-all hover:border-[var(--accent)]/50 hover:shadow-md"
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-[var(--accent)]/10">
                    <Icon className="h-5 w-5 text-[var(--accent)]" />
                  </div>
                  <h3 className="min-w-0 flex-1 break-words text-[14px] font-[800] leading-tight text-[#0B1D2D]">{def.titulo}</h3>
                  <ArrowRight className="h-4 w-4 shrink-0 text-slate-300 transition-all group-hover:translate-x-0.5 group-hover:text-[var(--accent)]" />
                </div>
                <p className="mt-2.5 line-clamp-3 text-[12px] font-[500] leading-relaxed text-slate-500">{def.resumo}</p>
              </motion.button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

