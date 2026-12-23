# Evidências de verificação SVAT — 23/12/2026

Repositório: `https://github.com/gontijolucca-prog/calculadoraempresaouindividual`
Ambiente: produção `https://estudo360.pt` (projeto Firebase `estudo360-app`) e GitHub Actions.

## 1. Perfis e regras Firestore (requisito a)

- Workflow: `SVAT — aceitação em produção (perfis e concorrência)` (`svat-aceitacao.yml`)
- Execução: run **51304433800** (23/12/2026) — **24 verificações passaram, 0 falharam**
- Script: `scripts/svat-aceitacao.ts`
- Contas reais temporárias: admin/dono, contabilista, estagiária, cargo personalizado só leitura
  (`ver-contabilidade`) e cargo personalizado de edição (`editar-contabilidade`), gabinete
  temporário `gab_svatmxzys0ae`; removidas no fim (15 documentos de contabilidade + gabinete + 5 contas).

Resultados observados:

- API `POST /api/contabilidade`: admin configura, guarda abertura e publica (200); contabilista publica (200);
  estagiária recebe 403 `sem_permissao_contabilidade`; cargo só leitura recebe 403
  `sem_permissao_edicao_contabilidade`; cargo de edição publica (200); contabilista e cargo de edição
  recebem 403 `sem_permissao_restauro`; admin restaura cópia válida (200); pedido sem sessão recebe 401.
- Firestore (regras publicadas): admin, contabilista, cargo só leitura e cargo de edição leem o livro (200);
  estagiária recebe 403; leitura sem sessão recebe 403; escrita direta ao documento de configuração é
  negada mesmo ao admin (403).
- Livro manteve exatamente 3 movimentos após tentativas recusadas; auditoria registou
  `publicar_lancamento` e `restaurar_backup`.

## 2. Concorrência com duas sessões reais (requisito c)

- Incluído na mesma execução **51304433800**.
- Sessões reais independentes (admin e contabilista) publicaram em simultâneo dois movimentos na mesma
  empresa: respostas **HTTP 200 + HTTP 200**; os dois movimentos ficaram gravados (2/2) e a auditoria
  registou as duas publicações. O bloqueio otimista por `updateTime` + repetição não perdeu atualizações.

## 3. Ciclo contabilístico completo, XSD oficial e validador oficial da AT (requisitos h e i)

- Código/teste: `src/lib/contabilidade/cicloCompleto.ts` e `cicloCompleto.test.ts` (7 testes verdes).
- Ciclo de 2026 (18 movimentos): abertura, venda de serviços com IVA, compra com IVA dedutível,
  recebimentos/pagamentos, salários (SS patronal 23,75%, SS trabalhador 11%, retenção IRS 15%),
  depreciação, lançamento errado + reversão, apuramento de IVA (período 13 tipo A), imposto estimado
  (IRC 15% PME), encerramento de contas (rendimentos/gastos/811/8121/818/561), fecho dos 12 meses e
  recusa comprovada de novo lançamento em período fechado.
- Exercício de 2027: transporte dos saldos de fecho de 2026 para abertura, pagamento do IVA de 2026,
  venda/compra com IVA e apuramento (4 movimentos). Ambos os ficheiros SAF-T passam `validarParaSaft`.
- **XSD oficial da AT** (`docs/svat/saftpt1.04_01.xsd`, SHA-256
  `292c0ab4611e3f5a0cdf2abb4e62d9bd41254dc2e76a1fae4d35a8b132d79350`, igual ao publicado em
  `https://info.portaldasfinancas.gov.pt/apps/saft-pt04/saftpt1.04_01.xsd`):
  - Validação local (XMLSchema 1.1): `saft-ciclo-2026.xml` e `saft-ciclo-2027.xml` — **válidos, 0 erros**.
  - Integrada no CI (`deploy.yml`, passo `Validar SAF-T contra o XSD oficial da AT`), execução do deploy
    **51303641513** verde.
- **Validador oficial SAF-T (PT) 1.04_01 da AT** (`validador_v1_04.exe`, descarregado de
  `https://info.portaldasfinancas.gov.pt/apps/saft-pt04/validador_v1_04.exe`, executado via CLI
  `--saft <xml> --format CSV` em 23/12/2026):
  - `saft-ciclo-2026.xml` → `NO_ERRORS,,,Não foram detetados quaisquer erros de validação`
  - `saft-ciclo-2027.xml` → `NO_ERRORS,,,Não foram detetados quaisquer erros de validação`

