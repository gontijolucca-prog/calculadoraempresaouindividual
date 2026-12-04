# Estudo 360 — índice da aplicação

Mapa de todos os ecrãs e ferramentas, com o que cada um faz e onde está o código.
Serve para testar sem esquecer nenhum sítio.

## 1. Carteira e clientes

| Ecrã | Rota | O que faz | Código |
|---|---|---|---|
| Lista de Empresas | `#/empresas` | Cartões de clientes: selecionar, simuladores, ficha, SAF-T, histórico (duplicadas fundem-se sozinhas) | `EmpresasList.tsx` |
| Perfil do Cliente | `#/profile` | Ficha em 6 passos (identificação → documentos); alimenta os simuladores | `ClientProfile.tsx` |
| Histórico | `#/historico` | Simulações guardadas do cliente | `App.tsx` |
| Exportar | `#/exportar` | Pacote de documentos (balanço, DR, ata, Modelo 22…) | `ExportarRelatorio.tsx` |
| Fazer proposta | `#/proposta` | Propostas de honorários | `PropostaView.tsx` (+ `PropostaEditor.tsx`) |
| Definições do Escritório | `#/office-settings` | Identidade, honorários, contabilista, backup | `OfficeSettingsView.tsx` |

## 2. Simuladores (menu Simuladores)

| Ecrã | Rota | O que faz |
|---|---|---|
| Fiscal | `#/tax` | Estudo de negócio: ENI vs sociedade, 4 folhas |
| Viaturas | `#/vehicle` | TA e IVA dedutível de viaturas |
| Aquisição | `#/aquisicao` | Compra vs crédito vs leasing/renting |
| Tickets | `#/ticket` | Vales de refeição vs salário |
| SS Independente | `#/selfss` | Contribuições de trabalhador independente |
| Diagnóstico | `#/diagnostico` | Autonomia financeira e maturidade |
| Imóveis | `#/imoveis` | Imóvel na empresa: custos e proteção |
| IMT | `#/imt` | Imposto municipal sobre transmissões |
| Salário | `#/salario` | Bruto → líquido e custo para a empresa |
| IRS | `#/irs` | Modelo 3: rendimentos, deduções, reembolso |
| Previsão | `#/previsa` | IRC / Modelo 22 (Q07–Q10, TA) |
| Custos Diferidos | `#/custos` | Repartição plurianual de gastos |
| Base Legal | `#/legal` | Referências legais |

## 3. Gabinete (menu Gabinete)

| Tab | O que faz | Código |
|---|---|---|
| Galeria | Cartões de entrada para todas as funções | `GabineteHub.tsx` |
| Visão geral | Ficha 360 do cliente ativo | `VisaoGeralView.tsx` |
| Mapa Fiscal | Quadro cliente × mês; obrigações por empresa | `Gabinete.tsx` (função `Dashboard`) |
| Mapa de contabilidade | 7 fases por cliente e mês | `Gabinete.tsx` (função `MapaControloView`) |
| Mapa RH | 6 colunas de RH por mês | `Gabinete.tsx` (função `MapaRHView`) |
| Equipa | Colaboradores e permissões | `GabineteEquipa.tsx` |
| Tarefas | Lista por urgência/estado (+ obrigações do mês) | `TarefasView` |
| Agenda | Calendário de tarefas e obrigações | `AgendaView` |
| Obrigações | Entregas e prazos | `ObrigacoesView` |
| Cofre | Passwords cifradas por cliente | `CofreView` |
| Lixeira | Restaurar/apagar definitivamente | `LixeiraView` |

## 4. Cofre — fluxos a testar

1. Criar acesso (título, categoria, cliente, utilizador, site, password, nota).
2. Sem passphrase definida, ao guardar deve pedir uma (mínimo 6 caracteres).
3. Revelar password (pede passphrase se estiver cifrada) e copiar.
4. Editar só a nota (não deve obrigar a reescrever a password).
5. Pesquisar por título, utilizador, cliente, categoria, URL e nota.
6. Filtrar por cliente (inclui entradas antigas sem cliente).
7. Partilhar (cópia para a área de transferência).
8. Eliminar (confirmação dupla).
9. Duplicadas: escondem-se sozinhas na lista (uma entrada por conta), sem botões.
10. Fantasmas: fichas repetidas fundem-se sozinhas na ficha mais completa (cópias para a Lixeira).
11. Cifrar entradas antigas em texto simples.
12. Telemóvel: ver/copiar a password no painel inferior.
13. Imagem/mapa de códigos: escolher fotografia, ver pré-visualização, guardar cifrada, ampliar e descarregar.
14. Entrada só com imagem (sem password): guardar, consultar e não aparece em “Limpar vazias”.
15. Substituir/remover a imagem sem reescrever a password.
16. Imagem direta no painel (sem entrar em Editar): adicionar, substituir e eliminar.
17. Reciclagem na página do cofre: restaurar ou apagar definitivamente.

