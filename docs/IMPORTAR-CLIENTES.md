# Importar clientes — guia dos softwares suportados

A Lista de Empresas tem **um só botão**: `Importar clientes`. Dentro do modal
escolhe-se o software e o método:

- **Ligação direta (API)** — para softwares com API oficial de acesso
  self-service: TOConline, Moloni ON, Moloni clássico, InvoiceXpress e Vendus.
- **Ficheiro CSV/Excel** — para Primavera, Sage, PHC e qualquer outro software
  que exporte a lista de clientes; também disponível como alternativa nos
  softwares com API.

Os tutoriais de cada software aparecem dentro do próprio modal, no ecrã de
ligação ou de ficheiro. Este documento guarda a mesma informação para consulta
e manutenção.

## O que é preciso em cada software

| Software | Método | Onde obter os dados | Requisitos / notas |
| --- | --- | --- | --- |
| **TOConline** | API (OAuth 2.0) | Empresa › Configurações › Dados API → link de 72h com OAuth URL, API URL, Client ID e Segredo | Conta de Empresário na empresa; scope `commercial` |
| **Moloni ON** | API (GraphQL + API Key) | Conta → API → API Keys → Criar; token `apik:…` (mostrado uma vez) | Empresa com o módulo de API ativo (a API está incluída no plano Max) |
| **Moloni clássico** | API REST v1 (OAuth 2.0) | Configurações → Developers » Configuração de conta e API → Ativar API → Developer ID + URI de Resposta → Chave Secreta; depois login normal Moloni | Conta Moloni com API ativa; o token dura 1 h e é renovado automaticamente |
| **InvoiceXpress** | API (chave `api_key`) | Conta (canto superior direito) → API → Nome da conta + Chave API | A chave age com as permissões do utilizador |
| **Vendus** | API v1.1 (API Key) | Definições → Acessos → API (versões antigas: Configuração → Utilizadores → Opções → API) | A API Key identifica o utilizador |
| **Primavera** | Ficheiro CSV/Excel | Lista de Clientes (Vendas › Clientes) → Exportar › Microsoft Excel; guardar como `.xlsx` ou CSV | A Web API do ERP V10 existe, mas corre no servidor da empresa (IIS + módulo licenciado) e não é acessível diretamente pela internet |
| **Sage 50c** | Ficheiro CSV/Excel | Separador Listagens → listagem de Clientes → escolher colunas → Exportar para Excel/CSV | A API do Sage 50c é um SDK local (Windows com Sage instalado); não há API cloud de acesso livre |
| **PHC CS** | Ficheiro CSV/Excel | Desktop: listagem de Clientes → Exportar listagem para ficheiro → ASCII separado por vírgula (CSV), ou Visualizar no Excel. Web: Clientes → Exportar para XLS | Converter `.xls` para `.xlsx`/CSV se necessário |
| **PHC GO** | Ficheiro CSV/Excel | Exportar a lista de clientes para Excel/CSV | A API do PHC GO exige APP ID no DevGO (registo de integrador/parceiro) e quota de API; ligação direta via parceiro PHC |
| **Outro** | Ficheiro CSV/Excel | Exportar lista de clientes com cabeçalho | CSV, TSV, TXT ou `.xlsx`; `.xls` antigo não é lido diretamente |

### TOConline — exportação por ficheiro (alternativa)

1. No TOConline: **Empresa › Sumário › Relatórios da empresa** → **Listagem de clientes**.
2. Deixar *De cliente* e *Até cliente* em branco e clicar **Visualizar**.
3. Descarregar em **Excel**.
4. Se o Excel vier em `.xls` antigo, abrir no Excel e **Guardar como** `.xlsx` ou CSV.

## Como funciona a ligação pela API

```
Browser (Estudo 360)
  └─ POST /api/importar-clientes  (Firebase ID token; credenciais do utilizador)
       └─ APIs oficiais: api.molonion.pt, api.moloni.pt, *.app.invoicexpress.com /
          api-v3.app.invoicexpress.com, www.vendus.pt
```

