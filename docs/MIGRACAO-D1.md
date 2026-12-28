# Migração Firestore → Cloudflare D1 — plano técnico e estado

> Estado (28/12/2026): trabalho em curso no branch **`migracao-d1`**; `main` e produção continuam 100% Firestore (nada foi publicado).
> **F0 feito** (inventário do backup de 24/12: 18 355 documentos → 18 027 linhas D1, 0 coleções desconhecidas).
> **F1 feito** (código): `migrations/0001_init.sql` + `0002_change_log_updated_at.sql`, `_d1.ts`, `_d1Fake.ts`, `_idToken.ts` (JWKS com cooldown), `_acessoD1.ts`, `_dbApi.ts` com as rotas reais `api/db/snapshot.ts` e `api/db/ops.ts`, `api/backend.ts`; testes em `functions/*.test.ts`. Schema aplicado em `estudo360-data`; binding `DATA_DB` no Pages fica para o cutover.
> **F2 feito**: importação real para `estudo360-data` (18 027 linhas), verificação verde e 2.ª importação com 0 alterações; scripts reforçados após revisão independente (o schema ganhou `idx_change_log_updated`, ainda por aplicar em remoto). Evidências em `docs/evidencias/` e notas em `docs/evidencias/d1-notas-20261228.md`. **F3–F7 pendentes.**
> Versão live congelada para SVAT: tag `v1.0.0-svat` (1.0.0). Nada deste plano vai para produção sem passar pelos critérios da secção 7.

## Resumo executivo

- **Problema:** o Firestore Spark (50 mil leituras/dia) esgotou em 23/12/2026. As subscrições `onSnapshot` reliam coleções inteiras — cada aba aberta abre ~20 listeners e cada alteração volta a ler o documento.
- **Decisão:** dados da app passam para **Cloudflare D1** (grátis: 5M linhas lidas/dia, 100k escritas/dia, 5GB, 10 bases). **Firebase Auth fica** (login, tokens, contas técnicas). **VPS Hetzner fica** com os ficheiros (`estudo360-docs`), backups cifrados e, opcionalmente, um relay de avisos.
- **Recomendação estrutural:** criar uma **base nova** `estudo360-data` (binding `DATA_DB`) e **não reutilizar** `estudo360-tickets` (`TICKETS_DB`). A base dos tickets já está migrada e testada; a base da app tem outro ciclo de vida, migrações e restauros.
- **Substituição no cliente:** mínimo de ficheiros tocados — um `dataClient` + um `syncEngine` (polling por `seq` sobre uma tabela `change_log`), mantendo cache local, outbox e todos os ecrãs iguais. O Firestore SDK só sai do bundle no fim.
- **Cópia de dados:** ler o backup cifrado `E360B1` (13 918 documentos em 23/12/2026, 13 de contabilidade) **ou** fazer um dump fresco com a conta de serviço; importação idempotente por chave fixa + upsert condicional; reconciliação final numa janela de congelamento de escritas.
- **Segurança:** a autorização deixa de ser `firestore.rules` e passa a ser **um único módulo** `functions/_acessoD1.ts`, com a mesma matriz de cargos/permissões e testes que espelham as regras atuais.

---

## 1. Inventário Firestore

### 1.1 Coleções e subcoleções

Legenda de acesso: **C** = cliente (browser, SDKFirestore), **F** = Pages Function (Admin/service account), **P** = público/anon, **V** = VPS `estudo360-docs`.

| Caminho | Conteúdo / estrutura | Lê | Escreve | Tempo real | Notas |
|---|---|---|---|---|---|
| `gabinetes/{gabineteId}` | `GabineteMeta`: `nome`, `nif?`, `ownerUid`, `ownerEmail`, `createdAt`, `updatedAt`, `memberUids[]`, `members{uid:{role,addedAt,email}}`, `customRoles?{id:{nome,permissoes[],createdAt,createdBy}}`, campos legados `invite*` | C (`gabinetes.ts`: `getGabineteMeta`, `listMyGabinetes` por `array-contains memberUids`, `ensureDefaultGabinete`), F (`_equipaAccess.loadGabinete`, `migrarConvitesLegados`), V (via Firestore com token do utilizador no `docs` — **sai**) | C: `createGabinete`, `ensureDefaultGabinete`, `atualizarCargoColaborador`, `removeFromGabinete`, `guardarCargos`/`processarCargosPendentes`. F: `_equipaAccess.atualizarMembros` (transform array `memberUids` + update mascarado `members.{uid}`), `migrarConvitesLegados` | Não (cache em memória 15 s) | `gabineteId` = uid (legado) ou `gab_…`. `shared` é reservado |
| `gabinetes/{gabineteId}/settings/{docId}` | Só `docId='pricing'` (`PricingConfig`) | C (`pricing.ts: loadPricingFromFirestore`) | C (`savePricingToFirestore`, `setDoc merge`; regra: só admin do gabinete) | Não | |
| `gabinete/{officeId}/{col}/{docId}` | Documentos JSON das coleções operacionais (ver 1.2) | C via `subscribe*` (`gabinete.ts`), `fetchAll` (`gabineteInfra.ts`) | C via `queueSet`/`queueRemove`/`safeSetDoc`; F em `colaboradores` (`guardarColaborador`, remover, `vincularContaNormal`) | **Sim**: 1 `onSnapshot` por coleção com `orderBy('_updatedAt','desc')` | `officeId` = id do gabinete (ou uid legado). O documento pai `gabinete/{officeId}` normalmente **não existe** |
| `gabinete/{officeId}/meta/{doc}` | 6 docs: `catalogoObrigacoes`, `catalogoMapaControlo`, `catalogoMapaRH`, `quadroVisiveis`, `mapaControloVisiveis`, `mapaRHVisiveis`; `{items[]}` ou `{ids[]}` + `updatedAt`/`_updatedAt` | C (`gabineteTipos.startGabineteMetaSync`) | C (`pushMeta` → `setDoc merge`, qualquer membro) | **Sim**: 6 listeners de documento | |
| `gabinete/{officeId}/contabilidade/{empresaId}` | Config: `versao`, `empresaId`, `exercicio`, `taxonomia`, `contas[]`, `diarios[]`, `saldosAbertura`, `configSaft`, `atualizadoEm`, `_uid`, `_atualizadoEm` | C (`contabilidade/cloud.ts: observarContabilidadeRemota`), F (`_contabilidade.carregarEstadoRemoto`) | **Só F** (`_contabilidade.executarAcaoContabilidade` → `commitFirestoreBatch` com pré-condição `updateTime`; regras: `write:false`) | **Sim**: 1 listener no doc | Núcleo SVAT: lançamentos nunca são alterados nem apagados fora de `restaurar` |
| `gabinete/{officeId}/contabilidade/{empresaId}/lancamentos/{id}` | `LancamentoContabil` (append-only) | C, F | **Só F** | **Sim**: `onSnapshot` coleção inteira | |
| `gabinete/{officeId}/contabilidade/{empresaId}/auditoria/{id}` | `EventoAuditoriaContabil` | C, F | **Só F** | **Sim**: `onSnapshot` coleção inteira | |
| `gabinete/{officeId}/contabilidade/{empresaId}/fechos/{AAAA-MM}` | `{chave, fechadoEm, fechadoPor, _uid}` | C, F | **Só F** | **Sim**: `onSnapshot` coleção inteira | |
| `empresas/{officeId}` | Legado: `{list: EmpresaRecord[], updatedAt}` (só mantido enquanto `<980 KB` e `<500` empresas) | C (`empresas.readOfficeSnapshot`, `subscribeEmpresasLive`) | C (`saveEmpresasToFirestore` em batch atómico) | **Sim**: listener de documento (fallback legado) | `saftXml` nunca vai para a cloud (`stripSaftXmlForCloud`) |
| `empresas/{officeId}/chunks/{idx}` | `{list: EmpresaRecord[≤20], updatedAt, chunk}` — carteira de clientes, perfis, simulações, previsão | C (`loadEmpresasFromFirestore`, `syncEmpresasFromFirestore`, `subscribeEmpresasLive`) | C (`saveEmpresasToFirestore`: `writeBatch` substitui todos os chunks + doc legado) | **Sim**: listener da coleção de chunks + `getDocs` dentro do handler legado | Subcoleção pode existir sem o doc pai |
| `empresas/shared/*` e `gabinete/shared/*` | Legado (leitura só admin; escrita proibida) | C admin | — | Não | Confirmar contagem no backup; se 0, não migrar |
| `migrations/{uid}` | `{empresasParaGabinete, at}` — marca de migração conta→gabinete | C (`empresas.migrateOwnedDataToGabineteIfNeeded`) | C | Não | |
| `publicPropostas/{slug}` | Snapshot público da proposta: `slug`, `titulo`, `cards[]`, `tema`, `clienteNome?`, `escritorio{}`, `expiresAt: Timestamp`, `updatedAt`, `ownerUid` | C anónimo (`deck/store.loadPublicDeck` → `PropostaPublica.tsx`) | C autenticado (`publishDeck` setDoc, `revokeDeck` delete; regra: só o autor) | Não | Expira em 90 dias (`SHARE_DAYS`). Link `/p/<slug>` |
| `updates/{docId}` | Notas de reunião: `text`, `atualizado`, `aprovado`, `createdAt`, `autor` (marcador) | F (`api/notas.ts` GET → `firestoreList('updates')`) | F (`api/notas.ts` POST → `patchFirestoreDoc`; regras também permitem admin/gabinete admin) | Não | Append-only; link é o segredo (`marcador`) |
| `pricing/{docId}` | Tabela de preços antiga (regra pública de leitura, escrita admin) | Regra pública | Admin | Não | Código atual usa `gabinetes/{id}/settings/pricing`; confirmar se tem documentos no backup e tratar como legado |
| `notasPainel/{docId}` | Referido num comentário de `api/notas.ts` (`notasPainel/reuniao`), sem regra nem código que o leia | — | — | Não | Confirmar no backup; se existir, arquivar em `notas_reuniao`/ignorar |
| `auth_events/{eventId}` | `{uid, email, type:'signup'\|'login', at, verified, app}` | Admin (regra) | C (`auth.tsx: logAuthEvent` → `addDoc`) | Não | Escrita em cada login/registo |
| `audit_events/{eventId}` | `{uid, email?, type, detail?, empresaId?, ts, payload?}` | Admin ou próprio uid | C (`audit.ts: logAudit` só tipos críticos; `flushAuditQueue`), F (`_firebaseAdmin.writeAccessAudit`) | Não | Imutável por regra |
| `erros/{eventId}` | `{msg, stack, url, ua, build, createdAt, resolvido?}` | F (`api/erros.ts` GET com segredo admin) | **Só F** (`api/erros.ts` POST; PATCH `resolvido`) | Não | Cliente envia via `main.tsx` |
| `ai_suggestions/{docId}` | Tickets antigos (migrados para D1 `TICKETS_DB.tickets`) | F (`_ticketsDb.migrarFirestoreParaDb` leitura única; `api/ai-tickets.ts` fallback) | — (cliente já usa `/api/feedback` → D1) | Não | **Não migrar** para a base nova; só validar contagem vs `TICKETS_DB` |
| `employeeCredentials/{credentialId}` | `EmployeeCredential`: `credentialId`, `gabineteId`, `uid`, `nome`, `email`, `emailHash`, `role`, `status` (`preparing/active/revoked/error`), `normalUid?`, `creationNonce?`, `createdAt/By`, `updatedAt`, … | **Só F** (`_equipaAccess`) | **Só F** | Não | Nunca legível pelo cliente (regras `read, write: if false`) |
| `employeeLoginIndexes/{emailHash}` | `{email, credentialIds[], updatedAt}` | **Só F** | **Só F** | Não | Índice de login por identificador |
| `employeeProfiles/{uid}` | Perfil técnico: `credentialId`, `gabineteId`, `nome`, `email`, `role`, `status`, `createdAt`, `updatedAt` | F; C só o próprio (`equipaAcesso.subscreverPerfilTecnico` / `lerPerfilTecnico`) | **Só F** | **Sim**: 1 listener de documento por sessão técnica | |
| `pendingMemberships/{emailHash}/{doc=**}` | Regra existe (nega tudo) | — | — | Não | Sem uso no código atual; confirmar no backup |
| `convites/{token}` | Regra `false` (descontinuado) | — | F (`migrarConvitesLegados` apaga) | Não | Sem uso |
| `_ensaio_restauro/**` | Artefactos do ensaio de restauro | — | — | Não | Ignorar na migração |

