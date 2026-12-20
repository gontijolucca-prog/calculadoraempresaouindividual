# Manual de utilizador — Contabilidade (Estudo 360)

Versão do módulo: 20/12/2026. Este manual descreve o funcionamento do módulo
de contabilidade do Estudo 360 e destina-se a utilizadores e a apoiar a
documentação do SVAT. O software **não tem selo SVAT atribuído** nem certificação
da AT; a candidatura só deve ser submetida quando a matriz de conformidade
estiver fechada.

## 1. Acesso e perfis

- É preciso iniciar sessão no Estudo 360 e ter uma empresa (cliente) ativa.
- Abre-se **Contabilidade** na barra lateral ou em **Ferramentas**.
- Perfis:
  - **Administrador do gabinete / contabilista:** vê, regista lançamentos,
    configura o exercício, fecha períodos, exporta SAF-T e descarrega cópias.
  - **Administrador (ou cargo com `gerir-gabinete`):** além disso, pode
    restaurar uma cópia de segurança. O restauro substitui o livro da empresa.
  - **Estagiária:** não tem acesso à contabilidade.
  - **Cargo personalizado:** só tem acesso se lhe forem atribuídas
    `ver-contabilidade` (leitura) ou `editar-contabilidade` (leitura e
    escrita). Sem cargo atribuído ou com cargo apagado, o acesso é negado.
- O acesso é validado no servidor em cada operação e nas regras do Firestore.
  O estado no cabeçalho indica se os dados vêm do servidor em tempo real ou de
  uma cópia local sem rede.

## 2. Dados do exercício e cabeçalho SAF-T

Separador **Exercício e aberturas**:

- **Ano fiscal**, **NIF da empresa**, **início** e **fim** do exercício.
- **Denominação social**, **CompanyID** (NIF ou identificação do registo
  comercial), **morada detalhada**, **localidade**, **código postal** e
  **distrito/região** (opcional).
- **Referencial de taxonomia** (`S`, `M`, `N` ou `O`).
- **Produtor do software:** NIF da entidade produtora, n.º de certificado,
  `ProductID` (formato `Aplicação/Produtor`) e versão.
- Carregar em **Guardar e registar na auditoria**. Os campos com asterisco são
  obrigatórios para exportar o SAF-T; a gravação intermédia é permitida para
  completar os dados mais tarde.
- Alterar o exercício ou a taxonomia não pode invalidar o plano nem deixar
  movimentos publicados fora do novo exercício: nesse caso o servidor recusa.

### Saldos de abertura

Em **Saldos de abertura (opcional)** indicam-se apenas saldos de contas de
movimento (GM), em euros. O total a débito tem de igualar o total a crédito.
Os saldos são agregados automaticamente nas contas integradoras.

## 3. Plano de contas

- Separador **Plano de contas**: contas de 1.º grau (GR), integradoras (GA) e
  contas de movimento (GM). Só contas GM recebem lançamentos.
- Cada conta GM tem código de taxonomia SNC (Anexo II da Portaria 302/2016).
- Em **Acrescentar conta de movimento**, o código começa pelo código da
  agrupadora; a descrição é limitada a 100 caracteres e a taxonomia a 1–999
  (`1` com referencial `O`).

## 4. Lançamentos

Separador **Lançamentos**, formulário **Novo lançamento**:

- **Diário** (G, B, C, V ou S), **tipo** (Normal, Regularização, Apuramento de
  resultados ou Ajustamento), **data do documento**, **data de lançamento**,
  **n.º do documento** (1–20 caracteres sem espaços) e **descrição** (1–200).
- Linhas: conta GM, débito ou crédito e descrição da linha. É obrigatório pelo
  menos uma linha a débito e uma a crédito, com totais iguais e maiores que zero.
- O `TransactionID` é `data do documento + diário + n.º do documento` e tem de
  ser único.
- Se o período estiver fechado ou o movimento estiver desequilibrado, a
  publicação é recusada e a mensagem aparece no formulário.
- Depois de publicado, o movimento **não pode ser editado nem apagado**.

### Reverter um movimento

