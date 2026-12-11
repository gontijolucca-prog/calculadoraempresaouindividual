# Como escrever novidades (passo fixo de cada push)

Antes de cada deploy com alterações visíveis: acrescentar UMA entrada no topo de
`src/data/novidades.ts`. Sem entrada, o painel mostra a versão anterior — por
isso este passo faz parte do push, não é opcional.

## Formato

```ts
{
  id: '2026-12-10-nome-curto',   // único; usado por "não mostrar novamente"
  data: '2026-12-10',            // ISO
  titulo: 'Frase curta (máx. 60 chars)',
  resumo: 'Uma frase: o que esta versão traz.',
  itens: [
    {
      titulo: 'O que o utilizador reconhece',
      antes: 'O que via / o que corria mal. 1–2 frases.',
      agora: 'Como funciona agora. 1–2 frases.',
      tipo: 'nova' | 'correcao' | 'melhoria',
      onde: { rotulo: 'Ver no simulador', vista: 'tax' }, // opcional
    },
  ],
}
```

A entrada 0 do array é SEMPRE a mais recente. Nunca reordenar as antigas.

## Regras de linguagem (lei dura)

- PT-PT, Acordo Ortográfico 1990 (sem "óptimo", "abstracto", etc.).
- Frases curtas. Uma ideia por frase.
- Sem jargão: nada de "motor", "seed", "dispatch", "deploy", siglas sem explicar.
- Cada item TEM "antes" e "agora" — o teste `novidades.test.ts` falha sem eles.
- Exemplo de número real quando houver (ex. "672 695 € → 125 812 € de IRC").
- Nunca inventar factos: só entra o que foi mesmo alterado e verificado.

## Comportamento (não mudar sem falar com o Lucca)

- O painel abre em CADA carregamento da app autenticada.
- Sem X, sem ESC, sem fechar ao clicar fora. Só "Entendi, continuar".
- A checkbox dispensa SÓ a versão atual, SÓ neste computador (localStorage
  `novidades-ocultas`). Nova versão → volta a aparecer.
