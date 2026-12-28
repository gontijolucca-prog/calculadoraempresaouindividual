/**
 * Lógica partilhada da migração Firestore → Cloudflare D1 (`estudo360-data`).
 *
 * Usada por:
 *   scripts/inventario-backup.mjs   (F0 — contagens, zero PII)
 *   scripts/d1-importar.mjs         (F2 — importação idempotente)
 *   scripts/d1-verificar.mjs        (F2 — contagens + hashes + amostras)
 *   scripts/d1-para-firestore.mjs   (F2 — rollback)
 *
 * Este módulo NÃO fala com a rede nem com o disco: só transforma dados em
 * memória. Nunca imprimir linhas/documentos a partir daqui (têm dados de
 * clientes). Os relatórios só podem levar números, nomes de tabelas/colunas
 * e hashes.
 */
import crypto from 'node:crypto';
import zlib from 'node:zlib';

export const SEED_AMOSTRA = 'e360-d1-verificar-v1';
export const TAMANHO_AMOSTRA = 20;
export const LIMITE_HASH_COMPLETO = 400;

// ── Metadados das tabelas (ordem = colunas na migração 0001_init.sql) ─────
// `imutavel: true` → ON CONFLICT DO NOTHING (append-only / só inserção).
// `updateCols` → colunas atualizadas num conflito; as restantes ficam como estão.
export const TABELAS = {
  gabinetes: {
    cols: ['id', 'nome', 'nif', 'owner_uid', 'owner_email', 'created_at', 'updated_at', 'extra'],
    pk: ['id'], updated: 'updated_at', json: ['extra'],
  },
  gab_membros: {
    cols: ['gabinete_id', 'uid', 'role', 'email', 'added_at'],
    pk: ['gabinete_id', 'uid'], json: [],
  },
  gab_custom_roles: {
    cols: ['gabinete_id', 'role_id', 'nome', 'permissoes', 'created_at', 'created_by'],
    pk: ['gabinete_id', 'role_id'], json: ['permissoes'],
  },
  gab_settings: {
    cols: ['gabinete_id', 'chave', 'valor', 'updated_at'],
    pk: ['gabinete_id', 'chave'], updated: 'updated_at', json: ['valor'],
  },
  gab_docs: {
    cols: ['gabinete_id', 'col', 'id', 'data', 'updated_at', 'updated_by'],
    pk: ['gabinete_id', 'col', 'id'], updated: 'updated_at', json: ['data'],
  },
  contab_config: {
    cols: ['gabinete_id', 'empresa_id', 'data', 'rev', 'reset', 'updated_at', 'updated_by'],
    pk: ['gabinete_id', 'empresa_id'], updated: 'updated_at', json: ['data'],
    updateCols: ['data', 'reset', 'updated_at', 'updated_by'], // rev nunca regride
  },
  contab_lancamentos: {
    cols: ['gabinete_id', 'empresa_id', 'id', 'data', 'criado_em', 'rev'],
    pk: ['gabinete_id', 'empresa_id', 'id'], imutavel: true, json: ['data'],
  },
  contab_auditoria: {
    cols: ['gabinete_id', 'empresa_id', 'id', 'data', 'em', 'rev'],
    pk: ['gabinete_id', 'empresa_id', 'id'], imutavel: true, json: ['data'],
  },
  contab_fechos: {
    cols: ['gabinete_id', 'empresa_id', 'chave', 'data', 'rev'],
    pk: ['gabinete_id', 'empresa_id', 'chave'], imutavel: true, json: ['data'],
  },
  empresa_snapshots: {
    cols: ['gabinete_id', 'updated_at', 'chunks', 'seq'],
    pk: ['gabinete_id'], updated: 'updated_at', json: [],
    updateCols: ['updated_at', 'chunks'], // seq nunca regride
  },
  empresa_chunks: {
    cols: ['gabinete_id', 'idx', 'list_json', 'updated_at'],
    pk: ['gabinete_id', 'idx'], updated: 'updated_at', json: ['list_json'],
  },
  employee_credentials: {
    cols: ['credential_id', 'gabinete_id', 'uid', 'nome', 'email', 'email_hash', 'role', 'status', 'normal_uid', 'created_at', 'updated_at', 'data'],
    pk: ['credential_id'], updated: 'updated_at', json: ['data'],
  },
  employee_login_indexes: {
    cols: ['email_hash', 'email', 'credential_ids', 'updated_at'],
    pk: ['email_hash'], updated: 'updated_at', json: ['credential_ids'],
  },
  employee_profiles: {
    cols: ['uid', 'credential_id', 'gabinete_id', 'nome', 'email', 'role', 'status', 'created_at', 'updated_at', 'data'],
    pk: ['uid'], json: ['data'],
  },
  public_propostas: {
    cols: ['slug', 'owner_uid', 'expires_at', 'updated_at', 'payload'],
    pk: ['slug'], updated: 'updated_at', json: ['payload'],
  },
  notas_reuniao: {
    cols: ['id', 'marcador', 'text', 'created_at', 'autor', 'atualizado', 'aprovado'],
    pk: ['id'], json: [],
  },
  auth_events: {
    cols: ['id', 'uid', 'email', 'type', 'at', 'verified', 'app'],
    pk: ['id'], json: [],
  },
  audit_events: {
    cols: ['id', 'uid', 'email', 'type', 'detail', 'empresa_id', 'ts', 'payload'],
    pk: ['id'], json: ['payload'],
  },
  erros: {
    cols: ['id', 'msg', 'stack', 'url', 'ua', 'build', 'created_at', 'resolvido'],
    pk: ['id'], json: [],
  },
  migracoes: {
    cols: ['uid', 'empresas_para_gabinete', 'at'],
    pk: ['uid'], json: [],
  },
  pricing_legado: {
    cols: ['id', 'data', 'updated_at'],
    pk: ['id'], updated: 'updated_at', json: ['data'],
  },
};