## 4. Backup diário e ensaio formal de restauro (requisito g)

- Backup diário encriptado (`backup.yml`): execução **51306086387** (23/12/2026) —
  **13 918 documentos, 1 734 KB comprimidos**; inclui as coleções de `gabinete/*` (6 683 documentos)
  e **13 documentos de contabilidade** (config, lançamentos, auditoria e fechos), além das coleções
  de topo. Correção importante: o dump passou a ler diretamente as subcoleções de `gabinete/{officeId}`
  (o documento pai não existe por regra `write:false`) e deixou de fazer `listCollectionIds` por cada
  documento folha (o backup completo passou a terminar em ~30 s, dentro do limite de 15 min).
- Retenção: cópias diárias em artefacto GitHub durante 30 dias + arquivo mensal cifrado numa release
  (`arquivo-backups`, AES-256-GCM, retenção de longo prazo >= 10 anos); cópia JSON externa disponível
  na aplicação.
- Ensaio formal de restauro (`restauracao-ensaio.yml`, `scripts/ensaio-restauro.mjs`): execução
  **51307117254** (23/12/2026), sobre o backup de 23/12/2026 10:11:20 UTC:
  - decifrou o artefacto (E360B1, scrypt + AES-256-GCM + gzip), validou projeto `estudo360-app`,
    `count` = 13 918, nomes únicos e coleções;
  - restaurou **13 918/13 918 documentos** numa raiz isolada `_ensaio_restauro/...` de um Firestore
    Emulator local (sem tocar nos dados de produção);
  - releu 7 amostras (incluindo documentos de contabilidade) e comparou os campos canonicamente:
    **todas exatamente iguais**;
  - limpou 13 918 documentos temporários e confirmou a raiz de ensaio vazia → **PASSOU**.
- Também foi feito um ensaio prévio diretamente no Firestore de produção (restauro + limpeza de
  7 235 documentos, 23/12/2026) sem tocar nos dados reais; o ensaio passou a usar o emulador local
  para não consumir a quota diária gratuita do Firestore.

## 5. Reprodução

```bash
# Ciclo completo + XSD
node --import tsx src/lib/contabilidade/cicloCompleto.test.ts
python -m pip install xmlschema
SAFT_OUT_DIR=/tmp/saft node --import tsx scripts/gerar-saft-ciclo-completo.ts
python scripts/validar-saft-xsd.py docs/svat/saftpt1.04_01.xsd /tmp/saft/saft-ciclo-2026.xml /tmp/saft/saft-ciclo-2027.xml

# Aceitação em produção (manual, precisa do segredo FIREBASE_SERVICE_ACCOUNT_JSON)
gh workflow run svat-aceitacao.yml --ref main

# Backup diário e ensaio de restauro (manual)
gh workflow run backup.yml --ref main
gh workflow run restauracao-ensaio.yml --ref main
```

## 6. Revisão de código (23/12/2026, pós-ensaios)

Uma revisão independente em contexto fresco encontrou 7 pontos, todos
corrigidos no commit `0e89fd4`:

1. `scripts/backup-firestore.mjs`: passa a incluir `empresas/{officeId}/chunks`
   mesmo quando o documento pai `empresas/{officeId}` já não existe (carteiras
   grandes guardadas só em chunks).
2. `scripts/backup-firestore.mjs`: erros a listar subcoleções de documentos
   conhecidos deixam de ser engolidos — o backup falha em vez de sair
   incompleto.
3. `scripts/ensaio-restauro.mjs`: limpeza sem falhas silenciosas; conta
   apagados/falhas por lote, tenta de novo uma vez, verifica primeira/última
   amostra e contabilidade (404) e devolve exit 1 se sobrar algo.
4. `.github/workflows/backup.yml`: arquivo mensal cifrado criado no primeiro
   run bem-sucedido do mês cujo asset ainda falte (não depende só do run
   agendado do dia 1).
5. `scripts/svat-aceitacao.ts`: password temporária aleatória por execução
   (`crypto.randomBytes`), nunca derivada do gid impresso no log.
6. `scripts/svat-aceitacao.ts`: rollback se a criação da conta falhar a meio;
   limpeza conta falhas reais (documentos/contas) e falha o ensaio se sobrar
   algo.
