# D1 Preview — CORS de origens de preview (28-12-2026)

## Resultado

- Corrigido o bloqueio `403 origem_nao_autorizada` para o `Origin` do preview em `/api/backend`, `/api/db/snapshot` e `/api/db/ops` (o `ops` partilha o núcleo de CORS do snapshot).
- `ALLOWED_ORIGINS` definido **só** em `deployment_configs.preview.env_vars` do projeto Pages `estudo360`:
  `https://*.estudo360-cv3.pages.dev,https://estudo360-cv3.pages.dev` (`plain_text`).
- Preview deployado a partir do branch `fix-d1-preview-cors` (commit `2d61868`):
  alias https://fix-d1-preview-cors.estudo360-cv3.pages.dev · deployment https://3f3d7c33.estudo360-cv3.pages.dev.
- **Produção não alterada por este trabalho:** `deployment_configs.production` tem o mesmo SHA-256 antes e depois
  (`ab61da3d5b4f03e93d4956b7f1a6b113a3b47a04e947b06ad094489d557812bc`), as chaves de `env_vars` de produção são as mesmas
  (sem `ALLOWED_ORIGINS`) e `https://estudo360.pt/api/backend` continua **404**; `version.json` de produção continua `51b80dc`.

## Base do branch

`/api/backend`, `/api/db/snapshot` e `/api/db/ops` **não existem em `main`** (`51b80dc`); vivem em `migracao-d1` (`bb05607`), que foi o código do preview anterior.
Por isso `fix-d1-preview-cors` foi criado a partir de `migracao-d1` (`bb05607`), com cherry-pick do commit de evidências de `infra-d1-preview` (`a52f0d2` → `cc4b6fb`) e o fix em `2d61868`.
O merge direto de `migracao-d1` em `main` (`51b80dc`) tem 5 conflitos previstos (`functions/api/erros.ts`, `package.json`, `src/lib/deck/store.ts`, `src/lib/gabinete.ts`, `src/lib/gabinetes.ts`) e fica para a integração/cutover.

## Código corrigido (commit `2d61868`)

- `functions/_equipaAccess.ts`:
  - `origensDoAmbiente(env)` lê `env.ALLOWED_ORIGINS` (lista separada por vírgulas; aceita também array).
  - `origemCorresponde` aceita origem exata ou o padrão `https://*.<domínio>`: só `https`, sem porta/credenciais, apenas subdomínios desse domínio.
  - `origemNaAllowlist(origin, env)` cruza a allowlist fixa (`ALLOWED_ORIGINS`) com a do ambiente.
  - `corsHeaders(origin, env)`, `origemPermitida(origin, referer, env)` e `jsonResponse(..., env)` passam a aceitar `env`; sem `env` o comportamento é o anterior.
- `functions/api/backend.ts`: `cabecalhos`, `resposta`, `onRequestOptions` e `onRequestGet` passam `env`; o `Origin` de preview é aceite e ecoado no `Access-Control-Allow-Origin`.
- `functions/_dbApi.ts`: `cabecalhos`, `respostaJson`, `respostaMetodoNaoPermitido` e `tratarOptions` recebem `env`; `tratarSnapshot`/`tratarOps` usam `env` no gate de origem e em todas as respostas (incluindo 401/403/405/OPTIONS).
- `functions/api/db/snapshot.ts` e `functions/api/db/ops.ts`: passam `ctx.env`/`env` a `tratarOptions` e `respostaMetodoNaoPermitido`.
- Segurança: o curinga só é ativado pelo valor de ambiente; em produção (sem `ALLOWED_ORIGINS`) a allowlist continua a ser apenas a fixa. `https://evil.pages.dev`, `https://estudo360-cv3.pages.dev.evil.com` e `http://x.estudo360-cv3.pages.dev` são recusados.

## Testes locais (branch `fix-d1-preview-cors`, commit `2d61868`)

