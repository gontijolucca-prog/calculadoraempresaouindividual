/**
 * /api/gabinetes — tenancy/equipa na D1 (`gabinetes`, `gab_membros`,
 * `gab_custom_roles`), com autorização de `_acessoD1.ts`.
 *
 *   GET  /api/gabinetes            → { ok:true, meus: GabineteMeta[] } (dono + membro; mais recentes primeiro)
 *   GET  /api/gabinetes?id=<gid>   → GabineteMeta (só membro/dono; 403 caso contrário)
 *   POST /api/gabinetes            → { action, ... }
 *     garantir_default             → { ok:true, id, criado, gabinete } (idempotente; cria gabinetes/{uid} se não houver nenhum)
 *     criar { nome?, nif? }        → { ok:true, id, gabinete } (id `gab_…`; conta técnica não cria)
 *     atualizar_cargo { gabineteId, email, role, uid? }
 *                                  → { ok:true, alterado, gabinete } (só dono/admin; nunca o dono)
 *     remover_membro { gabineteId, email, uid? }
 *                                  → { ok:true, removidos, gabinete } (regras de podeRemoverMembro)
 *     guardar_cargos { gabineteId, cargos }
 *                                  → { ok:true, gabinete } (substitui o mapa; só dono/admin)
 *     garantir_membros { gabineteId, adicionar?: [{uid,email,role}], remover?: [uid] }
 *                                  → { ok:true, adicionados, removidos, gabinete } (só dono/admin)
 *
 * O uid vem sempre do token; `ownerUid`/`role`/`uid` do corpo nunca são
 * confiados. Rate limit: 60/min leitura, 30/min escrita por uid (best-effort).
 */
import { autenticarBearer, claimsTecnicos } from '../_idToken';
import type { TokenVerificado } from '../_idToken';
import { carregarGabinete, gabIsUser, podeCriarGabinete, podeAtualizarEquipa, podeRemoverMembro, ID_DOC_RE, GAB_ID_RE, PERMISSOES_ADMIN } from '../_acessoD1';
import type { GabineteMeta, MembroMeta, CustomRole } from '../_acessoD1';
import { dbDados, ehObjetoPlano, d1Batch, timestampValido } from '../_d1';
import type { D1Like, D1Stmt } from '../_d1';
import {
  type PagesFunction, ErroHttp, respostaJson, respostaErro, respostaMetodoNaoPermitido,
  tratarOptions, origemLeituraOk, origemEscritaOk, criarLimitador, lerCorpoJson,
  contaTecnicaAutorizada, contaTecnicaPodeGabinete, metaParaAcesso, idGabineteValido, metaPublica,
} from '../_apiF3';

const METODOS = 'GET, POST, OPTIONS';
const PERMITIDOS = ['GET', 'POST', 'OPTIONS'];
const LIMITE_LEITURA = 60;
const LIMITE_ESCRITA = 30;
const MAX_BODY = 200_000;
const CARGO_ID_RE = /^(custom:)?[A-Za-z0-9_-]{1,64}$/;
const ACOES = ['garantir_default', 'criar', 'atualizar_cargo', 'remover_membro', 'guardar_cargos', 'garantir_membros'] as const;

const rate = criarLimitador();

function normalizarEmail(v: unknown): string {
  return typeof v === 'string' ? v.trim().toLowerCase() : '';
}

function novoGabineteId(): string {
  const alfabeto = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  let out = 'gab_';
  for (const b of bytes) out += alfabeto[b % alfabeto.length];
  if (!GAB_ID_RE.test(out)) throw new Error('id de gabinete inválido');
  return out;
}

function cargoValido(meta: GabineteMeta, role: string): boolean {
  if (role === 'admin' || role === 'contabilista' || role === 'estagiaria') return true;
  if (!role.startsWith('custom:')) return false;
  return !!(meta.customRoles?.[role] || meta.customRoles?.[role.slice('custom:'.length)]);
}

