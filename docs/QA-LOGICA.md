# QA — lógica (invariantes)

36 regras. A galeria do gabinete (`#/gabinete/gallery`) reutiliza o guia `gabinete`, por isso não tem chave própria em `guias.ts`.

Regras que a app tem de cumprir **sempre**. Cada uma tem um teste que falha se
a regra for quebrada. Correr tudo: `npm test` (ou `npx tsc --noEmit` primeiro).

| # | Regra | Onde | Teste |
|---|---|---|---|
| 1 | Só o **mesmo NIF identificável** agrupa/funde clientes: 9 dígitos, checksum válido, sem `123456789`/`999999990`/dígitos repetidos | `lib/nif.ts`, `lib/mapaClientes.ts`, `lib/empresasDedupe.ts`, `lib/empresas.ts` | `nif.test.ts`, `mapaClientes.test.ts`, `empresasDedupe.test.ts` |
| 2 | Um NIF com erro de digitação **nunca** esconde outro cliente dos mapas | `clientesUnicos` | `mapaClientes.test.ts` |
| 3 | Trocar de empresa repõe **todos** os simuladores gravados (10), incluindo Aquisição | `App.tsx` (`loadEmpresaIntoState`) | `simsPersistencia.test.ts` |
| 4 | Cliente novo **não herda** nenhum simulador do anterior | `App.tsx` (`seedFreshFromProfile`) | `simsPersistencia.test.ts` |
| 5 | Fundir fichas fantasmas **move** tarefas, obrigações, cofre e restantes registos; não os deixa órfãos | `Gabinete.tsx` (Cofre), `lib/dedupeAcao.ts` | `obrigacoesUi.test.ts`, `fantasmas.test.ts` |
| 6 | Nenhuma obrigação é movida de coluna por esconder um pilar (atribuição legada estável) | `Gabinete.tsx` (`legadoDe`) | manual + `mapaCelulas.test.ts` |
| 7 | Pilar trimestral só grava em **mar/jun/set/dez**; clicar noutro mês avisa e não cria duplicados | `lib/mapaCelulas.ts` | `mapaCelulas.test.ts` (Q, R, S) |
| 8 | Agenda: mudar de mês não cria datas impossíveis (31 de fevereiro); "Hoje" escolhe o dia real | `lib/agendaCalendario.ts` | `agendaCalendario.test.ts` |
| 9 | "+N mais" na agenda conta exatamente os itens escondidos (2 por tipo) | `lib/agendaCalendario.ts` | `agendaCalendario.test.ts` |
| 10 | Editar uma tarefa preserva responsável, recorrência, tags, autoria e `createdAt` | `lib/tarefaEdit.ts` | `tarefaEdit.test.ts` |
| 11 | Restauro de backup **junta**: repõe empresas em falta, definições do escritório e `meta`; não apaga nada | `lib/backupGabinete.ts` | `backupGabinete.test.ts` (I, K) |
| 12 | `deletedAt` só se preserva quando a cópia é do **mesmo** gabinete | `preservarLixeira` | `backupGabinete.test.ts` (J) |
| 13 | Apagar definitivamente um cliente leva os registos ligados (tarefas, obrigações, cofre, documentos…) | `lib/lixeira.ts`, `purgarClienteDefinitivo` | `lixeira.test.ts` |
| 14 | Cofre: a passphrase é confirmada antes de cifrar e validada contra uma entrada existente; erro limpa a sessão | `Gabinete.tsx` | manual (cifra/decifra) + `cofreCrypto.test.ts` |
| 15 | Entradas do cofre com sites diferentes não são "duplicadas" apagáveis | `lib/cofreDedupe.ts` | `cofreDedupe.test.ts` |
| 16 | Cargo personalizado apagado **não** promove a contabilista | `lib/permissions.ts` | `permissions.test.ts` |
| 17 | Filtro Gestor compara nomes inteiros (não substring: Ana ≠ Joana) | `lib/mapaClientes.ts` | `mapaClientes.test.ts` |
| 18 | SS de independente tem **um** teto (12×IAS) sobre a base total | `lib/enquadramento2026.ts` | `enquadramento2026.test.ts` (E) |
| 19 | 1.º ano de atividade: SS de independente isenta (art. 164.º) | idem | idem (F) |
| 20 | IRC simplificado inclui subsídios à exploração a 30% | idem | idem (G) |
| 21 | TA de viaturas usa os limites legais (`<37.500`, `<45.000`) | `lib/previsaCalc.ts` | `previsa.test.ts` (E2) |
| 22 | PAC e derramas usam a mesma base (lucro após prejuízos) | `lib/previsaCalc.ts` | manual + cálculo |
| 23 | 3.º PPC compara com o IRC liquidado, não com TA | `lib/previsaCalc.ts` | `previsa.test.ts` |
| 24 | Tabela de IMT regional escala limites **e** deduções (sem saltos) | `lib/imt.ts` | `imt.test.ts` (I) |
| 25 | Caminhos do AI Contabilista não tocam no protótipo (`__proto__`/constructor) | `ai/actions.ts` | `aiActions.test.ts` |
| 26 | Testes de IVA trimestral correm mesmo (sem `process.exit` a meio) | `mapaCelulas.test.ts` | execução completa |
| 27 | TA e amortização usam o custo com o IVA **não dedutível** (preço líquido + IVA não recuperado) | `lib/viaturas.ts` | `viaturas.test.ts` |
| 28 | Financiamento: desembolso e capital com IVA; custo líquido = bruto − IVA recuperado | `lib/viaturasFinanciamento.ts` | `viaturasFinanciamento.test.ts` |
| 29 | PPC = 80% do IRS do ano (não 25%) e dependentes abatem ao IRS do gerente | `lib/fiscal.ts` | `fiscal.test.ts` (A, J) |
| 30 | Mínimo de existência (14×SMN + dependentes) limita o IRS anual do salário | `lib/salario.ts` | `salario.test.ts` (I) |
| 31 | Empresas com o **mesmo nome** e NIFs diferentes são o mesmo cliente (pessoas com o mesmo nome e NIFs diferentes não) | `lib/mapaClientes.ts`, `lib/empresasDedupe.ts` | `mapaClientes.test.ts`, `empresasDedupe.test.ts` |
| 32 | Antes de fundir, tarefas/obrigações/cofre das cópias já aparecem na ficha que fica, e as obrigações ativas são a união das cópias | `resolverClientesEmRegistos`, `unirObrigacoesAtivas` | `mapaClientes.test.ts` |
| 33 | Ao fundir NIFs diferentes, o NIF alternativo fica registado (`nifsAlternativos` + nota) — nunca desaparece sem rasto | `fundirFichas`, `juntarEmpresas` | `gabineteMerge.test.ts`, `empresasDedupe.test.ts` |
| 34 | Imagens do cofre são comprimidas (≤300 KB) e cifradas (AES-GCM); nunca vão em claro para o storage/Firestore | `lib/cofreImagem.ts`, `lib/cofreCrypto.ts` | `cofreImagem.test.ts`, `cofreCrypto.test.ts` |
| 35 | Uma entrada só com imagem não é “vazia” (não é apagada pelo “Limpar vazias”) e conta como conteúdo na deduplicação | `isCofreVazia`, `lib/cofreDedupe.ts` | `cofreDedupe.test.ts` |
| 36 | O cofre atualiza na hora após guardar/apagar (também offline), sem esperar pelo snapshot | `useGabineteCofre`, `notificarAtualizacaoLocal('cofre')` | verificação no browser |

