# SVAT — ponto de partida refeito (20/12/2026)

Este ficheiro substitui o dossier anterior, que foi apagado. Aqui fica apenas
o que está verificado nas fontes oficiais e o que existe de facto no código.
Não é uma candidatura nem uma declaração de conformidade.

## 1. O que é o SVAT (fontes oficiais)

- **Portaria n.º 293/2017, de 2 de outubro**: cria o Selo de Validação AT
  (SVAT) e define as regras de atribuição aos **programas de contabilidade**,
  quanto à produção do ficheiro de auditoria SAF-T (PT).
- O pedido é feito pelo produtor do programa, através de declaração de modelo
  oficial (**Mod. 334 / Mod. 334.1**), submetida no Portal das Finanças em
  **e-balcão > Outras Obrigações > SVAT > Submissão**.
- A AT tem **30 dias** após a receção do pedido para notificar o produtor dos
  elementos necessários à análise e realização dos testes de conformidade.
- Os testes destinam-se a aferir que os processamentos dos registos
  contabilísticos são **integral e corretamente exportados** para o SAF-T (PT),
  sem erros de estrutura e conteúdo.
- O selo é atribuído à empresa produtora com menção do programa e da versão
  testada. Tem validade de **24 meses**; a renovação é por iniciativa do
  produtor; a AT pode exigir novos testes a qualquer momento.
- O selo não atesta o rigor nem a veracidade da informação contabilística
  produzida depois da atribuição.
- O SAF-T (PT) da contabilidade usa a estrutura **1.04_01** (Portaria n.º
  302/2016, alterada pela Declaração de Retificação n.º 2-A/2017), com XSD
  oficial disponível no Portal das Finanças.

Fontes:
- Portaria 293/2017: https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/legislacao/diplomas_legislativos/Documents/Portaria_293_2017.pdf
- Página oficial SVAT: https://info.portaldasfinancas.gov.pt/pt/apoio_ao_contribuinte/Negocios/Faturacao/SAF_T_PT/SVAT/Paginas/default.aspx
- Mod. 334: https://info.portaldasfinancas.gov.pt/pt/apoio_contribuinte/modelos_formularios/Documents/Mod_334.pdf
- SAF-T (PT) 1.04_01 e XSD: https://info.portaldasfinancas.gov.pt/apps/saft-pt04/saftpt1.04_01.xsd
- Portaria 302/2016: https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/legislacao/diplomas_legislativos/Documents/Portaria_302_2016.pdf

## 2. Requisitos do artigo 3.º, n.º 2 (a) a i)

A declaração Mod. 334 tem de dizer, para cada funcionalidade, se está ou não
implementada. Só se assinala **SIM** quando existir no produto e na versão
que vai a testes. Estado detalhado em `MATRIZ-CONFORMIDADE.md`.

| Alínea | Requisito | Onde vive no Estudo360 | Estado (20/12/2026) |
|---|---|---|---|
| a | Gestão de utilizadores: só autenticados acedem e processam, conforme o perfil | API `/api/contabilidade` + regras Firestore + perfis | Implementado (testes unitários + admin ao vivo) |
| b | Documentação abrangente sobre o funcionamento | `docs/svat/` + manual | Parcial |
| c | Controlo interno que garanta integridade, integralidade e fiabilidade | API no servidor + motor + auditoria | Implementado (teste de concorrência real pendente) |
| d | Controlos para prevenir, detetar, reverter e corrigir erros e concordância legal/contabilística | Motor + validações + reversão | Parcial (validação fiscal mais ampla) |
| e | Controlos que previnam alteração/eliminação de processamentos já efetuados | API sem edição/eliminação + regras `write: false` | Implementado |
| f | Pistas de auditoria adequadas e reconstrução | Auditoria no servidor + cópia JSON | Implementado |
| g | Arquivo, salvaguarda e restauro com integridade e legibilidade | Firestore + backup diário + JSON validado | Implementado (ensaio do backup diário pendente) |
| h | Exportação correta do SAF-T (PT), sem erros | `saft.ts` + validação na API | Implementado e testado (XSD) |
| i | Conteúdo do SAF-T corresponde à totalidade dos processamentos | Exportação do livro real | Parcial (ciclo completo e testes AT) |

