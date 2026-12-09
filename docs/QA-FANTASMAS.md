# QA — clientes fantasma (duplicados do mesmo NIF)

Teste de integração que corre o **código real** da app (não uma cópia) contra o
cache local do browser, sem tocar na cloud.

## Como correr

```bash
npm run dev
# abrir http://localhost:3000/qa-merge.html (ficheiro na raiz do repo, `./qa-merge.html`; em produção não existe — só em `npm run dev`)
```

Esperado: **12/12 · TODOS OS TESTES PASSARAM**.

## O que verifica

1. `clientesUnicos` colapsa 3 fichas do mesmo NIF numa linha.
2. O grupo identifica as 2 cópias a apagar e não toca em fichas distintas.
3. `fundirClientesDuplicados` mantém viva a ficha que fica.
4. Os dados das cópias (ex.: telefone) passam para a ficha.
5. As cópias ficam *soft-deleted* (recuperáveis na Lixeira).
6. Depois da fusão, o mapa mostra 2 clientes (não 4).
7. A fusão de fantasmas sem password só apanha cópias repetidas e move os registos para a ficha que fica.
8. Um cliente com password no cofre nunca é apagado.
9. A limpeza é reversível (Lixeira).
10. Apagar da Lista de Empresas arrasta a ficha do gabinete para a Lixeira (cascata) — senão a ficha órfã continua nos mapas.
11. Fichas órfãs (no gabinete, fora da Lista) limpam-se na Lixeira com "Limpar N órfã(s)"; com o registo vazio/por sincronizar o botão esconde-se para não gerar falsos positivos.

## Órfãs (gabinete sem registo)

`fichasOrfas`/`ehFichaOrfa` (`lib/mapaClientes.ts`, testes em `lib/orfas.test.ts`):
é órfã quem não tem `empresaId` vivo **e** não tem o NIF no registo. Uma ficha
com `empresaId` morto mas NIF ainda no registo NÃO é órfã — religa-se sozinha ao
ativar o cliente (evita apagar clientes reais em registos parcialmente sincronizados).

## Última execução

03-12-2026 — 12/12 verdes (Chromium, localhost), depois da segunda revisão de lógica.

## Limites

- Não exercita o Firestore (sem auth em localhost); as escritas remotas ficam na
  outbox, como quando se está offline.
- A fusão real em produção usa ainda a mesma função; a garantia de dados vem dos
  testes puros de `fundirFichas` (preenchimento de vazios, uniões, createdAt) e
  deste teste de integração.