- `npm run lint` (`tsc --noEmit`) → OK.
- Suite TS: 121 ficheiros `*.test.ts` executados, 0 falhas (inclui `functions/_cors.test.ts`, 16 testes novos de CORS/origem).
- `node --test scripts/lib/migracao-d1.test.mjs` → 47/47 OK.
- `npm run build` → OK (`dist/version.json` com `buildId: 2d61868`).
- Nota: no Windows o script `npm test` usa `for` de bash; a suite foi corrida com Git Bash.

## Config de Preview (API Cloudflare, só `preview`)

```json
PATCH /accounts/a2cff0602323a3b179fd8581371c603d/pages/projects/estudo360
{
  "deployment_configs": {
    "preview": {
      "env_vars": {
        "ALLOWED_ORIGINS": { "value": "https://*.estudo360-cv3.pages.dev,https://estudo360-cv3.pages.dev" }
      }
    }
  }
}
```

- Antes: `preview.env_vars = {}`, `preview.d1_databases.DATA_DB.id = 555b5d17-8caa-49c1-b348-715e4e935e06`.
- Depois: `preview.env_vars.ALLOWED_ORIGINS = { type: "plain_text", value: "https://*.estudo360-cv3.pages.dev,https://estudo360-cv3.pages.dev" }`, `DATA_DB` intacto.
- Produção: mesma árvore (SHA-256 `ab61da3d...` antes/depois), mesmas chaves de `env_vars`, deployment canónico `e96ceb33`.

## Deploy de preview

```powershell
npm run build
npx --no-install wrangler pages deploy dist --project-name=estudo360 `
  --branch=fix-d1-preview-cors --commit-hash=2d6186890c2ddd0ca0ca5f36f4bf8bdfcc115ca3 `
  --commit-message="Preview CORS fix 2d61868"
```

- Deployment: `3f3d7c33` → https://3f3d7c33.estudo360-cv3.pages.dev
- Alias: https://fix-d1-preview-cors.estudo360-cv3.pages.dev
- `GET /version.json` do preview → `buildId: 2d61868`.

## Evidências HTTP (28-12-2026, após o deploy)

Ficheiro completo: `docs/evidencias/d1-preview-cors-http-20261228.json`.

| Pedido | Status | `Access-Control-Allow-Origin` | Corpo |
|---|---:|---|---|
| `GET /api/backend` (sem Origin) | 200 | `https://estudo360.pt` | `{"backend":"firestore"}` |
| `GET /api/backend` `Origin: https://fix-d1-preview-cors.estudo360-cv3.pages.dev` | 200 | origem do preview | `{"backend":"firestore"}` |
| `GET /api/backend` `Origin: https://3f3d7c33.estudo360-cv3.pages.dev` | 200 | origem do preview | `{"backend":"firestore"}` |
| `OPTIONS /api/backend` `Origin` do alias | 204 | origem do preview | — |
| `GET /api/backend` `Origin: https://evil.pages.dev` | 403 | `https://estudo360.pt` | `{"erro":"origem_nao_autorizada"}` |
| `GET /api/backend` `Origin: https://estudo360-cv3.pages.dev.evil.com` | 403 | `https://estudo360.pt` | `{"erro":"origem_nao_autorizada"}` |
| `GET /api/db/snapshot?gabinete=teste` (sem Origin, sem token) | 401 | `https://estudo360.pt` | `{"erro":"nao_autenticado"}` |
| `GET /api/db/snapshot?gabinete=teste` `Origin` alias, sem token | 401 | origem do preview | `{"erro":"nao_autenticado"}` |
| `GET /api/db/snapshot?gabinete=teste` `Origin` hash, sem token | 401 | origem do preview | `{"erro":"nao_autenticado"}` |
| `GET /api/db/snapshot?gabinete=teste` `Origin` alias + `Bearer invalido` | 401 | origem do preview | `{"erro":"nao_autenticado"}` |
| `GET /api/db/snapshot?gabinete=teste` `Origin: https://evil.pages.dev` | 403 | `https://estudo360.pt` | `{"erro":"origem_nao_autorizada"}` |
| `OPTIONS /api/db/snapshot?gabinete=teste` `Origin` alias | 204 | origem do preview | — |
| `DELETE /api/db/snapshot?gabinete=teste` `Origin` alias | 405 | origem do preview | `{"erro":"metodo_nao_permitido"}` (`Allow: GET, OPTIONS`) |
| `POST /api/db/ops` `Origin` alias, sem token | 401 | origem do preview | `{"erro":"nao_autenticado"}` |
| `POST /api/db/ops` `Origin: https://evil.pages.dev` | 403 | `https://estudo360.pt` | `{"erro":"origem_nao_autorizada"}` |
| `GET https://estudo360.pt/api/backend` | 404 | — | produção sem rotas D1 (inalterada) |
| `GET https://estudo360.pt/version.json` | 200 | — | `buildId: 51b80dc` |

