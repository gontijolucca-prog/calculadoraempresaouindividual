# Trilho off-road — ramo de publicação

Este ramo (`trilho-offroad`) só serve para publicar o editor de rotas off-road **Trilho**
em **https://trilho-offroad.pages.dev** através de GitHub Actions.

- `site/` — ficheiros estáticos publicados (HTML/CSS/JS/fontes/Leaflet).
- `.github/workflows/deploy-trilho-offroad.yml` — workflow que corre o `wrangler pages deploy`.
- O código-fonte e os testes vivem na pasta `trilho/` do projeto local do Lucca.

O ramo `main` (site Estudo 360) não é alterado por este ramo.
