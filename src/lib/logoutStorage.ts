/**
 * Que chaves de localStorage saem no logout.
 *
 * O logout limpa caches por prefixo para não vazar dados entre contas no mesmo
 * browser. Mas `estudo360:v1:gabinete:` também apanha definições do escritório
 * (`gabinete:officeSettings:{gid}` e `gabinete:honorariosConfig:{gid}`), que
 * são configuração do gabinete — não cache de sessão. Apagá-las no logout de
 * um utilizador apagava o logo, a cor e os honorários para TODA a equipa.
 */
const PREFIXES_LIMPAR = [
  'estudo360:v1:gabinete:',
  'estudo360:v1:empresas',
  'estudo360:v1:currentEmpresaId',
  'estudo360:v1:syncOutbox',
  'estudo360:v1:auditQueue',
  'recofa_pricing',
  // chaves antigas (antes de as definições serem por gabinete)
  'estudo360:v1:officeSettings',
  'estudo360:v1:honorariosConfig',
] as const;

/** Definições do escritório — nunca saem no logout. */
const PREFIXES_PRESERVAR = [
  'estudo360:v1:gabinete:officeSettings',
  'estudo360:v1:gabinete:honorariosConfig',
  'estudo360:v1:officeSettings',
  'estudo360:v1:honorariosConfig',
] as const;

export function deveLimparChaveNoLogout(chave: string | null | undefined): boolean {
  if (!chave) return false;
  if (PREFIXES_PRESERVAR.some((p) => chave === p || chave.startsWith(p))) return false;
  return PREFIXES_LIMPAR.some((p) => chave.startsWith(p));
}

/** Filtra as chaves que devem mesmo ser removidas no logout. */
export function chavesParaLimparNoLogout(chaves: Iterable<string>): string[] {
  const out: string[] = [];
  for (const k of chaves) if (deveLimparChaveNoLogout(k)) out.push(k);
  return out;
}