async function metaDeAcao(db: D1Like, user: TokenVerificado, gidRaw: unknown): Promise<GabineteMeta> {
  const gid = typeof gidRaw === 'string' ? gidRaw.trim() : '';
  if (!idGabineteValido(gid)) throw new ErroHttp(400, 'validacao');
  if (!contaTecnicaPodeGabinete(user, gid)) throw new ErroHttp(403, 'sem_permissao');
  const meta = await metaParaAcesso(db, gid, user.uid);
  if (!meta || !gabIsUser(meta, user.uid)) throw new ErroHttp(403, 'sem_permissao');
  return meta;
}

async function acaoGarantirDefault(db: D1Like, user: TokenVerificado): Promise<Record<string, unknown>> {
  const claims = claimsTecnicos(user);
  if (claims.employeeOnly) {
    // Conta técnica nunca cria gabinete: devolve o do claim se for membro; senão 403.
    const gid = claims.gabineteId;
    if (!gid || !idGabineteValido(gid)) throw new ErroHttp(403, 'sem_permissao');
    const meta = await metaParaAcesso(db, gid, user.uid);
    if (!meta || !gabIsUser(meta, user.uid)) throw new ErroHttp(403, 'sem_permissao');
    return { ok: true, id: meta.id, criado: false, gabinete: metaPublica(meta) };
  }
  const uid = user.uid;
  if (!idGabineteValido(uid)) throw new ErroHttp(400, 'validacao');
  const existenteUid = await carregarGabinete(db, uid);
  if (existenteUid) return { ok: true, id: uid, criado: false, gabinete: metaPublica(existenteUid) };

  const ids = new Set<string>();
  const dono = await db.prepare('SELECT id FROM gabinetes WHERE owner_uid = ?').bind(uid).all<{ id: string }>();
  for (const r of dono.results || []) ids.add(String(r.id));
  const membro = await db.prepare('SELECT gabinete_id FROM gab_membros WHERE uid = ?').bind(uid).all<{ gabinete_id: string }>();
  for (const r of membro.results || []) ids.add(String(r.gabinete_id));
  const candidatos: GabineteMeta[] = [];
  for (const id of ids) {
    const m = await carregarGabinete(db, id);
    if (m && gabIsUser(m, uid)) candidatos.push(m);
  }
  candidatos.sort((a, b) => (b.updatedAt - a.updatedAt) || a.id.localeCompare(b.id));
  if (candidatos.length) {
    const m = candidatos[0];
    return { ok: true, id: m.id, criado: false, gabinete: metaPublica(m) };
  }

  const email = String(user.email || '').trim();
  const nameClaim = typeof user.claims?.name === 'string' ? user.claims.name.trim() : '';
  const local = email.includes('@') ? email.split('@')[0] : '';
  const nome = nameClaim ? `Gabinete de ${nameClaim}` : email ? `Gabinete de ${local}` : 'Meu Gabinete';
  const agora = Date.now();
  const res = await d1Batch(db, [
    db.prepare('INSERT INTO gabinetes (id, nome, nif, owner_uid, owner_email, created_at, updated_at, extra) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING')
      .bind(uid, nome, null, uid, email, agora, agora, '{}'),
    db.prepare('INSERT INTO gab_membros (gabinete_id, uid, role, email, added_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(gabinete_id, uid) DO NOTHING')
      .bind(uid, uid, 'admin', email, agora),
  ]);
  const criado = Number(res[0]?.meta?.changes ?? 0) > 0;
  const meta = await carregarGabinete(db, uid);
  if (!meta) throw new Error('gabinete default não encontrado');
  return { ok: true, id: meta.id, criado, gabinete: metaPublica(meta) };
}

