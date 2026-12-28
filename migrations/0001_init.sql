-- Estudo 360 — base de dados da app (`estudo360-data`, binding DATA_DB)
-- Migração 0001: schema inicial (plano docs/MIGRACAO-D1.md §2.2).
-- A base dos tickets (`estudo360-tickets`, TICKETS_DB) é independente e não é tocada aqui.

-- ── Tenancy / autorização ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS gabinetes (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  nif TEXT,
  owner_uid TEXT NOT NULL,
  owner_email TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  extra TEXT NOT NULL DEFAULT '{}'      -- JSON: campos legados/desconhecidos (inviteEmails/invites/inviteRoles/inviteExpiries…)
);
CREATE INDEX IF NOT EXISTS idx_gab_owner ON gabinetes(owner_uid);

CREATE TABLE IF NOT EXISTS gab_membros (
  gabinete_id TEXT NOT NULL,
  uid TEXT NOT NULL,
  role TEXT NOT NULL,                   -- admin | contabilista | estagiaria | custom:<id>
  email TEXT NOT NULL DEFAULT '',
  added_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (gabinete_id, uid)
);
CREATE INDEX IF NOT EXISTS idx_gab_membros_uid ON gab_membros(uid);

CREATE TABLE IF NOT EXISTS gab_custom_roles (
  gabinete_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  nome TEXT NOT NULL DEFAULT '',
  permissoes TEXT NOT NULL DEFAULT '[]', -- JSON array
  created_at INTEGER,
  created_by TEXT,
  PRIMARY KEY (gabinete_id, role_id)
);

CREATE TABLE IF NOT EXISTS gab_settings (
  gabinete_id TEXT NOT NULL,
  chave TEXT NOT NULL,                  -- 'pricing'
  valor TEXT NOT NULL,                  -- JSON
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (gabinete_id, chave)
);

-- ── Documentos operacionais do gabinete ──────────────────────────────────
CREATE TABLE IF NOT EXISTS gab_docs (
  gabinete_id TEXT NOT NULL,
  col TEXT NOT NULL,                    -- whitelist de coleções (ver MIGRACAO-D1.md §3.2)
  id TEXT NOT NULL,
  data TEXT NOT NULL,                   -- JSON do documento (forma exata do Firestore)
  updated_at INTEGER NOT NULL,          -- = data._updatedAt (ou updatedAt / updateTime)
  updated_by TEXT,
  PRIMARY KEY (gabinete_id, col, id)
);
CREATE INDEX IF NOT EXISTS idx_gab_docs_col ON gab_docs(gabinete_id, col, updated_at);
CREATE INDEX IF NOT EXISTS idx_gab_docs_delta ON gab_docs(gabinete_id, updated_at);

-- ── Feed de alterações para polling / relay ──────────────────────────────
CREATE TABLE IF NOT EXISTS change_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  gabinete_id TEXT NOT NULL,
  col TEXT NOT NULL,                    -- 'empresas' | 'contabilidade' | 'bootstrap' | nome da col de gab_docs
  doc_id TEXT NOT NULL,
  op TEXT NOT NULL,                     -- 'set' | 'delete'
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_change_gab ON change_log(gabinete_id, seq);