### 1.2 Coleções dentro de `gabinete/{officeId}/`

| `col` | Tipo | Restrita? | Lixeira (soft delete)? | Observações |
|---|---|---|---|---|
| `clientes` | `GabineteCliente` | Sim (`editar-clientes`) | Sim | Ficha do cliente; `empresaId` liga à carteira `empresas` |
| `tarefas` | `Tarefa` | Não | Sim | |
| `obrigacoes` | `Obrigacao` | Sim (`gerir-obrigacoes`) | Sim | Calendário fiscal 2026 é só local, não vai para a cloud |
| `cofre` | `CofreEntrada` | Sim (`ver-cofre`/`editar-cofre`) | Não (delete direto) | `cipher`/`imagem` cifrados no cliente (AES-GCM, passphrase nunca sai do browser); limite 950 000 chars por entrada |
| `colaboradores` | `Colaborador` | Não (escrita genérica; delete só admin/contabilista/`apagar`) | Não | Também escrito pelo servidor em `_equipaAccess` |
| `documentos` | `GabineteDocumento` | Não | Sim | Metadados; ficheiro vive na VPS (`files/<gabinete>/…`) |
| `conversas`, `modelos`, `envios`, `tempos`, `actas` | `Conversa`, `ModeloComunicacao`, `EnvioComunicacao`, `Tempo`, `Acta` | Não | Não | Delete direto |
| `contactosGeral`, `alertasGeral`, `ocorrencias` | `ContactoGabinete`, `AlertaGabinete`, `OcorrenciaGabinete` | Não | Sim | |
| `propostas` | `DeckDoc` | Não | Não | `deck/store.ts` grava em `gabinete/{gid}/propostas` via `queueSet` (o comentário do ficheiro diz `gabinetes/…`, mas o código usa `gabinete/…`) |
| `meta` | 6 docs de configuração | Não | Não | Ver 1.1 |
| `assuntosGeral` | Legado (`AssuntoLegacy`) | Não | — | Migrado para `tarefas` por `migrarAssuntosParaTarefasV1`; só ler/apagar se existir no backup |
| `contabilidade` | Subcoleção (não é documento) | Sim (`ver-contabilidade`) | — | Ver 1.1 |

### 1.3 Listeners em tempo real (o que gastava a quota)

| Onde | Listener | Quantidade | Custo por alteração |
|---|---|---|---|
| `src/lib/gabinete.ts` `makeSubscriber` | `onSnapshot(query(collection(db, colPath(col)), orderBy('_updatedAt','desc')))` | 14 coleções (`clientes`, `tarefas`, `obrigacoes`, `cofre`, `colaboradores`, `contactosGeral`, `alertasGeral`, `ocorrencias`, `documentos`, `conversas`, `modelos`, `envios`, `tempos`, `actas`) | Lê a coleção inteira no arranque de cada vista + 1 leitura por documento alterado (e re-leitura quando o SDK reativa após erro) |
| `src/lib/gabineteTipos.ts` `startGabineteMetaSync` | `onSnapshot(doc(...meta/name))` | 6 documentos | 1 leitura/escrita |
| `src/lib/contabilidade/cloud.ts` `observarContabilidadeRemota` | 4 `onSnapshot`: doc config + coleções `lancamentos`, `auditoria`, `fechos` | 4 por empresa aberta | Re-lê as 3 coleções inteiras a cada alteração |
| `src/lib/empresas.ts` `subscribeEmpresasLive` | `onSnapshot(chunks)` + `onSnapshot(doc legado)` + `getDocs(chunks)` dentro do handler legado | 2 (+1 leitura extra) | Lê todos os chunks a cada alteração |
| `src/lib/equipaAcesso.ts` `subscreverPerfilTecnico` | `onSnapshot(employeeProfiles/{uid})` | 1 por sessão técnica | 1 leitura |
| `src/lib/firebase.ts` | `persistentLocalCache` (IndexedDB) | — | Cache offline do SDK; sai com o SDK |

### 1.4 Volumes

- Backup de 23/12/2026: **13 918 documentos**, dos quais **13 de contabilidade** (fonte: `docs/svat/EVIDENCIAS-2026-12-23.md`, run 51306086387).
- Não há contagem por coleção registada no repositório. O primeiro entregável (F0) é `scripts/inventario-backup.mjs`, que descodifica o `.enc` e imprime `coleção → nº docs` (sem dados pessoais), para fixar os números esperados de cada tabela D1. **Não inventar valores.**

### 1.5 Ficheiros que falam com o Firestore

**Cliente:** `src/lib/firebase.ts`, `gabineteInfra.ts`, `gabinete.ts`, `gabineteTipos.ts`, `gabinetes.ts`, `empresas.ts`, `equipaAcesso.ts`, `pricing.ts`, `audit.ts`, `auth.tsx` (só `auth_events`), `deck/store.ts`, `contabilidade/cloud.ts`.
**Funções:** `functions/_firebaseAdmin.ts`, `_equipaAccess.ts`, `_contabilidade.ts`, `api/contabilidade.ts`, `api/notas.ts`, `api/erros.ts`, `api/ai-tickets.ts`, `_ticketsDb.ts` (só migração/fallback), `_auth.ts` (só valida token no Identity Toolkit; fica).
**Sem Firestore:** `api/deck.ts`, `api/chat.ts`, `api/importar-clientes.ts`, `api/toconline.ts`, `api/feedback.ts`, `api/feedback-aviso.ts`, `api/equipa-contas.ts`, `api/colaborador-login.ts`, `api/vincular-conta.ts` (estes três usam `_equipaAccess`, que muda por dentro).
**Scripts:** `backup-firestore.mjs`, `restore-firestore.mjs`, `ensaio-restauro.mjs`, `migrar-equipa-credenciais.ts`, `svat-aceitacao.ts`, `audit-equipa-*.{ts,mjs}` (têm de ser revistos na fase F3/F6).

---

## 2. Modelo de dados D1

### 2.1 Reutilizar `TICKETS_DB` ou criar base nova?

**Recomendação: criar `estudo360-data` (binding `DATA_DB`)** e deixar `TICKETS_DB` (`estudo360-tickets`, id `09d0dacb-cd4f-42bc-b150-400c3ac2f82e`) exatamente como está.

| Critério | Base nova `estudo360-data` | Reutilizar `TICKETS_DB` |
|---|---|---|
| Isolamento de falhas | Um import/restauro/enchimento da app não toca nos tickets | Tabelas e quotas de escrita misturadas; um `DELETE` errado pode apanhar tickets |
| Migrações | Histórico `wrangler d1 migrations` próprio da app | Migrações de tickets e de dados da app no mesmo ficheiro |
| Backup/restauro | Export/restauro independente; tickets mantêm o seu | Restauro da app repõe tickets a uma data antiga (ou vice-versa) |
| Limites grátis | 10 bases disponíveis; usamos 2 | Quota diária é da conta (não multiplica), mas o risco de bloqueio é partilhado |
| Custo | €0 | €0 |

Configuração: Cloudflare Pages → projeto `estudo360` → Settings → Bindings → D1 `DATA_DB` = `estudo360-data`, em **Production** e **Preview** (não alterar `TICKETS_DB`). Criar a base com `wrangler d1 create estudo360-data`; guardar o id em `docs/` ou no dashboard (não é segredo, mas não é preciso no código). Schema versionado em `migrations/0001_init.sql` (aplicar com `wrangler d1 migrations apply estudo360-data --remote`).

### 2.2 Tabelas e índices (esboço executável)