async function acaoCriar(db: D1Like, user: TokenVerificado, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (claimsTecnicos(user).employeeOnly) throw new ErroHttp(403, 'sem_permissao');
  let nome = 'Novo Gabinete';
  if (body.nome !== undefined && body.nome !== null) {
    if (typeof body.nome !== 'string') throw new ErroHttp(400, 'validacao');
    const n = body.nome.trim();
    if (n.length > 200) throw new ErroHttp(400, 'validacao');
    if (n) nome = n;
  }
  let nif: string | null = null;
  if (body.nif !== undefined && body.nif !== null) {
    if (typeof body.nif !== 'string') throw new ErroHttp(400, 'validacao');
    const t = body.nif.trim();
    if (t.length > 32) throw new ErroHttp(400, 'validacao');
    if (t) nif = t;
  }
  const uid = user.uid;
  const email = String(user.email || '').trim();
  const agora = Date.now();
  for (let tentativa = 0; tentativa < 5; tentativa++) {
    const id = novoGabineteId();
    if (!podeCriarGabinete({ uid, gid: id, ownerUid: uid, employeeOnly: false })) throw new ErroHttp(403, 'sem_permissao');
    const res = await d1Batch(db, [
      db.prepare('INSERT INTO gabinetes (id, nome, nif, owner_uid, owner_email, created_at, updated_at, extra) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING')
        .bind(id, nome, nif, uid, email, agora, agora, '{}'),
      db.prepare('INSERT INTO gab_membros (gabinete_id, uid, role, email, added_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(gabinete_id, uid) DO NOTHING')
        .bind(id, uid, 'admin', email, agora),
    ]);
    if (Number(res[0]?.meta?.changes ?? 0) > 0) {
      const meta = await carregarGabinete(db, id);
      if (!meta) throw new Error('gabinete criado não encontrado');
      return { ok: true, id, gabinete: metaPublica(meta) };
    }
  }
  throw new ErroHttp(500, 'falha_ao_guardar');
}

async function acaoAtualizarCargo(db: D1Like, user: TokenVerificado, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (typeof body.email !== 'string' || !body.email.trim() || body.email.trim().length > 254) throw new ErroHttp(400, 'validacao');
  const emailLc = normalizarEmail(body.email);
  const role = typeof body.role === 'string' ? body.role.trim() : '';
  if (!role || role.length > 80) throw new ErroHttp(400, 'validacao');
  let uidAlvo: string | undefined;
  if (body.uid !== undefined && body.uid !== null && body.uid !== '') {
    if (typeof body.uid !== 'string' || !ID_DOC_RE.test(body.uid.trim())) throw new ErroHttp(400, 'validacao');
    uidAlvo = body.uid.trim();
  }
  const meta = await metaDeAcao(db, user, body.gabineteId);
  if (!cargoValido(meta, role)) throw new ErroHttp(400, 'validacao');

  const ownerEmail = normalizarEmail(meta.ownerEmail);
  if ((uidAlvo && (uidAlvo === meta.ownerUid || uidAlvo === meta.id)) || (ownerEmail && ownerEmail === emailLc)) {
    throw new ErroHttp(403, 'sem_permissao');
  }
  const alvos: string[] = [];
  for (const [k, v] of Object.entries(meta.members || {})) {
    if (k === meta.ownerUid || k === meta.id) continue;
    const mesmoUid = !!uidAlvo && k === uidAlvo;
    const mesmoEmail = normalizarEmail(v.email) === emailLc;
    if (mesmoUid || mesmoEmail) alvos.push(k);
  }
  if (!alvos.length) return { ok: true, alterado: false, gabinete: metaPublica(meta) };

  const novos: Record<string, MembroMeta> = {};
  for (const [k, v] of Object.entries(meta.members || {})) novos[k] = { ...v };
  let alterado = false;
  for (const k of alvos) {
    if (novos[k] && novos[k].role !== role) {
      novos[k] = { ...novos[k], role };
      alterado = true;
    }
  }
  if (!alterado) return { ok: true, alterado: false, gabinete: metaPublica(meta) };
  if (!podeAtualizarEquipa(meta, user.uid, { members: novos })) throw new ErroHttp(403, 'sem_permissao');

  const agora = Date.now();
  const stmts: D1Stmt[] = [];
  for (const k of alvos) stmts.push(db.prepare('UPDATE gab_membros SET role = ? WHERE gabinete_id = ? AND uid = ?').bind(role, meta.id, k));
  stmts.push(db.prepare('UPDATE gabinetes SET updated_at = ? WHERE id = ?').bind(agora, meta.id));
  await d1Batch(db, stmts);
  const atual = await carregarGabinete(db, meta.id);
  if (!atual) throw new Error('gabinete desapareceu');
  return { ok: true, alterado: true, gabinete: metaPublica(atual) };
}