export const ORDEM_TABELAS = Object.keys(TABELAS);

/** Coleções de `gabinete/{gid}/{col}` que o cliente grava em `gab_docs`. */
export const COLECOES_GABINETE = [
  'actas', 'alertasGeral', 'assuntosGeral', 'clientes', 'cofre', 'colaboradores',
  'contactosGeral', 'conversas', 'documentos', 'envios', 'meta', 'modelos',
  'obrigacoes', 'ocorrencias', 'propostas', 'tarefas', 'tempos',
];

// ── Backup E360B1 ─────────────────────────────────────────────────────────

/** Decifra um backup E360B1 (scrypt + AES-256-GCM + gzip + JSON) em memória. */
export function decifrarBackup(buffer, chave) {
  const KEY = String(chave || '');
  if (KEY.length < 32) throw new Error('BACKUP_KEY ausente ou curta (mínimo 32 caracteres)');
  if (!Buffer.isBuffer(buffer) || buffer.length < 60) throw new Error('backup_invalido: ficheiro demasiado curto');
  if (buffer.subarray(0, 6).toString('latin1') !== 'E360B1') throw new Error('backup_invalido: cabeçalho E360B1 em falta');
  const salt = buffer.subarray(6, 22);
  const iv = buffer.subarray(22, 34);
  const tag = buffer.subarray(34, 50);
  const body = buffer.subarray(50);
  const key = crypto.scryptSync(KEY, salt, 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  let compressed;
  try {
    compressed = Buffer.concat([decipher.update(body), decipher.final()]);
  } catch {
    throw new Error('backup_invalido: não foi possível decifrar (chave errada ou ficheiro corrompido)');
  }
  let payload;
  try {
    payload = JSON.parse(zlib.gunzipSync(compressed).toString('utf8'));
  } catch {
    throw new Error('backup_invalido: conteúdo gzip/JSON inválido');
  }
  if (!payload || !Array.isArray(payload.documents)) throw new Error('backup_invalido: lista de documentos em falta');
  return payload;
}

// ── Valores Firestore REST → JSON ─────────────────────────────────────────

export function fromFirestoreValue(value) {
  if (!value || typeof value !== 'object') return null;
  if ('nullValue' in value) return null;
  if ('stringValue' in value) return value.stringValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('timestampValue' in value) return value.timestampValue;
  if ('arrayValue' in value) {
    const values = value.arrayValue?.values || [];
    return values.map(fromFirestoreValue);
  }
  if ('mapValue' in value) {
    const fields = value.mapValue?.fields || {};
    return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, fromFirestoreValue(v)]));
  }
  if ('bytesValue' in value) return String(value.bytesValue);
  if ('referenceValue' in value) return String(value.referenceValue);
  if ('geoPointValue' in value) return value.geoPointValue;
  return null;
}

export function fromFirestoreFields(fields) {
  return Object.fromEntries(Object.entries(fields || {}).map(([k, v]) => [k, fromFirestoreValue(v)]));
}

// ── Utilidades de valores ─────────────────────────────────────────────────

const ehObjeto = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** JSON determinístico (chaves ordenadas em todos os objetos). Sem undefined. */
export function jsonEstavel(valor) {
  if (valor === undefined) return 'null';
  if (valor === null || typeof valor !== 'object') return JSON.stringify(valor);
  if (Array.isArray(valor)) return `[${valor.map((v) => jsonEstavel(v === undefined ? null : v)).join(',')}]`;
  const chaves = Object.keys(valor).filter((k) => valor[k] !== undefined).sort();
  return `{${chaves.map((k) => `${JSON.stringify(k)}:${jsonEstavel(valor[k])}`).join(',')}}`;
}

/** Número (ms) ou null. Aceita número, ISO string, {seconds} ou {_seconds}. */
export function numeroOuMs(valor) {
  if (typeof valor === 'number' && Number.isFinite(valor)) return Math.trunc(valor);
  if (typeof valor === 'string' && valor) {
    const t = Date.parse(valor);
    if (Number.isFinite(t)) return t;
    if (/^-?\d+$/.test(valor)) return Math.trunc(Number(valor));
    return null;
  }
  if (ehObjeto(valor)) {
    const s = valor.seconds ?? valor._seconds;
    if (typeof s === 'number' && Number.isFinite(s)) return Math.trunc(s * 1000);
  }
  return null;
}

export function msDe(valor, fallback = 0) {
  return numeroOuMs(valor) ?? fallback;
}

function textoOuNull(valor) {
  if (valor === null || valor === undefined) return null;
  return typeof valor === 'string' ? valor : String(valor);
}

function boolInt(valor) {
  return valor ? 1 : 0;
}

