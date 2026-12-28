/**
 * Matriz de permissões por cargo — espelho em código das firestore.rules.
 * Fonte do cargo: `gabinetes/{id}.members[uid].role` (fallback: membro legado
 * sem role conta como contabilista; dono é sempre admin).
 */
import type { GabineteRole, GabineteRoleBase } from './gabinetes';
import { tabGabineteVisivel } from './gabineteTabs';

export type PermissionAction =
  | 'editar-operacional' // tarefas, ocorrências, documentos, contactos, alertas
  | 'editar-clientes'
  | 'gerir-obrigacoes'
  | 'ver-cofre'
  | 'editar-cofre'
  | 'apagar'
  | 'restaurar'
  | 'purgar'
  | 'gerir-equipa'
  | 'gerir-acessos'
  | 'gerir-gabinete'
  | 'ver-contabilidade'
  | 'editar-contabilidade';

export const PERMISSION_LABELS: Record<PermissionAction, string> = {
  'editar-operacional': 'Trabalho do dia a dia (tarefas, contactos, documentos)',
  'editar-clientes': 'Criar e editar clientes',
  'gerir-obrigacoes': 'Gerir obrigações e mapas',
  'ver-cofre': 'Ver o cofre de acessos',
  'editar-cofre': 'Editar o cofre',
  'apagar': 'Apagar registos',
  'restaurar': 'Restaurar da Lixeira',
  'purgar': 'Apagar definitivamente (Lixeira)',
  'gerir-equipa': 'Gerir a equipa e os cargos',
  'gerir-acessos': 'Criar, repor e remover acessos de colaboradores',
  'gerir-gabinete': 'Gerir o gabinete',
  'ver-contabilidade': 'Ver a contabilidade (lançamentos, balancete e SAF-T)',
  'editar-contabilidade': 'Registar lançamentos, fechos e restauros na contabilidade',
};

const MATRIX: Record<GabineteRoleBase, PermissionAction[]> = {
  admin: [
    'editar-operacional', 'editar-clientes', 'gerir-obrigacoes',
    'ver-cofre', 'editar-cofre', 'apagar', 'restaurar', 'purgar',
    'gerir-equipa', 'gerir-acessos', 'gerir-gabinete',
    'ver-contabilidade', 'editar-contabilidade',
  ],
  contabilista: [
    'editar-operacional', 'editar-clientes', 'gerir-obrigacoes',
    'ver-cofre', 'editar-cofre', 'apagar', 'restaurar',
    'ver-contabilidade', 'editar-contabilidade',
  ],
  estagiaria: ['editar-operacional'],
};

// Cargos personalizados: cache local preenchida quando o gabinete é carregado.
let customRoles: Record<string, { nome: string; permissoes: string[] }> = {};

export function setCustomRolesCache(map: Record<string, { nome: string; permissoes: string[] }> | null | undefined): void {
  customRoles = map && typeof map === 'object' ? map : {};
}
export function getCustomRolesCache(): Record<string, { nome: string; permissoes: string[] }> {
  return customRoles;
}
export function isCargoCustom(role: string | null | undefined): boolean {
  return !!role && role.startsWith('custom:');
}

export function can(role: GabineteRole | null | undefined, action: PermissionAction): boolean {
  if (!role) return false;
  if (isCargoCustom(role)) {
    const direto = customRoles[role]?.permissoes;
    const legado = customRoles[role.slice('custom:'.length)]?.permissoes;
    return (direto || legado || []).includes(action);
  }
  return MATRIX[role as GabineteRoleBase]?.includes(action) ?? false;
}

export interface RoleSource {
  ownerUid?: string;
  memberUids?: string[];
  members?: Record<string, { role?: GabineteRole } | undefined>;
  customRoles?: Record<string, unknown>;
}

export function deriveRole(meta: RoleSource | null | undefined, uid: string | null | undefined): GabineteRole | null {
  if (!meta || !uid) return null;
  if (meta.ownerUid && meta.ownerUid === uid) return 'admin';
  const direct = meta.members?.[uid]?.role;
  if (direct === 'admin' || direct === 'contabilista' || direct === 'estagiaria') return direct;
  if (direct && direct.startsWith('custom:')) {
    // Cargo apagado/em falta não pode cair no fallback "contabilista" (dava
    // acesso visual a cofre e apagar que o servidor recusa). Sem definição,
    // não há cargo — e a UI esconde as tabs em vez de prometer o que falha.
    const definido = (meta as RoleSource & { customRoles?: Record<string, unknown> }).customRoles?.[direct]
      ?? getCustomRolesCache()[direct];
    return definido ? direct : null;
  }
  if (meta.memberUids?.includes(uid)) return 'contabilista';
  return null;
}

/**
 * Tabs do Gabinete visíveis para um cargo. `null`/desconhecido = nada visível
 * até o cargo estar resolvido (fail-closed; a UI mostra "a verificar").
 * Ordem igual à da navegação em Layouts.
 */
export function tabsGabinete(role: GabineteRole | null | undefined): string[] | null {
  if (!role) return [];
  // A lista completa vive aqui; as abas em TABS_GABINETE_OCULTAS
  // (gabineteTabs.ts) deixam de aparecer sem alterar permissões.
  const tabs = ['visao-geral', 'mapa-geral', 'dashboard', 'mapa-controlo', 'mapa-rh', 'tarefas', 'agenda', 'obrigacoes']
    .filter(tabGabineteVisivel);
  if (can(role, 'ver-cofre')) tabs.push('cofre');
  if (can(role, 'gerir-equipa') || can(role, 'gerir-acessos')) tabs.push('equipa');
  if (can(role, 'restaurar')) tabs.push('lixeira');
  return tabs;
}
