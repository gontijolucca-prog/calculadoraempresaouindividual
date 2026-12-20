# Matriz de conformidade SVAT — estado real (20/12/2026)

Base legal: Portaria n.º 293/2017, artigo 3.º, n.º 2, alíneas a) a i).
Regra: **não assinalar SIM na declaração Mod. 334 enquanto o requisito não
estiver implementado, testado e documentado na versão a candidatar.**

| Alínea | Requisito (resumo) | Estado | Evidência / o que falta |
|---|---|---|---|
| a | Gestão de utilizadores; só autenticados processam, conforme perfil | **Parcial** | App tem login/auth. A contabilidade ainda guarda no browser e não tem perfis nem regras de acesso próprias. Falta persistência central e regras por perfil. |
| b | Documentação abrangente sobre o funcionamento | **Parcial** | `docs/svat/LEIA-PRIMEIRO.md` e `DICIONARIO-DADOS.md`; falta manual de utilizador, descrição de controlos e versão do produto. |
| c | Controlo interno: integridade, integralidade e fiabilidade | **Parcial** | Débito = crédito, TransactionID único, plano validado, períodos fechados, agregação do balancete. Falta persistência central, concorrência e auditoria à escrita no servidor. |
| d | Controlos para prevenir, detetar, reverter e corrigir erros; concordância legal/contabilística | **Parcial** | Validação de campos/datas/contas, equilíbrio, reversão. Falta validação contabilística/fiscal mais ampla e testes com contabilistas. |
| e | Prevenir alteração/eliminação de processamentos já efetuados | **Parcial** | Na camada de domínio não há edição/eliminação: só publicação e reversão; períodos fechados bloqueiam novos movimentos. Falta garantir o mesmo no servidor (regras Firestore/API). |
| f | Pistas de auditoria adequadas e reconstrução | **Parcial** | Trilha local com autor, data/hora, ação, TransactionID e período. Falta proteção contra alteração da própria trilha, exportação própria e testes. |
| g | Arquivo, salvaguarda e restauro; integridade, integralidade e legibilidade | **Parcial** | Cópia JSON inclui plano, abertura, movimentos, fechos e auditoria; restauro validado. Falta salvaguarda automática/remota, política de retenção e ensaio de restauro. |
| h | Exportação correta do SAF-T (PT), bloqueando inválidos/incompletos/duplicados | **Implementado e testado (XSD)** | `saft.ts` valida antes de gerar XML 1.04_01; teste `saft.test.ts`; exemplo validado com XSD oficial 1.04_01 via XMLSchema 1.1. Falta integrar a validação XSD no CI e passar no validador oficial da AT. |
| i | Conteúdo do SAF-T corresponde à totalidade dos processamentos | **Parcial** | XML é gerado a partir do livro real: contas GR/GA/GM, saldos, diários, transações e linhas. Falta provar com um ciclo completo de exercício e com os testes da AT. |

## Decisões técnicas que sustentam os requisitos

- **h/i — versão e estrutura:** SAF-T (PT) versão `1.04_01`, namespace
  `urn:OECD:StandardAuditFile-Tax:PT_1.04_01`, `TaxAccountingBasis=C`.
  O ficheiro de contabilidade não leva `SourceDocuments` (faturação) nesta
  fase; leva cabeçalho, plano de contas e movimentos contabilísticos.
- **Classificação de contas:** contas GR (1.º grau) e GA (integradoras) não
  levam `TaxonomyCode`; contas GM (movimento) levam o código da Taxonomia S
  (Anexo II da Portaria 302/2016). O plano semeado tem códigos oficiais.
- **Saldos:** aberturas introduzidas em contas de movimento e somadas nas
  integradoras; débitos e créditos de contas agregadoras são evidenciados
  separadamente. Abertura tem de estar equilibrada.
- **Imutabilidade:** o tipo de domínio não expõe alterar/apagar lançamento;
  reversão cria novo lançamento com `TransactionType=R` e ligação ao original.
- **Fecho:** `periodosFechados` bloqueia novos movimentos/reversões; os
  movimentos já existentes continuam a ser exportados.
- **Validação antes da exportação:** o XML só é gerado se `validarParaSaft`
  devolver zero erros. Inclui campos obrigatórios do cabeçalho, NIF,
  CompanyID, plano, diários, abertura, equilíbrio, TransactionID único,
  contas existentes e tipologia/período.

## Riscos e pontos a fechar antes da candidatura

1. O armazenamento local não serve para produção certificada; é necessário
   base de dados central, controlo de acessos e auditoria server-side.
2. O plano semeado é um subconjunto do SNC base; confirmar cobertura e
   taxonomia com um contabilista certificado e com os testes da AT.
3. O XSD valida estrutura e restrições de campos, mas os testes da AT também
   avaliam conteúdo e processo; preparar casos de teste reais.
4. A entidade produtora e os dados legais têm de ser definidos pelo Lucca;
   não reutilizar dados de terceiros.
5. Sem atribuição oficial, não usar selo, logótipo ou expressão “certificado
   pela AT” em comunicação.