function boolIntOuNull(valor) {
  if (valor === true) return 1;
  if (valor === false) return 0;
  return null;
}

/** Remove `saftXml` de cada empresa (nunca vai para a cloud — como no cliente). */
export function limparSaftXml(list) {
  if (!Array.isArray(list)) return [];
  return list.map((e) => {
    if (!ehObjeto(e) || !('saftXml' in e)) return e;
    const { saftXml: _omit, ...rest } = e;
    return rest;
  });
}

function listaStrings(valor) {
  return Array.isArray(valor) ? valor.map(String) : [];
}

// ── Resumos de gabinete (para verificação específica members/memberUids/customRoles) ──

export function resumirMetaGabinete(data) {
  const d = ehObjeto(data) ? data : {};
  const members = {};
  for (const [uid, m] of Object.entries(ehObjeto(d.members) ? d.members : {})) {
    members[uid] = {
      role: String(m?.role || 'contabilista'),
      addedAt: msDe(m?.addedAt, 0),
      email: String(m?.email || ''),
    };
  }
  const memberUids = [...new Set([...listaStrings(d.memberUids), ...Object.keys(members)])].sort();
  // memberUids sem entrada em `members` contam como contabilista (regras / construirPlano).
  for (const uid of memberUids) {
    if (!members[uid]) members[uid] = { role: 'contabilista', addedAt: 0, email: '' };
  }
  const customRoles = {};
  for (const [id, cr] of Object.entries(ehObjeto(d.customRoles) ? d.customRoles : {})) {
    customRoles[id] = {
      nome: String(cr?.nome || ''),
      permissoes: listaStrings(cr?.permissoes),
      createdAt: cr?.createdAt != null ? numeroOuMs(cr.createdAt) : null,
      createdBy: cr?.createdBy != null ? String(cr.createdBy) : null,
    };
  }
  const ordenado = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
  return {
    ownerUid: String(d.ownerUid || ''),
    members: ordenado(members),
    memberUids,
    customRoles: ordenado(customRoles),
  };
}

// ── Plano de migração: backup → linhas D1 ─────────────────────────────────

/**
 * Converte os documentos crus do backup em linhas para as tabelas D1.
 * Devolve também contagens/inventário (sem PII) e originais úteis à verificação.
 */
