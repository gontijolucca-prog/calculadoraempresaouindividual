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
que vai a testes.

| Alínea | Requisito | Onde vive no Estudo360 |
|---|---|---|
| a | Gestão de utilizadores: só autenticados acedem e processam, conforme o perfil | Auth da app (parcial; falta aplicar perfis e regras à contabilidade) |
| b | Documentação abrangente sobre o funcionamento do programa | `docs/svat/` (em construção; falta manual completo) |
| c | Controlo interno que garanta integridade, integralidade e fiabilidade | Motor de contabilidade + auditoria (em construção) |
| d | Controlos para prevenir, detetar, reverter e corrigir erros e concordância legal/contabilística | Validações de lançamento, equilíbrio, plano, períodos e reversão |
| e | Controlos que previnam alteração/eliminação de processamentos já efetuados | Movimentos publicados imutáveis; correção por reversão; períodos fechados |
| f | Pistas de auditoria adequadas e reconstrução | Trilha de auditoria interna (ações, autor, data/hora, TransactionID) |
| g | Arquivo, salvaguarda e restauro com integridade e legibilidade | Cópia JSON validada + restauro; falta salvaguarda automática/remota e regras |
| h | Exportação correta do SAF-T (PT), sem erros, bloqueando dados inválidos/incompletos/duplicados | `src/lib/contabilidade/saft.ts`: validação prévia + XML 1.04_01 |
| i | Conteúdo do SAF-T corresponde à totalidade dos processamentos | Exportação gerada a partir do livro real; falta prova com ciclos completos |

## 3. O que já está implementado (20/12/2026)

- Novo módulo **Contabilidade** na aplicação (`src/ContabilidadeView.tsx` +
  `src/lib/contabilidade/`), acessível pela barra lateral e pelo menu
  Ferramentas quando há empresa ativa.
- Plano de contas SNC base com contas GR/GA/GM, hierarquia e códigos de
  taxonomia S; possibilidade de acrescentar contas de movimento.
- Lançamentos por diário, com validação de datas, período, documento,
  descrição, conta de movimento, equilíbrio débito/crédito e TransactionID
  único no formato `data diário documento`.
- Movimentos publicados não são editáveis nem apagáveis; a correção é feita
  por **reversão** (novo movimento com débitos/créditos trocados).
- Fecho de períodos: períodos fechados recusam novos movimentos e reversões.
- Balancete com saldos de abertura, movimentos e fechos, com agregação nas
  contas integradoras.
- Trilha de auditoria das operações.
- Exportação **SAF-T (PT) 1.04_01** (XML) com validação prévia obrigatória.
  O ficheiro de exemplo gerado no desenvolvimento foi validado com sucesso
  contra o XSD oficial `saftpt1.04_01.xsd`.
- Cópia de segurança JSON e restauro com validação estrutural.

## 4. O que falta antes de pensar em candidatura

1. **Persistência multiutilizador e regras de acesso** (a, e, g): hoje o
   livro fica no `localStorage` do browser; tem de passar para armazenamento
   central com regras de segurança, perfis de utilizador, registo de quem
   escreve e proteção contra alterações fora da aplicação.
2. **Salvaguarda automática/remota** e política de retenção/restauro (g).
3. **Manual de utilização, dicionário de dados e documentação de controlos**
   completos e versionados (b).
4. **Testes de ciclo contabilístico completo** (abertura, compras, vendas,
   IVA, salários, depreciações, fechos, reversões, vários exercícios) e
   validação do SAF-T no validador oficial da AT (h, i). O XSD não substitui
   os testes de conteúdo da AT.
5. **Definir a entidade produtora** (a app é do Lucca; não usar dados da
   Sandrine nem da Recofatima sem decisão expressa) e reunir os elementos
   legais do Mod. 334: NIF do produtor, representante legal, versão, nome
   comercial, eventuais contactos.
6. Submeter o pedido e aguardar notificação da AT; só depois dos testes
   aprovados é que existe selo e comunicação pública.

Ver `MATRIZ-CONFORMIDADE.md` (estado detalhado), `COMO-CANDIDATAR.md`
(procedimento futuro) e `DICIONARIO-DADOS.md` (dados e ficheiros).