async function acaoRemoverMembro(db: D1Like, user: TokenVerificado, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (body.email !== undefined && body.email !== null && typeof body.email !== 'string') throw new ErroHttp(400, 'validacao');
  const emailLc = normalizarEmail(body.email);
  if (emailLc.length > 254) throw new ErroHttp(400, 'validacao');
  let uidInformado: string | undefined;
  if (body.uid !== undefined && body.uid !== null && body.uid !== '') {
    if (typeof body.uid !== 'string' || body.uid.trim().length > 128) throw new ErroHttp(400, 'validacao');
    uidInformado = body.uid.trim();
  }
  if (!emailLc && !uidInformado) throw new ErroHttp(400, 'validacao');
  const meta = await metaDeAcao(db, user, body.gabineteId);

  if (uidInformado && (uidInformado === meta.ownerUid || uidInformado === meta.id)) throw new ErroHttp(403, 'sem_permissao');
  if (emailLc && normalizarEmail(meta.ownerEmail) === emailLc) throw new ErroHttp(403, 'sem_permissao');

  const removidos = new Set<string>();
  const uidReal = uidInformado && !uidInformado.startsWith('col_') && !uidInformado.startsWith('cred_') ? uidInformado : undefined;
  if (uidReal && (meta.members?.[uidReal] || meta.memberUids.includes(uidReal))) {
    if (uidReal === meta.ownerUid || uidReal === meta.id) throw new ErroHttp(403, 'sem_permissao');
    removidos.add(uidReal);
  }
  for (const [k, v] of Object.entries(meta.members || {})) {
    if (k === meta.ownerUid || k === meta.id) continue;
    if (emailLc && normalizarEmail(v.email) === emailLc) removidos.add(k);
  }
  if (!removidos.size) return { ok: true, removidos: [], gabinete: metaPublica(meta) };
  for (const alvo of removidos) {
    if (alvo === meta.ownerUid || alvo === meta.id) throw new ErroHttp(403, 'sem_permissao');
    if (!podeRemoverMembro(meta, user.uid, alvo)) throw new ErroHttp(403, 'sem_permissao');
  }

  const extra: Record<string, unknown> = { ...(meta.extra || {}) };
  let extraMudou = false;
  if (emailLc) {
    const naoEhEmail = (v: unknown) => !(typeof v === 'string' && normalizarEmail(v) === emailLc);
    if (Array.isArray(extra.inviteEmails)) {
      extra.inviteEmails = extra.inviteEmails.filter((e) => typeof e !== 'string' || naoEhEmail(e));
      extraMudou = true;
    }
    if (Array.isArray(extra.invites)) {
      extra.invites = extra.invites.filter((i) => !ehObjetoPlano(i) || typeof i.email !== 'string' || naoEhEmail(i.email));
      extraMudou = true;
    }
    for (const campo of ['inviteRoles', 'inviteExpiries'] as const) {
      const obj = extra[campo];
      if (ehObjetoPlano(obj)) {
        extra[campo] = Object.fromEntries(Object.entries(obj).filter(([k]) => normalizarEmail(k) !== emailLc));
        extraMudou = true;
      }
    }
  }
  const agora = Date.now();
  const stmts: D1Stmt[] = [];
  for (const alvo of removidos) stmts.push(db.prepare('DELETE FROM gab_membros WHERE gabinete_id = ? AND uid = ?').bind(meta.id, alvo));
  if (extraMudou) stmts.push(db.prepare('UPDATE gabinetes SET updated_at = ?, extra = ? WHERE id = ?').bind(agora, JSON.stringify(extra), meta.id));
  else stmts.push(db.prepare('UPDATE gabinetes SET updated_at = ? WHERE id = ?').bind(agora, meta.id));
  await d1Batch(db, stmts);
  const atual = await carregarGabinete(db, meta.id);
  if (!atual) throw new Error('gabinete desapareceu');
  return { ok: true, removidos: [...removidos], gabinete: metaPublica(atual) };
}