export function construirPlano(payload) {
  const exportedAtMs = Date.parse(payload?.exportedAt || '') || 0;
  const exportedAt = exportedAtMs || 0;
  const docsRaw = Array.isArray(payload?.documents) ? payload.documents : [];
  const tabelas = Object.fromEntries(ORDEM_TABELAS.map((t) => [t, []]));
  const ignorados = {};
  const desconhecidas = {};
  const desconhecidasCampos = {};
  const porRaiz = {};
  const porCol = {};
  const contabCont = { config: 0, lancamentos: 0, auditoria: 0, fechos: 0 };
  const docsPorGabinete = new Map();
  const gabineteColsPorGabinete = new Map();
  const originaisGabinetes = new Map();
  let totalValidos = 0;
  let totalInvalidos = 0;
  let declarado = Number.isFinite(Number(payload?.count)) ? Number(payload.count) : null;

  const addIgn = (grupo) => { ignorados[grupo] = (ignorados[grupo] || 0) + 1; };
  const addDesconhecida = (nome, data) => {
    desconhecidas[nome] = (desconhecidas[nome] || 0) + 1;
    // Só nomes de campos (esquema), nunca valores — para classificar coleções novas.
    if (data && typeof data === 'object' && !Array.isArray(data) && data !== null && !desconhecidasCampos[nome]) {
      desconhecidasCampos[nome] = Object.keys(data).sort().slice(0, 40);
    }
  };
  const somar = (mapa, chave) => { mapa.set(chave, (mapa.get(chave) || 0) + 1); };
  const contaGab = (gid) => somar(docsPorGabinete, gid);
  const push = (t, linha) => { tabelas[t].push(linha); };

  const empresasChunks = new Map(); // gid → [{idx, list, updatedAt, docId}]
  const empresasLegado = new Map(); // gid → {data, updateTimeMs}

  for (const d of docsRaw) {
    const name = String(d?.name || '');
    const path = name.split('/documents/')[1] || '';
    if (!path || !d?.fields || typeof d.fields !== 'object') { totalInvalidos++; continue; }
    const seg = path.split('/');
    if (seg.length < 2 || seg.length % 2 !== 0) { totalInvalidos++; continue; }
    totalValidos++;
    const raiz = seg[0];
    porRaiz[raiz] = (porRaiz[raiz] || 0) + 1;
    const data = fromFirestoreFields(d.fields);
    const updateTimeMs = Date.parse(d.updateTime || '') || 0;
    const fallback = updateTimeMs || exportedAt;
    const docId = seg[seg.length - 1];

    // ── gabinetes/{gid} e gabinetes/{gid}/settings/{doc} ──
    if (raiz === 'gabinetes') {
      if (seg.length === 2) {
        const gid = seg[1];
        originaisGabinetes.set(gid, data);
        contaGab(gid);
        const membersObj = ehObjeto(data.members) ? data.members : {};
        const memberUids = listaStrings(data.memberUids);
        const conhecidos = new Set(['id', 'nome', 'nif', 'ownerUid', 'ownerEmail', 'createdAt', 'updatedAt', 'memberUids', 'members', 'customRoles']);
        const extra = {};
        for (const [k, v] of Object.entries(data)) if (!conhecidos.has(k)) extra[k] = v;
        push('gabinetes', {
          id: gid,
          nome: String(data.nome || ''),
          nif: textoOuNull(data.nif),
          owner_uid: String(data.ownerUid || ''),
          owner_email: String(data.ownerEmail || ''),
          created_at: msDe(data.createdAt, 0),
          updated_at: msDe(data.updatedAt, fallback),
          extra: jsonEstavel(extra),
        });
        const uids = [...new Set([...memberUids, ...Object.keys(membersObj)])].sort();
        for (const uid of uids) {
          const m = ehObjeto(membersObj[uid]) ? membersObj[uid] : {};
          push('gab_membros', {
            gabinete_id: gid,
            uid,
            role: String(m.role || 'contabilista'),
            email: String(m.email || ''),
            added_at: msDe(m.addedAt, 0),
          });
        }
        for (const [roleId, cr] of Object.entries(ehObjeto(data.customRoles) ? data.customRoles : {})) {
          const c = ehObjeto(cr) ? cr : {};
          push('gab_custom_roles', {
            gabinete_id: gid,
            role_id: roleId,
            nome: String(c.nome || ''),
            permissoes: jsonEstavel(listaStrings(c.permissoes)),
            created_at: c.createdAt != null ? numeroOuMs(c.createdAt) : null,
            created_by: c.createdBy != null ? String(c.createdBy) : null,
          });
        }
      } else if (seg.length === 4 && seg[2] === 'settings') {
        const gid = seg[1];
        contaGab(gid);
        push('gab_settings', {
          gabinete_id: gid,
          chave: seg[3],
          valor: jsonEstavel(data),
          updated_at: msDe(data.updatedAt, fallback),
        });
      } else {
        addDesconhecida('gabinetes/outro');
      }
      continue;
    }

    // ── gabinete/{gid}/... ──
    if (raiz === 'gabinete') {
      if (seg.length === 4) {
        const gid = seg[1];
        const col = seg[2];
        if (gid === 'shared') { addIgn('gabinete_shared'); continue; }
        contaGab(gid);
        if (col === 'contabilidade') {
          contabCont.config++;
          push('contab_config', {
            gabinete_id: gid,
            empresa_id: docId,
            data: jsonEstavel(data),
            rev: 1,
            reset: 0,
            updated_at: msDe(data.atualizadoEm ?? data._atualizadoEm, fallback),
            updated_by: textoOuNull(data._uid),
          });
        } else {
          porCol[col] = (porCol[col] || 0) + 1;
          if (!gabineteColsPorGabinete.has(gid)) gabineteColsPorGabinete.set(gid, {});
          const colsGab = gabineteColsPorGabinete.get(gid);
          colsGab[col] = (colsGab[col] || 0) + 1;
          const upd = numeroOuMs(data._updatedAt) ?? numeroOuMs(data.updatedAt) ?? fallback;
          push('gab_docs', {
            gabinete_id: gid,
            col,
            id: docId,
            data: jsonEstavel(data),
            updated_at: upd,
            updated_by: textoOuNull(data._uid),
          });
        }
      } else if (seg.length === 6 && seg[2] === 'contabilidade') {
        const gid = seg[1];
        const empresa = seg[3];
        const sub = seg[4];
        if (gid === 'shared') { addIgn('gabinete_shared'); continue; }
        contaGab(gid);
        if (sub === 'lancamentos') {
          contabCont.lancamentos++;
          push('contab_lancamentos', {
            gabinete_id: gid, empresa_id: empresa, id: docId,
            data: jsonEstavel(data), criado_em: msDe(data.criadoEm, 0), rev: 1,
          });
        } else if (sub === 'auditoria') {
          contabCont.auditoria++;
          push('contab_auditoria', {
            gabinete_id: gid, empresa_id: empresa, id: docId,
            data: jsonEstavel(data), em: msDe(data.em ?? data.ts ?? data.quando, 0), rev: 1,
          });
        } else if (sub === 'fechos') {
          contabCont.fechos++;
          push('contab_fechos', {
            gabinete_id: gid, empresa_id: empresa, chave: docId,
            data: jsonEstavel(data), rev: 1,
          });
        } else {
          addIgn('contabilidade_sub_desconhecida');
        }
      } else {
        addDesconhecida('gabinete/outro');
      }
      continue;
    }

    // ── empresas/{gid} e empresas/{gid}/chunks/{idx} ──
    if (raiz === 'empresas') {
      if (seg.length === 2) {
        const gid = seg[1];
        if (gid === 'shared') { addIgn('empresas_shared'); continue; }
        contaGab(gid);
        empresasLegado.set(gid, { data, updateTimeMs });
      } else if (seg.length === 4 && seg[2] === 'chunks') {
        const gid = seg[1];
        if (gid === 'shared') { addIgn('empresas_shared'); continue; }
        contaGab(gid);
        const idxCampo = numeroOuMs(data.chunk);
        const idxDoc = /^\d+$/.test(docId) ? Number(docId) : null;
        const idx = idxCampo !== null && idxCampo >= 0 ? idxCampo : (idxDoc ?? 0);
        if (!empresasChunks.has(gid)) empresasChunks.set(gid, []);
        empresasChunks.get(gid).push({
          idx,
          list: Array.isArray(data.list) ? data.list : [],
          updatedAt: numeroOuMs(data.updatedAt) ?? fallback,
          docId,
        });
      } else {
        addDesconhecida('empresas/outro');
      }
      continue;
    }

    if (raiz === 'pendingMemberships') { addIgn('pendingMemberships'); continue; }
    if (raiz === '_ensaio_restauro') { addIgn('_ensaio_restauro'); continue; }

    // ── Coleções raiz de 2 segmentos ──
    if (seg.length === 2) {
      switch (raiz) {
        case 'migrations':
          push('migracoes', {
            uid: docId,
            empresas_para_gabinete: textoOuNull(data.empresasParaGabinete),
            at: data.at != null ? numeroOuMs(data.at) : null,
          });
          break;
        case 'publicPropostas':
          push('public_propostas', {
            slug: docId,
            owner_uid: String(data.ownerUid || ''),
            expires_at: msDe(data.expiresAt, 0),
            updated_at: msDe(data.updatedAt, 0),
            payload: jsonEstavel(data),
          });
          break;
        case 'updates':
          push('notas_reuniao', {
            id: docId,
            marcador: String(data.autor || data.marcador || ''),
            text: String(data.text || ''),
            created_at: msDe(data.createdAt, 0),
            autor: textoOuNull(data.autor),
            atualizado: boolInt(data.atualizado),
            aprovado: boolInt(data.aprovado),
          });
          break;
        case 'pricing':
        case 'config':
          // `config/{doc}` é a tabela de honorários legada (1 doc em 24/12/2026); vai para pricing_legado.
          push('pricing_legado', {
            id: raiz === 'config' ? `config_${docId}` : docId,
            data: jsonEstavel(data),
            updated_at: data.updatedAt != null ? numeroOuMs(data.updatedAt) : (data.atualizadoEm != null ? numeroOuMs(data.atualizadoEm) : null),
          });
          break;
        case 'auth_events':
          push('auth_events', {
            id: docId,
            uid: String(data.uid || ''),
            email: textoOuNull(data.email),
            type: String(data.type || ''),
            at: msDe(data.at, 0),
            verified: boolIntOuNull(data.verified),
            app: textoOuNull(data.app),
          });
          break;
        case 'audit_events':
          push('audit_events', {
            id: docId,
            uid: String(data.uid || ''),
            email: textoOuNull(data.email),
            type: String(data.type || ''),
            detail: textoOuNull(data.detail),
            empresa_id: textoOuNull(data.empresaId),
            ts: msDe(data.ts, 0),
            payload: data.payload !== undefined && data.payload !== null ? jsonEstavel(data.payload) : null,
          });
          break;
        case 'erros':
          push('erros', {
            id: docId,
            msg: String(data.msg || ''),
            stack: textoOuNull(data.stack),
            url: textoOuNull(data.url),
            ua: textoOuNull(data.ua),
            build: textoOuNull(data.build),
            created_at: msDe(data.createdAt, 0),
            resolvido: boolInt(data.resolvido),
          });
          break;
        case 'employeeCredentials':
          push('employee_credentials', {
            credential_id: docId,
            gabinete_id: String(data.gabineteId || ''),
            uid: String(data.uid || ''),
            nome: String(data.nome || ''),
            email: String(data.email || ''),
            email_hash: String(data.emailHash || ''),
            role: String(data.role || ''),
            status: String(data.status || ''),
            normal_uid: textoOuNull(data.normalUid),
            created_at: data.createdAt != null ? numeroOuMs(data.createdAt) : null,
            updated_at: data.updatedAt != null ? numeroOuMs(data.updatedAt) : null,
            data: jsonEstavel(data),
          });
          break;
        case 'employeeLoginIndexes':
          push('employee_login_indexes', {
            email_hash: docId,
            email: String(data.email || ''),
            credential_ids: jsonEstavel(listaStrings(data.credentialIds)),
            updated_at: msDe(data.updatedAt, 0),
          });
          break;
        case 'employeeProfiles':
          push('employee_profiles', {
            uid: docId,
            credential_id: textoOuNull(data.credentialId),
            gabinete_id: textoOuNull(data.gabineteId),
            nome: textoOuNull(data.nome),
            email: textoOuNull(data.email),
            role: textoOuNull(data.role),
            status: textoOuNull(data.status),
            created_at: data.createdAt != null ? numeroOuMs(data.createdAt) : null,
            updated_at: data.updatedAt != null ? numeroOuMs(data.updatedAt) : null,
            data: jsonEstavel(data),
          });
          break;
        case 'ai_suggestions':
          addIgn('ai_suggestions');
          break;
        case 'convites':
          addIgn('convites');
          break;
        case 'notasPainel':
          addIgn('notasPainel');
          break;
        default:
          addDesconhecida(raiz, data);
      }
      continue;
    }

    addDesconhecida(raiz, data);
  }

  // ── Empresas: chunks explícitos ou doc legado dividido em chunks de 20 ──
  const gidsEmpresas = [...new Set([...empresasChunks.keys(), ...empresasLegado.keys()])].sort();
  for (const gid of gidsEmpresas) {
    const chunks = (empresasChunks.get(gid) || []).slice().sort((a, b) => a.idx - b.idx || a.docId.localeCompare(b.docId));
    const legado = empresasLegado.get(gid);
    const linhas = [];
    const vistos = new Set();
    if (chunks.length) {
      for (const c of chunks) {
        if (vistos.has(c.idx)) continue;
        vistos.add(c.idx);
        linhas.push({
          gabinete_id: gid,
          idx: c.idx,
          list_json: jsonEstavel(limparSaftXml(c.list)),
          updated_at: c.updatedAt,
        });
      }
      // O doc legado coexiste com chunks em alguns gabinetes: os chunks mandam.
      if (legado) addIgn('empresas_legado_duplicado');
    } else if (legado) {
      const lista = limparSaftXml(Array.isArray(legado.data.list) ? legado.data.list : []);
      const updated = numeroOuMs(legado.data.updatedAt) ?? (legado.updateTimeMs || exportedAt);
      for (let i = 0; i * 20 < lista.length; i++) {
        linhas.push({
          gabinete_id: gid,
          idx: i,
          list_json: jsonEstavel(lista.slice(i * 20, i * 20 + 20)),
          updated_at: updated,
        });
      }
      if (!linhas.length) {
        // Doc legado vazio: mantém o snapshot vazio para preservar a contagem.
        linhas.length = 0;
      }
    }
    for (const l of linhas) push('empresa_chunks', l);
    const updatedSnapshot = linhas.length
      ? Math.max(...linhas.map((l) => l.updated_at))
      : (legado ? msDe(legado.data.updatedAt, legado.updateTimeMs || exportedAt) : exportedAt);
    push('empresa_snapshots', {
      gabinete_id: gid,
      updated_at: updatedSnapshot,
      chunks: linhas.length,
      seq: 0,
    });
  }

  const contagens = Object.fromEntries(ORDEM_TABELAS.map((t) => [t, tabelas[t].length]));
  const totalLinhas = ORDEM_TABELAS.reduce((s, t) => s + contagens[t], 0);

  // ── Resumo sem PII (inventário) ──
  const docsPorGab = [...docsPorGabinete.values()];
  const histograma = { '0': 0, '1-10': 0, '11-100': 0, '101-500': 0, '501-2000': 0, '2000+': 0 };
  for (const n of docsPorGab) {
    if (n === 0) histograma['0']++;
    else if (n <= 10) histograma['1-10']++;
    else if (n <= 100) histograma['11-100']++;
    else if (n <= 500) histograma['101-500']++;
    else if (n <= 2000) histograma['501-2000']++;
    else histograma['2000+']++;
  }
  const ordenado = docsPorGab.slice().sort((a, b) => a - b);
  const mediana = ordenado.length ? ordenado[Math.floor(ordenado.length / 2)] : 0;
  const ordenarObjeto = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));

  const inventario = {
    formato: 'inventario-d1-v1',
    backup: {
      exportadoEm: payload?.exportedAt || null,
      projecto: typeof payload?.project === 'string' ? payload.project : null,
      totalDeclarado: declarado,
      totalDocumentos: docsRaw.length,
      validos: totalValidos,
      invalidos: totalInvalidos,
    },
    raiz: ordenarObjeto(porRaiz),
    gabinetesMeta: {
      total: tabelas.gabinetes.length,
      membros: tabelas.gab_membros.length,
      cargosPersonalizados: tabelas.gab_custom_roles.length,
      settings: tabelas.gab_settings.length,
      settingsPorChave: Object.fromEntries(tabelas.gab_settings.reduce((m, r) => m.set(r.chave, (m.get(r.chave) || 0) + 1), new Map())),
    },
    gabinete: {
      documentos: tabelas.gab_docs.length,
      porCol: ordenarObjeto(porCol),
      contabilidade: { ...contabCont },
      porGabinete: {
        total: docsPorGab.length,
        minimo: ordenado[0] ?? 0,
        maximo: ordenado[ordenado.length - 1] ?? 0,
        mediana,
        histograma,
      },
    },
    empresas: {
      snapshots: tabelas.empresa_snapshots.length,
      chunks: tabelas.empresa_chunks.length,
      docLegadoUsado: gidsEmpresas.filter((g) => !(empresasChunks.get(g) || []).length && empresasLegado.has(g)).length,
      docLegadoDuplicadoIgnorado: ignorados.empresas_legado_duplicado || 0,
      sharedIgnorado: ignorados.empresas_shared || 0,
    },
    raizColecoes: {
      public_propostas: tabelas.public_propostas.length,
      notas_reuniao: tabelas.notas_reuniao.length,
      auth_events: tabelas.auth_events.length,
      audit_events: tabelas.audit_events.length,
      erros: tabelas.erros.length,
      migracoes: tabelas.migracoes.length,
      employee_credentials: tabelas.employee_credentials.length,
      employee_login_indexes: tabelas.employee_login_indexes.length,
      employee_profiles: tabelas.employee_profiles.length,
      pricing_legado: tabelas.pricing_legado.length,
    },
    ignorados: ordenarObjeto(ignorados),
    desconhecidas: {
      total: Object.values(desconhecidas).reduce((s, n) => s + n, 0),
      nomes: ordenarObjeto(desconhecidas),
      campos: Object.fromEntries(Object.entries(desconhecidasCampos).sort(([a], [b]) => a.localeCompare(b))),
    },
    contagensTabela: contagens,
    totalLinhas,
  };

  return {
    exportedAt,
    totalDocumentos: docsRaw.length,
    tabelas,
    contagens,
    totalLinhas,
    ignorados: ordenarObjeto(ignorados),
    desconhecidas: ordenarObjeto(desconhecidas),
    inventario,
    originaisGabinetes,
    gabineteColsPorGabinete,
  };
}