## Token Firebase real — bloqueio mantido

Não existe conta de teste com credenciais acessíveis neste ambiente (a conta `demo.video@estudo360.pt` existe, mas a password não está guardada; não se fez login nem se criou conta).
O `snapshot` foi validado até ao gate de autenticação: com `Origin` de preview e sem token/token inválido devolve **401** com CORS correto (já não 403 de origem). Falta provar o **200** com token real:

1. Obter `idToken` de uma conta de teste (não usar conta de terceiros) via `accounts:signInWithPassword` com a `VITE_FIREBASE_API_KEY` do projeto.
2. `curl.exe -sS -i "https://fix-d1-preview-cors.estudo360-cv3.pages.dev/api/db/snapshot?gabinete=<gid>" -H "Authorization: Bearer $idToken" -H "Origin: https://fix-d1-preview-cors.estudo360-cv3.pages.dev"`
3. Esperado: **200** `{seq, docs, hasMore, cursor}` se for membro; **403** `{"erro":"sem_permissao"}` se autenticado mas não membro; **503** `{"erro":"servico_indisponivel"}` significaria binding `DATA_DB` ausente.

## Env vars do preview — outros segredos continuam ausentes

`preview.env_vars` só tem `ALLOWED_ORIGINS`. `FIREBASE_SERVICE_ACCOUNT_JSON`, `AI_ADMIN_SECRET`, `FEEDBACK_TOKEN`, `FEEDBACK_WEBHOOK_URL`, chaves de IA e `TICKETS_LINK_TOKEN` continuam apenas em produção. O `snapshot` usa verificação local de token (JWKS `estudo360-app`) e não precisa desses segredos; endpoints que os usam (`/api/chat`, `/api/ai-tickets`, `/api/proposta-ia`, etc.) continuam sem configuração no preview.

## Passos de cutover (resumo; detalhe em `docs/MIGRACAO-D1.md` §5.4)

1. **Integração:** mergear `fix-d1-preview-cors` em `migracao-d1` (ou levar `2d61868` no merge para `main`), resolvendo os 5 conflitos já conhecidos entre `migracao-d1` e `main`.
2. **Preview final:** repetir o deploy de preview a partir do commit integrado; confirmar `GET /api/backend` e `GET /api/db/snapshot` com `Origin` de preview e token real.
3. **Canário:** inserir flag `backend_config` `d1` só no gabinete de QA (não feito; requer autorização) e repetir UI/E2E.
4. **Cutover:** congelar escritas Firestore, dump fresco + delta + verificação verde, flip de `backend_config`, merge/deploy em `main`, monitorização 24 h e rollback preparado.
5. **ALLOWED_ORIGINS em produção:** só adicionar se for necessário servir previews contra a API de produção; para produção normal não é preciso (allowlist fixa já cobre `estudo360.pt`). Nunca incluir curinga largo (`*.pages.dev`); se um dia for usado em produção, usar só `https://*.estudo360-cv3.pages.dev`.