```sql
-- ── Tenancy / autorização ────────────────────────────────────────────────
CREATE TABLE gabinetes (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  nif TEXT,
  owner_uid TEXT NOT NULL,
  owner_email TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  extra TEXT NOT NULL DEFAULT '{}'      -- inviteEmails/invites/inviteRoles/inviteExpiries legados
);
CREATE INDEX idx_gab_owner ON gabinetes(owner_uid);

CREATE TABLE gab_membros (
  gabinete_id TEXT NOT NULL,
  uid TEXT NOT NULL,
  role TEXT NOT NULL,                   -- admin | contabilista | estagiaria | custom:<id>
  email TEXT NOT NULL DEFAULT '',
  added_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (gabinete_id, uid)
);
CREATE INDEX idx_gab_membros_uid ON gab_membros(uid);

CREATE TABLE gab_custom_roles (
  gabinete_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  nome TEXT NOT NULL DEFAULT '',
  permissoes TEXT NOT NULL DEFAULT '[]', -- JSON array
  created_at INTEGER,
  created_by TEXT,
  PRIMARY KEY (gabinete_id, role_id)
);

CREATE TABLE gab_settings (
  gabinete_id TEXT NOT NULL,
  chave TEXT NOT NULL,                  -- 'pricing'
  valor TEXT NOT NULL,                  -- JSON
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (gabinete_id, chave)
);

-- ── Documentos operacionais do gabinete ──────────────────────────────────
CREATE TABLE gab_docs (
  gabinete_id TEXT NOT NULL,
  col TEXT NOT NULL,                    -- whitelist de coleções (ver secção 3)
  id TEXT NOT NULL,
  data TEXT NOT NULL,                   -- JSON do documento (forma exata do Firestore)
  updated_at INTEGER NOT NULL,          -- = data._updatedAt (ou updatedAt)
  updated_by TEXT,
  PRIMARY KEY (gabinete_id, col, id)
);
CREATE INDEX idx_gab_docs_col ON gab_docs(gabinete_id, col, updated_at);
CREATE INDEX idx_gab_docs_delta ON gab_docs(gabinete_id, updated_at);

-- ── Feed de alterações para polling / relay ──────────────────────────────
CREATE TABLE change_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  gabinete_id TEXT NOT NULL,
  col TEXT NOT NULL,                    -- 'empresas' | 'contabilidade' | nome da col de gab_docs
  doc_id TEXT NOT NULL,
  op TEXT NOT NULL,                     -- 'set' | 'delete'
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_change_gab ON change_log(gabinete_id, seq);

-- ── Carteira de clientes (mantém o modelo de snapshot LWW atual) ─────────
CREATE TABLE empresa_snapshots (
  gabinete_id TEXT PRIMARY KEY,
  updated_at INTEGER NOT NULL,
  chunks INTEGER NOT NULL,
  seq INTEGER NOT NULL
);
CREATE TABLE empresa_chunks (
  gabinete_id TEXT NOT NULL,
  idx INTEGER NOT NULL,
  list_json TEXT NOT NULL,              -- JSON array de EmpresaRecord (≤20, sem saftXml)
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (gabinete_id, idx)
);

-- ── Contabilidade (SVAT) ─────────────────────────────────────────────────
CREATE TABLE contab_config (
  gabinete_id TEXT NOT NULL,
  empresa_id TEXT NOT NULL,
  data TEXT NOT NULL,                   -- JSON: exercicio, taxonomia, contas, diarios, saldosAbertura, configSaft, atualizadoEm, versao
  rev INTEGER NOT NULL DEFAULT 1,       -- relógio de alterações da empresa
  reset INTEGER NOT NULL DEFAULT 0,     -- 1 depois de um restauro (força recarga total no cliente)
  updated_at INTEGER NOT NULL,
  updated_by TEXT,
  PRIMARY KEY (gabinete_id, empresa_id)
);
CREATE TABLE contab_lancamentos (
  gabinete_id TEXT NOT NULL, empresa_id TEXT NOT NULL, id TEXT NOT NULL,
  data TEXT NOT NULL, criado_em INTEGER NOT NULL, rev INTEGER NOT NULL,
  PRIMARY KEY (gabinete_id, empresa_id, id)
);
CREATE INDEX idx_contab_lanc_rev ON contab_lancamentos(gabinete_id, empresa_id, rev);
CREATE TABLE contab_auditoria (
  gabinete_id TEXT NOT NULL, empresa_id TEXT NOT NULL, id TEXT NOT NULL,
  data TEXT NOT NULL, em INTEGER NOT NULL, rev INTEGER NOT NULL,
  PRIMARY KEY (gabinete_id, empresa_id, id)
);
CREATE INDEX idx_contab_aud_rev ON contab_auditoria(gabinete_id, empresa_id, rev);
CREATE TABLE contab_fechos (
  gabinete_id TEXT NOT NULL, empresa_id TEXT NOT NULL, chave TEXT NOT NULL, -- 'AAAA-MM'
  data TEXT NOT NULL, rev INTEGER NOT NULL,
  PRIMARY KEY (gabinete_id, empresa_id, chave)
);

-- ── Equipa (só servidor; nunca expostas no /api/db genérico) ─────────────
CREATE TABLE employee_credentials (
  credential_id TEXT PRIMARY KEY, gabinete_id TEXT NOT NULL, uid TEXT NOT NULL,
  nome TEXT NOT NULL, email TEXT NOT NULL, email_hash TEXT NOT NULL,
  role TEXT NOT NULL, status TEXT NOT NULL, normal_uid TEXT,
  created_at INTEGER, updated_at INTEGER, data TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX idx_empcred_email ON employee_credentials(email_hash);
CREATE TABLE employee_login_indexes (
  email_hash TEXT PRIMARY KEY, email TEXT NOT NULL,
  credential_ids TEXT NOT NULL DEFAULT '[]', updated_at INTEGER NOT NULL
);
CREATE TABLE employee_profiles (
  uid TEXT PRIMARY KEY, credential_id TEXT, gabinete_id TEXT, nome TEXT,
  email TEXT, role TEXT, status TEXT, created_at INTEGER, updated_at INTEGER, data TEXT
);

-- ── Restantes coleções raiz ──────────────────────────────────────────────
CREATE TABLE public_propostas (
  slug TEXT PRIMARY KEY, owner_uid TEXT NOT NULL, expires_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL, payload TEXT NOT NULL
);
CREATE INDEX idx_public_prop_exp ON public_propostas(expires_at);

CREATE TABLE notas_reuniao (
  id TEXT PRIMARY KEY, marcador TEXT NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL,
  autor TEXT, atualizado INTEGER NOT NULL DEFAULT 0, aprovado INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_notas_marcador ON notas_reuniao(marcador, created_at DESC);

CREATE TABLE auth_events (
  id TEXT PRIMARY KEY, uid TEXT NOT NULL, email TEXT, type TEXT NOT NULL,
  at INTEGER NOT NULL, verified INTEGER, app TEXT
);
CREATE INDEX idx_auth_events_uid ON auth_events(uid, at DESC);

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY, uid TEXT NOT NULL, email TEXT, type TEXT NOT NULL,
  detail TEXT, empresa_id TEXT, ts INTEGER NOT NULL, payload TEXT
);
CREATE INDEX idx_audit_uid ON audit_events(uid, ts DESC);
CREATE INDEX idx_audit_ts ON audit_events(ts DESC);

CREATE TABLE erros (
  id TEXT PRIMARY KEY, msg TEXT NOT NULL, stack TEXT, url TEXT, ua TEXT, build TEXT,
  created_at INTEGER NOT NULL, resolvido INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_erros_created ON erros(created_at DESC);

CREATE TABLE migracoes (
  uid TEXT PRIMARY KEY, empresas_para_gabinete TEXT, at INTEGER
);
CREATE TABLE pricing_legado (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER);

-- ── Interruptor de backend por gabinete (cutover / rollback) ─────────────
CREATE TABLE backend_config (
  gabinete_id TEXT PRIMARY KEY,         -- '*' = todos
  backend TEXT NOT NULL DEFAULT 'firestore', -- 'firestore' | 'd1'
  atualizado_em INTEGER NOT NULL
);
```

Decisões do modelo:

- **Documento JSON (`data TEXT`) em vez de colunas para tudo:** `GabineteCliente`, `EmpresaRecord`, `DeckDoc`, `CofreEntrada` têm dezenas de campos que evoluem. Manter o JSON idêntico ao `data()` do Firestore faz com que os ecrãs e os `localStorage` caches continuem iguais. Só `gabinetes`/membros, `contabilidade` e `empresa_snapshots`/`change_log` são normalizados porque a autorização, a atomicidade e o polling dependem deles.
- **`_updatedAt` interno:** o cliente continua a gravá-lo (usado para `orderBy`); o servidor também grava `updated_at` na coluna para indexar o delta e ordenar.
- **Limites de tamanho:** validar no servidor `JSON.stringify(data).length` (ex.: cofre ≤ 950 000 chars, como o cliente já faz; restantes ≤ 900 000; `gab_docs` aceita até ~1 MB). Chunks de empresas ficam (20 empresas por linha) para nunca aproximar o limite de linha do D1.
- **`change_log`:** cresce 1 linha por operação; limpeza semanal (cron da VPS ou Function agendada) de linhas com `updated_at` mais antigo que 30 dias. O servidor guarda `meta.sync_floor` (menor `seq` disponível); se o cliente pedir `desde` abaixo desse valor, responde `{ reset: true }` e o cliente faz snapshot completo.
- **`contab_*`:** `rev` incrementa por ação na empresa; todas as linhas escritas nessa ação levam o novo `rev`. O cliente pede `desde=<rev local>` e recebe só o que mudou. `restaurar` repõe linhas e marca `contab_config.reset=1`; o cliente vê `reset` e recarrega tudo.
- **Base de dados única vs por gabinete:** uma base só (`estudo360-data`) — o limite grátis é por conta (não por base) e 10 bases não dariam para muitos gabinetes de qualquer forma.

### 2.3 Recomendação de limites a monitorizar

- Escritas: 100 000 linhas/dia. Cada `set` = 1 upsert em `gab_docs` + 1 linha em `change_log` = **2 linhas**. `empresas` = nº chunks (≈ nº empresas/20) + 2. Importação única ≈ 14 mil linhas (~14% de um dia) — fazer fora das horas de pico.
- Leituras: 5 000 000 linhas/dia. Polling com `since=seq` sem alterações devolve 0 linhas; o snapshot inicial de um dispositivo lê os docs do seu gabinete uma vez; paginar (`limit=500`).
- Ler apenas o necessário: nada de `COUNT(*)` em cada pedido; contagens só em scripts de verificação.

---

## 3. API Cloudflare Pages Functions

### 3.1 Autenticação

- **Firebase Auth fica igual:** login email/password, conta técnica (`signInWithCustomToken`), ID token no header `Authorization: Bearer <idToken>`.
- **Verificação local do ID token (`functions/_idToken.ts`):** validar RS256 com as chaves públicas do Google (`https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com`, cache em memória pelo `Cache-Control: max-age`), verificando `aud === projeto`, `iss === https://securetoken.google.com/estudo360-app`, `exp/iat/auth_time` e `sub` (uid). Evita uma chamada `accounts:lookup` ao Identity Toolkit por cada pedido de polling (que seriam milhares/dia por aba). `_auth.verifyFirebaseRequest` atual pode ficar como fallback. Um `kid` desconhecido só força **um** refetch do JWKS a cada 30 s (cooldown) — tokens com `kid` inventado não geram um pedido ao Google por pedido.
- **Contas técnicas (`employeeOnly`):** além do token, `_dbApi.ts` (rotas `/api/db/snapshot` e `/api/db/ops`) confirma `employee_profiles` com `status === 'active'`, `credential_id` e `gabinete_id` iguais aos claims `credentialId`/`gabineteId` (e só autoriza o gabinete desse claim); caso contrário `403 sem_permissao`. Revogação passa a valer no pedido seguinte (o token pode continuar válido até 1 h, mas o acesso é negado pela D1). `claimsTecnicos()` em `_idToken.ts` extrai os claims.
- **`_equipaAccess.authContext`:** passa a obter `uid`/`email`/claims do token verificado + D1 (deixa de precisar de `lookupAuthByUid` por pedido; `lookupAuthByEmail/Uid` só nas operações de gestão de contas). `googleAccessToken`/`signInAuthPassword`/`createAuthUser`/`updateAuthUser`/`createEmployeeCustomToken` ficam (Identity Toolkit).

### 3.2 Autorização multi-gabinete (`functions/_acessoD1.ts`)

Um único módulo, tabela de permissões, testado contra a matriz do `firestore.rules`:

| Função | Equivalente em `firestore.rules` |
|---|---|
| `carregarGabinete(db, gid)` | `gabinetes/{gid}` → `{meta, membros[], customRoles{}}` |
| `papelDoMembro(meta, uid)` | dono (`ownerUid`/`id===uid`) → `admin`; `members[uid].role`; `memberUids` sem entrada → `contabilista`; senão `null` |
| `temPermissao(meta, uid, perm)` | `roleHasPerm` + `PERMISSOES_BASE` (admin/contabilista/estagiária), igual a `_contabilidade.ts`/`_equipaAccess.ts` |
| `podeLer(meta, uid, col)` | `gabIsUser` + `cofre` exige `podeVerCofre` |
| `podeEscrever(meta, uid, col, antes, depois)` | cópia de `match /gabinete/{officeId}/{col}/{docId}`: `isColRestrita` → `podeEditarCol`; `isLixeiraChange` → `podeLixeira`; `isValidGabineteDoc` |
| `podeApagar(meta, uid, col)` | `isColLixeira` → admin ou `purgar`; restantes → `podeApagarCol` (cofre exige `podeVerCofre`) |
| `podeVerContabilidade` / `podeEditarContabilidade` / `podeRestaurar` | igual a `resolverAcessoContabilidade` em `_contabilidade.ts` |