async function acaoGuardarCargos(db: D1Like, user: TokenVerificado, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const cargosRaw = body.cargos;
  if (!ehObjetoPlano(cargosRaw)) throw new ErroHttp(400, 'validacao');
  const entradas = Object.entries(cargosRaw);
  if (entradas.length > 50) throw new ErroHttp(400, 'validacao');
  const permitidas = new Set<string>(PERMISSOES_ADMIN);
  const cargos: Record<string, CustomRole> = {};
  for (const [roleId, valor] of entradas) {
    if (!CARGO_ID_RE.test(roleId)) throw new ErroHttp(400, 'validacao');
    if (!ehObjetoPlano(valor)) throw new ErroHttp(400, 'validacao');
    for (const k of Object.keys(valor)) {
      if (!['nome', 'permissoes', 'createdAt', 'createdBy'].includes(k)) throw new ErroHttp(400, 'validacao');
    }
    if (typeof valor.nome !== 'string') throw new ErroHttp(400, 'validacao');
    const nome = valor.nome.trim();
    if (!nome || nome.length > 80) throw new ErroHttp(400, 'validacao');
    if (!Array.isArray(valor.permissoes) || valor.permissoes.length > 30) throw new ErroHttp(400, 'validacao');
    const permissoes: string[] = [];
    for (const p of valor.permissoes) {
      if (typeof p !== 'string' || !permitidas.has(p)) throw new ErroHttp(400, 'validacao');
      if (!permissoes.includes(p)) permissoes.push(p);
    }
    let createdAt: number | undefined;
    if (valor.createdAt !== undefined && valor.createdAt !== null) {
      if (!timestampValido(valor.createdAt)) throw new ErroHttp(400, 'validacao');
      createdAt = Math.trunc(valor.createdAt);
    }
    let createdBy: string | undefined;
    if (valor.createdBy !== undefined && valor.createdBy !== null) {
      if (typeof valor.createdBy !== 'string' || valor.createdBy.length > 128) throw new ErroHttp(400, 'validacao');
      createdBy = valor.createdBy;
    }
    cargos[roleId] = {
      nome,
      permissoes,
      ...(createdAt !== undefined ? { createdAt } : {}),
      ...(createdBy !== undefined ? { createdBy } : {}),
    };
  }
  const meta = await metaDeAcao(db, user, body.gabineteId);
  if (!podeAtualizarEquipa(meta, user.uid, { customRoles: cargos })) throw new ErroHttp(403, 'sem_permissao');
  const agora = Date.now();
  const stmts: D1Stmt[] = [db.prepare('DELETE FROM gab_custom_roles WHERE gabinete_id = ?').bind(meta.id)];
  for (const [roleId, c] of Object.entries(cargos)) {
    stmts.push(
      db.prepare('INSERT INTO gab_custom_roles (gabinete_id, role_id, nome, permissoes, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(meta.id, roleId, c.nome, JSON.stringify(c.permissoes), c.createdAt ?? null, c.createdBy ?? null),
    );
  }
  stmts.push(db.prepare('UPDATE gabinetes SET updated_at = ? WHERE id = ?').bind(agora, meta.id));
  await d1Batch(db, stmts);
  const atual = await carregarGabinete(db, meta.id);
  if (!atual) throw new Error('gabinete desapareceu');
  return { ok: true, gabinete: metaPublica(atual) };
}

async function acaoGarantirMembros(db: D1Like, user: TokenVerificado, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const adicionarRaw = body.adicionar === undefined ? [] : body.adicionar;
  const removerRaw = body.remover === undefined ? [] : body.remover;
  if (!Array.isArray(adicionarRaw) || adicionarRaw.length > 50) throw new ErroHttp(400, 'validacao');
  if (!Array.isArray(removerRaw) || removerRaw.length > 50) throw new ErroHttp(400, 'validacao');

  interface Add { uid: string; email: string; role: string; }
  const adicionar: Add[] = [];
  for (const item of adicionarRaw) {
    if (!ehObjetoPlano(item)) throw new ErroHttp(400, 'validacao');
    const uid = typeof item.uid === 'string' ? item.uid.trim() : '';
    if (!uid || !ID_DOC_RE.test(uid)) throw new ErroHttp(400, 'validacao');
    const emailRaw = item.email === undefined || item.email === null ? '' : item.email;
    if (typeof emailRaw !== 'string' || emailRaw.trim().length > 254) throw new ErroHttp(400, 'validacao');
    const role = typeof item.role === 'string' ? item.role.trim() : '';
    if (!role || role.length > 80) throw new ErroHttp(400, 'validacao');
    adicionar.push({ uid, email: normalizarEmail(emailRaw), role });
  }
  const remover: string[] = [];
  for (const r of removerRaw) {
    if (typeof r !== 'string' || !ID_DOC_RE.test(r.trim())) throw new ErroHttp(400, 'validacao');
    remover.push(r.trim());
  }
  const meta = await metaDeAcao(db, user, body.gabineteId);
  for (const a of adicionar) if (!cargoValido(meta, a.role)) throw new ErroHttp(400, 'validacao');

  const removerSet = new Set(remover);
  if (removerSet.has(meta.ownerUid) || removerSet.has(meta.id)) throw new ErroHttp(403, 'sem_permissao');

  const novosMembros: Record<string, MembroMeta> = {};
  for (const [k, v] of Object.entries(meta.members || {})) novosMembros[k] = { ...v };
  let mudou = false;
  const removerEfetivos: string[] = [];
  for (const alvo of removerSet) {
    if (alvo === meta.ownerUid || alvo === meta.id) continue;
    const existe = !!novosMembros[alvo] || meta.memberUids.includes(alvo);
    if (!existe) continue;
    if (!podeRemoverMembro(meta, user.uid, alvo)) throw new ErroHttp(403, 'sem_permissao');
    if (novosMembros[alvo]) delete novosMembros[alvo];
    removerEfetivos.push(alvo);
    mudou = true;
  }
  const adicoesPorUid = new Map<string, Add>();
  for (const a of adicionar) {
    if (removerSet.has(a.uid) || a.uid === meta.ownerUid || a.uid === meta.id) continue;
    adicoesPorUid.set(a.uid, a);
  }
  const adicoesEfetivas: Add[] = [];
  const agora = Date.now();
  for (const a of adicoesPorUid.values()) {
    const atual = novosMembros[a.uid];
    if (atual && atual.role === a.role && normalizarEmail(atual.email) === a.email) continue;
    novosMembros[a.uid] = { role: a.role, addedAt: atual ? atual.addedAt : agora, email: a.email };
    adicoesEfetivas.push(a);
    mudou = true;
  }
  if (!mudou) return { ok: true, adicionados: [], removidos: [], gabinete: metaPublica(meta) };
  if (!podeAtualizarEquipa(meta, user.uid, { members: novosMembros, memberUids: Object.keys(novosMembros) })) {
    throw new ErroHttp(403, 'sem_permissao');
  }

  const stmts: D1Stmt[] = [];
  for (const alvo of removerEfetivos) stmts.push(db.prepare('DELETE FROM gab_membros WHERE gabinete_id = ? AND uid = ?').bind(meta.id, alvo));
  for (const a of adicoesEfetivas) {
    const addedAt = novosMembros[a.uid]?.addedAt ?? agora;
    stmts.push(
      db.prepare('INSERT INTO gab_membros (gabinete_id, uid, role, email, added_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(gabinete_id, uid) DO UPDATE SET role = excluded.role, email = excluded.email')
        .bind(meta.id, a.uid, a.role, a.email, addedAt),
    );
  }
  stmts.push(db.prepare('UPDATE gabinetes SET updated_at = ? WHERE id = ?').bind(agora, meta.id));
  await d1Batch(db, stmts);
  const atual = await carregarGabinete(db, meta.id);
  if (!atual) throw new Error('gabinete desapareceu');
  return { ok: true, adicionados: adicoesEfetivas.map((a) => a.uid), removidos: removerEfetivos, gabinete: metaPublica(atual) };
}

export const onRequestGet: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (!origemLeituraOk(request)) return respostaErro('origem_nao_autorizada', 403, origin, METODOS);
  const user = await autenticarBearer(request, env);
  if (!user) return respostaErro('nao_autenticado', 401, origin, METODOS);
  if (!rate.permitido(`get:${user.uid}`, LIMITE_LEITURA)) return respostaErro('demasiados_pedidos', 429, origin, METODOS);
  const url = new URL(request.url);
  const idRaw = url.searchParams.get('id');
  const db = dbDados(env);
  if (!db) return respostaErro('servico_indisponivel', 503, origin, METODOS);
  try {
    if (!(await contaTecnicaAutorizada(db, user))) return respostaErro('sem_permissao', 403, origin, METODOS);
    const claims = claimsTecnicos(user);
    if (idRaw !== null) {
      if (!idGabineteValido(idRaw)) return respostaErro('validacao', 400, origin, METODOS);
      if (claims.employeeOnly && claims.gabineteId !== idRaw) return respostaErro('sem_permissao', 403, origin, METODOS);
      const meta = await metaParaAcesso(db, idRaw, user.uid);
      if (!meta || !gabIsUser(meta, user.uid)) return respostaErro('sem_permissao', 403, origin, METODOS);
      return respostaJson(metaPublica(meta), 200, origin, METODOS);
    }
    const ids = new Set<string>();
    const dono = await db.prepare('SELECT id FROM gabinetes WHERE owner_uid = ?').bind(user.uid).all<{ id: string }>();
    for (const r of dono.results || []) ids.add(String(r.id));
    const membro = await db.prepare('SELECT gabinete_id FROM gab_membros WHERE uid = ?').bind(user.uid).all<{ gabinete_id: string }>();
    for (const r of membro.results || []) ids.add(String(r.gabinete_id));
    const carregados: GabineteMeta[] = [];
    for (const id of ids) {
      if (claims.employeeOnly && claims.gabineteId !== id) continue;
      const meta = await carregarGabinete(db, id);
      if (meta && gabIsUser(meta, user.uid)) carregados.push(meta);
    }
    carregados.sort((a, b) => (b.updatedAt - a.updatedAt) || a.id.localeCompare(b.id));
    return respostaJson({ ok: true, meus: carregados.map(metaPublica) }, 200, origin, METODOS);
  } catch {
    return respostaErro('falha_ao_ler', 500, origin, METODOS);
  }
};