## 3. O que já está implementado

- **Módulo Contabilidade** (`src/ContabilidadeView.tsx` +
  `src/lib/contabilidade/`), acessível pela barra lateral e pelo menu
  Ferramentas quando há empresa ativa.
- **Livro central no Firestore:** `gabinete/{gabineteId}/contabilidade/{empresaId}`
  (configuração) com subcoleções `lancamentos`, `auditoria` e `fechos`.
- **API autenticada** `POST /api/contabilidade` (`functions/api/contabilidade.ts`
  + `functions/_contabilidade.ts`): valida ID token Firebase e cargo no
  gabinete, reconstrói o estado a partir do Firestore, executa o motor
  contabilístico e grava as alterações. O cliente só lê (onSnapshot) e nunca
  escreve diretamente no Firestore nestas coleções.
- **Perfis:** admin e contabilista acedem e editam; estagiária não acede;
  cargos personalizados podem receber `ver-contabilidade` e
  `editar-contabilidade`; restauro reservado a admin/`gerir-gabinete`. As
  regras do Firestore espelham a leitura e negam todas as escritas de cliente.
- **Plano de contas SNC base** com contas GR/GA/GM, hierarquia e códigos de
  taxonomia S; acrescento de contas de movimento com taxonomia.
- **Lançamentos** por diário, com validação de datas, período, documento,
  descrição, conta de movimento, equilíbrio débito/crédito e TransactionID
  único no formato `data diário documento`.
- **Movimentos publicados imutáveis:** sem edição nem eliminação; correção por
  **reversão** (novo movimento com débitos/créditos trocados e id determinístico
  `rev_<id>`; o original fica ligado).
- **Fecho de períodos:** períodos fechados recusam novos movimentos e reversões;
  não há reabertura pela aplicação.
- **Balancete** com saldos de abertura, movimentos e fechos, com agregação nas
  contas integradoras.
- **Trilha de auditoria no servidor** com utilizador autenticado, data/hora,
  ação e detalhe; preservada nos restauros.
- **Exportação SAF-T (PT) 1.04_01** com validação prévia obrigatória; o XML
  exportado ao vivo em 20/12/2026 foi validado contra o XSD oficial
  `saftpt1.04_01.xsd` (XMLSchema 1.1, 0 erros).
- **Cópia de segurança JSON** descarregável e **restauro validado** no
  servidor; testado ao vivo (removeu um movimento extra e preservou a
  auditoria).
- **Salvaguarda diária encriptada do Firestore** no workflow `backup.yml`
  (AES-256-GCM, artefacto 30 dias; execução de 20/12/2026 concluída com
  sucesso); o script percorre coleções e subcoleções.

## 4. O que falta antes de pensar em candidatura

1. **Teste de aceitação com contas reais de cada perfil** em produção
   (estagiária, contabilista, cargo personalizado e admin).
2. **Concorrência:** já existe bloqueio otimista (`updateTime` da config +
   até 3 tentativas); falta testá-lo com duas sessões reais na mesma empresa.
3. **Manual completo e revisto** da versão a candidatar (ver
   `MANUAL-UTILIZADOR.md`), dicionário de dados e descrição de controlos.
4. **Ciclo contabilístico completo** (abertura, compras, vendas, IVA, salários,
   depreciações, apuramentos, fechos, reversões, vários exercícios) e validação
   do SAF-T no validador oficial da AT. O XSD não substitui os testes de
   conteúdo da AT; integrar o XSD no CI.
5. **Ensaio formal do restauro** do artefacto diário encriptado do Firestore e
   política de retenção/arquivo a longo prazo.
6. **Definir a entidade produtora** (a app é do Lucca; não usar dados da
   Sandrine nem da RecoFatima) e reunir os elementos legais do Mod. 334: NIF do
   produtor, representante legal, versão, nome comercial, contactos.
7. Submeter o pedido e aguardar notificação da AT; só depois dos testes
   aprovados é que existe selo e comunicação pública.

Ver `MATRIZ-CONFORMIDADE.md` (estado detalhado), `COMO-CANDIDATAR.md`
(procedimento futuro), `DICIONARIO-DADOS.md` (dados e ficheiros) e
`MANUAL-UTILIZADOR.md` (operações, validações e recuperação de erros).