Regras adicionais replicadas:

- `gabineteId` `shared` é sempre recusado; ids têm de casar `^[A-Za-z0-9_-]{1,128}$` (`ID_DOC_RE`); `col` tem de estar na whitelist (`clientes, tarefas, obrigacoes, cofre, colaboradores, documentos, conversas, modelos, envios, tempos, actas, contactosGeral, alertasGeral, ocorrencias, propostas, meta`). **`contabilidade` e `meta` de equipa nunca entram no endpoint genérico de documentos** (contabilidade só via `/api/contabilidade`).
- `gabinetes`: criar só com `ownerUid === uid`, `id === uid` ou `^gab_[a-z0-9]{8,}$`, e conta não técnica; alterar `members`/`customRoles` só dono ou papel `admin` (um cargo `custom:…` com `gerir-equipa` **não** pode mudar membros nem cargos — a correção de escalada de privilégios de 2026 tem de passar nos testes); remover membro nunca remove o dono.
  - `podeAtualizarEquipa(meta, uid, depois)` compara com a **meta real** (nunca com um "antes" do corpo), por igualdade canónica (ordem das chaves JSON não conta), incluindo `members`, `memberUids` e `customRoles`; qualquer cargo diferente de `admin` (incluindo `custom:…` com `gerir-equipa`) só pode atualizar campos que não sejam da equipa; `ownerUid` só muda com o dono.
  - `podeRemoverMembro(meta, uid, alvoUid)` exige dono ou papel **atual** `admin` (igual às regras; `gerir-equipa` de cargo personalizado não basta); admin não remove admin.
- Validação de conteúdo: `isValidGabineteDoc` (≤200 chaves; `titulo<300`, `nome<200`, `segredo<500`, `cipher<800`, `username<300`, `url<500`; `_updatedAt` numérico entre 0 e `MAX_UPDATED_AT_MS` = 2100-01-01 — valores absurdos como `9007199254740991` são rejeitados para não bloquearem o LWW; `updatedAt` numérico tem o mesmo limite), `isValidChunkPayload` (≤20/30 empresas), `isValidPublicDeck` no publicar, limites de `texto`/`marcador` nas notas. Valores `undefined` nunca chegam ao JSON; `serverTimestamp` desaparece (o cliente já envia `_updatedAt` numérico; `_updatedAtServer` deixa de ser enviado).
- **Nada de confiar no corpo:** o `uid` vem sempre do token; `gabineteId` do corpo só autoriza depois de `podeLer`/`podeEscrever`.

### 3.3 Endpoints

Novos ficheiros em `functions/` (Pages Functions, mesmo padrão das existentes: `onRequestOptions/Get/Post/Patch/Delete`, CORS por origem permitida):

| Método e caminho | Ficheiro | Autenticação | Função |
|---|---|---|---|
| `GET /api/backend?gabinete=…` | `api/backend.ts` | opcional (lê `backend_config`; `*` ou id) | Devolve `{backend:'firestore'\|'d1'}`; usado pelo cliente para escolher o motor (cutover/rollback sem rebuild) |
| `GET /api/db/snapshot?gabinete=&desde=&limit=&cursor=` | `api/db/snapshot.ts` (núcleo em `_dbApi.ts`) | Bearer (contas técnicas validadas contra `employee_profiles`) | Sem `desde`: snapshot completo paginado por `(col,id)` das coleções permitidas (não inclui `contabilidade` nem `empresas`). O `seq` (cursor **global**, `MAX(seq)` de `change_log`) é lido uma só vez na 1.ª página e repetido no cursor opaco das seguintes; alterações durante a paginação chegam no delta `desde=seq`. Cada página é limitada por `limit` (1..500) **e** por 2 MB (`MAX_BYTES_PAGINA_SNAPSHOT`). Com `desde=N`: linhas de `change_log` `seq > N` do gabinete, filtradas por permissão, incluindo `op:'delete'`, com o mesmo limite de bytes e `seq` que nunca recua. Devolve `{seq, docs:[{col,id,data,updatedAt,op}], hasMore, cursor?, reset?}`. Método errado → `405`; `/api/db` ou outra rota → `404` |
| `POST /api/db/ops` | `api/db/ops.ts` (núcleo em `_dbApi.ts`) | Bearer (idem) | `{gabineteId, ops:[{kind:'set'\|'delete', col, id, data?}]}` (máx. 50 ops, ≤2 MB). Valida a estrutura de todas as ops antes de escrever; permissões por `_acessoD1`; executa num `db.batch` atómico (upserts condicionais por `updated_at` + `change_log` via `changes()>0`); devolve `{ok, seq, resultados:[{col,id,status}]}` com `seq` = cursor **global** (o mesmo do GET). **Contrato de erros:** validação (`400 validacao`) e permissão (`403 sem_permissao`) são all-or-nothing (nada é gravado; o cliente tira essas ops da outbox); `500/503` não garantem escrita (reenvio seguro). A lixeira é reavaliada numa condição SQL atómica no próprio UPDATE; se uma escrita concorrente a bloquear, a op não é gravada e a resposta é `403 {erro:'sem_permissao', conflito:true, resultados}`. Método errado → `405` |
| `GET /api/gabinetes` | `api/gabinetes.ts` | Bearer | Lista gabinetes do uid (dono + `gab_membros`), com `GabineteMeta` montado (`memberUids`, `members`, `customRoles`) |
| `GET /api/gabinetes?id=` | `api/gabinetes.ts` | Bearer | `GabineteMeta` (só membros/dono) |
| `POST /api/gabinetes` | `api/gabinetes.ts` | Bearer | Ações: `garantir_default` (cria `gabinetes/{uid}` se não existir nenhum), `criar` (`gab_…`), `atualizar_cargo`, `remover_membro`, `guardar_cargos`, `garantir_membros` (equivalente a `commitFirestoreFields`) |
| `GET/PUT /api/gabinetes/settings?gabinete=&chave=pricing` | `api/gabinetes.ts` (ou `api/settings.ts`) | Bearer; escrita só admin do gabinete | `gab_settings` (substitui `pricing.ts` Firestore) |
| `GET /api/empresas?gabinete=` | `api/empresas.ts` | Bearer | `{list, updatedAt}` montado dos chunks |
| `POST /api/empresas` | `api/empresas.ts` | Bearer | `{gabineteId, list, stamp}` → valida permissão de membro, `stripSaftXmlForCloud`, divide em chunks de 20, batch: apaga chunks antigos, insere novos, upsert `empresa_snapshots`, `change_log` (`col='empresas'`, `doc_id=gabineteId`). Limite 5 000 empresas |
| `GET /api/contabilidade?gabinete=&empresa=&desde=` | `api/contabilidade.ts` (novo `onRequestGet`) | Bearer + `podeVerContabilidade` | `desde` ausente: estado completo `{config, lancamentos[], auditoria[], fechos{}, rev, reset}`; com `desde=rev`: só linhas com `rev > desde` + config + `reset` |
| `POST /api/contabilidade` | `api/contabilidade.ts` (já existe) | Bearer + `podeEditar`/`restaurar` | **Mesmo contrato** `{gabineteId, empresaId, action, payload, backup}`; `_contabilidade.ts` passa a ler/escrever D1 (`_contabD1.ts`) em vez de `getFirestoreDoc`/`fetchList`/`commitFirestoreBatch` |
| `GET /api/acesso-gabinete?gabinete=` | `api/acesso-gabinete.ts` | Bearer | Para a VPS: `{ok:true, papel, permissoes}` se membro; 401/403 caso contrário |
| `GET /api/public-propostas?slug=` | `api/public-propostas.ts` | Público (rate limit por IP) | Lê `public_propostas`; expirado/não existe → `{ok:false, motivo:'expirada'\|'indisponivel'}` com `Cache-Control: no-store` |
| `POST/DELETE /api/public-propostas` | `api/public-propostas.ts` | Bearer | Publicar (`owner_uid` = uid, `expires_at = agora + 90 dias`, valida `isValidPublicDeck`) / revogar (só o autor) |
| `GET/POST /api/notas` | `api/notas.ts` (já existe) | Público com marcador / chave | Passa a ler/escrever `notas_reuniao` (D1) em vez de `updates`; mantém rate limit 40/h e limite 4000 chars |
| `POST /api/eventos-auth` | `api/eventos-auth.ts` | Bearer | Insere `auth_events` com `uid` do token (substitui `addDoc` em `auth.tsx`) |
| `POST/GET /api/auditoria` | `api/auditoria.ts` | Bearer (POST: uid do token; GET: próprio ou admin) | `audit_events`; POST aceita 1–80 eventos com `type` 1–79 chars; `writeAccessAudit` do servidor escreve diretamente na D1 |
| `POST/GET/PATCH /api/erros` | `api/erros.ts` (já existe) | POST público com origem; GET/PATCH `x-admin-secret`/token admin | Passa a `erros` na D1 (`erros` deixa de existir no Firestore) |
| `POST /api/feedback`, `GET /api/feedback`, `* /api/ai-tickets` | `api/feedback.ts`, `api/ai-tickets.ts`, `_ticketsDb.ts` | **Sem alterações** | Continuam em `TICKETS_DB` |
| `GET /api/perfil-tecnico` | `api/perfil-tecnico.ts` (novo) | Bearer (conta técnica) | Perfil próprio em `employee_profiles` (substitui `lerPerfilTecnico`/`subscreverPerfilTecnico`; o cliente faz polling de 30 s ou usa o feed) |

Rate limits (em memória por isolate é best-effort, como no código atual; acrescentar **Rate Limiting rules** na Cloudflare para aplicação durável):

| Endpoint | Limite sugerido |
|---|---|
| `GET /api/db/snapshot` | 120/min por uid (polling 5 s = 12/min), 600/min por IP (já implementado em `_dbApi.ts`, best-effort por isolate; 429 `demasiados_pedidos`) |
| `POST /api/db/ops` | 300/min por uid, 600/min por IP (já implementado em `_dbApi.ts`) |
| `GET /api/contabilidade` | 120/min por uid |
| `POST /api/contabilidade` | manter 300/min por IP + 60/min por uid |
| `/api/gabinetes`, `/api/empresas` | 60/min leitura, 30/min escrita por uid |
| `/api/auditoria`, `/api/eventos-auth` | 120/min e 30/min por uid |
| `/api/public-propostas` (GET) | 120/min por IP |
| `/api/acesso-gabinete` | 300/min por IP/uid |
| `/api/notas`, `/api/erros` | manter os limites atuais |

### 3.4 Contabilidade em D1 — invariantes SVAT

