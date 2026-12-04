# QA — guias ("Aprender esta página") e ajuda do AI Contabilista

Verificação de que **todos os passos** de **todos os guias** apontam para algo
que existe no ecrã certo — e de que **todas as indicações do assistente**
(botão AI Contabilista, árvore de escolha múltipla) apontam para vistas reais.

## O que foi revisto (04-12-2026)

- 31 guias, 106 passos (`src/lib/guias.ts`): cada `alvo.texto` existe no código
  da vista correspondente; cada `alvo.sel` (`[data-guia]` / `[data-view]`)
  existe mesmo no código (teste automático, não só verificação manual).
- 59 nós da árvore de ajuda (`src/ai/arvoreAjuda.ts`): cada destino abre a
  vista/guia certa; removidas instruções para botões que já não existem
  (fusão de duplicadas agora é automática) e corrigidos textos errados
  (IMT de imóveis, não de viaturas; pacote do cliente vive em Relatórios).
- Protocolo do bot (`src/ai/actions.ts`): alargado a `aquisicao`, `custos`,
  `proposta`, `hub` e `gabinete`; preenchimento (`fill`) cobre os mesmos
  simuladores do App (inclui `aquisicao` e `custos`).

## Repetir (automático)

```bash
npx tsc --noEmit
node --import tsx src/lib/guiasAlvos.test.ts   # alvos existem + rotas reais + sem adiamentos
node --import tsx src/lib/guias.test.ts        # 31 guias completos
node --import tsx src/lib/arvoreAjuda.test.ts  # árvore íntegra
node --import tsx src/lib/aiActions.test.ts    # setByPath seguro
```

O teste de alvos (`guiasAlvos.test.ts`) garante ainda:

- nenhum guia promete KPIs/atalhos que não existem;
- todas as vistas do App (`ViewType`) têm guia; todas as tabs do Gabinete
  têm guia mapeado (`GAB_TAB_GUIA`); a galeria reutiliza o guia `gabinete`;
- nenhum texto contém adiamentos ("Rever e limpar", "brevemente", "lorem",
  "por fazer", "não implementado", "TODO");
- cada destino da árvore de ajuda é rota real;
- `actions.ts` conhece todas as vistas (nada é descartado em silêncio).

## Verificação ao vivo (browser, conta real)

Percorrer as 31 vistas e confirmar que cada passo encontra o alvo visível
(última passagem completa: 106/106 em 03-12-2026; as correções de 04-12
mudaram 5 alvos — repetir antes de fechar).

## Regras ao acrescentar passos

1. O alvo tem de existir **sem clicar em nada** (nada de resultados de simulação).
2. Preferir texto visível; para ícones usar `aria-label`.
3. Se for dinâmico (datas, dias), usar `sel` com um atributo `data-guia` fixo.
4. Correr `npm test` e repetir a verificação ao vivo.
5. Na árvore de ajuda, nunca prometer botões/atalhos: descrever o que a app
   faz sozinha e apontar `destino.view` + `guia` reais.
