# Atualizações automáticas em todos os computadores

A partir da build `22c6797`, cada separador aberto do Estudo 360 mantém-se na
versão mais recente sem ser preciso carregar em nada nem fazer Ctrl+Shift+R.

## Como funciona

1. O build injeta o commit curto (`__APP_BUILD_ID__`) no bundle do browser e
   grava o mesmo valor em `/version.json`.
2. O version-checker (`src/lib/version-checker.ts`) consulta `/version.json`
   sem cache a cada 15 s, e também ao ganhar foco, ao voltar à aba, ao
   recuperar a rede e ao restaurar do histórico. A resposta é servida com
   `Cache-Control: no-store` (ver `public/_headers`).
3. Se a versão do servidor for diferente da build aberta e **não houver
   edições de documento por guardar** (`useUnsavedEdits`), a página recarrega
   sozinha com `?_r=<timestamp>` (`hardReload`), o que força um carregamento
   novo do `index.html` (que é `no-cache`) e dos assets com hash novos.
4. Se houver um documento em edição por guardar, aparece o modal centrado
   com o botão **Atualizar agora** (funcional, com cache limpo). O botão
   manual também aparece como fallback se a recarga automática já tiver sido
   tentada para a mesma versão há menos de 60 s (proteção anti-ciclo guardada
   em `sessionStorage`).
5. **Continuar por agora** dispensa aquela versão específica; o deploy
   seguinte volta a avisar ou a atualizar automaticamente.

## Separadores antigos (antes de `22c6797`)

Um separador que já estava aberto com código anterior a esta build não pode
ser obrigado a recarregar pelo servidor — o browser não permite que uma
página/HTTP response force a navegação de uma aba já carregada. Esses
separadores precisam de **um último** refresh manual (F5/Ctrl+Shift+R) ou de
fechar e reabrir. A partir da build que já tenha este mecanismo, todas as
atualizações seguintes chegam sozinhas.

## Verificação

- `src/lib/versionAutoUpdate.test.ts` cobre a decisão (auto / avisar /
  ignorar) e a proteção anti-ciclo.
- Num build de produção, confirmar que o bundle contém o build ID e que
  `/version.json` tem `Cache-Control: no-store, max-age=0`.
- Teste ponta a ponta: abrir a app, publicar um commit novo e verificar que,
  ao fim de ~15 s, o separador recarrega sozinho (novo `script src`, `_r` no
  URL, `sessionStorage['estudo360:versao:auto-reload']` com o destino).

## Verificado

Em 18/12/2026, um separador na build `22c6797` recarregou sozinho para a
`76bbc51` sem clique (URL com `_r`, bundle novo, sem modal de atualização).
Com uma edição em `contentEditable` por guardar, a recarga automática pára e
aparece o modal com o botão manual.