- **Mesma lógica de negócio:** `executarAcaoContabilidade` continua em `functions/_contabilidade.ts`; só as funções de leitura/escrita mudam para `functions/_contabD1.ts` (`carregarEstadoRemotoD1`, `gravarAcaoD1`).
- **Append-only:** não existe endpoint que faça `UPDATE`/`DELETE` em `contab_lancamentos` ou `contab_auditoria` fora de `restaurar`. `publicar`, `reverter` (que cria um lançamento de reversão), `fechar`, `abrir`, `configurar`, `adicionar_conta`, `registar_exportacao` só inserem linhas novas.
- **Concorrência otimista:** ler config + `rev`; calcular as escritas em memória com o motor puro; executar um `D1 batch`:
  1. `UPDATE contab_config SET data=?, rev=rev+1, updated_at=?, updated_by=?, reset=? WHERE gabinete_id=? AND empresa_id=? AND rev=?` (ou `INSERT` com `ON CONFLICT DO NOTHING` quando a empresa ainda não tem config, `rev=1`);
  2. inserções de lançamentos/auditoria/fechos com `INSERT INTO … SELECT … WHERE (SELECT rev FROM contab_config WHERE …)=?` (o `rev` novo);
  3. `INSERT INTO change_log(gabinete_id,col,doc_id,op,updated_at) VALUES (?, 'contabilidade', ?, 'set', ?)`.
  Se a instrução 1 tiver `meta.changes = 0`, nenhuma inserção condicionada passa → o batch não altera dados; a API relê e repete (3 tentativas, igual ao `FirestoreCommitError` atual em `api/contabilidade.ts`). Nunca usar `INSERT OR REPLACE` em lançamentos.
- **Restauro:** `acao='restaurar'` valida com `validarBackupJson`, preserva histórico de auditoria atual + backup, escreve tudo num único batch (delete das linhas que sobram + upserts + `rev=rev+1`, `reset=1` + auditoria `restaurar_backup` + `change_log`), com a mesma guarda de `rev`.
- **Testes:** adaptar `functions/_contabilidade.test.ts` ao fake D1 (`functions/_d1Fake.ts`, no padrão de `_ticketsDbFake.ts`); acrescentar: conflito de `rev` não deixa escrita parcial; dois utilizadores em simultâneo → 200 + 200 (o segundo repete e aplica); `restaurar` deixa `reset=1`; lançamentos nunca desaparecem nem mudam de conteúdo fora de restauro; `script svat-aceitacao.ts` ganha variante D1 (24 casos).

### 3.5 Impacto nas funções existentes

| Ficheiro | Hoje | Depois |
|---|---|---|
| `functions/_firebaseAdmin.ts` | OAuth Google + Firestore REST + Identity Toolkit | Fica **só Identity Toolkit/Auth** (`createAuthUser`, `updateAuthUser`, `lookup*`, `deleteAuthUser`, `createEmployeeCustomToken`, `signInAuthPassword`, `googleAccessToken`). Remover `getFirestoreDoc`, `patchFirestoreDoc`, `firestoreList`, `commitFirestoreBatch`, `commitFirestoreFields`, `deleteFirestoreDoc`; `writeAccessAudit` passa a usar `audit_events` na D1 |
| `functions/_auth.ts` | Valida ID token via `accounts:lookup` | Fica; novos endpoints usam `_idToken.ts` (local) |
| `functions/_equipaAccess.ts` | Gabinetes, credenciais, índices, perfis, colaboradores e auditoria no Firestore | Mesmas funções/endpoints (`api/equipa-contas.ts`, `api/colaborador-login.ts`, `api/vincular-conta.ts`) mas com `_equipaD1.ts`: `loadGabinete`, `atualizarMembros` (transação D1), `carregarCredencial`, `carregarIndice`, `guardarIndice`, `guardarPerfil`, `guardarColaborador`, `removerResidios` → tabelas `employee_*`, `gab_membros`, `gab_docs(col='colaboradores')`, `audit_events`. `migrarConvitesLegados` passa a ler/limpar `extra`/tabelas D1 (ou é retirado após verificação de que `convites` está vazio) |
| `functions/_contabilidade.ts` | Firestore REST | `_contabD1.ts`; validações e motor iguais |
| `functions/api/contabilidade.ts` | Só POST | POST igual + GET delta; mantém CORS, limite 6 MB, rate limit, retry |
| `functions/api/deck.ts` | LLM para cards (sem dados) | Sem alterações (só `verifyFirebaseRequest`; pode passar a `_idToken`) |
| `functions/api/notas.ts` | Firestore `updates` | D1 `notas_reuniao` (índice por `marcador` em vez de varrer tudo) |
| `functions/api/erros.ts` | Firestore `erros` | D1 `erros` |
| `functions/api/ai-tickets.ts`, `_ticketsDb.ts` | D1 + fallback Firestore | D1; remover fallback/`migrarFirestoreParaDb` depois de validar que todos os tickets estão em `TICKETS_DB` (fase F7) |
| `functions/api/importar-clientes.ts`, `toconline.ts`, `chat.ts`, `feedback.ts`, `feedback-aviso.ts` | Sem Firestore | Sem alterações |
| `scripts/migrar-equipa-credenciais.ts`, `scripts/svat-aceitacao.ts`, `scripts/audit-equipa-*.{ts,mjs}` | Usam `_firebaseAdmin` Firestore | Atualizar para D1 (ou marcar como obsoletos) na F3; `svat-aceitacao.ts` corre contra D1 antes do cutover |

---

## 4. Substituição no cliente (alterações mínimas)

### 4.1 Módulos novos

- **`src/lib/dataClient.ts`** — único sítio que fala com `/api/*` de dados:
  - `token()` = `auth.currentUser.getIdToken()` com repetição única com `forca=true` em 401 (padrão já usado em `equipaAcesso.postApi`);
  - `apiGet<T>(caminho)`, `apiPost<T>(caminho, corpo)`, `apiPut`, `apiDelete` com `withTimeout` (12 s), erro normalizado `DataError { codigo, status }` e mapeamento `403→'permission-denied'`, `400→'invalid-argument'` para o código existente da outbox;
  - `lerBackend(gabineteId)` → `GET /api/backend` (com cache em sessionStorage; `entrada = firestore` por defeito).
- **`src/lib/syncEngine.ts`** — polling por gabinete:
  - estado `{ gabineteId, seq, desde }`; `desde` guardado em `localStorage` (`estudo360:v1:dbseq:{gid}`);
  - **líder por browser:** `BroadcastChannel('estudo360-db')` + lock em `localStorage` (só uma aba faz polling; as outras recebem os lotes por broadcast) — evita N abas × polling;
  - `poll()`: `GET /api/db/snapshot?gabinete&desde&limit=500` em ciclo até `hasMore=false`; aplica cada doc com `writeCache(col, …)` (substituindo/removendo por id), avisa os subscritores `subscribe(col, cb)` e emite `estudo360:gabinete-local-update` para manter `useLocalUpdates` a funcionar;
  - intervalo 5 s com aba visível, 30 s escondida (`visibilitychange`), backoff 2 s → 60 s em erro, `reset:true` → snapshot completo; `kickSync()` chamado depois de `flushOutbox()` ter sucesso;
  - faz a fusão das operações pendentes da outbox por cima do snapshot (mesma lógica que hoje está em `makeSubscriber`), para uma escrita em voo nunca ser apagada pela leitura;
  - ao receber `estudo360:gabinete-switch` (ou logout) reinicia com o novo `gabineteId` e limpa a cache em memória.
- **`src/lib/subscriptions.ts`** (ou dentro do `syncEngine`): `assinarColecao(col, cb)` para os 14 coletores + `assinarMeta(nome, cb)` para os 6 docs de `meta`, e `assinarEmpresas(cb)`.

### 4.2 Ficheiros existentes e alteração

| Ficheiro | Hoje (Firestore) | Depois (D1) | Alteração |
|---|---|---|---|
| `src/lib/firebase.ts` | `initializeFirestore` + cache IndexedDB | Só `initializeApp` + Auth + App Check; `db` exportado só se `backend === 'firestore'` (durante transição) | Mínima |
| `src/lib/gabineteInfra.ts` | `safeSetDoc`/`safeDeleteDoc` via `setDoc`/`deleteDoc`; `fetchAll` via `getDocs` | `dataClient.setDoc(col,id,data)` → `POST /api/db/ops`; `fetchAll` → `syncEngine.fetchAll(col)` (snapshot ou cache) | Mantém `queueSet/queueRemove/flushOutbox`, outbox, códigos de erro, cache |
| `src/lib/gabinete.ts` | `makeSubscriber` com `onSnapshot`; imports dinâmicos Firestore em `deleteColaborador`/`colaboradorNoServidor` | `makeSubscriber` delega em `syncEngine.assinarColecao`; `deleteColaborador`/`colaboradorNoServidor` usam `dataClient` | API pública (`subscribe*`, `fetchAll`, CRUD) **não muda**; `useGabinete.ts` fica igual |
| `src/lib/gabineteTipos.ts` | `pushMeta` `setDoc merge`; `startGabineteMetaSync` 6 `onSnapshot` | `dataClient.setDoc('meta', n, payload)`; `assinarMeta` no `syncEngine` (LWW por `_updatedAt` mantém-se) | Mínima |
| `src/lib/gabinetes.ts` | `getDoc/updateDoc/query` em `gabinetes` | `GET/POST /api/gabinetes` via `dataClient` (`listMyGabinetes`, `getGabineteMeta`, `ensureDefaultGabinete`, `createGabinete`, `atualizarCargoColaborador`, `removeFromGabinete`, `guardarCargos`, `processarCargosPendentes`) | Mesmos nomes e formatos de retorno; mantém caches locais e filas `cargos-pendentes`/`revogacoes-pendentes` |
| `src/lib/empresas.ts` | chunks `getDocs`/`onSnapshot` + `writeBatch` | `loadEmpresasFromFirestore` → `GET /api/empresas`; `saveEmpresasToFirestore` → `POST /api/empresas`; `subscribeEmpresasLive` → `assinarEmpresas` (feed `change_log` col `empresas`) | Mantém `syncEmpresasFromFirestore`, LWW pelo `empresasUpdatedAt`, `saftXml` local, dedupe |
| `src/lib/contabilidade/cloud.ts` | 4 `onSnapshot` | `observarContabilidadeRemota` → `GET /api/contabilidade` inicial + polling incremental `desde=rev` (5 s / 30 s; alinha com o `syncEngine`); `fromCache` = veio de erro de rede? (passa a `false` quando é resposta do servidor); `pedirAcaoContabilidade` **igual** (POST `/api/contabilidade`) | `montarContabilidadeRemota` e projeção ficam iguais |
| `src/lib/deck/store.ts` | `publishDeck`/`revokeDeck`/`loadPublicDeck` direto no Firestore | `loadPublicDeck` → `GET /api/public-propostas?slug=`; `publishDeck` → `POST /api/public-propostas`; `revokeDeck` → `DELETE`; `saveDeck`/`loadDeck`/`syncMetas` usam `queueSet`/`fetchAll` (já via infra) | `PublicDeck.expiresAt` passa a número ms (estado `timestamp` do `isExpired` já aceita) |
| `src/lib/equipaAcesso.ts` | `subscreverPerfilTecnico`/`lerPerfilTecnico` com `onSnapshot`/`getDoc` | `GET /api/perfil-tecnico` + polling 30 s (ou reutiliza feed do snapshot) | API igual |
| `src/lib/pricing.ts` | `gabinetes/{id}/settings/pricing` | `GET/PUT /api/gabinetes/settings?gabinete=&chave=pricing` | API igual |
| `src/lib/auth.tsx` | `addDoc('auth_events')` | `POST /api/eventos-auth` (fire-and-forget, erros ignorados) | Mínima |
| `src/lib/audit.ts` | `setDoc('audit_events')` | `POST /api/auditoria` (1 evento; `flushAuditQueue` envia em lote até 80) | Mantém fila local e regex de críticos |
| `src/lib/notificacoes.ts`, `storage.ts`, `sync.ts`, `backupGabinete.ts`, `docsCloud.ts`, `officeSettings.ts`, restantes | Sem Firestore / usam `fetchAll` e caches | Sem alterações | — |

