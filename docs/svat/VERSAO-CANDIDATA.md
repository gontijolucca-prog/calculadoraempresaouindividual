# Versão candidata ao SVAT — 1.0.0

Data de fecho da versão: **23/12/2026**.
Tag git: **`v1.0.0-svat`** (commit final na branch `main`; build publicado em
`https://estudo360.pt/version.json`).

## Identificação

- **Programa:** Estudo 360 — módulo de Contabilidade (inclui exportação SAF-T (PT)).
- **Versão do programa (ProductVersion / campo 06 do Mod. 334):** `1.0.0`.
- **ProductID (SAF-T):** `Estudo 360/<Nome da entidade produtora>` — a parte
  depois da barra é o nome da entidade produtora, a confirmar em `DADOS-PRODUTOR.md`.
- **NIF do produtor (ProductCompanyTaxID):** a preencher em `DADOS-PRODUTOR.md`.
- **Âmbito:** processamento contabilístico (lançamentos, reversão, fechos,
  balancete, auditoria, cópias/restauro) e exportação SAF-T (PT) 1.04_01.
  Os simuladores fiscais e restantes módulos da aplicação não fazem parte do
  âmbito declarado para o SVAT.
- **Selo:** **não atribuído**; não usar o nome, logótipo ou marca da AT até
  atribuição oficial.

## Requisitos a) a i) — Portaria n.º 293/2017, artigo 3.º, n.º 2

Todos **implementados, testados e documentados** nesta versão — ver o estado
detalhado e as evidências em `MATRIZ-CONFORMIDADE.md` e
`EVIDENCIAS-2026-12-23.md`:

- a) Gestão de utilizadores e perfis — SIM (testado em produção com 5 contas reais).
- b) Documentação abrangente — SIM (`docs/svat/`, manual incluído).
- c) Controlo interno, integridade e fiabilidade — SIM (concorrência real testada).
- d) Prevenir, detetar, reverter e corrigir erros — SIM (ciclo completo testado).
- e) Proibir alteração/eliminação de processamentos — SIM.
- f) Pistas de auditoria e reconstrução — SIM.
- g) Arquivo, salvaguarda e restauro — SIM (ensaio formal de restauro passou).
- h) Exportação SAF-T correta — SIM (XSD oficial no CI + validador oficial AT: 0 erros).
- i) Conteúdo do SAF-T = totalidade dos processamentos — SIM (ciclo 2026/2027 validado).

## Documentos que constituem o dossier

- `LEIA-PRIMEIRO.md` — enquadramento legal e estado.
- `MATRIZ-CONFORMIDADE.md` — requisito a requisito, evidências e decisões.
- `MANUAL-UTILIZADOR.md` — funcionamento do módulo.
- `DICIONARIO-DADOS.md` — modelo de dados, API e mapeamento SAF-T.
- `COMO-CANDIDATAR.md` — procedimento de submissão (Mod. 334/334.1).
- `EVIDENCIAS-2026-12-23.md` — ensaios, runs e comandos de verificação.
- `DADOS-PRODUTOR.md` — dados legais do produtor (submetidos em 23/12/2026, pedido 1-8000621689).
- `saftpt1.04_01.xsd` — XSD oficial da AT usado na validação.

## Evidências principais (23/12/2026)

- Aceitação em produção (perfis + concorrência): run **51304433800** (24/24).
- Deploy com validação XSD oficial no CI: run **51303641513** (verde).
- Backup diário encriptado: run **51306086387** (13 918 docs, 13 de contabilidade).
- Ensaio formal de restauro: run **51307117254** (13 918/13 918 docs, PASSOU).
- Validador oficial SAF-T (PT) 1.04_01 da AT: `NO_ERRORS` em 2026 e 2027.
