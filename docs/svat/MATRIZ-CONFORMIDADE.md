# Matriz de conformidade SVAT — estado real (20/12/2026)

Base legal: Portaria n.º 293/2017, artigo 3.º, n.º 2, alíneas a) a i).
Regra: **não assinalar SIM na declaração Mod. 334 enquanto o requisito não
estiver implementado, testado e documentado na versão a candidatar.**

| Alínea | Requisito (resumo) | Estado | Evidência / o que falta |
|---|---|---|---|
| a | Gestão de utilizadores; só autenticados processam, conforme perfil | **Implementado** | API `/api/contabilidade` exige ID token Firebase válido e verifica o cargo no gabinete (`functions/_contabilidade.ts`): admin/contabilista ou permissões personalizadas `ver-contabilidade`/`editar-contabilidade`; restauro reservado a admin/`gerir-gabinete`. Regras Firestore só deixam ler com permissão e negam escritas de cliente. Testes: `permissions.test.ts`, `functions/_contabilidade.test.ts` (perfis, membro legado, cargo apagado). Em produção, testado o perfil admin; falta teste de aceitação com uma conta real de cada perfil. |
| b | Documentação abrangente sobre o funcionamento | **Parcial** | `LEIA-PRIMEIRO.md`, `DICIONARIO-DADOS.md`, `COMO-CANDIDATAR.md`, `MANUAL-UTILIZADOR.md` e esta matriz. Falta fechar a versão a candidatar, revisão final e anexos legais do produtor. |
| c | Controlo interno: integridade, integralidade e fiabilidade | **Implementado** | O livro vive no Firestore e só a API autenticada escreve; o servidor reconstrói o estado, corre o mesmo motor contabilístico e grava config + movimento + auditoria + fecho na mesma operação. Validações de plano, equilíbrio, TransactionID único, contas GM, períodos e fechos. Concorrência otimista: a escrita da config leva a pré-condição `updateTime` lida no início; se outra operação mudou o livro entretanto, o commit falha, a API recarrega e repete (máx. 3 tentativas). Testes unitários e ciclo ao vivo em 20/12/2026. Falta teste de concorrência com duas sessões reais/carga. |
| d | Controlos para prevenir, detetar, reverter e corrigir erros; concordância legal/contabilística | **Parcial** | Validação de campos/datas/contas, equilíbrio débito/crédito, plano SNC, período fechado, reversão ligada ao original com id determinístico, fecho irreversível. Testado ao vivo: período fechado recusa novo movimento. Falta validação contabilística/fiscal mais ampla (IVA, saldos, apuramentos) e aceitação por contabilista certificado. |
| e | Prevenir alteração/eliminação de processamentos já efetuados | **Implementado** | A API não tem ação de editar nem apagar movimentos; só publicar e reverter. Movimentos e eventos ficam em documentos próprios no Firestore; regras negam `write` de clientes. Reversão usa `id = rev_<id original>` e o motor recusa segunda reversão. O restauro é uma ação administrativa explícita, validada e auditada (`restaurar_backup`), que preserva o histórico de auditoria. Testado ao vivo: reversão mantém o original; restauro repôs a cópia e removeu o movimento extra; `PATCH` direto ao Firestore com token de admin devolveu `403 PERMISSION_DENIED` (leitura `200`). |
| f | Pistas de auditoria adequadas e reconstrução | **Implementado** | Cada operação confirmada gera evento no servidor com utilizador autenticado, data/hora do servidor, ação e detalhe (`publicar_lancamento`, `reverter_lancamento`, `fechar_periodo`, `criar_conta`, `definir_abertura`, `alterar_configuracao`, `exportar_saft`, `restaurar_backup`). A trilha é só de acréscimo pela API; o restauro preserva os eventos anteriores e acrescenta o seu. A cópia JSON inclui a trilha completa; o restauro ao vivo devolveu o estado e manteve o histórico. |
| g | Arquivo, salvaguarda e restauro; integridade, integralidade e legibilidade | **Implementado** | Persistência central no Firestore; cópia diária encriptada do Firestore (`.github/workflows/backup.yml`, AES-256-GCM, artefacto 30 dias, permissões de leitura da chave só no servidor) e cópia JSON externa descarregável. O restauro JSON valida formato, exercício, taxonomia, plano, diários, abertura, fechos, auditoria e cada movimento antes de escrever; no servidor é atómico até 400 escritas. Testado ao vivo: exportar JSON, publicar movimento extra, restaurar e confirmar que o extra desapareceu. Workflow de backup executado com sucesso em 20/12/2026. Falta ensaiar formalmente o restauro do artefacto diário encriptado e definir política de retenção/arquivo a longo prazo. |
| h | Exportação correta do SAF-T (PT), bloqueando inválidos/incompletos/duplicados | **Implementado e testado (XSD)** | `saft.ts` valida antes de gerar XML 1.04_01; a API volta a validar antes de registar a exportação e o botão só descarrega depois disso. Testes `saft.test.ts` e validação do XML exportado ao vivo contra o XSD oficial `saftpt1.04_01.xsd` com XMLSchema 1.1 (0 erros). Falta integrar a validação XSD no CI e passar no validador oficial da AT. |
| i | Conteúdo do SAF-T corresponde à totalidade dos processamentos | **Parcial** | O XML é gerado a partir do livro real (contas GR/GA/GM, saldos de abertura, diários, transações e linhas) e o exemplo ao vivo exportou os 2 movimentos existentes, incluindo a reversão. Falta bateria de ciclo contabilístico completo (IVA, salários, depreciações, vários exercícios) e testes de conformidade da AT. |