### 4.3 Cache, offline e outbox existentes

- **Mantém-se tudo:** caches `localStorage` por gabinete (`estudo360:v1:gabinete:{gid}:{col}`), outbox `syncOutbox` (máx. 200 ops, TTL de repetição, drop em `permission-denied`/`invalid-argument`), `auditQueue`, `revogacoes-pendentes`, `cargos-pendentes`, caches de decks, de empresas (`empresas:{gid}`, `empresasUpdatedAt`), de preços.
- **Outbox antiga:** o formato `OutboxOp { kind, path: 'gabinete/{gid}/{col}', docId, data, gabineteId }` não muda; o cliente novo (já em D1) consegue drenar operações criadas pela versão 1.0.0 no mesmo browser ao chamar `flushOutbox()` — útil na janela de cutover (nada fica preso no browser de quem estava offline).
- **Escritas continuam local-first:** os `upsert*` gravam cache + `queueSet` e devolvem já; o `syncEngine` aplica a resposta do servidor quando chega o próximo snapshot/poll.
- **Sem IndexedDB do SDK:** o offline passa a ser só `localStorage` + outbox. (O cofre já avisa quando o `localStorage` enche.)

### 4.4 Tempo real

- **Fase 1 (recomendada para o cutover): polling.** Intervalo 5 s com aba visível e 30 s escondida; pedido sem alterações devolve 0 linhas. Latência percetível ≤5 s; para o uso da app (contabilidade, fichas, tarefas) é suficiente e não acrescenta infraestrutura. O líder por browser garante 1 poll por browser, não por aba.
- **Fase 2 (opcional, só se a latência ou o custo incomodarem): relay na VPS.** `estudo360-relay.service` (Node 20, 127.0.0.1:3021, atrás do nginx `media.pontofinal.site/relay/`), sem dados: só acorda ligações à espera.
  - `POST /api/db/ops` e `POST /api/contabilidade` (e `/api/empresas`, `/api/gabinetes`) chamam `POST /relay/publish` com HMAC `RELAY_SECRET` `{gabinete, seq}` (best-effort; se o relay falhar, o polling continua);
  - o browser abre `fetch('/relay/stream?gabinete=&desde=', { headers: { Authorization: 'Bearer <idToken>' } })` (stream de texto, não SSE com token na URL); o relay valida o token chamando `/api/acesso-gabinete` (cache 60 s) e mantém a ligação; quando chega `publish` com `seq > desde`, escreve `data: {"seq":N}\n\n`; o cliente ao receber chama `poll()` ao `/api/db/snapshot?desde=`.
  - O relay nunca lê a D1 nem guarda documentos; se estiver em baixo, o cliente continua com polling normal.

### 4.5 Interruptor de backend

- `GET /api/backend?gabinete=<gid>` lê `backend_config` (`gabinete_id` ou `'*'`), por omissão `firestore`. O cliente consulta no arranque (depois de `getActiveGabineteId`) e escolhe `Firestore` (código atual) ou `D1` (novo). Durante a fase F4/F5 existe uma só base de código com os dois caminhos; o Firestore SDK continua no bundle.
- Isto permite: canário num gabinete de QA (flag `d1` só nesse id), cutover global (flag `* = d1`), rollback instantâneo (voltar a `firestore` enquanto não houver escritas D1).
- Fase F7: remover o caminho Firestore, o flag e o SDK do bundle.

---

## 5. Cópia de dados

### 5.1 Fonte dos dados

1. **Backup cifrado existente** (`/arquivo-backups/firestore-backup-YYYY-MM.enc` ou artefacto de 30 dias): formato `E360B1` = `salt(16) + iv(12) + tag(16) + AES-256-GCM(scrypt(BACKUP_KEY, salt, 32))` de `gzip(JSON {project, exportedAt, count, documents[]})`; cada documento é o recurso cru do Firestore REST (`name`, `fields` com `stringValue/integerValue/doubleValue/booleanValue/mapValue/arrayValue/nullValue/timestampValue`). Já há código de leitura em `scripts/restore-firestore.mjs` e `scripts/ensaio-restauro.mjs`.
2. **Dump fresco com a conta de serviço** no momento do cutover (recomendado para o delta final): reutilizar a função `dump()` de `scripts/backup-firestore.mjs` (REST v1 com `FIREBASE_SERVICE_ACCOUNT_JSON`; conta ~13,9 mil leituras, dentro da quota diária de 50 mil se o dia estiver limpo; corre durante o congelamento).

Nunca gravar dados decifrados no repositório. Trabalhar em memória ou em `%TEMP%`/`/tmp` com ficheiros apagados no fim (`.gitignore` para `*.enc`, `*.ndjson`, `d1-*.sql`).

### 5.2 Scripts

- **`scripts/inventario-backup.mjs`** — descodifica (em memória) e imprime contagens por coleção/subcoleção, nº de gabinetes, docs por gabinete, contagem de `convites`, `pendingMemberships`, `gabinetes/*/settings/*`, `gabinete/shared`, `empresas/shared`, `pricing`, `_ensaio_restauro`; exporta `docs/evidencias/d1-inventario-AAAAMMDD.json` **só com números**.
- **`scripts/d1-importar.mjs`** — aceita `--backup <ficheiro.enc>` ou `--dump-fresco` (chama o dump REST) e escreve na D1 via API REST da Cloudflare (`POST /accounts/{account}/d1/database/{id}/query`, params parametrizados). Exporta `executarImportacao()` (testável com uma API D1 falsa) e o CLI é um wrapper fino.
  - Mapeamento: ver tabela 5.3. Converte valores Firestore → JSON (porta de `fromFirestoreValue` de `_firebaseAdmin.ts`, incluindo `timestampValue`→string ISO, `integerValue`→number).
  - **Validações antes de escrever:** `count === documents.length` (dump truncado → aborta) e **zero coleções desconhecidas** (aborta com `colecoes_desconhecidas`; não importa parcialmente nem só avisa).
  - **Idempotente:** chave primária fixa; `INSERT … ON CONFLICT(…) DO UPDATE SET … WHERE excluded.updated_at >= tabela.updated_at` (para tabelas com `updated_at`; `excluded.updated_at >` ou igual com conteúdo diferente); linhas iguais não contam como alteração; correr duas vezes não duplica nem apaga.
  - **Lotes:** agrupa até ~100 parâmetros por instrução multi-VALUES, 3 lotes em paralelo; retry em 429; sem estado de retoma (repetir é seguro).
  - **Bootstrap idempotente por gabinete:** não escreve `change_log` por documento; no fim, para cada gabinete cuja **impressão digital** das linhas (hash das tabelas de `TABELAS_BOOTSTRAP`) difere da flag `meta['bootstrap:<gid>']`, insere UMA linha `change_log(col='bootstrap')` (com `WHERE NOT EXISTS` da mesma linha) e atualiza a flag. Não depende de `totalAlteracoes`: uma execução parcial que já aplicou os dados mas falhou antes do bootstrap reemite-o na repetição; repetir o mesmo backup não duplica. `--forcar-bootstrap` força a emissão.
  - `gabinetes`: cria `gabinetes` + `gab_membros` (a partir de `members`/`memberUids`; `memberUids` sem entrada em `members` → papel `contabilista`, como nas regras) + `gab_custom_roles`. Dono/admin conforme `ownerUid`/`id===uid`.
  - `empresas/{gid}` + `empresas/{gid}/chunks/*`: se existirem chunks, usam-se (ordenados por `chunk`/idx); se só existir o doc legado, divide em chunks de 20; `updatedAt` de cada chunk e `max` para `empresa_snapshots`.
  - `contabilidade`: config → `contab_config` (`rev=1`), lançamentos/auditoria/fechos → tabelas respetivas (`rev=1`); `reset=0`.
  - **`--delta --corte <ISO|ms> [--desde-seq N]`:** o corte é obrigatório e o dump tem de ter `exportedAt >= corte` (senão aborta `dump_anterior_ao_corte`). Reconciliação de apagamentos só nas tabelas com coluna `updated_at` e nunca nas **append-only** (`contab_lancamentos`, `contab_auditoria`, `contab_fechos`, `audit_events`, `auth_events`). O `DELETE` leva `AND updated_at <= exportedAt_do_dump` (linhas alteradas depois do dump ficam protegidas); com `--desde-seq N`, linhas de `gab_docs` com `change_log seq > N` também ficam protegidas. Tabelas sem `updated_at` (`gab_membros`, `gab_custom_roles`, `notas_reuniao`, `employee_profiles`, …) não são reconciliadas e ficam reportadas em `delta_reconciliacao` (números apenas).
  - `ai_suggestions`: ignorar (já em `TICKETS_DB`); `convites`, `pendingMemberships`, `shared`, `_ensaio_restauro`, `notasPainel`: ignorar mas reportar contagem (ver decisões §5.5).
- **`scripts/d1-verificar.mjs`** — compara origem (backup decifrado) e D1 (exporta `executarVerificacao()`):
  - valida a integridade do backup (`count === documents.length`); truncado → falha;
  - contagens por tabela e por gabinete/coluna; total esperado = total importado (exceto ignorados);
  - **hash SHA-256 determinístico (JSON canónico) de TODAS as linhas de TODAS as tabelas**, lidas da D1 por páginas ordenadas pela PK (modo `completo`; tabelas vazias → `vazio`), com `linhas_lidas` e modo registados por tabela; a amostra determinística de 20 por coluna de `gab_docs` fica como camada adicional;
  - verificações específicas: `cofre` com `cipher` intacto; `contab_lancamentos` com mesmos campos (`id`, `transactionId`, `linhas`, `criadoEm`); `gabinetes.members`/`memberUids`/`customRoles` iguais (memberUids sem entrada em `members` contam como contabilista); `employee_*` presentes;
  - `ok=false` se houver **coleções desconhecidas** na origem (`desconhecidas.total > 0`), mesmo que as tabelas conhecidas batam certo;
  - saída `docs/evidencias/d1-verificacao-AAAAMMDD.json` (contagens + hashes + modos, zero PII).