-- ── Carteira de clientes (mantém o modelo de snapshot LWW atual) ─────────
CREATE TABLE IF NOT EXISTS empresa_snapshots (
  gabinete_id TEXT PRIMARY KEY,
  updated_at INTEGER NOT NULL,
  chunks INTEGER NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS empresa_chunks (
  gabinete_id TEXT NOT NULL,
  idx INTEGER NOT NULL,
  list_json TEXT NOT NULL,              -- JSON array de EmpresaRecord (≤20, sem saftXml)
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (gabinete_id, idx)
);

-- ── Contabilidade (SVAT) ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS contab_config (
  gabinete_id TEXT NOT NULL,
  empresa_id TEXT NOT NULL,
  data TEXT NOT NULL,                   -- JSON: exercicio, taxonomia, contas, diarios, saldosAbertura, configSaft, atualizadoEm, versao
  rev INTEGER NOT NULL DEFAULT 1,       -- relógio de alterações da empresa
  reset INTEGER NOT NULL DEFAULT 0,     -- 1 depois de um restauro (força recarga total no cliente)
  updated_at INTEGER NOT NULL,
  updated_by TEXT,
  PRIMARY KEY (gabinete_id, empresa_id)
);
CREATE TABLE IF NOT EXISTS contab_lancamentos (
  gabinete_id TEXT NOT NULL, empresa_id TEXT NOT NULL, id TEXT NOT NULL,
  data TEXT NOT NULL, criado_em INTEGER NOT NULL, rev INTEGER NOT NULL,
  PRIMARY KEY (gabinete_id, empresa_id, id)
);
CREATE INDEX IF NOT EXISTS idx_contab_lanc_rev ON contab_lancamentos(gabinete_id, empresa_id, rev);
CREATE TABLE IF NOT EXISTS contab_auditoria (
  gabinete_id TEXT NOT NULL, empresa_id TEXT NOT NULL, id TEXT NOT NULL,
  data TEXT NOT NULL, em INTEGER NOT NULL, rev INTEGER NOT NULL,
  PRIMARY KEY (gabinete_id, empresa_id, id)
);
CREATE INDEX IF NOT EXISTS idx_contab_aud_rev ON contab_auditoria(gabinete_id, empresa_id, rev);
CREATE TABLE IF NOT EXISTS contab_fechos (
  gabinete_id TEXT NOT NULL, empresa_id TEXT NOT NULL, chave TEXT NOT NULL, -- 'AAAA-MM'
  data TEXT NOT NULL, rev INTEGER NOT NULL,
  PRIMARY KEY (gabinete_id, empresa_id, chave)
);

-- ── Equipa (só servidor; nunca expostas no /api/db genérico) ─────────────
CREATE TABLE IF NOT EXISTS employee_credentials (
  credential_id TEXT PRIMARY KEY, gabinete_id TEXT NOT NULL, uid TEXT NOT NULL,
  nome TEXT NOT NULL, email TEXT NOT NULL, email_hash TEXT NOT NULL,
  role TEXT NOT NULL, status TEXT NOT NULL, normal_uid TEXT,
  created_at INTEGER, updated_at INTEGER, data TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_empcred_email ON employee_credentials(email_hash);
CREATE TABLE IF NOT EXISTS employee_login_indexes (
  email_hash TEXT PRIMARY KEY, email TEXT NOT NULL,
  credential_ids TEXT NOT NULL DEFAULT '[]', updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS employee_profiles (
  uid TEXT PRIMARY KEY, credential_id TEXT, gabinete_id TEXT, nome TEXT,
  email TEXT, role TEXT, status TEXT, created_at INTEGER, updated_at INTEGER, data TEXT
);

-- ── Restantes coleções raiz ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public_propostas (
  slug TEXT PRIMARY KEY, owner_uid TEXT NOT NULL, expires_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL, payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_public_prop_exp ON public_propostas(expires_at);

CREATE TABLE IF NOT EXISTS notas_reuniao (
  id TEXT PRIMARY KEY, marcador TEXT NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL,
  autor TEXT, atualizado INTEGER NOT NULL DEFAULT 0, aprovado INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_notas_marcador ON notas_reuniao(marcador, created_at DESC);

CREATE TABLE IF NOT EXISTS auth_events (
  id TEXT PRIMARY KEY, uid TEXT NOT NULL, email TEXT, type TEXT NOT NULL,
  at INTEGER NOT NULL, verified INTEGER, app TEXT
);
CREATE INDEX IF NOT EXISTS idx_auth_events_uid ON auth_events(uid, at DESC);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY, uid TEXT NOT NULL, email TEXT, type TEXT NOT NULL,
  detail TEXT, empresa_id TEXT, ts INTEGER NOT NULL, payload TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_uid ON audit_events(uid, ts DESC);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_events(ts DESC);

CREATE TABLE IF NOT EXISTS erros (
  id TEXT PRIMARY KEY, msg TEXT NOT NULL, stack TEXT, url TEXT, ua TEXT, build TEXT,
  created_at INTEGER NOT NULL, resolvido INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_erros_created ON erros(created_at DESC);

CREATE TABLE IF NOT EXISTS migracoes (
  uid TEXT PRIMARY KEY, empresas_para_gabinete TEXT, at INTEGER
);
CREATE TABLE IF NOT EXISTS pricing_legado (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER);

-- ── Interruptor de backend por gabinete (cutover / rollback) ─────────────
CREATE TABLE IF NOT EXISTS backend_config (
  gabinete_id TEXT PRIMARY KEY,         -- '*' = todos
  backend TEXT NOT NULL DEFAULT 'firestore', -- 'firestore' | 'd1'
  atualizado_em INTEGER NOT NULL
);

-- ── Metadados internos (sync_floor, estado de importação; sem dados de clientes) ──
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