// ── Hashes ────────────────────────────────────────────────────────────────

export function sha256Hex(texto) {
  return crypto.createHash('sha256').update(String(texto)).digest('hex');
}

function chavePk(tabela, linha) {
  return TABELAS[tabela].pk.map((c) => String(linha[c] ?? '\u0000null')).join('\u0001');
}

/** Normaliza um valor de coluna (JSON → objeto; inteiros → número) para hash/comparação. */
export function normalizarValor(tabela, coluna, valor) {
  if (valor === null || valor === undefined) return null;
  if ((TABELAS[tabela].json || []).includes(coluna)) {
    if (typeof valor === 'string') {
      try { return JSON.parse(valor); } catch { return valor; }
    }
    return valor;
  }
  return valor;
}

/** Hash determinístico de uma linha (só colunas da tabela; JSON canónico). */
export function hashLinha(tabela, linha) {
  const meta = TABELAS[tabela];
  const objeto = {};
  for (const c of meta.cols) objeto[c] = normalizarValor(tabela, c, linha[c]);
  return sha256Hex(jsonEstavel(objeto));
}

/** Agregação determinística de um conjunto de linhas: ordena por PK e faz hash. */
export function hashConjunto(tabela, linhas) {
  const meta = TABELAS[tabela];
  const ordenadas = linhas.slice().sort((a, b) => chavePk(tabela, a).localeCompare(chavePk(tabela, b)));
  const h = crypto.createHash('sha256');
  for (const l of ordenadas) {
    const pk = meta.pk.map((c) => String(l[c] ?? '')).join('\u0001');
    h.update(`${pk}\u0002${hashLinha(tabela, l)}\n`);
  }
  return h.digest('hex');
}