- **`scripts/d1-para-firestore.mjs`** (rollback excecional) — `--desde-seq <N>` obrigatório (ausente/inválido → exit 2); JSON inválido numa linha é ignorado e contado em `resumo.invalidos` (nunca grava `{}`/`[]`); commits Firestore em lotes limitados por 400 escritas **e** 8 MB; retry em 429/5xx/erro de rede; se falhar a meio, o erro traz `enviadas` parciais e o relatório (`--saida`) é sempre gravado com `ok`, `enviadas` e `erro`.
- **`scripts/lib/d1-rest.mjs`** — cliente REST: retry seletivo (**429 sempre**; 5xx/rede só se a instrução for idempotente — `INSERT` puro lança "resultado incerto" e não repete), `Retry-After` em segundos **ou data HTTP**, espera exponencial com jitter, HTTP 200 sem JSON → erro, `D1_API_BASE` só HTTPS ou `localhost`/`127.0.0.1`.
- **`migrations/0002_change_log_updated_at.sql`** — índice `idx_change_log_updated ON change_log(updated_at)` (limpeza/auditoria). Aplicado em SQLite de teste; **por aplicar em remoto** (`wrangler d1 migrations apply`).
- **`.github/workflows/migracao-d1.yml`** — `workflow_dispatch` com inputs `modo` (`inventario`, `importar`, `verificar`, `delta`), `corte` (obrigatório no delta) e `desde_seq` (opcional); environment protegido (aprovação manual); segredos só no `env` dos passos que os usam; wrangler fixado em `4.177.0`. Usa `secrets.D1_API_TOKEN` (token Cloudflare restrito a Account → D1 → Edit) e só cai para `CLOUDFLARE_API_TOKEN` se aquele não existir. Nunca corre em `push`. **Limitação:** `workflow_dispatch` só fica registado para workflows existentes em `main`; enquanto `main` não for tocado, dispara-se por um gatilho temporário removido no fim (foi assim o F0) ou, depois de estar em `main`, `gh workflow run migracao-d1.yml --ref migracao-d1 -f modo=…`.

### 5.3 Mapeamento Firestore → D1

| Origem | Tabela(s) |
|---|---|
| `gabinetes/{gid}` | `gabinetes`, `gab_membros`, `gab_custom_roles` |
| `gabinetes/{gid}/settings/{doc}` | `gab_settings(gabinete_id, chave=doc)` |
| `gabinete/{gid}/{col}/{doc}` (`col` ≠ `contabilidade`) | `gab_docs`, `updated_at = data._updatedAt ?? data.updatedAt ?? agora` |
| `gabinete/{gid}/contabilidade/{emp}` | `contab_config` |
| `gabinete/{gid}/contabilidade/{emp}/lancamentos/{id}` | `contab_lancamentos` |
| `…/auditoria/{id}` | `contab_auditoria` |
| `…/fechos/{chave}` | `contab_fechos` |
| `empresas/{gid}/chunks/{idx}` (+ doc legado) | `empresa_chunks`, `empresa_snapshots` |
| `migrations/{uid}` | `migracoes` |
| `publicPropostas/{slug}` | `public_propostas` |
| `updates/{id}` | `notas_reuniao` |
| `auth_events/{id}` | `auth_events` |
| `audit_events/{id}` | `audit_events` |
| `erros/{id}` | `erros` |
| `employeeCredentials/{id}` | `employee_credentials` |
| `employeeLoginIndexes/{hash}` | `employee_login_indexes` |
| `employeeProfiles/{uid}` | `employee_profiles` |
| `pricing/{id}` | `pricing_legado` (ou ignorar se vazio) |
| `ai_suggestions/*` | — (já em `TICKETS_DB`; confirmar contagem) |

### 5.5 Decisões registadas (revisão F0–F2, 28/12/2026)

- **Coleções ignoradas no backup de referência (24/12):** `ai_suggestions` 2 (tickets antigos — vivem em `TICKETS_DB.tickets`; a contagem vs `TICKETS_DB` não foi validada nesta migração e fica para F3/F7, `TICKETS_DB` não é tocada); `convites` 2 (descontinuado, sem leitor no código); `gabinete/shared` 338 e `empresas/shared` 1 (legado só-admin, leitura não migrada); `notasPainel` 1 (sem uso); `pendingMemberships` 0 e `_ensaio_restauro` 0; `empresas_legado_duplicado` 40 (chunks mandam). Todos ficam contados no relatório; uma coleção **não classificada** faz `d1-importar` abortar e `d1-verificar` falhar.
- **`config/{id}`** (1 doc, tabela de honorários legada) → `pricing_legado` com id `config_<id>` (`config_geral`), porque `pricing/{id}` usava o mesmo id simples.
- **`pricing_legado`, `notas_reuniao`, `auth_events`, `audit_events`:** sem `updated_at`/append-only → o delta nunca lhes apaga linhas; `migracoes`, `gab_custom_roles`, `gab_membros` também não são reconciliadas (sem relógio).
- **`_updatedAt`:** máximo aceite `4_102_444_800_000` (2100-01-01 UTC); cima disso → `400 validacao`.
- **`seq` é global:** snapshot, delta e POST devolvem o mesmo tipo de cursor (posição em `change_log`); nunca recua (delta sem linhas devolve `desde`; `reset` por `sync_floor` devolve pelo menos o piso; POST devolve `MAX(seq)` global).
- **Token do workflow:** `D1_API_TOKEN` (D1 Edit) continua por criar; a importação real de 28/12 foi feita localmente com a sessão OAuth do wrangler (que não pode criar API tokens — 403/9109) e o artefacto temporário cifrado foi apagado.

### 5.4 Transição e sincronização delta

1. **Antes do cutover:** importação do backup de referência para `estudo360-data`; verificação; a produção continua 100% Firestore (nada muda para os utilizadores).
2. **Janela de congelamento (baixo uso, ex. domingo 03:00–04:00 UTC — confirmar com dados de `auth_events`):**
   - ativar modo leitura no cliente novo (flag) e **fechar escritas no Firestore** (publicar `firestore.rules` com `allow write: if false` nas coleções da app; mantém-se Auth).
   - clientes antigos (1.0.0) passam a falhar escritas → mostram erro de sincronização e o `version-checker` deteta build nova e recarrega; operações que fiquem na outbox antiga são drenadas pelo cliente novo (mesma chave `syncOutbox`).
3. **Dump fresco + delta:** `node scripts/d1-importar.mjs --dump-fresco --delta --corte <ISO-do-congelamento> [--desde-seq <N>]` — faz dump completo com a conta de serviço, aplica upserts condicionais em D1 e **reconcilia apagamentos com guardas**: só tabelas com `updated_at`, nunca append-only, só linhas com `updated_at <= exportedAt` do dump (e, com `--desde-seq`, sem `change_log seq > N`); aborta se o dump for anterior ao corte. Registar só contagens/hash dos ids apagados. Passar de novo `d1-verificar.mjs` → relatório verde obrigatório.
4. **Flip:** `UPDATE backend_config SET backend='d1' WHERE gabinete_id='*'` (ou linha por gabinete). Publicar o bundle novo em produção (merge do branch para `main` → workflow `deploy.yml` atual) e/ou configurar `VITE_DATA_BACKEND=d1`; clientes abertos recarregam pelo `version.json`.
5. **Pós-flip imediato:** a VPS `estudo360-docs` passa a autorizar por `/api/acesso-gabinete`; backups D1 ligados; monitorização 24 h (erros 5xx, 429, `syncOutbox` pendente, D1 rows read/written no dashboard Cloudflare).
6. **Reverter (excecional, se aparecer problema antes de haver escritas D1):** pôr `backend_config` em `firestore`, republicar `firestore.rules` normais (a partir da tag `v1.0.0-svat`), rollback da Pages para o deployment anterior. Se já houver escritas D1 e for mesmo preciso voltar: `scripts/d1-para-firestore.mjs` exporta as linhas com `seq > seq_cutover` (e as apagadas) e aplica-as via REST à Firestore (script testado em F2 contra o emulador; é o único caminho de rollback depois do ponto de não retorno).

---

## 6. VPS `estudo360-docs` (e novos serviços)

Estado atual (ver `docs/DOCUMENTOS-VPS.md`): `/srv/estudo360-docs/server.mjs` (Node 20), systemd `estudo360-docs.service` em 127.0.0.1:3020, nginx `media.pontofinal.site` com `/docs-api/`, ficheiros em `files/<gabinete>/<uuid>.<ext>`, 25 MB, 60 envios/hora, download só pelo serviço. O serviço valida o ID token no Identity Toolkit (`accounts:lookup`) e depois **lê `gabinetes/{id}` no Firestore com o token do utilizador** para delegar a autorização nas regras.

### 6.1 Mudança de autorização

- `server.mjs`: remover a leitura ao Firestore (`firestore.googleapis.com/.../gabinetes/{id}`) e toda a config `FIRESTORE_*`/conta de serviço associada. A validação do token no Identity Toolkit pode manter-se (ou desaparecer, ficando só a chamada à Pages).
- Passar a chamar **`GET https://estudo360.pt/api/acesso-gabinete?gabinete=<id>`** com `Authorization: Bearer <idToken do utilizador>`:
  - 200 `{ok:true, papel, permissoes}` → permitir upload/download/delete;
  - 401/403 → responder 401/403 ao browser (mensagens atuais mantidas);
  - cache em memória 30–60 s por `sha256(token)+gabinete` (revogação de acesso efetiva em ≤60 s); se a Pages estiver indisponível → **negar** (fail-closed).
- Validar sempre que `path` pertence a `files/<gabinete>/` (já é regra atual; manter teste).
- Testes a repetir (protocolo de `docs/DOCUMENTOS-VPS.md`): upload 200, download 200, membro de outro gabinete 403, token inválido 401, extensão proibida 415, >25 MB 413, 61.º envio/hora 429, apagar remove ficheiro.

### 6.2 O que a VPS passa a correr

| Serviço / timer | Função | Detalhe |
|---|---|---|
| `estudo360-docs.service` (atualizado) | API de documentos | Autorização via `/api/acesso-gabinete`; sem Firestore |
| `estudo360-d1-backup.timer` (novo, diário 03:10 UTC) → `/srv/estudo360-backups/backup-d1.mjs` | Backup cifrado da D1 | Usa token Cloudflare **restrito** a D1 read/export (`CF_D1_BACKUP_TOKEN` em `/etc/estudo360/backup.env`, `chmod 600`). Exporta `estudo360-data` (export lógico SQL via API/wrangler), `gzip -9`, cifra AES-256-GCM com `D1_BACKUP_KEY` (chave diferente de `BACKUP_KEY`, 32+ chars; formato com cabeçalho próprio `E360D1`), grava em `/srv/estudo360-backups/d1/diario/AAA-MM-DD.sql.gz.enc`, roda 30 diários, copia o 1.º do mês para `mensal/` (reter ≥10 anos). Envia também uma cópia para o GitHub (release `arquivo-backups-d1` ou artefacto) via workflow, para não ficar só na mesma VPS. |
| `estudo360-d1-restore-check.timer` (semanal) → `/srv/estudo360-backups/check-restore-d1.mjs` | Ensaio de restauro | Descodifica o último backup, carrega em SQLite local (`/tmp/restore-check.db`), compara contagens por tabela com o `d1-verificar` esperado e verifica presença de amostras (hash); apaga o SQLite no fim; alerta (email/webhook existente) se falhar. Equivalente ao `scripts/ensaio-restauro.mjs` para D1 (versão no repo: `scripts/ensaio-restauro-d1.mjs`). |
| `estudo360-relay.service` (opcional, fase 2) | Relay de avisos em tempo real | 127.0.0.1:3021; nginx `location /relay/` em `media.pontofinal.site`; `POST /relay/publish` com HMAC `RELAY_SECRET`; `GET /relay/stream?gabinete=&desde=` com `Authorization: Bearer` validado via `/api/acesso-gabinete` (cache 60 s); guarda só ligações à espera, zero dados. |
| Cron de limpeza | `change_log` > 30 dias / `notas`? | Pode ser na própria Function agendada ou cron da VPS com token restrito; atualiza `meta.sync_floor`. |
| Backup dos ficheiros | `/srv/estudo360-docs/files` | Pendente atual do doc: incluir no backup semanal (tar cifrado + offsite). |