- O browser só fala com o próprio domínio; o servidor evita CORS e nunca
  regista segredos.
- O endpoint exige sessão Firebase válida, origem autorizada e tem limite de
  30 pedidos/minuto por IP.
- Os endereços das APIs são fixos ou validados (no InvoiceXpress o nome da
  conta é convertido num subdomínio `*.app.invoicexpress.com`), para evitar
  pedidos a servidores arbitrários.
- As credenciais ficam em `localStorage`, isoladas por gabinete
  (`importacao:<fornecedor>:config:<gabineteId>`), e nunca vão para o Firestore.
  O botão **Esquecer credenciais** apaga-as.
- No Moloni clássico a palavra-passe só é usada para obter os tokens; não é
  guardada. O access token (1 h) e o refresh token (14 dias) ficam guardados e
  são renovados automaticamente.
- No Moloni ON e no InvoiceXpress com várias empresas, a UI lista as empresas
  e permite escolher qual importar.
- No InvoiceXpress tenta-se primeiro a API v2 (traz morada, telefone e
  contacto); se não responder, usa-se a v3, que devolve apenas nome, NIF e
  email (o modal avisa).
- A importação não altera nada no software de origem: só lê clientes.

## Ficheiros e mapeamento

- Formatos lidos: CSV, TSV, TXT e Excel `.xlsx` (até 15 MB; primeiras 10 000
  linhas). `.xls` antigo é recusado com indicação para guardar como `.xlsx` ou
  CSV.
- Deteção automática de delimitador (`;`, tab, `,`, `|`), encoding UTF-8 ou
  Windows-1252 e linha de cabeçalho.
- Mapeamento automático de colunas PT/EN (nome/designação, NIF/NIPC,
  email, telefone, morada, localidade, código postal, distrito, país, contacto,
  website, observações); pode ser corrigido em **Ajustar colunas**.
- Clientes sem NIF são aceites e deduplicados por nome normalizado; clientes
  existentes por NIF são desativados na pré-visualização.
- A pré-visualização permite procurar, filtrar por tipo de NIF, primeiro dígito
  e localidade, selecionar visíveis e importar só os escolhidos.

## Fontes oficiais consultadas (21/12/2026)

- TOConline: manual.toconline.pt — “Listagem de clientes”; API em api-docs.toconline.pt
- Moloni ON: docs.molonion.pt — Getting Started, API Keys, Customers, Pagination
- Moloni clássico: moloni.pt/dev/autenticacao, /dev/criar-uma-conta, /dev/entities/customers/getall, /dev/company/company/getall; exportação em moloni.pt/suporte (Tabelas → Clientes → Exportar)
- InvoiceXpress: docs.invoicexpress.com (v2 e v3 — List Clients); localização da chave em invoicexpress.com/faqs/zapier/ligar-invoicexpress
- Vendus: vendus.pt/ws/v1.1 (Authentication, Requests, Clients); obtenção da chave em vendus.pt/blog/api-disponivel e vendus.bilouro.com/pt/getting-started
- Primavera: help.ila.cegid.com/primavera/docs/1052 (“Gestão de Listas — Exportar Dados”); Web API em developers.ila.cegid.com/v10
- Sage: communityhub.sage.com (listagens exportáveis para Excel); SDK local em github.com/sage-portugal/50c-API
- PHC: helpcenter.phccs.net (exportação de listagens / “Exportar listagem para ficheiro”); API PHC GO em sis50.phcgo.net/FullApiDoc

## Estado de testes

- TOConline: ligação e importação ao vivo testadas anteriormente (API mock
  tests + utilização real).
- Moloni ON, Moloni clássico, InvoiceXpress e Vendus: testes automáticos dos
  proxies e mapeamentos com respostas simuladas (`functions/_fornecedores.test.ts`,
  `functions/importar-clientes-api.test.ts`); **ainda não testados ao vivo com
  credenciais reais**.
- Ficheiro CSV/Excel: testado ao vivo com CSV Primavera; novos tutoriais
  validados por render/testes de UI.
