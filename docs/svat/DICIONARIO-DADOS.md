# Dicionário de dados — módulo de contabilidade

Versão do módulo: 1.º marco técnico (20/12/2026). Chave local por empresa:
`estudo360:v1:contab:<empresaId>` (envelope `{v:1, data: ContabilidadeEmpresa}`).

## ContabilidadeEmpresa

| Campo | Tipo | Descrição |
|---|---|---|
| `versao` | inteiro | Versão do formato dos dados (1). |
| `empresaId` | texto | Identificador da empresa no Estudo360. |
| `exercicio` | objeto | Dados do exercício e do cabeçalho SAF-T. |
| `taxonomia` | texto | `S`, `M`, `N` ou `O` (TaxonomyReference). |
| `contas` | lista | Plano de contas (`ContaContabil`). |
| `diarios` | lista | Diários (`DiarioContabil`). |
| `saldosAbertura` | mapa | Código da conta GM → `{debito, credito}` em cêntimos. |
| `lancamentos` | lista | Movimentos publicados (`LancamentoContabil`). |
| `periodosFechados` | mapa | `AAAA-MM` → `{fechadoEm, fechadoPor}`. |
| `auditoria` | lista | Eventos (`EventoAuditoriaContabil`). |
| `configSaft` | objeto | Produtor/versão do software para o cabeçalho SAF-T. |
| `atualizadoEm` | inteiro | Momento da última alteração (ms). |

## Exercício

`ano`, `inicio`, `fim` (AAAA-MM-DD), `companyId`, `nif`, `nome`,
`enderecoDetalhe`, `localidade`, `codigoPostal`, `regiao?`.

## ContaContabil

`id` (código, 2–30 algarismos), `descricao` (1–100),
`categoria` (`GR` 1.º grau, `GA` integradora, `GM` movimento),
`agrupadora?` (obrigatória em GA/GM, código prefixo), `taxonomia?`
(obrigatória em GM: 1–999; `1` quando o referencial é `O`; proibida em
GR/GA).

## LançamentoContabil

`id` interno, `transactionId` (`dataDocumento diarioId docArquivo`),
`diarioId`, `periodo` (1–12; 13–16 só em tipo A/J), `dataDocumento`,
`dataMovimento`, `descricao` (1–200), `docArquivo` (1–20 sem espaços),
`tipo` (`N`, `R`, `A`, `J`), `sourceId` (1–30), `sistemaEm`
(AAAA-MM-DDThh:mm:ss), `linhas`, `reversaoDe?`, `criadoEm`, `criadoPor`.

### Linha

`id` (RecordID único no documento), `contaId` (tem de ser GM), `debito` e
`credito` (cêntimos inteiros ≥ 0; só um lado > 0), `descricao` (1–200).

## Evento de auditoria

`id`, `em` (ms), `utilizador`, `acao` (`publicar_lancamento`,
`reverter_lancamento`, `fechar_periodo`, `criar_conta`, `definir_abertura`,
`alterar_configuracao`, `exportar_saft`, `restaurar_backup`), `detalhe`,
`transactionId?`, `periodo?`.

## Mapeamento para SAF-T (PT) 1.04_01

- `Header`: exercício, NIF, CompanyID, morada, `TaxAccountingBasis=C`,
  `TaxEntity=Sede`, produtor do software e versão.
- `MasterFiles/GeneralLedgerAccounts`: todas as contas, com abertura/fecho
  (agregados nas integradoras), `GroupingCategory`, `GroupingCode` (exceto
  GR) e `TaxonomyCode` (só GM).
- `GeneralLedgerEntries`: `NumberOfEntries`, `TotalDebit`, `TotalCredit`,
  `Journal` (por diário), `Transaction` (todos os campos obrigatórios) e
  `Lines` (`DebitLine`/`CreditLine` com RecordID, conta, data/hora, descrição
  e montante).
- Abertura e fechos em cêntimos convertidos para euros com 2 casas.

## Cópia de segurança JSON

Ficheiro: `{formato:"estudo360-contabilidade-backup", versao:1,
exportadoEm, contabilidade: ContabilidadeEmpresa}`. O restauro valida o
formato, o plano de contas, os diários e os saldos de abertura antes de
substituir os dados da empresa atual; acrescenta um evento
`restaurar_backup`.

## Limitações conhecidas deste marco

- Armazenamento apenas local no browser; sem sincronização central nem
  regras de acesso por perfil.
- O plano de contas semeado é um subconjunto do SNC base.
- A exportação SAF-T é validada contra o XSD oficial, mas ainda não passou
  pelo validador oficial da AT nem pelos testes de conformidade da AT.
