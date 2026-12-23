# Matriz de conformidade SVAT — estado real (23/12/2026)

Base legal: Portaria n.º 293/2017, artigo 3.º, n.º 2, alíneas a) a i).
Regra: **não assinalar SIM na declaração Mod. 334 enquanto o requisito não
estiver implementado, testado e documentado na versão a candidatar.**

Versão candidata: **1.0.0** (tag git `v1.0.0-svat`; ver `VERSAO-CANDIDATA.md`).
Evidências detalhadas: `EVIDENCIAS-2026-12-23.md`.

| Alínea | Requisito (resumo) | Estado | Evidência / verificação |
|---|---|---|---|
| a | Gestão de utilizadores; só autenticados processam, conforme perfil | **Implementado e testado em produção** | API `/api/contabilidade` exige ID token Firebase válido e verifica cargo no gabinete (`functions/_contabilidade.ts`): admin/contabilista ou permissões `ver-contabilidade`/`editar-contabilidade`; restauro reservado a admin/`gerir-gabinete`. Regras Firestore só deixam ler com permissão e negam escritas de cliente. Testes unitários `permissions.test.ts` e `_contabilidade.test.ts`; ensaio em produção (run **51304433800**, 23/12/2026) com 5 contas reais temporárias (admin, contabilista, estagiária, cargo só leitura, cargo de edição): API e Firestore devolveram os 200/401/403 esperados; escrita direta negada mesmo ao admin; contas temporárias removidas. |
| b | Documentação abrangente sobre o funcionamento | **Implementado** | `LEIA-PRIMEIRO.md`, `MATRIZ-CONFORMIDADE.md`, `DICIONARIO-DADOS.md`, `MANUAL-UTILIZADOR.md`, `COMO-CANDIDATAR.md`, `VERSAO-CANDIDATA.md`, `EVIDENCIAS-2026-12-23.md` e `DADOS-PRODUTOR.md`, revistos em 23/12/2026 para a versão 1.0.0. |
| c | Controlo interno: integridade, integralidade e fiabilidade | **Implementado e testado em produção** | O livro vive no Firestore e só a API autenticada escreve; o servidor reconstrói o estado, corre o motor e grava config + movimento + auditoria + fecho no mesmo commit. Validações de plano, equilíbrio, TransactionID único, contas GM, períodos e fechos. Concorrência otimista: escrita da config com pré-condição `updateTime` lida no início; em conflito a API recarrega e repete até 3 vezes. Teste em produção com duas sessões reais na mesma empresa (run **51304433800**): dois movimentos publicados em simultâneo, HTTP 200 nos dois, 2/2 movimentos e auditoria das duas publicações gravados. Ciclo completo 2026/2027 testado (`cicloCompleto.test.ts`, 7 testes). |
| d | Controlos para prevenir, detetar, reverter e corrigir erros; concordância legal/contabilística | **Implementado e testado** | Validação de campos/datas/contas, equilíbrio débito/crédito, plano SNC e taxonomia, período fechado, reversão ligada ao original com id determinístico (`rev_<id>`), recusa de segunda reversão, fecho irreversível e recusa de novos movimentos após fecho. Ciclo completo cobre venda, compra, IVA (23%), salários (SS 23,75% + 11%, retenção IRS), depreciação, apuramento de IVA, estimativa de IRC, encerramento de contas e transporte de saldos para 2027 (18 + 4 movimentos, todos equilibrados). Revisão independente por contabilista certificado recomendada antes da submissão (não substitui a declaração nem foi simulada). |
| e | Prevenir alteração/eliminação de processamentos já efetuados | **Implementado e testado** | A API não tem ação de editar nem apagar movimentos; só publicar e reverter. Movimentos e eventos em documentos próprios; regras negam `write` de clientes (`allow write: if false` em toda a árvore de contabilidade). Reversão usa id determinístico e o motor recusa segunda reversão. Restauro é ação administrativa explícita, validada e auditada (`restaurar_backup`), que preserva o histórico. Testado ao vivo: `PATCH` direto ao Firestore com token admin devolveu 403 (leitura 200); run 51304433800 repetiu leitura 200/403 e escrita direta 403. |
| f | Pistas de auditoria adequadas e reconstrução | **Implementado e testado** | Cada operação confirmada gera evento no servidor com utilizador autenticado, data/hora do servidor, ação e detalhe (`publicar_lancamento`, `reverter_lancamento`, `fechar_periodo`, `criar_conta`, `definir_abertura`, `alterar_configuracao`, `exportar_saft`, `restaurar_backup`). Trilha só de acréscimo pela API; o restauro preserva os eventos anteriores e acrescenta o seu; a cópia JSON inclui a trilha completa. Testado ao vivo (run 51304433800: auditoria registou publicações e restauro). |
| g | Arquivo, salvaguarda e restauro; integridade, integralidade e legibilidade | **Implementado e testado** | Persistência central no Firestore; cópia diária encriptada (`backup.yml`, AES-256-GCM, artefacto 30 dias) e cópia JSON externa descarregável. O dump foi corrigido para incluir as subcoleções de `gabinete/{officeId}` (documento pai inexistente por regra) incluindo `contabilidade` (config, lançamentos, auditoria, fechos). Execução 51306086387 (23/12/2026): 13 918 documentos, incluindo 6 683 de `gabinete/*` e 13 de contabilidade, em ~30 s. Ensaio formal de restauro (run **51307117254**): artefacto decifrado e validado (projeto, contagem, nomes únicos, coleções), 13 918/13 918 documentos restaurados em raiz isolada de Firestore Emulator local, 7 amostras relidas iguais, limpeza total → PASSOU. Política de retenção: diário 30 dias + arquivo mensal cifrado em release (`arquivo-backups`) de longo prazo (>= 10 anos) + cópia JSON externa. |
| h | Exportação correta do SAF-T (PT), bloqueando inválidos/incompletos/duplicados | **Implementado e testado (XSD + validador oficial AT)** | `saft.ts` valida antes de gerar XML 1.04_01; a API volta a validar antes de registar a exportação; o botão só descarrega depois disso. XSD oficial `saftpt1.04_01.xsd` (SHA-256 `292c0ab4…79350`) versionado em `docs/svat/` e validado no CI a cada deploy (passo `Validar SAF-T contra o XSD oficial da AT`; deploy 51303641513 verde). Os XML do ciclo 2026 e 2027 validados com XMLSchema 1.1 (0 erros) e no **validador oficial da AT** (`validador_v1_04.exe`, CLI `--format CSV`): `NO_ERRORS — Não foram detetados quaisquer erros de validação` em ambos (23/12/2026). |
| i | Conteúdo do SAF-T corresponde à totalidade dos processamentos | **Implementado e testado** | XML gerado a partir do livro real (contas GR/GA/GM, saldos de abertura, diários, transações e linhas), incluindo reversões e apuramentos; `cicloCompleto.test.ts` confirma 18 movimentos em 2026 (venda, compra, salários, depreciação, erro+reversão, IVA, encerramento) e 4 em 2027 com abertura transportada, totais de débito/crédito iguais e TransactionID únicos; ambos validados no XSD oficial e no validador oficial da AT. Os testes de conformidade de conteúdo da AT decorrem após submissão. |

