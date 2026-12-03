# Estudo 360 — índice da aplicação

Mapa de todos os ecrãs e ferramentas, com o que cada um faz e onde está o código.
Serve para testar sem esquecer nenhum sítio.

## 1. Carteira e clientes

| Ecrã | Rota | O que faz | Código |
|---|---|---|---|
| Lista de Empresas | `#/empresas` | Cartões de clientes: selecionar, simuladores, ficha, SAF-T, histórico, duplicados | `EmpresasList.tsx` |
| Perfil do Cliente | `#/profile` | Ficha em 6 passos (identificação → documentos); alimenta os simuladores | `ClientProfile.tsx` |
| Histórico | `#/historico` | Simulações guardadas do cliente | `App.tsx` |
| Exportar | `#/exportar` | Pacote de documentos (balanço, DR, ata, Modelo 22…) | `ExportarRelatorio.tsx` |
| Fazer proposta | `#/proposta` | Propostas de honorários | `Proposta.tsx` |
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
| Mapa Fiscal | Quadro cliente × mês; obrigações por empresa | `Gabinete.tsx` (`Dashboard`) |
| Mapa de contabilidade | 7 fases por cliente e mês | `MapaControloView` |
| Mapa RH | 6 colunas de RH por mês | `MapaRHView` |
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
9. Duplicadas: rever e apagar mantendo a mais completa.
10. Fantasmas: apagar fichas repetidas do mesmo NIF sem password (para a Lixeira).
11. Cifrar entradas antigas em texto simples.
12. Telemóvel: ver/copiar a password no painel inferior.

## 5. Guias (“Aprender esta página”)

- 31 guias, 106 passos. Conteúdo em `src/lib/guias.ts`; motor em `components/GuiaSistema.tsx`.
- Cada passo aponta para um texto visível (ou `aria-label`/`title`/seletor `data-guia`).
- Teste de estrutura: `src/lib/guiasEstrutura.test.ts`.
- Verificação ao vivo: os 106 alvos têm de existir no ecrã correspondente (ver `docs/QA-GUIAS.md`).

## 6. Verificação automática

```bash
npm test          # 30 grupos de testes
npm run build     # build de produção
```

QA no navegador: `qa-merge.html` (clientes fantasma) — ver `docs/QA-FANTASMAS.md`.
