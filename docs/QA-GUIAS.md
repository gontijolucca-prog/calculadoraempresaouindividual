# QA — guias ("Aprender esta página")

Verificação de que **todos os passos** de **todos os guias** apontam para algo que
existe no ecrã certo.

## Como foi verificado (03-12-2026)

O motor da visita (`components/GuiaSistema.tsx`) procura o alvo por texto,
`aria-label`, `title` ou seletor `data-guia`. A verificação percorreu os 31 guias
(106 passos) no site publicado e confirmou, em cada ecrã, que o alvo existe e
está visível.

Resultado: **106/106**.

## Repetir

```bash
npm run dev     # ou usar o site publicado
# na consola do browser, para a guia aberta:
#   percorrer as rotas e confirmar que cada passo encontra o alvo
```

O conteúdo está em `src/lib/guias.ts`; o teste de estrutura (`guiasEstrutura.test.ts`)
garante que nenhum guia fica sem passos, sem alvo ou sem ação final.

## Regras ao acrescentar passos

1. O alvo tem de existir **sem clicar em nada** (nada de resultados de simulação).
2. Preferir texto visível; para ícones usar `aria-label`.
3. Se for dinâmico (datas, dias), usar `sel` com um atributo `data-guia` fixo.
4. Correr `npm test` e repetir a verificação ao vivo.