export const onRequestPost: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (!origemEscritaOk(request)) return respostaErro('origem_nao_autorizada', 403, origin, METODOS);
  const user = await autenticarBearer(request, env);
  if (!user) return respostaErro('nao_autenticado', 401, origin, METODOS);
  if (!rate.permitido(`post:${user.uid}`, LIMITE_ESCRITA)) return respostaErro('demasiados_pedidos', 429, origin, METODOS);
  const corpo = await lerCorpoJson(request, MAX_BODY);
  if (!corpo.ok) return respostaErro(corpo.erro, corpo.status, origin, METODOS);
  const body = corpo.body;
  const action = typeof body.action === 'string' ? body.action.trim() : '';
  if (!(ACOES as readonly string[]).includes(action)) return respostaErro('validacao', 400, origin, METODOS);
  const db = dbDados(env);
  if (!db) return respostaErro('servico_indisponivel', 503, origin, METODOS);
  try {
    if (!(await contaTecnicaAutorizada(db, user))) return respostaErro('sem_permissao', 403, origin, METODOS);
    let resultado: Record<string, unknown>;
    switch (action) {
      case 'garantir_default': resultado = await acaoGarantirDefault(db, user); break;
      case 'criar': resultado = await acaoCriar(db, user, body); break;
      case 'atualizar_cargo': resultado = await acaoAtualizarCargo(db, user, body); break;
      case 'remover_membro': resultado = await acaoRemoverMembro(db, user, body); break;
      case 'guardar_cargos': resultado = await acaoGuardarCargos(db, user, body); break;
      case 'garantir_membros': resultado = await acaoGarantirMembros(db, user, body); break;
      default: return respostaErro('validacao', 400, origin, METODOS);
    }
    return respostaJson(resultado, 200, origin, METODOS);
  } catch (e) {
    if (e instanceof ErroHttp) return respostaErro(e.codigo, e.status, origin, METODOS);
    return respostaErro('falha_ao_guardar', 500, origin, METODOS);
  }
};

export const onRequestOptions: PagesFunction = async ({ request }) => tratarOptions(request, METODOS);

export const onRequest: PagesFunction = async (ctx) => {
  const metodo = ctx.request.method.toUpperCase();
  if (metodo === 'GET') return onRequestGet(ctx);
  if (metodo === 'POST') return onRequestPost(ctx);
  if (metodo === 'OPTIONS') return onRequestOptions(ctx);
  return respostaMetodoNaoPermitido(PERMITIDOS, ctx.request.headers.get('Origin'));
};