## Decisões técnicas que sustentam os requisitos

- **Modelo central (a, c, e, f):** `gabinete/{gabineteId}/contabilidade/{empresaId}`
  (configuração) e subcoleções `lancamentos`, `auditoria` e `fechos`. O browser
  lê por `onSnapshot`; todas as escritas passam por `POST /api/contabilidade`
  com ID token. As regras do Firestore permitem leitura a quem tem permissão e
  definem `allow write: if false` em toda a árvore de contabilidade.
- **Operações atómicas e concorrência:** cada ação grava configuração,
  movimentos, eventos de auditoria e fechos no mesmo commit (até 400 escritas).
  A escrita da config leva pré-condição `updateTime`; em conflito a API
  recarrega o estado e repete (até 3 tentativas). Testado com duas sessões reais.
- **Validação no servidor:** payloads limpos e validados antes do motor; campos
  injetados (`id`, `sourceId`, `criadoPor`) ignorados; utilizador e relógio vêm
  do token/servidor.
- **Plano SNC:** contas GR/GA/GM com taxonomia oficial; inclui agora contas de
  pessoal (23/231/2311/2312) e de apuramento/resultado (81/811/812/8121/818)
  usadas no ciclo completo; continua a ser um subconjunto do SNC base,
  extensível com contas GM e código de taxonomia válido.
- **h/i — versão e estrutura:** SAF-T (PT) `1.04_01`, namespace
  `urn:OECD:StandardAuditFile-Tax:PT_1.04_01`, `TaxAccountingBasis=C`, sem
  `SourceDocuments` (contabilidade, não faturação).
- **Imutabilidade:** o domínio não expõe alterar/apagar lançamento; reversão é
  um novo movimento (`tipo=R`, `reversaoDe`) com id `rev_<id>`; original intacto.

## Verificações ao vivo e ensaios (23/12/2026)

Ver `EVIDENCIAS-2026-12-23.md` (IDs das execuções, comandos e resultados).

## Submissão (fora do software)

Submetido em 23/12/2026 no Portal das Finanças (e-balcão > Outras Obrigações >
SVAT > Submissão), pedido n.º **1-8000621689**, estado **REGISTADA**. Dados do
produtor em `DADOS-PRODUTOR.md`; Mod. 334/334.1 preenchido e enviado com o
dossier técnico. A aguardar notificação da AT (30 dias). **Não há selo
atribuído**; não comunicar selo nem usar marcas da AT antes da atribuição oficial.