/**
 * Escolhe a amostra determinística: todas as linhas se <= limite; senão as
 * `tamanho` com menor sha256(seed + tabela + pk). Nunca imprime conteúdo.
 */
export function selecionarAmostra(tabela, linhas, tamanho = TAMANHO_AMOSTRA, seed = SEED_AMOSTRA) {
  if (linhas.length <= tamanho) return linhas.slice();
  return linhas
    .map((l) => ({ l, score: sha256Hex(`${seed}:${tabela}:${chavePk(tabela, l)}`) }))
    .sort((a, b) => a.score.localeCompare(b.score) || chavePk(tabela, a.l).localeCompare(chavePk(tabela, b.l)))
    .slice(0, tamanho)
    .map((x) => x.l);
}

/** Agrupa linhas de `gab_docs` por coluna (para amostra por coleção grande). */
export function agruparPorColuna(linhas) {
  const mapa = new Map();
  for (const l of linhas) {
    if (!mapa.has(l.col)) mapa.set(l.col, []);
    mapa.get(l.col).push(l);
  }
  return mapa;
}

// ── Integridade, delta e bootstrap ─────────────────────────────────────────

/** Tabelas append-only/só-inserção: o delta NUNCA apaga linhas destas tabelas. */
export const TABELAS_APPEND_ONLY = ['contab_lancamentos', 'contab_auditoria', 'contab_fechos', 'audit_events', 'auth_events'];