## 5. Guias (“Aprender esta página”)

- 31 guias, 106 passos. Conteúdo em `src/lib/guias.ts`; motor em `components/GuiaSistema.tsx`.
- Cada passo aponta para um texto visível (ou `aria-label`/`title`/seletor `data-guia`).
- Teste de estrutura: `src/lib/guiasEstrutura.test.ts`.
- Verificação ao vivo: os 106 alvos têm de existir no ecrã correspondente (ver `docs/QA-GUIAS.md`).

## 6. Dados — onde fica o quê

### No browser (localStorage)

| Chave (prefixo `estudo360:v1:`) | Âmbito | Conteúdo |
|---|---|---|
| `empresas:<gabinete>` | gabinete | Carteira de empresas + simulações + SAF-T |
| `currentEmpresaId:<gabinete>` | gabinete | Empresa ativa |
| `gabinete:<gabinete>:<coleção>` | gabinete | `clientes`, `obrigacoes`, `tarefas`, `cofre`, `colaboradores`, `documentos`, `actas`, `conversas`, `envios`, `tempos`, `meta` |
| `gabinete:activeId` | conta | Gabinete escolhido |
| `officeSettings` / `honorariosConfig` | conta | Identidade e preços do escritório |
| `clientProfile` | conta (legado) | Perfil do cliente antes do multi-empresa — só fallback |
| `auditQueue` / `syncOutbox` | conta | Fila de auditoria e escritas offline |

### Firestore

- `empresas/{uid}` — carteira (SAF-T não viaja: limite de 1 MiB).
- `gabinetes/{id}` — metadados, membros, cargos personalizados.
- `gabinete/{gabineteId}/{coleção}` — as coleções operacionais acima + `alertasGeral`, `contactosGeral`, `ocorrencias`, `modelos`.
- `ai_suggestions` — sugestões do AI Contabilista para revisão.

## 7. Permissões (matriz)

| Ação | Admin | Contabilista | Estagiária |
|---|---|---|---|
| Trabalho do dia (tarefas, contactos, documentos) | ✓ | ✓ | ✓ |
| Criar/editar clientes | ✓ | ✓ | — |
| Gerir obrigações e mapas | ✓ | ✓ | — |
| Ver cofre | ✓ | ✓ | — |
| Editar cofre | ✓ | ✓ | — |
| Apagar / restaurar | ✓ | ✓ | — |
| Apagar definitivamente (Lixeira) | ✓ | — | — |
| Gerir equipa / acessos / gabinete | ✓ | — | — |

Cargos personalizados (`custom:*`) usam a lista de permissões gravada no
gabinete. Se o cargo já não existir, o utilizador fica **sem cargo** (nunca cai
em contabilista). Código: `lib/permissions.ts`; teste: `permissions.test.ts`.

## 8. Invariantes e QA

- **`docs/QA-LOGICA.md`** — 46 regras que a app tem de cumprir, com o teste de
  cada uma e o que ainda aguarda a contabilista.
- **`docs/QA-GUIAS.md`** — como verificar os 106 passos dos 31 guias.
- **`docs/QA-FANTASMAS.md`** — teste de integração `qa-merge.html` (clientes
  fantasma) no browser.

## 9. Verificação automática

```bash
npx tsc --noEmit  # tipos
npm test          # todos os ficheiros *.test.ts (lib, deck, functions)
npx vite build    # build de produção
```

Testes novos desta revisão: `nif`, `agendaCalendario`, `simsPersistencia`,
`tarefaEdit`, `lixeira`, `aiActions`, `cofreDedupe` (sites), `mapaCelulas`
(fronteiras trimestrais), `imt` (Madeira), `enquadramento2026` (SS/subsídios),
`previsa` (TA/PPC), `backupGabinete` (restauro por junção).
