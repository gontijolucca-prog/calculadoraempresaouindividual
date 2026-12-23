# Dicionário de dados — módulo de contabilidade

Versão do módulo: 1.0.0 (23/12/2026 — persistência central + API autenticada).
O browser lê o livro por `onSnapshot`; as escritas passam todas por
`POST /api/contabilidade`.

## Persistência no Firestore

Caminho base: `gabinete/{gabineteId}/contabilidade/{empresaId}`.

| Caminho | Conteúdo | Escrita |
|---|---|---|
| `.../{empresaId}` (documento) | Configuração: `versao`, `empresaId`, `exercicio`, `taxonomia`, `contas`, `diarios`, `saldosAbertura`, `configSaft`, `atualizadoEm` + meta `_uid`, `_atualizadoEm` | Só API (Admin SDK) |
| `.../{empresaId}/lancamentos/{lancamentoId}` | `LancamentoContabil` + `_uid` | Só API; nunca atualizado nem apagado por operações normais |
| `.../{empresaId}/auditoria/{eventoId}` | `EventoAuditoriaContabil` + `_uid` | Só API; só acréscimo (o restauro preserva e reescreve iguais) |
| `.../{empresaId}/fechos/{AAAA-MM}` | `chave`, `fechadoEm`, `fechadoPor`, `_uid` | Só API; criar (fechar) |

- As regras do Firestore permitem `read` a admin, contabilista ou cargo
  personalizado com `ver-contabilidade`/`editar-contabilidade`; `write` é
  sempre recusado para clientes.
- `lancamentos` são documentos separados para não haver limite de tamanho nem
  alteração de dados antigos ao publicar um movimento novo.
- O id de uma reversão é `rev_<id do movimento original>`; o domínio recusa
  uma segunda reversão do mesmo original.

## ContabilidadeEmpresa (estado reconstruído)

| Campo | Tipo | Descrição |
|---|---|---|
| `versao` | inteiro | Versão do formato dos dados (1). |
| `empresaId` | texto | Identificador da empresa no Estudo360. |
| `exercicio` | objeto | Dados do exercício e do cabeçalho SAF-T. |
| `taxonomia` | texto | `S`, `M`, `N` ou `O` (TaxonomyReference). |
| `contas` | lista | Plano de contas (`ContaContabil`). |
| `diarios` | lista | Diários (`DiarioContabil`). |
| `saldosAbertura` | mapa | Código da conta GM → `{debito, credito}` em cêntimos. |
| `lancamentos` | lista | Movimentos publicados (`LancamentoContabil`), ordenados por `criadoEm`. |
| `periodosFechados` | mapa | `AAAA-MM` → `{fechadoEm, fechadoPor}`. |
| `auditoria` | lista | Eventos (`EventoAuditoriaContabil`), ordenados por `em`. |
| `configSaft` | objeto | Produtor/versão do software para o cabeçalho SAF-T. |
| `atualizadoEm` | inteiro | Momento da última alteração confirmada pelo servidor (ms). |

## Exercício

`ano`, `inicio`, `fim` (AAAA-MM-DD), `companyId`, `nif`, `nome`,
`enderecoDetalhe`, `localidade`, `codigoPostal`, `regiao?`.
A API valida datas, ano 2000–2100, limites de texto e taxonomia; alterar o
exercício ou a taxonomia não pode invalidar contas nem movimentos existentes.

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

`id`, `em` (ms, relógio do servidor), `utilizador` (email autenticado),
`acao` (`publicar_lancamento`, `reverter_lancamento`, `fechar_periodo`,
`criar_conta`, `definir_abertura`, `alterar_configuracao`, `exportar_saft`,
`restaurar_backup`), `detalhe`, `transactionId?`, `periodo?`.
O utilizador e o momento são atribuídos no servidor; campos enviados pelo
cliente com esses nomes são ignorados.

## API `POST /api/contabilidade`

Cabeçalho `Authorization: Bearer <ID token Firebase>` e corpo JSON
`{ gabineteId, empresaId, action, payload?, backup? }`.

| Ação | Quem pode | Payload | Efeito atómico |
|---|---|---|---|
| `configurar` | editar contabilidade | `{exercicio, taxonomia, configSaft}` | Config + evento de auditoria; cria a contabilidade se não existir |
| `abertura` | editar contabilidade | `{saldosAbertura}` | Config + evento |
| `adicionar_conta` | editar contabilidade | `{id, descricao, agrupadora, taxonomia}` | Config + evento |
| `publicar` | editar contabilidade | `DadosNovoLancamento` | Config + movimento + evento |
| `reverter` | editar contabilidade | `{lancamentoId}` | Config + movimento de reversão + evento |
| `fechar` | editar contabilidade | `{ano, periodo}` | Config + fecho + evento |
| `registar_exportacao` | editar contabilidade | — | Config + evento; valida SAF-T antes |
| `restaurar` | admin ou `gerir-gabinete` | `backup` (texto ou objeto JSON) | Valida a cópia e substitui o livro; preserva a auditoria e acrescenta `restaurar_backup` |

Respostas: `200 {ok:true, contab}`; erros `{erro, erros?}` com `400/401/403/409/413/422/500/503`.
As operações normais cabem num único commit do Firestore (até 400 escritas);
um restauro maior é dividido em lotes sequenciais.

## Permissões

- `admin` e `contabilista`: `ver-contabilidade`, `editar-contabilidade`; só
  admin (ou cargo com `gerir-gabinete`) restaura.
- `estagiaria`: sem acesso à contabilidade.
- Cargo personalizado: só as permissões atribuídas; `editar-contabilidade`
  implica leitura. Cargo inexistente/apagado não dá acesso.
- Membro legado sem `role` conta como `contabilista`, tal como no cliente.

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
exportadoEm, contabilidade: ContabilidadeEmpresa}`. O restauro valida formato,
exercício, taxonomia, configuração SAF-T, plano de contas, diários, saldos de
abertura, fechos, eventos de auditoria e cada movimento (equilíbrio,
TransactionID único, contas GM, período) antes de escrever. No servidor a cópia
substitui o livro central da empresa atual, preserva o histórico de auditoria
existente e acrescenta `restaurar_backup`. A cópia diária encriptada do
Firestore (`backup.yml`) abrange estas coleções e subcoleções.

## Limitações conhecidas

- O bloqueio otimista por `updateTime` da config (a API recarrega e repete até
  3 vezes em conflito) foi testado em produção com duas sessões reais em
  simultâneo (run 51304433800, 23/12/2026).
- O plano semeado é um subconjunto do SNC base (inclui contas de pessoal
  23/231/2311/2312 e de apuramento 81/811/812/8121/818); pode ser estendido
  com contas GM e taxonomia oficial. Confirmar cobertura com contabilista
  certificado.
- A exportação SAF-T é validada contra o XSD oficial no CI e no validador
  oficial da AT (1.04_01) nos ficheiros do ciclo completo 2026/2027 — 0 erros
  em 23/12/2026. Os testes de conteúdo da AT decorrem após submissão.
- O ensaio formal de restauro do artefacto diário encriptado passou em
  23/12/2026 (run 51307117254: 13 918/13 918 documentos em emulador local).
