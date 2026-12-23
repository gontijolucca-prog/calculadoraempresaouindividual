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