/** Tabelas que definem a impressão digital de cada gabinete (para o bootstrap idempotente). */
export const TABELAS_BOOTSTRAP = [
  'gabinetes', 'gab_membros', 'gab_custom_roles', 'gab_settings', 'gab_docs',
  'contab_config', 'contab_lancamentos', 'contab_auditoria', 'contab_fechos',
  'empresa_snapshots', 'empresa_chunks',
];

/** Chave primária canónica de uma linha (igual à usada por hashConjunto/selecionarAmostra). */
export function chavePkLinha(tabela, linha) {
  if (!TABELAS[tabela]) throw new Error(`tabela_desconhecida:${tabela}`);
  return chavePk(tabela, linha);
}

/**
 * Um backup só pode ser importado/verificado se `count` existir e for igual ao
 * número de documentos (dump truncado → abortar antes de escrever seja o que for).
 */
export function validarIntegridadeBackup(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('backup_invalido: payload em falta');
  if (!Array.isArray(payload.documents)) throw new Error('backup_invalido: lista de documentos em falta');
  const count = payload.count;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) {
    throw new Error('backup_invalido: campo count ausente ou inválido');
  }
  if (count !== payload.documents.length) {
    throw new Error(`backup_incompleto: count=${count} mas documentos=${payload.documents.length}`);
  }
  return { ok: true, total: count };
}

/**
 * Impressão digital determinística por gabinete (SHA-256 das linhas das tabelas
 * que afetam o snapshot do gabinete, ordenadas por PK). Usada como flag em `meta`
 * (`bootstrap:<gid>`) para emitir UMA linha change_log 'bootstrap' só quando os
 * dados daquele gabinete mudam — independente de `totalAlteracoes` da execução.
 */