7. `src/lib/contabilidade/cicloCompleto.ts` e teste: prestações de serviços
   lançadas em `721` (“Prestações de serviços — serviço A”) e não em `711`
   (“Vendas — mercadorias”), no ciclo e no fecho.

Revalidação após as correções: `npm run lint` e 93 testes verdes; XML do ciclo
2026/2027 regenerados e novamente válidos no XSD oficial e no validador oficial
da AT (`NO_ERRORS` nos dois). A repetição dos workflows de backup/aceitação em
produção nesse mesmo dia ficou limitada pela quota diária gratuita do Firestore
(`429 RESOURCE_EXHAUSTED`); voltam a correr no ciclo agendado (backup diário
03:10 UTC; ensaio de restauro mensal dia 1) ou manualmente após o reset da
quota. As evidências acima (runs 51304433800, 51306086387, 51307117254)
referem-se aos ensaios completos já concluídos com sucesso.

## 7. Submissão no e-balcão (23/12/2026)

- Portal das Finanças autenticado no Chrome local; percurso e-balcão >
  Outras Obrigações > SVAT > Submissão (instruções oficiais da AT seguidas).
- Pedido n.º **1-8000621689**, registado em 23/12/2026 às 11:55 (hora do
  Portal), estado **REGISTADA**.
- Assunto: “SVAT — Submissão da Declaração Mod. 334/334.1 — Estudo 360, versão 1.0.0”.
- Anexo: `SVAT_Estudo360_1.0.0.zip` (52 841 bytes) com o Mod. 334/334.1
  preenchido (NIF do produtor e do representante legal 255035284; 1.ª Declaração;
  Estudo 360; versão 1.0.0; ASSOFT em branco; alíneas a) a i) SIM) e os
  documentos técnicos (`LEIA-PRIMEIRO`, `MATRIZ-CONFORMIDADE`,
  `DICIONARIO-DADOS`, `MANUAL-UTILIZADOR`, `VERSAO-CANDIDATA` e estas evidências,
  em `.txt` por serem os tipos aceites pelo e-balcão, todos na raiz do ZIP).
- Comprovativo (captura do pedido, PDF preenchido e ZIP) guardado fora do
  repositório público, na pasta local `Estudo360-SVAT/`.
- A AT tem 30 dias após a receção para notificar o produtor; **ainda não há selo**.

## 8. Hardening pós-submissão (23/12/2026)

- `npm audit` (produção e desenvolvimento): **0 vulnerabilidades** — override
  `@grpc/grpc-js` ^1.14.7, `dompurify` 3.5.2 e `npm audit fix` para as restantes
  (browserslist, vite, postcss, ws, protobufjs, es-toolkit, etc.).
- `public/_headers`: **HSTS**, **CSP** (alinhada com a meta do `index.html`),
  `Permissions-Policy` e `Cross-Origin-Opener-Policy`; smoke local com os
  headers reais confirmou fontes Google e login Firebase sem violações de CSP.
- `functions/api/contabilidade.ts`: rate-limit best-effort por IP (300
  pedidos/minuto, em memória por isolate; o limite global fica na Cloudflare).
- `criarContabilidadeInicial`: `configSaft` por defeito com os dados do produtor
  (NIF `255035284`, `ProductID` “Estudo 360/Lucca Rodrigues Gontijo”, versão
  `1.0.0`); novo teste em `saft.test.ts`.
- Nova landing page pública (rebrand orbital a partir do logótipo, animações e
  sneak peek da aplicação), commit `2cbdf46`.
- Nota: o anexo do pedido 1-8000621689 continha, nos textos de suporte, referências
  ao estado anterior à submissão. O portal não permitiu juntar informação a esse
  pedido (“Não é possível de adicionar dados a este Pedido”), pelo que foi
  registado um complemento documental na mesma área — pedido n.º **1-8000846159**,
  em 23/12/2026 às 12:03, estado **REGISTADA** — expressamente identificado como
  complemento e não como novo pedido de SVAT, com o dossier técnico atualizado
  (`SVAT_Estudo360_1.0.0.zip`, 53 479 bytes). A declaração Mod. 334/334.1 e os
  dados do pedido mantêm-se inalterados. Comprovativo em
  `Estudo360-SVAT/comprovativo-1-8000846159.png`.