## Decisões técnicas que sustentam os requisitos

- **Modelo central (a, c, e, f):** `gabinete/{gabineteId}/contabilidade/{empresaId}`
  (configuração) e subcoleções `lancamentos`, `auditoria` e `fechos`. O browser
  lê por `onSnapshot`; todas as escritas passam por `POST /api/contabilidade`
  com ID token. As regras do Firestore permitem leitura a quem tem permissão e
  definem `allow write: if false` em toda a árvore de contabilidade.
- **Operações atómicas e concorrência:** cada ação grava a configuração
  atualizada, os novos movimentos, os novos eventos de auditoria e os novos
  fechos no mesmo commit do Firestore (até 400 escritas). A escrita da config
  leva uma pré-condição `updateTime`: se outra sessão mudou o livro entretanto,
  o commit falha, a API recarrega o estado e repete a operação (até 3 vezes).
  O restauro admite mais do que um lote apenas se a cópia for muito grande.
- **Validação no servidor:** os payloads são limpos e validados antes de
  chegar ao motor; campos injetados como `id`, `sourceId` ou `criadoPor` são
  ignorados. O utilizador e o relógio vêm do token/servidor.
- **h/i — versão e estrutura:** SAF-T (PT) `1.04_01`, namespace
  `urn:OECD:StandardAuditFile-Tax:PT_1.04_01`, `TaxAccountingBasis=C`, sem
  `SourceDocuments` (é contabilidade, não faturação).
- **Classificação de contas:** GR (1.º grau) e GA (integradoras) não levam
  `TaxonomyCode`; GM (movimento) levam o código da Taxonomia S (Anexo II da
  Portaria 302/2016). O plano semeado tem códigos oficiais; utilizador pode
  acrescentar contas GM com código de taxonomia.
- **Saldos:** aberturas em contas de movimento, agregadas nas integradoras;
  abertura equilibrada. Aberturas e fechos convertidos em euros com 2 casas.
- **Imutabilidade:** o tipo de domínio não expõe alterar/apagar lançamento;
  reversão é um novo movimento. A API não oferece edição/eliminação.

## Verificações ao vivo (20/12/2026, build `db8ba71`)

- API sem token responde `401 Unauthorized`.
- Com a conta admin de produção: configurar exercício, guardar abertura
  (1000 € débito em 111 / 1000 € crédito em 511), publicar movimento
  equilibrado (100 €), reverter (novo movimento com débitos/créditos trocados,
  original marcado como revertido), fechar novembro/2026 e confirmar que um
  movimento nesse período é recusado.
- Recarregar a página mantém os dados e a trilha de auditoria (5 eventos
  gerados pelo servidor).
- Exportar SAF-T: XML 1.04_01 com 2 transações validado contra o XSD oficial.
- Exportar cópia JSON (2 movimentos), publicar movimento extra, restaurar a
  cópia: o resumo voltou a 2 movimentos, o extra desapareceu e a auditoria
  passou a 8 eventos (histórico preservado + `restaurar_backup`).
- Cópia diária encriptada do Firestore corre por workflow próprio, executado
  com sucesso em 20/12/2026; o ensaio formal de restauro do artefacto diário
  continua pendente.
- Regras de escrita: `PATCH` direto ao Firestore com o token de admin na
  contabilidade devolveu `403 PERMISSION_DENIED`; leitura direta `200`.

## Riscos e pontos a fechar antes da candidatura

1. Concluir o teste de aceitação com contas reais de estagiária, contabilista
   e cargo personalizado (leitura vs edição vs restauro) em produção.
2. Testar concorrência com duas sessões reais na mesma empresa (o bloqueio
   otimista por `updateTime` + repetição já está implementado).
3. Completar a bateria de ciclo contabilístico completo e passar no validador
   oficial da AT; integrar XSD no CI.
4. Ensaiar o restauro do artefacto diário encriptado e documentar retenção.
5. Fechar a documentação da versão a candidatar e os dados legais da entidade
   produtora (Lucca), sem reutilizar dados da Sandrine/RecoFatima.