Comandos de operação a documentar em `docs/DOCUMENTOS-VPS.md` (atualizar no fim): `systemctl status estudo360-docs estudo360-relay`, `systemctl list-timers 'estudo360-*'`, `journalctl -u estudo360-d1-backup`, `nginx -t && systemctl reload nginx`. Remover da VPS, depois do cutover, qualquer credencial Firestore; manter só chave pública/API key do Firebase para `accounts:lookup` (se mantiver a validação local do token).

---

## 7. Fases, critérios de aceitação, rollback e riscos

### 7.1 Fases

Trabalho numa branch própria (`migracao-d1`) — **o `deploy.yml` publica `main` automaticamente**; nada entra em `main` até F6. Testes de D1 usam base `estudo360-data` local (`wrangler d1 migrations apply --local`) e um gabinete de QA em produção (criado para o efeito).

**Estado em 28/12/2026:** F0 ✅ · F1 ✅ (código + schema; binding `DATA_DB` no Pages fica para o cutover) · F2 ✅ (importação real + verificação + repetição idempotente; scripts reforçados após revisão — ver `docs/evidencias/d1-notas-20261228.md`) · F3–F7 ⏳. A migração `0002` (índice) está testada em SQLite mas ainda não foi aplicada à D1 remota; o workflow no GitHub continua a precisar de `D1_API_TOKEN` para os modos que falam com a D1.

| Fase | Objetivo e entregáveis | Critérios de aceitação | Rollback |
|---|---|---|---|
| **F0 — Inventário** | `scripts/inventario-backup.mjs`; contagens por coleção; lista de decisões (coleções vazias/legado) | Relatório de contagens bate com `13 918` docs (ou justifica diferença); todas as coleções de 1.1 classificadas | Nada muda |
| **F1 — Schema e acesso** | Criar `estudo360-data` + binding `DATA_DB` (Preview/Production); `migrations/0001_init.sql`; `_d1.ts`, `_d1Fake.ts`, `_idToken.ts`, `_acessoD1.ts`, `api/db.ts` (só GET snapshot + POST ops), `api/backend.ts`; testes da matriz de permissões | `npm run lint` e `npm test` verdes com ≥ 40 testes novos: cada cargo/permissão (admin, contabilista, estagiária, custom, não-membro, `shared`), cofre, lixeira/restauro/purga, validações de tamanho, escalada de privilégios em `gabinetes`; migração aplica em local e remoto; nenhum cliente alterado | Apagar base/binding se necessário; produção intacta |
| **F2 — Importação e verificação** | `scripts/d1-importar.mjs`, `scripts/d1-verificar.mjs`, `scripts/d1-para-firestore.mjs` (rollback), workflow manual `migracao-d1.yml`; importar para `estudo360-data` e para um SQLite de ensaio | Contagens D1 == origem em todas as tabelas; hashes/amostras iguais; 2.ª execução = 0 duplicados; importação completa dentro da quota (≈14k linhas); relatório em `docs/evidencias/` | Re-importar/substituir; produção intacta |
| **F3 — API completa e equipa** | `api/gabinetes.ts`, `api/empresas.ts`, `api/contabilidade.ts` (GET + POST D1), `_contabD1.ts`, `_equipaD1.ts`, `api/acesso-gabinete.ts`, `api/public-propostas.ts`, `api/notas.ts`, `api/erros.ts`, `api/auditoria.ts`, `api/eventos-auth.ts`, `api/perfil-tecnico.ts`; adaptar `_equipaAccess.ts`, `_contabilidade.ts`, `_firebaseAdmin.ts`; testes (`_contabilidade.test.ts`, `_equipaAccess.test.ts`, novos `_contabD1.test.ts`, `_acessoD1.test.ts`, `api.test.ts`); atualizar `scripts/svat-aceitacao.ts` para D1 | Testes existentes + novos verdes; equivalência de regras verificada por tabela; concorrência contabilidade (2 escritas simultâneas → 200/200, sem perda); `restaurar` + `reset`; `ai-tickets` continua em `TICKETS_DB`; `/api/contabilidade` devolve os mesmos formatos | Sem impacto em produção (endpoints novos só usados com flag) |
| **F4 — Cliente dual-backend** | `dataClient.ts`, `syncEngine.ts`, refactor dos 12 módulos da tabela 4.2 atrás de `lerBackend` (por omissão `firestore`); testes de unidade do `syncEngine` (merge outbox/snapshot, reset, backoff, líder multi-aba); deploy de **preview** Pages | Em preview e gabinete QA com `backend=d1`: criar/editar/apagar em 2 abas reflete em ≤5 s; offline → outbox → online sincroniza; cofre cifra/decifra; ciclo contabilístico completo (configurar, abertura, publicar, reverter, fechar, exportar SAF-T válido no XSD, restaurar); proposta publicar/abrir `/p/<slug>`/revogar; equipa criar/entrar/remover (bloqueio imediato); E2E verde; `npm run lint`, `npm test`, `audit:segredos` verdes | Produção continua no Firestore (flag em falta = `firestore`) |
| **F5 — VPS: authz e backups** | `server.mjs` a chamar `/api/acesso-gabinete` (testado contra preview); `backup-d1`, timer, `check-restore-d1`, rotação; atualizar `docs/DOCUMENTOS-VPS.md` | Upload/download/delete OK para membro, 403 para não-membro, 401 token inválido; backup D1 de hoje descodifica, restauro de ensaio com contagens iguais; 2 cópias (VPS + GitHub); nenhuma credencial Firestore na VPS | Reverter `server.mjs` para a versão anterior (git/deploy) e religar leitura Firestore; timers novos não afetam produção |
| **F6 — Cutover** | Janela combinada: congelar escritas Firestore, dump fresco + delta + reconciliação, verificação verde, flip `backend_config`, deploy `main` (bundle com D1 por omissão), VPS authz, monitorização | Relatório de verificação final verde; smoke em produção (login normal e técnico, CRUD, contabilidade num gabinete de teste, upload/download docs); `syncOutbox` pendente = 0; 24 h sem 5xx/429; pico de escritas D1 < 100k/dia e leituras < 5M/dia | Antes do flip: nada mudou. Até à 1.ª escrita D1: voltar flag + regras + deployment anterior. Depois: `d1-para-firestore.mjs` ou restaurar backup D1 (último recurso) |
| **F7 — Fecho** | 30 dias estáveis: remover SDK Firestore do bundle e código antigo; retirar fallback Firestore de `ai-tickets`/`_ticketsDb`; desligar `backup-firestore.yml` (ou manter só leitura de arquivo); remover permissões Firestore da conta de serviço (fica só Auth); atualizar `docs/DOCUMENTOS-VPS.md`, `docs/svat/*` e versão (1.1.0) com nova evidência de aceitação/restauro D1 | Bundle sem `firebase/firestore`; nenhuma chamada a `firestore.googleapis.com` nos logs/flow; documentação e tag `v1.1.0` publicadas; decisão registada sobre SVAT (ver riscos) | Tag `v1.0.0-svat` e backups Firestore arquivados mantêm-se |

### 7.2 Riscos principais e mitigação

| Risco | Impacto | Mitigação |
|---|---|---|
| **Segurança multi-tenant** (a autorização sai das regras do Firestore para código nosso) | Vazamento entre gabinetes, cofre acessível a estagiária, escalada de cargo | Um só módulo `_acessoD1.ts` com matriz tabelada + testes exaustivos por papel/ação; endpoints sensíveis (`contabilidade`, `employee_*`) fora do genérico; nunca confiar em `gabineteId`/`uid`/`role` do corpo; whitelist de colunas e validação de ids/tamanhos; testes negativos obrigatórios (estagiária/cofre, custom `gerir-equipa` sem mudar membros, `shared`, acesso cruzado); rate limiting Cloudflare; logs sem payloads |
| **SVAT** (1.0.0 submetida; alteração de armazenamento do módulo de contabilidade) | Perda de conformidade / necessidade de nova submissão ou notificação | Versão 1.0.0 intacta na tag `v1.0.0-svat` e no deployment atual; migração só em branch; preservar invariantes (append-only, auditoria, concorrência, restauro, SAF-T XSD) com testes e evidência em D1; nova versão 1.1.0 com matriz/ensaio refeitos; **confirmar com o contabilista/AT** se a mudança exige atualização do pedido antes de substituir a versão em produção |
| **Perda de dados na importação/cutover** | Dados de clientes/contabilidade perdidos ou antigos | Backup Firestore fresco imediatamente antes; upsert condicional idempotente (nunca truncar); reconciliação de apagamentos só dentro do congelamento e com log; verificação obrigatória de contagens+hashes antes do flip; outbox antiga drenada pelo cliente novo; backup D1 pós-import; ponto de não retorno explícito e script de retorno |
| **Quotas D1** (100k escritas/dia, 5M leituras/dia, 5GB) | 429 e bloqueio de escritas | Importação única ≈14k linhas fora de horas de pico; cada escrita = 2 linhas; polling sem alterações = 0 linhas lidas; snapshot paginado; 1 líder por browser; monitorização diária no dashboard com alerta a 70%; se necessário, cortar frequência de polling ou desativar `change_log` para coleções frias; Time Travel 30 dias + backups próprios |
| **Segredos** | Fuga de chaves/backups | `BACKUP_KEY`/`D1_BACKUP_KEY`/tokens só em secrets (GitHub/VPS 600); token Cloudflare do backup restrito a D1; `audit:segredos` no CI; dados decifrados só em memória/tmp apagado; nunca imprimir documentos ou tokens nos logs; VPS sem credenciais Firestore após cutover |
| **Indisponibilidade / bugs do cliente novo** | App sem sincronizar | Cache local + outbox mantêm a UI; backoff e repetição; `version-checker` permite rollback de Pages; relay/polling com fallback; janela de cutover com baixo uso e rollback preparado |
| **Dependência do Identity Toolkit para validar tokens** | Limite de chamadas com polling | Verificação local RS256 com JWKS em cache (`_idToken.ts`); `accounts:lookup` só em operações de conta; estado de colaborador confirmado na D1 por pedido |
| **Divergência de código legado** (ex.: `migrarConvitesLegados`, `pendingMemberships`, `pricing` raiz, scripts `audit-equipa-*`) | Coleções esquecidas ou scripts que deixam de funcionar | Inventário F0 lista tudo; scripts que usam `_firebaseAdmin` Firestore são atualizados/removidos em F3; verificação compara o backup completo, não só as coleções esperadas |

### 7.3 Decisões que precisam do OK do Lucca

1. Nome da base: `estudo360-data` (binding `DATA_DB`) — confirmar.
2. Janela de cutover (proposta: domingo de madrugada, 03:00–04:00 UTC, após F0–F5 verdes).
3. Se a versão 1.1.0 (D1) precisa de novo pedido/comunicação à AT para o SVAT antes de substituir a 1.0.0 em produção.
4. Se o relay na VPS entra já ou fica só na fase 2 (recomendação: só se o polling de 5 s se revelar insuficiente).