export function impressaoDigitalGabinetes(plano) {
  const porGab = new Map();
  for (const t of TABELAS_BOOTSTRAP) {
    const linhas = plano?.tabelas?.[t] || [];
    for (const l of linhas) {
      const gid = t === 'gabinetes' ? l.id : l.gabinete_id;
      if (!gid || gid === 'shared') continue;
      if (!porGab.has(gid)) porGab.set(gid, new Map());
      const mapa = porGab.get(gid);
      if (!mapa.has(t)) mapa.set(t, []);
      mapa.get(t).push(l);
    }
  }
  const out = {};
  for (const gid of [...porGab.keys()].sort()) {
    const mapa = porGab.get(gid);
    const partes = [];
    for (const t of TABELAS_BOOTSTRAP) {
      const linhas = mapa.get(t);
      if (!linhas || !linhas.length) continue;
      partes.push(`${t}:${linhas.length}:${hashConjunto(t, linhas)}`);
    }
    out[gid] = sha256Hex(partes.join('\n'));
  }
  return out;
}

/**
 * Decide que linhas da D1 (das tabelas com coluna `updated_at`) podem ser
 * apagadas na reconciliação de um `--delta`, sem tocar em:
 *  - tabelas append-only (TABELAS_APPEND_ONLY / meta.imutavel) → motivo 'append_only';
 *  - tabelas sem coluna de relógio (`updated_at`) → motivo 'sem_guarda_temporal';
 *  - linhas alteradas depois do dump (`updated_at > opts.dumpMs`);
 *  - linhas de gab_docs com alteração registada em change_log depois de `opts.desdeSeq`.
 * Devolve { motivo, apagar: [pkVals...], protegidas, total }.
 */
export function planejarReconciliacaoDelta(tabela, existentes, esperadas, opts = {}) {
  const meta = TABELAS[tabela];
  if (!meta) throw new Error(`tabela_desconhecida:${tabela}`);
  if (!(esperadas instanceof Set)) throw new Error('esperadas tem de ser um Set');
  const total = existentes.length;
  if (TABELAS_APPEND_ONLY.includes(tabela) || meta.imutavel) {
    return { motivo: 'append_only', apagar: [], protegidas: 0, total };
  }
  if (!meta.updated) return { motivo: 'sem_guarda_temporal', apagar: [], protegidas: 0, total };
  const dumpMs = Number(opts.dumpMs);
  if (!Number.isFinite(dumpMs) || dumpMs <= 0) throw new Error('dumpMs inválido');
  const alterados = opts.alteradosAposSeq instanceof Set ? opts.alteradosAposSeq : null;
  const apagar = [];
  let protegidas = 0;
  for (const row of existentes) {
    if (esperadas.has(chavePk(tabela, row))) continue;
    const ts = Number(row[meta.updated]);
    if (!Number.isFinite(ts) || ts > dumpMs) { protegidas++; continue; }
    if (alterados && alterados.has(`${row.gabinete_id}\u0001${row.col}\u0001${row.id}`)) { protegidas++; continue; }
    apagar.push(meta.pk.map((c) => row[c]));
  }
  return { motivo: 'ok', apagar, protegidas, total };
}

// ── SQL de upsert (usado por d1-importar.mjs; testado contra SQLite nos testes) ──

/** Devolve SQL `INSERT … ON CONFLICT …` para `nLinhas` linhas de `tabela`. */
export function sqlUpsert(tabela, nLinhas) {
  const meta = TABELAS[tabela];
  if (!meta) throw new Error(`tabela_desconhecida:${tabela}`);
  if (!Number.isInteger(nLinhas) || nLinhas < 1) throw new Error('nLinhas inválido');
  const cols = meta.cols;
  const grupos = Array.from({ length: nLinhas }, () => `(${cols.map(() => '?').join(',')})`).join(',');
  let sql = `INSERT INTO ${tabela} (${cols.join(',')}) VALUES ${grupos}`;
  sql += ` ON CONFLICT(${meta.pk.join(',')}) `;
  if (meta.imutavel) return `${sql}DO NOTHING`;
  const updateCols = meta.updateCols || cols.filter((c) => !meta.pk.includes(c));
  const sets = updateCols.map((c) => `${c}=excluded.${c}`).join(',');
  // "iguais" = todas as colunas atualizáveis são iguais (IS = igualdade null-safe no SQLite)
  const iguais = updateCols.map((c) => `${tabela}.${c} IS excluded.${c}`).join(' AND ');
  if (meta.updated) {
    sql += `DO UPDATE SET ${sets} WHERE excluded.${meta.updated} > ${tabela}.${meta.updated}`
      + ` OR (excluded.${meta.updated} = ${tabela}.${meta.updated} AND NOT (${iguais}))`;
  } else {
    sql += `DO UPDATE SET ${sets} WHERE NOT (${iguais})`;
  }
  return sql;
}

export function linhasPorLote(tabela, maxParams = 100) {
  return Math.max(1, Math.floor(maxParams / TABELAS[tabela].cols.length));
}

export function paramsDaLinha(tabela, linha) {
  return TABELAS[tabela].cols.map((c) => (linha[c] === undefined ? null : linha[c]));
}