## O que ainda depende da contabilista

Ver `docs/AUDITORIA-FISCAL-PENDENTE.md` → secção **Revisão de lógica — 03-12-2026**.
Nada dessas matérias foi alterado sem validação (comparação ENI/Lda, PPC a 25%,
IRS Jovem mensal, mínimo de existência, IVA trimestral no quadro, IVA de
viaturas comerciais, crédito de IVA, limite dos 75% por ano).

## Como verificar sem browser

```bash
npx tsc --noEmit
for f in src/lib/*.test.ts src/lib/deck/*.test.ts functions/*.test.ts; do node --import tsx "$f" || exit 1; done
```

## Como verificar no browser (produção)

1. `#/gabinete/agenda` → escolher dia 31, avançar até fevereiro: nunca mostrar
   "31 de fevereiro"; o painel diz "Seleciona um dia".
2. "Hoje" → dia destacado = dia real.
3. `#/gabinete/cofre` → sem botões de duplicados: as cópias escondem-se sozinhas na lista e os registos passam para a ficha que fica.
4. `#/empresas` → trocar de empresa → `#/aquisicao`: valores do cliente novo,
   não do anterior.
5. `#/office-settings` → Backup → exportar, apagar um registo e restaurar:
   o registo volta e as empresas não desaparecem.
