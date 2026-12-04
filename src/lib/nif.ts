/**
 * Identidade por NIF — uma só regra para toda a app.
 *
 * Antes, cada sítio validava à sua maneira: o perfil verificava o dígito de
 * controlo, mas os duplicados dos mapas e da carteira agrupavam por "9
 * dígitos" apenas. Dois clientes diferentes com o mesmo NIF mal escrito (ou
 * com o clássico 123456789) podiam ser colapsados e um deles desaparecer.
 *
 * `nifIdentificavel` é a regra para agrupar/fundir: 9 dígitos, dígito de
 * controlo válido e sem padrões de preenchimento.
 */

export const nifDigitos = (nif?: string | null): string => (nif ?? '').replace(/\D/g, '');

/** NIF português válido: 9 dígitos, primeiro ≠ 0, checksum mod-11. */
export function nifValidoPT(nif?: string | null): boolean {
  const n = nifDigitos(nif);
  if (!/^\d{9}$/.test(n)) return false;
  if (n[0] === '0') return false;
  let total = 0;
  for (let i = 0; i < 8; i++) total += Number(n[i]) * (9 - i);
  const mod = total % 11;
  const check = mod < 2 ? 0 : 11 - mod;
  return check === Number(n[8]);
}

const REPETIDO = /^(\d)\1{8}$/;
const SEQUENCIAL = new Set(['123456789', '987654321']);
// 999999990 = "consumidor final" do SAF-T: pode repetir-se em centenas de
// fichas importadas e não identifica ninguém.
const RESERVADOS = new Set(['999999990', '999999999', '000000000']);

/**
 * Número com 9 dígitos que serve para AGRUPAR visualmente — sem exigir o dígito
 * de controlo. Duas fichas com o mesmo número mas um erro de digitação no
 * checksum continuam a ser o mesmo cliente; exigir checksum aqui fazia os
 * duplicados voltarem a aparecer nos mapas.
 *
 * Devolve o número normalizado (ou null). Aceita o prefixo +351/00351.
 */
export function nifAgrupavel(nif?: string | null): string | null {
  let n = nifDigitos(nif);
  if (n.length > 9) {
    if (n.startsWith('00351')) n = n.slice(-9);
    else if (n.startsWith('351')) n = n.slice(-9);
  }
  if (!/^\d{9}$/.test(n)) return null;
  if (REPETIDO.test(n) || SEQUENCIAL.has(n) || RESERVADOS.has(n)) return null;
  return n;
}

/**
 * NIF que serve para identificar o mesmo cliente.
 *
 * Exclui os padrões usados para "preencher e seguir" (000000000, 111111111,
 * 123456789) — mesmo quando passam o checksum — para nunca fundir dois
 * clientes reais por causa de um NIF de teste.
 */
export function nifIdentificavel(nif?: string | null): boolean {
  const n = nifDigitos(nif);
  return nifValidoPT(n) && !REPETIDO.test(n) && !SEQUENCIAL.has(n) && !RESERVADOS.has(n);
}