Em **Movimentos publicados**, abre o movimento e carrega em **Reverter
movimento**. É criado um novo movimento com os débitos e créditos trocados,
identificado como reversão e ligado ao original (`reversaoDe`). O original fica
intacto e marcado como revertido. Um movimento só pode ser revertido uma vez e
a reversão também exige período aberto.

## 5. Fecho de períodos

Em **Exercício e aberturas**, os botões dos meses fecham o período após
confirmação. Um período fechado:

- recusa novos movimentos e reversões;
- mantém os movimentos já existentes no balancete e no SAF-T;
- não pode ser reaberto pela aplicação (o fecho é um documento próprio,
  criado uma única vez e sem operação de reabertura).

## 6. Balancete e auditoria

- **Balancete:** mostra abertura, movimentos e fecho por conta. As contas
  integradoras somam as subcontas; a opção **Mostrar todas as contas** inclui
  as contas sem valores. Os totais de abertura, movimento e fecho têm de ser
  equilibrados.
- **Auditoria:** lista cronológica de eventos gerados pelo servidor
  (configuração, abertura, criação de conta, publicação, reversão, fecho,
  exportação SAF-T e restauro), com utilizador, data/hora, ação e detalhe. O
  utilizador não pode editar nem apagar eventos pela aplicação. O restauro
  preserva os eventos anteriores.

## 7. Exportar SAF-T (PT)

Separador **SAF-T e arquivo**:

- A aplicação valida contas, taxonomia, abertura, diários, movimentos
  equilibrados, TransactionID únicos, períodos e cabeçalho.
- Se houver erros, o botão **Descarregar SAF-T (XML)** fica desativado e a
  lista de pontos a corrigir é mostrada.
- Sem erros, o servidor volta a validar, regista a exportação na auditoria e o
  browser descarrega `SAFT-PT_<NIF>_<ano>.xml` na versão **1.04_01**
  (`urn:OECD:StandardAuditFile-Tax:PT_1.04_01`, `TaxAccountingBasis=C`).
- O ficheiro é um SAF-T de contabilidade (não inclui faturação/`SourceDocuments`).

## 8. Cópias de segurança e restauro

- **Descarregar cópia de segurança (JSON):** exporta configuração, plano,
  diários, abertura, movimentos, fechos e auditoria.
- **Restaurar cópia de segurança:** disponível para admin/`gerir-gabinete`.
  O ficheiro é validado no browser e novamente no servidor; se for válido, o
  livro central da empresa é substituído pela cópia, o histórico de auditoria
  existente é preservado e é acrescentado o evento `restaurar_backup`. A
  operação pede confirmação e não pode ser desfeita sem outra cópia.
- O Firestore é ainda copiado diariamente de forma encriptada pelo workflow
  `Firestore backup`; o restauro desse artefacto é feito por procedimento
  administrativo (`scripts/restore-firestore.mjs`).

## 9. Erros e resolução de problemas

| Situação | O que fazer |
|---|---|
| "O teu perfil não tem permissão..." | Pedir a um administrador que atribua `ver-contabilidade`/`editar-contabilidade` ou mude o cargo. |
| "Sem ligação ao servidor..." | Confirmar a rede e repetir. As escritas não são guardadas em fila local; só avançam depois de o servidor confirmar. |
| "O período X está fechado" | O movimento tem de ser lançado num período aberto; não é possível reabrir pela aplicação. |
| "Já existe um movimento com este TransactionID" | Usar outro n.º de documento ou corrigir o movimento existente por reversão. |
| "Saldos de abertura inválidos" | Verificar contas GM e equilíbrio débito/crédito. |
| "Sessão expirada" | Voltar a iniciar sessão. |
| Erro ao validar SAF-T | Corrigir os pontos indicados no separador SAF-T antes de exportar. |

## 10. Limitações conhecidas

- Bloqueio otimista implementado para a config (`updateTime` + repetição);
  falta teste com duas sessões reais em simultâneo.
- Plano SNC semeado é um subconjunto; confirmar com contabilista certificado.
- Validação XSD feita no desenvolvimento/ensaio; falta validador oficial da AT
  e testes de conformidade da AT.
- O restauro do artefacto diário encriptado ainda não teve ensaio formal.