| 37 | Custos Diferidos persiste por cliente (não se perde ao trocar) e entra no histórico/gating | `lib/custosState.ts`, `App.tsx`, `simSummary.ts`, `simRequired.ts` | `custosState.test.ts`, `simsPersistencia.test.ts` |
| 38 | Aquisição entra no sistema (SIM_VIEWS, gating, histórico, impressão, restauro) | `simSummary.ts`, `simRequired.ts`, `App.tsx`, `SimulatorPrint.tsx` | `custosState.test.ts`, `simsPersistencia.test.ts` |
| 39 | Backup com `meta` sem id é aceite; restauro vence pelo `updatedAt` maior | `backupGabinete.ts` | `backupGabinete.test.ts` (L, M) |
| 40 | Calendário fiscal e tarefas mantêm-se visíveis com cliente ativo; datas em hora local | `Gabinete.tsx`, `gabinete.ts` | verificação no browser |
| 41 | Cofre no telemóvel tem os mesmos campos do desktop; "Limpar vazias" exige permissão | `Gabinete.tsx` | verificação no browser |
| 42 | Quota de imagens conta o base64 guardado; falha de quota mostra erro em vez de perder dados | `Gabinete.tsx`, `storage.ts`, `gabinete.ts` | `cofreImagem.test.ts` |
| 43 | Duplicados fundem-se sozinhos (sem botões): grupos fortes do gabinete e da carteira ao abrir; cópias do cofre escondidas na lista | `Gabinete.tsx`, `EmpresasList.tsx` | verificação no browser + `fantasmas.test.ts`, `empresasDedupe.test.ts` |
| 44 | Imagem gere-se no painel (adicionar/substituir/eliminar sem Editar); eliminadas vão para a reciclagem do cofre (restaurar/apagar) | `Gabinete.tsx`, `lib/cofreImagem.ts` | `cofreImagem.test.ts` + verificação no browser |
| 45 | Todos os passos dos 31 guias apontam para texto/seletor que existe mesmo no código (inclui `[data-guia]`, `[data-view]` dinâmico e rotas dos destinos da ajuda) | `guiasAlvos.test.ts` | `guiasAlvos.test.ts` |
| 46 | Ajuda do AI Contabilista sem instruções falsas: sem botões removidos, sem textos trocados (IMT, pacote, Lixeira) | `arvoreAjuda.ts` | `arvoreAjuda.test.ts` + revisão 04-12-2026 |
| 47 | Uma obrigação feita num sítio está feita em todos: chave `cliente+família+período` (modelo22≡modelo44, dossier≡saft; pilar manda sobre tipo), propagação para registos e tarefa espelho, e a campainha não avisa nem duplica | `lib/obrigacaoIdentidade.ts`, `lib/obrigacaoEstado.ts`, `notificacoes.ts`, `Gabinete.tsx` | `obrigacaoIdentidade.test.ts` + QA no browser (7/7) |
| 48 | Só aparecem clientes da Lista de Empresas em mapas, listas, contadores e na campainha; fichas órfãs ficam na Lixeira | `lib/mapaClientes.ts`, `Gabinete.tsx`, `TopBarGlobal.tsx`, `CommandPalette.tsx` | `orfas.test.ts` + QA no browser |
| 49 | IUC/IMI por cliente: lista de veículos/prédios gera alertas anuais pelas datas legais (IUC 2026 = mês da matrícula; 2027 = outubro ou jul+out; 2028+ = abril; IMI = maio, maio+nov, maio+ago+nov), com ids determinísticos e remoção ao apagar o encargo | `lib/encargosAnuais.ts`, `lib/encargosAlertas.ts`, `VisaoGeralView.tsx` | `encargosAnuais.test.ts` + QA no browser (7/7) |
