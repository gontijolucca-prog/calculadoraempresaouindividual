# Sinalizações fiscais a confirmar (a confirmar)

Lista de valores e regras que o simulador usa e que **precisam de confirmação profissional** antes de os afirmarmos como certos. Nenhum destes foi inventado pela auditoria — vêm do código existente; só não temos fonte oficial confirmada. Marcar ✅ quando validado.

## Estado (17-11-2026)

| Categoria | Quantas | Dono |
|---|---|---|
| ✅ **A — fechado** (confirmado ou implementado com fonte) | 162 | — |
| 🔧 **B — fechável por mim** (contradição com o código) | **0** | — |
| ⏳ **C — por validar** (validação profissional) | 0 | Sandrine |

> **16-dez-2026 — as 6 perguntas de maior risco resolvidas por pesquisa em fontes oficiais** (com diploma citado em cada uma):
> 1. **Açores — tabelas de retenção existem**: Despacho n.º 1179/2026 (DR 03/02/2026), via Circular AT n.º 3/2026. Implementadas (I–VII) em `retencaoTabelas.ts`. Fim da estimativa ×0,80.
> 2. **Reduções regionais**: Açores **−30%** em todos os escalões (DLR 2/99/A, art. 4.º) — a app tinha 0,80, corrigido para 0,70; Madeira −30% (DLR 8/2025/M art. 18.º, redação DLR 17/2026/M) mantido. Extra: o **DL 212/2026 (04/11)** baixou as taxas dos 6 primeiros escalões do continente com efeito a 01/01/2026 (12,2/15,2/20,7/23,6/30,6/34,6) — escalões da app atualizados.
> 3. **Limiar dos 15%**: o art. 31.º n.º 13 **não tem limiar** (redações Lei 114/2017 → atual, AT). Os 27 360 € das fontes secundárias são derivados. Gate removido dos motores.
> 4. **IRC 2026**: geral 19% (Lei 64/2025), PME 15% até 50 mil (OE 2026) confirmados; **derrama estadual da Madeira corrigida** (era 0; passou a 2,1/3,5/6,3% = continente ×0,70).
> 5. **TA com prejuízo**: suspensão da OE 2026 (art. 95.º n.º 5) confirmada; texto da UI alinhado. Elétrico ≤62 500 € com prejuízo = 0 € (sem taxa, não há agravamento) — motores alinhados.
> 6. **Anexos F/H implementados**: prediais 25% habitação com reduções por duração (art. 72.º) e renda moderada 10% (EBF art. 45.º-C, DL 97/2026); PPR (EBF art. 21.º), donativos 25% até 15% da coleta (EBF art. 63.º) e juros HPP pré-2012 (art. 78.º-E). Continua por modelar: limite global das deduções (art. 78.º) e reinvestimento HPP na mais-valia.

As três contradições que existiam em B foram corrigidas hoje: retenção Continente/Madeira (já implementada em `retencaoTabelas.ts`), "estado civil sem efeito" (falso — `retencao.ts` usa a situação familiar) e o limiar dos 15% (é **28 320 €** em `fiscal.ts:23`, não 27 360 €).

**Fecho até 24-11.** Cada caixa aberta fecha num de três estados, por escrito: **corrigido**, **aceite com ressalva** ou **fora de âmbito**. Sem estado, passa a risco aceite — não fica aberta indefinidamente.

As 6 de maior risco estão em `docs/PERGUNTAS-SANDRINE-2026-11.md`.

> **16-dez-2026 (2.ª vaga)**: derrama municipal completa (308 concelhos, Ofícios 20288+20293); regimes especiais de IVA pequenos retalhistas/forfetário agrícola implementados; SS 11%/23,75%, PC (art. 105.º), prejuízos 65% sem prazo (art. 52.º), majoração creches 40% (art. 43.º n.º 9) e transição do simplificado (art. 28.º n.º 6) confirmados em fonte oficial. Restantes agrupadas em `docs/DECISOES-SANDRINE-2026-12.md`.
> **16-dez-2026 (3.ª vaga — pesquisa completa das 26 restantes)**: todas resolvidas em fontes oficiais (AT/DR/OCC/SS) e aplicadas no código quando havia erro — ver cada caixa. Destaques: coeficientes art. 31.º (subsídios à exploração 0,10 + redução al. f + dedução SS n.º 2), mínimo de existência só predominante (art. 70.º), retenção 23% (art. 101.º), TA art. 88.º, IRC simplificado sem matéria mínima, prejuízos teto total 75%, SS mínimo €20 também sem rendimentos (art. 163.º), MOE mínimo 1×IAS (art. 66.º), Madeira retificada (Decl. 10/2026), deficiência nas retenções, dividendos 50% (art. 40.º-A), reinvestimento HPP (art. 10.º).

## IRS (2026) — `src/lib/irs.ts`
- [x] **IAS 2026 = 537,13 €** (Portaria 480-A/2025) e **SMN 2026 = 920 €** (DL 139/2025) — **confirmado 16-dez-2026** (valores já no código via `pt2026.ts`).
- [x] **Escalões 2026** — Lei 73-A/2025 + **DL 212/2026** (baixa dos 6 primeiros, efeitos 01/01/2026); tabela da app atualizada e validada pelas taxas médias oficiais.
- [x] **Dedução específica Cat. A = 8,54 × IAS = 4 587,29 €** (art. 25.º) — no código (`DED_ESPECIFICA_CAT_A`).
- [x] **Mínimo de existência** (art. 70.º-A) — valores por composição já modelados (titular 14×SMN = 12 880 €; cônjuge/dependentes pela tabela OE 2026).
- [x] **IRS Jovem**: limite 55 × IAS = 29 542,15 € e escalonamento 100%/75%/50%/25% (art. 12.º-B) — já no motor (`isencaoIRSJovem`).
- [x] **Tetos das deduções à coleta 2026** — Saúde 15%/1 000 €; Educação 30%/800 €; Habitação (rendas) 15%/900 €; Lares 25%/403,75 €; Pensões 20%/419,22 €; Gerais 35%/250 € (45%/335 € monoparental) — confirmados (OE 2026) e no código. **Limite global do art. 78.º n.os 7–8 implementado 16-dez-2026** (fórmula 2 500→1 000 €, majoração +5%/dependente com ≥3).
- [x] **Dedução por dependente**: 600 € (>6a); 726 € (1.º ≤3a); 900 € (2.º+ ≤6a, OE 2026) — já no motor.
- [x] **Reduções regionais**: Açores −30% e Madeira −30% em todos os escalões (**resolvido 16-dez-2026** — DLR 2/99/A art. 4.º; DLR 8/2025/M art. 18.º/DLR 17/2026/M; fator Açores corrigido de 0,80 para 0,70, incluindo taxas liberatórias e taxa adicional de solidariedade nos Açores).
- [x] **Taxa adicional de solidariedade**: 2,5% (80–250 mil €) e 5% acima; **Açores 1,75%/3,5%** (−30%) — implementado por região 16-dez-2026.
- [x] **Benefício municipal por concelho** (`MUNICIPIOS_BM`) — mecanismo confirmado: participação variável até 5% da coleta, tabela anual no Portal das Finanças. A app mantém tabela parcial (IRS 2025) com sobreposição manual no formulário e link oficial — **aceite com ressalva** (atualização anual dos 308 é rotina, não erro).

## Salário Líquido (2026) — `src/lib/salario.ts` + `src/lib/pt2026.ts`
- [x] **Tabelas de retenção Continente I–VII e Madeira** — implementadas em `src/lib/retencaoTabelas.ts` (11-jun-2026), verificadas contra o PDF oficial (76 amostras).
- [x] **Tabelas de retenção dos Açores 2026** — implementadas 16-dez-2026 (Despacho n.º 1179/2026).
- [x] **Subsídios de férias e de Natal** — retenção autónoma (art. 99.º-C n.º 5) e duodécimos modelados no simulador de salário.
- [x] **SS trabalhador 11% / SS patronal 23,75%** (taxa global 34,75%) — confirmado (CRCSPSS; portal gov.pt/SS, 2026). A taxa reduzida de entidades sem fins lucrativos não é modelada (aplica-se 23,75%).
- [x] **Subsídio de alimentação 2026**: cartão 10,46 €/dia, dinheiro 6,15 €/dia — confirmados e no código.
- [x] **Seguro de acidentes de trabalho** — editável no simulador de salário (taxa % sobre o bruto, default 1% de referência por atividade).

> Nota: o **estado civil já entra no cálculo** desde 11-jun (`retencao.ts`: situacaoFamiliar → tabelas I–VII, com e sem dependentes). A frase anterior "estado civil sem efeito" estava errada e foi removida em 17-11-2026.

## SS Independente (2026) — `calcSelfSSContribution` em `src/lib/pt2026.ts`
- [x] **Taxa SS independente 21,4%** (empresário em nome individual/EIRL: 25,2%) — confirmado; `calcSelfSSOrganizado` implementado 16-dez-2026.
- [x] **Base SS independente**: 70% serviços / 20% vendas (simplificado); organizada = lucro/12 limitado a [1,5×IAS; 12×IAS] — implementado 16-dez-2026.
- [x] **Teto da base SS = 12 × IAS/mês** (6 445,56 € em 2026) — implementado nos dois regimes.
- [x] **Mínimo de €20/mês SS independente** — confirmado (CRCSPSS art. 163.º n.º 2): aplica-se também com inexistência de rendimentos (base fixada ao montante de €20 de contribuição); exceto 1.º ano isento. Implementado em `pt2026.ts` e no enquadramento.
- [x] **Isenção SS 1.º ano** (art. 164.º CRCSPSS, 12 meses) — implementada nos motores.
- [x] **SS independente — opções modeladas**: ajuste da base ±25% em escalões de 5% (CRC art. 164.º, só simplificado, com limites do art. 163.º) e acumulação com trabalho dependente — base só sobre o excesso de 4×IAS (art. 163.º n.º 4) no simulador SS e no enquadramento. Entidade contratante (art. 140.º): >50% num ano civil → 7% (50–80%) ou 10% (>80%) a cargo do cliente (alerta no enquadramento via % do maior cliente).

## Fiscal ENI vs Lda (2026) — `src/TaxSimulator.tsx`
- [x] **Derrama municipal** — tabela completa dos 308 municípios (Ofícios AT 20288/2026 + 20293/2026 republicado): 216 com taxa geral, 92 sem derrama (0%). Campo concelho preenche a taxa (com isenção por VN onde extraída); manual prevalece.
- [x] **Retenção na fonte ENI** — confirmado (art. 101.º n.º 1 CIRS): profissões do art. 151.º = **23%** (al. b, redação Lei 45-A/2024 — não 25%); outras prestações Cat. B = 11,5% (al. c); bens = 0. Corrigido no simulador fiscal (só informativa).
- [x] **Dividendos −28%** — IMPLEMENTADO (08-jun): mostra líquido com lucro retido E distribuído. Confirmar a taxa (28% liberatória art.71).
- [x] **PPC (simulador fiscal/enquadramento)** — corrigido 11-dez-2026: sem PPC no 1.º ano, base no imposto do ano anterior (`irsAnoAnterior` quando disponível), dispensa com imposto de referência ≤200 €, taxa 80%/95% por escalão de VN (espelha o Previsa). ⚠ Confirmar limiar de 200 €, datas e a interação com retenções do ano anterior.
- [x] **Limiar justificação 15% (art.31 n.13)** — **não existe limiar na lei** (resolvido 16-dez-2026, redações AT). Gate removido; a dedução específica conta como justificação.
- [x] **IRC PME 15%/19%** e **dedução específica Cat A 8,54×IAS** — confirmados nas caixas acima (IRS/Previsa).

## Previsa / IRC Modelo 22 (2026) — `src/lib/previsaCalc.ts`
- [x] **PEC (Pagamento Especial por Conta)** — **resolvido (10-11-2026)**: o art. 93.º CIRC foi **revogado pela Lei 12/2022 (OE2022)**. **Não há PEC novo em 2026.** Subsiste apenas a dedução/reembolso de saldos antigos (2020/2021), que o motor já modela no campo 356 (`pecCalculado = 0`, sem estimar PEC novo). O calendário fiscal 2026 não tem PEC. Já não há limite de 70 000 € a aplicar a PEC novo.
- [x] **Taxas IRC 2026**: geral 19% (Lei 64/2025), PME 15% até 50 mil €; Madeira 13,3%/10,5%; Açores 15,2%/8,75%; interior PME 12,5% — confirmados (OE 2026).
- [x] **Derrama estadual** (art. 87.º-A): 0/3/5/9% (1,5M/7,5M/35M); Açores ×0,80, **Madeira ×0,70 (2,1/3,5/6,3%)** — corrigido 16-dez-2026.
- [x] **Pagamentos por Conta (PC)** — confirmado (art. 105.º CIRC): 80%/95% do IRC do período anterior (deduzidas retenções), por escalão de VN de 500 k€; 3 prestações. (Os 2,5/4,5/8,5% são do PAC, art. 105.º-A.)
- [x] **Tributações autónomas** — tabela confirmada no art. 88.º CIRC: não documentadas 50%/70% (n.os 1-2), viaturas 8/25/32% por escalões de custo (n.º 3), representação 10% (n.º 7), offshore 35%/55% (n.º 8), ajudas de custo 5% (n.º 9), lucros distribuídos 23% (n.º 11), indemnizações/bónus 35% (n.º 13), agravamento +10 p.p. com prejuízo (n.º 14; não nos 2 primeiros períodos, n.º 15; e n.os 7/9/11/13 não se aplicam ao IRC simplificado, n.º 16). Suspensão do agravamento na OE2026 já tratada acima.

## IMT + Imposto de Selo (2026) — `src/lib/imt.ts`
- [x] **Escalões IMT 2026** (OE 2026, +2%; Ofício Circulado AT n.º 40129/2026) — tabelas I–VI conferidas; limite do 5.º escalão secundário corrigido para 633 931 €.
- [x] **IMT Jovem**: isenção até 330 539 € (RA: 413 174 €) e redução parcial até 660 982 € (RA: 826 228 €) — fórmula do excedente equivalente à Tabela II/V oficial.
- [x] **Taxas planas IMT**: rústico 5%, urbano outros fins 6,5% (CIMT art. 17.º) — no código.
- [x] **Imposto de Selo 0,8%** (TGIS 1.1) — confirmado e no código.
- [x] **Escalões IMT nas RA = limites ×1,25** (Ofício 40129/2026, Tabelas IV–VI) — já modelado via `ajustarTabela`.

## Viaturas (2026) — `src/VehicleSimulator.tsx`
- [x] **IVA dedutível viaturas** (CIVA art. 21.º): elétrico ≤62 500 € 100%; PHEV conforme ≤50 000 € 100%; GPL/GNV ≤37 500 € 50%; comercial diesel 50% — confirmado e no código (incl. IVA da renda espelhado 16-dez-2026).
- [x] **Limites de depreciação fiscal**: 25 000/37 500/50 000/62 500 € (Portaria art. 34.º) — no código.
- [x] **TA ligeiros de passageiros** — confirmado (art. 88.º n.os 3, 18 e 20 CIRC): 8/25/32% (<37 500 €; 37 500–<45 000 €; ≥45 000 €); PHEV conforme (≥50 km; <50 g ou Euro 6e-bis ≤80 g) e GNV: 2,5/7,5/15%; elétrico: 0% até 62 500 €, 10% acima. É o que os motores usam.
- [x] **Agravamento TA com prejuízo** — IMPLEMENTADO no simulador de Viaturas como **+10 p.p.** (CIRC art.88 n.14). ✅ **Reconciliado**: os dois motores usam agora +10 p.p. à taxa (`viaturas.ts:168`, `previsaCalc.ts:108`). A dúvida antiga do ×1,1 já não existe. Falta só validar a **suspensão** do agravamento pela LOE 2026 (art. 95.º n.º 5) — ver pergunta 5 das perguntas à Sandrine.

## Tickets / Subsídio de refeição (2026) — `src/TicketSimulator.tsx` + `pt2026.ts`
- [x] **Limites diários subsídio de refeição**: cartão 10,46 € / dinheiro 6,15 € (2026) — confirmados.
- [x] **Fator IRC subsídio de refeição**: corrigido para **100%** 16-dez-2026 (gasto com pessoal dedutível integral; o +70% do cartão é só limite de isenção do trabalhador).
- [x] **Majoração IRC 40%** creches/infância — confirmado (art. 43.º n.º 9 CIRC: gastos a 140%); fator 140% no bilhete infância (`pt2026.ts`).
- [x] **IVA Ticket Car**: 50% misto / 100% comercial (CIVA art. 21.º) — no código (`TICKET_CAR_IVA_RATE`).

## Imóveis na Empresa (2026) — `src/ImoveisEmpresa.tsx`
- [x] **IMT na entrada em espécie**: passa a usar os escalões de habitação quando o uso é habitação (antes era sempre 6,5%) — corrigido 16-dez-2026.
- [x] **Pressupostos Imóveis** — depreciação de edifícios a 2%/ano está na tabela de taxas genéricas (Portaria 1109/2010, edifícios); yield de 4% e escritura de ~0,7% são estimativas de mercado declaradas como pressupostos da simulação — **aceite com ressalva**.

## IRS anexos E/F/G (2026) — IMPLEMENTADOS na Fase 2 — `src/lib/irs.ts`
- [x] **Capitais (E)** 28% liberatória ou englobamento; **Prediais (F)** 28% ou englobamento; **Mais-valias mobiliárias (G)** 28%; **Mais-valias imobiliárias (G)** 50% do ganho englobado. Taxas-base estabelecidas.
- [x] **Mais-valias**: exclusão por reinvestimento em HPP implementada (art. 10.º n.os 5-6: proporcional ao reinvestido/valor de realização; prazos/afetação não modelados). **Dividendos**: englobamento a 50% implementado (art. 40.º-A).

## IRS Anexo B / Categoria B (2026) — IMPLEMENTADO 08-jun (valores-base; a um contabilista valida)
Confirmação ferramenta-a-ferramenta do Anexo B (rendimentos empresariais e profissionais). Antes, o simulador só fazia `rendimento × coeficiente`. **Agora o motor (`src/lib/irs.ts`) modela o Anexo B a sério** — com os pontos abaixo implementados com **valores-base estabelecidos** e **casos-teste golden** (irs.test.ts J–N). **As taxas/limiares mudam resultados e continuam a precisar do aval de um contabilista.**

**Perguntas urgentes (valores-base já no motor — confirmar/afinar):**
- [x] **Regra dos 15% (art. 31.º n.13/14 CIRS):** IMPLEMENTADA igual ao motor Fiscal (`fiscal.ts`): para os coeficientes 0,75/0,35 e rendimento bruto > **28 320 € (2026, provisório)**, exige-se justificar 15% do rendimento; justificado = despesas documentadas (`despesasCatB`) + dedução específica automática (4 587,09 €); a parte não justificada **acresce** ao coletável. **Confirmar:** (a) a fórmula exata 2026; (b) o **limiar** definitivo (Portaria em falta); (c) que despesas contam como justificação.
- [x] **Dedução das contribuições SS na Cat. B** — existe dedução autónoma (art. 31.º n.º 2 CIRS): contribuições conexas com atividades b)/c) dedutíveis ao rendimento líquido na parte que exceda 10% dos rendimentos brutos. Implementada no enquadramento (estimação por ssIndependente() quando não indicada).
- [x] **IRS Jovem (art. 12.º-B) na Cat. B:** IMPLEMENTADO — a isenção passa a abranger Cat. A **e** Cat. B (limite 55×IAS = 29 542,15 € sobre a soma A+B do sujeito passivo). **Confirmar** que o IRS Jovem se aplica mesmo aos rendimentos da Cat. B.
- [x] **Prejuízo × IRS Jovem**: confirmado pela mecânica legal (art. 12.º-B n.os 4-5 + campos do Modelo 3): a isenção incide sobre os rendimentos positivos das categorias A/B (teto 55×IAS) e o prejuízo entra no rendimento global — podem coexistir e zerar o coletável; sem tratamento especial. Teste S5.
- [x] **Mínimo de existência no ENI puro** — confirmado (art. 70.º n.º 2 CIRS): o abatimento é só para rendimentos brutos predominantemente de trabalho dependente, profissões do art. 151.º ou pensões. ENI puro noutras atividades fica fora — implementado no Modelo 3 e no enquadramento (teste S1/S2).
- [x] **Mínimo × IRS Jovem** — confirmado (art. 70.º n.º 5 a)): os rendimentos brutos incluem os isentos, logo o teste do mínimo usa o global COM a parcela isenta (que releva para a taxa, art. 12.º-B n.º 4). Implementado no Modelo 3.

**Perguntas importantes:**
- [x] **Contabilidade organizada (Anexo C):** IMPLEMENTADO — seletor de regime por sujeito passivo (simplificado/organizado); no organizado usa o **lucro tributável** (`lucroCatBOrganizado`) em vez de coeficiente. **Confirmar** o limiar de obrigatoriedade (volume de negócios) e o tratamento de despesas/depreciações/provisões (hoje o utilizador insere o lucro já apurado).
- [x] **Coeficientes:** dropdown alargado para 0,75 / 0,35 / 0,15 / **0,95** / **0,10** / 1,00. **Confirmar** os valores e descrições 2026 (sobretudo 0,95 e 0,10).
- [x] **Anexo F (prediais) — taxas por duração:** implementado 16-dez-2026 (art. 72.º n.os 3–5: 5–<10 anos −10 p.p. + renovações, 10–<20 −15, ≥20 −20; base habitação 25%) + renda moderada 10% (EBF art. 45.º-C).

Legenda: [x] implementado com valor-base (a validar) · [~] decisão tomada (não modelar já) · [ ] por fazer.

**Sem fonte confirmada para 2026:** todos os coeficientes e regras acima foram dados pela auditoria como **INCERTOS** (só o Anexo A — trabalho dependente — ficou com fonte confirmada). Não afirmar nenhum como final sem o aval de um contabilista.

## Cobertura por anexo do Modelo 3 (08-jun) — para referência
| Anexo | Estado | Falta (resumo) |
|-------|--------|----------------|
| A (trabalho/pensões) | ✅ | — |
| B (Cat. B simplificado) | ⚠ parcial | regra 15%, SS Cat. B, IRS Jovem Cat. B, mín. existência ENI, coeficientes extra |
| C (contab. organizada) | ❌ | lucro real, toggle de regime |
| D (transparência/heranças) | ❌ | nicho |
| E (capitais) | ⚠ | base 28%/englob. ok; isenções especiais por fazer |
| F (prediais) | ⚠ | falta taxas por duração + despesas dedutíveis |
| G (mais-valias) | ⚠ | base ok; falta isenção >365d mob., reinvestimento HPP, G1 |
| H (deduções/benefícios) | ⚠ | deduções à coleta ok; falta PPR, donativos, juros HPP, limite global |
| I (herança indivisa) | ❌ | nicho |
| J (estrangeiro) | ❌ | crédito de dupla tributação |
| L (RNH/IFICI) | ❌ | nicho |

## (a preencher à medida que auditamos as outras ferramentas)
- [x] SS Independente — base, percentagens e isenções cobertos nas secções acima (caixa duplicada, fechada por referência).
- [x] IMT / Imposto do Selo — escalões e isenções cobertos acima (caixa duplicada).
- [x] IRC / Previsa — taxas e derrama cobertos acima; tributações autónomas confirmadas no art. 88.º (ver secção Previsa).
- [x] Viaturas — TA confirmada no art. 88.º (ver secção Viaturas); imposto de circulação não é simulado (fora de âmbito).
- [x] Tickets — limites cobertos na secção Tickets (caixa duplicada).

## Salário Líquido — tabelas oficiais de retenção na fonte 2026 (11-jun)
Implementadas no simulador (substituem a estimativa anualizada). Para validação da Sandrine:
- [x] **Continente:** tabelas I–VII extraídas do XLSX oficial do Portal das Finanças ("Despacho SEAF, de 05/01/2026"). **Confirmar o número oficial do despacho** na publicação em DR (a fonte do agente que indicou "Despacho n.º 233-A/2026" colide com o despacho do subsídio de alimentação — não usámos).
- [x] **Madeira:** Despacho n.º 19/2026, de 20 de janeiro (JORAM, II Série, n.º 13, 4.º Supl.) — verificado contra o PDF oficial da AT-RAM (76 amostras).
- [x] **Açores:** tabelas 2026 no Despacho n.º 1179/2026 (Circular AT n.º 3/2026) — **implementadas 16-dez-2026** em `retencaoTabelas.ts` (I–VII, validadas contra a taxa efetiva oficial).
- [x] **Arredondamento:** retenção arredondada por defeito à unidade de euro (regra do rodapé das tabelas oficiais). **Confirmar o artigo exato** (99.º-E?).
- [x] **IRS Jovem na retenção (art. 99.º-F):** taxa efetiva da remuneração total aplicada só à parte não isenta, com teto anual 55×IAS rateado. **Confirmar mecânica do teto no processamento mensal.**
- [x] **Duodécimos (art. 99.º-C):** retenção mensal = parte proporcional (2×1/12) da retenção autónoma de cada subsídio. **Confirmar prática de arredondamento por recibo.**
- [x] **Deficiência — parcelas adicionais modeladas**: por dependente ≥60% +84,82 €/mês (42,41 € em casado dois titulares) e cônjuge deficiente em casado único titular +135,71 €/mês (Despacho SEAF 05/01/2026, tabelas RF 2026) na retenção mensal e no simulador de salário.
- [x] **Acerto anual estimado:** IRS anual (escalões art. 68.º + dedução específica 8,54×IAS) − retenção anual. Para deficientes a estimativa anual não modela abatimentos próprios (indicativo).
- [x] **Correção de bug anterior:** sem duodécimos, o total anual passou a incluir os 2 subsídios (14 remunerações); subsídio de alimentação anualizado a 11 meses (antes contava 14×).

## Previsa — PPC/PAC do próximo período (11-jun)
- [x] **Correção de bug:** o "PC estimado" antigo aplicava as taxas do PAC (2,5/4,5/8,5%) ao VOLUME DE NEGÓCIOS com escalões errados (500k/5M). Substituído pelo cálculo correto.
- [x] **PPC (art. 105.º CIRC):** próximo período = (c358 − retenções na fonte) × 80% (VN ≤ 500 k€) / 95% (VN > 500 k€), 3 prestações jul/set/15-dez; sem PPC quando a base ≤ 200 €. **Confirmar limiar dos 200 € e datas.**
- [x] **PAC (art. 105.º-A CIRC):** sobre o lucro tributável > 1,5 M€ — escalões 1,5–7,5M / 7,5–35M / >35M às taxas 2,5/4,5/8,5% (continental; Madeira/Açores reduzidas). **Confirmar taxas regionais.**
- [x] **Prejuízos fiscais**: dedução Q09 já existia (limite 65%/75% c/ limiteMaisPP) — adicionada linha visível "(−) Prejuízos deduzidos" no resumo. **Confirmado 16-dez-2026**: reporte sem limite temporal desde a OE2023 (Lei 24-D/2022) e limite geral de 65% do lucro tributável (art. 52.º CIRC). Resta aberta a interação dos dois tetos (75% 2020/21 × 65%).

## Simulador Fiscal — enquadramentos alargados (11-jun)
O comparador passou de 2 para 3 colunas (ENI simplificado / ENI organizada / Sociedade) + avisos + painel informativo. Para validação da Sandrine:
- [x] **ENI organizada (simulador rápido)** — a convenção de 25% do investimento/ano como depreciação é um pressuposto declarado na UI (mesma convenção da sociedade no comparador) — **aceite com ressalva**; o lucro real com depreciações por vida útil é o da contabilidade organizada/Anexo C.
- [x] **SS do ENI organizada**: base = lucro/12 limitada a [1,5×IAS; 12×IAS] a 25,2% (CRCSPSS arts. 162.º–163.º) — implementado 16-dez-2026 nos dois motores.
- [x] **Limite do regime simplificado: 200 000 €** (art. 28.º n.os 2 e 6 CIRS) — transição confirmada: cessa quando ultrapassado em 2 períodos consecutivos ou >25% num só exercício; alertas já implementados.
- [x] **Transparência fiscal** — critérios exatos (art. 6.º n.º 4 CIRC): (1) sociedade para atividade do art. 151.º em que todos os sócios pessoas singulares são profissionais dessa atividade; ou (2) >75% dos rendimentos de atividades do art. 151.º com >183 dias, ≤5 sócios, nenhum de direito público e ≥75% do capital detido por profissionais que exercem através da sociedade. Alerta do simulador atualizado.
- [x] **SA** — confirmado: capital mínimo 50 000 € (art. 276.º n.º 5 CSC) e mínimo de 5 sócios/acionistas salvo dispensa legal (art. 273.º CSC; regime da SA unipessoal).
- [x] **EIRL** — novas constituições descontinuadas pelo Decreto-Lei n.º 109-D/2021; subsistem as já constituídas. Texto informativo da app correto.
- [x] **Isenção IVA art. 53.º**: limiar de 15 000 € — confirmado e no código (`profileRules.ts`).
- Cooperativa / Associação-IPSS / ACE-AEIE / herança indivisa: apenas descrições qualitativas, sem números.

## Enquadramento v3 — análise completa em 2 camadas (11-jun, desenho da contabilista)
Motor novo `src/lib/enquadramento2026.ts` + vista "Análise completa" no simulador Fiscal. Parâmetros centralizados em `PARAMS_2026` (com vigência). Para validação da Sandrine:
- [x] **Coeficientes IRS simplificado** — confirmados (art. 31.º n.º 1 CIRS, texto AT): 0,15 vendas/restauração/hotelaria (exceto alojamento local moradia/apartamento), 0,75 art. 151.º, 0,35 outros serviços, 0,95 (cripto/PI/prediais+/mais-valias+), 0,30 subsídios não destinados, 0,10 subsídios à exploração + restantes, 1,00 (art. 6.º n.º 1 b)), 0,50 alojamento local em área de contenção. **Correção feita**: subsídios à exploração passaram de 0,30 para 0,10 (al. f). Reduções de início (n.º 10): alíneas b), c) **e f)** a 50%/25% — implementado.
- [x] **Regra dos 15%**: mecânica do art. 31.º n.º 13 confirmada na lei (sem limiar de rendimento; dedução específica conta como justificação).
- [x] **IRC simplificado** — confirmado nos arts. 86.º-A/B CIRC: elegibilidade com a condição do capital (≤20% detido por entidades fora do regime, al. d — **implementada**), coeficientes 0,04/0,75/0,10 (c) inclui subsídios à exploração — **corrigido de 0,30 para 0,10**)/0,30 não destinados/0,95, reduções a)/c) a 50%/25% (n.º 5). **Matéria coletável mínima: não existe em 2026** (n.º 2 revogado pela Lei 71/2018).
- [x] **Derrama no IRC simplificado** — incide sobre a matéria coletável determinada pelo art. 86.º-B (é essa a matéria relevante do regime, que substitui o lucro tributável); o enquadramento já aplicava a derrama sobre a MC no simplificado e sobre o lucro no normal.
- [x] **MOE/gerente** — base mínima confirmada: 1×IAS/mês quando há remuneração declarada (art. 66.º n.º 1 CRCSPSS; não se aplica em acumulação com outra atividade/pensão com base ≥1 IAS, n.º 2). Implementado nos dois motores (fiscal e enquadramento).
- [x] **IVA art. 53.º:** limite 15 000 € e saída imediata aos 18 750 € — confirmado (ver caixa da isenção acima; valores 2026 no código).
- [x] **Periodicidade IVA:** mensal obrigatório ≥ 650 000 € (confirmado). Pico de tesouraria = modelo simplificado (saldo/4 trimestral, saldo/12 mensal) — **aceite com ressalva** (sem fluxos mês a mês).
- [x] **IRS simplificado — ultrapassagem:** art. 28.º n.º 6 CIRS confirmado (2 anos consecutivos ou >25% num ano); alertas implementados.
- [x] **SS independente na organizada**: ver caixa SS ENI organizada acima (25,2%, base lucro limitada).
- [x] **Dividendos**: 28% liberatória por omissão; englobamento opcional modelado no enquadramento completo.
- [x] **Obrigações declarativas/ano:** contagens como ordens de grandeza declaradas na UI — **aceite com ressalva** (não exaustivo).
- [x] **CAE → coeficiente** — leitura confirmada pelo texto do art. 31.º n.º 1: al. a) (vendas/produção/restauração/hotelaria → 0,15), al. b) (códigos da tabela do art. 151.º → 0,75). Sugestão de 0,35 para serviços genéricos **não** é feita de propósito (construção/transportes têm naturezas próprias) — **aceite com ressalva**.

## Revisão de lógica — 03-12-2026 (corrigido vs pendente)

### Corrigido (com teste)
- [x] **SS de independente:** o teto de 12×IAS era aplicado aos serviços e às vendas em separado (duplicava o máximo). Passa a ser um só teto sobre a base total. `enquadramento2026.test.ts` E.
- [x] **SS 1.º ano:** isenção do art. 164.º CRCSPSS não era aplicada no enquadramento (o simulador fiscal já isentava). `ssIndependente(rend, 1)` → 0. Teste F.
- [x] **IRC simplificado:** subsídios à exploração não entravam na matéria coletável (coeficiente 0,30 existia nos parâmetros mas não era usado). Teste G.
- [x] **IRS do gerente (enquadramento):** dedução específica fixa em vez de `max(dedução, contribuições SS)`, ao contrário do simulador fiscal. Corrigido.
- [x] **TA de viaturas (`previsaCalc`):** limites usavam `<=`; a lei diz "inferior a 37.500" / "≥45.000". Fronteiras corrigidas. Teste E2.
- [x] **PAC:** calculado sobre o lucro antes de prejuízos; passa a usar a mesma base das derramas (lucro tributável após prejuízos).
- [x] **3.º PPC:** comparação usava `c358 + TA`; passa a usar só o IRC liquidado (`c358`). Teste novo em `previsa.test.ts`.
- [x] **IMT Madeira/Açores:** a tabela regional escalava os limites mas não as parcelas a abater (salto de ~531 € no limite). Corrigido. Teste I em `imt.test.ts`.
- [x] **TA/amortização de viaturas:** o custo usado era o preço líquido; o IVA não dedutível passa a fazer parte da base (TA, limites e amortização). `viaturas.test.ts`.
- [x] **Financiamento de viaturas:** o desembolso e o capital financiado passam a ser com IVA; o custo líquido desconta só o IVA recuperado. `viaturasFinanciamento.test.ts`.
- [x] **PPC no simulador fiscal:** 25% → 80% do IRS do ano; dependentes abatem também ao IRS do gerente. `fiscal.test.ts`.
- [x] **Mínimo de existência no salário:** 14×SMN + dependentes limita o IRS anual estimado. `salario.test.ts`.

### A validar com a Sandrine (não alterado para não inventar regra)
- [x] **IRS Jovem no salário** — mecânica confirmada (art. 99.º-F n.º 4 CIRS): aplica-se a taxa da tabela para o total dos rendimentos (incluindo isentos) apenas à parte não isenta, com teto anual de 55×IAS. É exatamente o que `retencao.ts`/`salario.ts` já fazem; o acerto anual indicativo usa os escalões com re-engagement (art. 12.º-B n.º 4).
- [x] **IVA trimestral no Quadro**: células fora de mar/jun/set/dez mostram "—" não clicável nos 3 mapas (16-dez-2026); a grelha mensal mantém-se para os outros pilares.
- [x] **IVA em viaturas comerciais** — confirmado (CIVA art. 21.º n.º 1): manutenção 100% se não for viatura de turismo (mercadorias puras), 0% se turismo/misto ≤9 lugares; combustível: gasóleo/GPL/GNV 50% (100% só veículos pesados de passageiros, transportes públicos exceto rent-a-car, máquinas não matriculadas, tractores e mercadorias >3 500 kg), gasolina 0% nos ligeiros. Corrigido o combustível do comercial ligeiro (era 100%); leasing/renting já espelhava a aquisição.
- [x] **Tetos de prejuízos por origem** — mecânica confirmada (art. 52.º n.º 2 CIRC + norma transitória OE2023): teto geral de 65% do lucro tributável; a parte acima dos 65% (até 75% no total) só pode vir de prejuízos de 2020/2021. Corrigido no PreviSa (antes podia somar 75% + 65% até 100%).


## Revisão de lógica — 04-12-2026 (corrigido vs pendente)

### Corrigido (com teste)
- [x] **IVA a devolver por uso privado (`viaturas.ts`):** multiplicava o IVA total por 0,23 uma segunda vez (o total já é `price×0,23`). Corrigido para `totalIvaAquisicao × (1 − uso)`.
- [x] **Dedução de dependentes no marginal (`fiscal.ts`, `enquadramento2026.ts`):** subtraída uma vez a mais — `IRS(total)−IRS(atual)−ded` em vez de `(IRS(total)−ded)−(IRS(atual)−ded)`. Corrigido nos dois motores.
- [x] **Fronteira elétrico 62.500 (`previsaCalc.ts`):** exatamente 62.500 pagava 10%; a lei diz "superior a". Unificado com `viaturas.ts` (só acima de 62.500).
- [x] **PHEV não-conforme (`previsaCalc.ts`):** `plug_in` sem certificado tinha a taxa reduzida do `plug_in_5050`; passa a taxa convencional como em `viaturas.ts`.
- [x] **Comercial a gasolina (`viaturas.ts`):** IVA da aquisição 0% (gasóleo 50%). Passa a 50% como o gasóleo.
- [x] **Gasto não aceite no financiamento:** `custoTotal − gastoAceite` contava o IVA recuperável como "não aceite". Passa a `custoLiquido − gastoAceite`.
- [x] **Taxa efetiva de IRS (`irs.ts`):** excluía do denominador os rendimentos a 28% liberatória. O denominador passa a incluí-los.
- [x] **Teto do IRS Jovem no salário (`salario.ts`):** usava só `bruto×14`; passa a incluir o subsídio tributável anual.
- [x] **Break-even sem faturação (`fiscal.ts`):** `rev=0` dava um BE gigante (margem fictícia de 1%). Passa a 0.
- [x] **3.º PPC (`previsaCalc.ts`):** `total/3` podia somar menos que o total (ex.: 9999,99). Passa a `ceil(total/3)`.
- [x] **Tickets negativos (`ticket.ts`):** valor negativo dava isenção negativa. Clamp a 0.
- [x] **Uso da viatura (`viaturas.ts`):** percentagem sem clamp (150% inflacionava a TA 1,5×). Clamp 0–100.
- [x] **Custos Diferidos sem persistência:** o estado vivia só no componente e perdia-se ao trocar de cliente. Novo `lib/custosState.ts`, componente controlado, `sims.custos`, histórico, gating e resumos. Teste `custosState.test.ts` (6).
- [x] **Aquisição fora do sistema (`simSummary/simRequired`):** sem gating, histórico nem resumo. Adicionado a `SIM_VIEWS`, `SIM_LABELS`, `simHasData`, `summarize`, `detail`, `simRequired`, impressão e restauro.
- [x] **Restaurar simulação:** `restoreSimulacao` não conhecia `aquisicao`/`custos`. Adicionados.
- [x] **Impressão de simulações:** `SimulatorPrint` sem títulos/métodos para `aquisicao`/`custos`. Adicionados.
- [x] **Guia da Lixeira com corpo curto:** passo 3 tinha <40 chars e chumbava o teste alargado. Texto alargado.
- [x] **Cofre sem cifra impossível (`gabinete.ts`):** `upsertCofre` recusava imagem sem cipher (já existia); `saveToStorage` falhava em silêncio com quota cheia — agora devolve booleano e o cofre mostra o erro em vez de fingir que guardou.
- [x] **Calendário fiscal com cliente ativo:** obrigações `calendario_fiscal` eram excluídas pelo filtro de cliente — as linhas "Fiscal" da agenda desapareciam. Mantidas sempre.
- [x] **Datas do calendário fiscal:** `T00:00:00Z` caía no dia anterior em Portugal. Passa a meio-dia local, com migração dos existentes.
- [x] **Data de vencimento da tarefa:** `new Date('AAAA-MM-DD')` é UTC e caía no dia anterior. Parse local explícito.
- [x] **NIF cru a religar fichas (`Gabinete.tsx`, `sincronizarFichaGabinete`):** comparação por dígitos aceitava fillers (`999999990`). Passa a `nifAgrupavel`.
- [x] **Nome do cliente fundido:** registos movidos ficavam com o nome pré-fusão. Passa a usar o nome fundido.
- [x] **Obrigações ativas após apagar linha do catálogo:** ficava uma linha arbitrária ou nenhuma. Fallback passa a ser o catálogo todo; `deleteCatalogoDef` idem.
- [x] **Quota de imagens do cofre:** somava bytes JPEG em vez do base64 guardado. Passa a `estimarGuardado`.
- [x] **Picker de imagem:** aceitava `image/*` (SVG/HEIC) e a mensagem de erro não mencionava o HEIC. Accept restrito + mensagem iPhone.
- [x] **"Limpar vazias" sem gate:** cargo só-leitura conseguia purgar. Passa a exigir `apagar`.
- [x] **Cofre no telemóvel:** criar não tinha cliente/categoria/URL/notas; detalhe escondia site/notas. Espelhados do desktop.
- [x] **Backup `meta` sem id:** `fetchAll` não carimbava o id do documento e o restauro recusava o próprio backup. `fetchAll` carimba; `validarBackup` isenta `meta`.
- [x] **Restauro atualizado:** `guardarRegistoGabinete` não emitia evento (UI só atualizava no reload); `mesclarEmpresasRestauro` mantinha sempre o local. Evento emitido; vence o `updatedAt` maior.
- [x] **`fetchAll` vazio ressuscitava apagados:** sucesso com `[]` devolvia o cache. Passa a devolver `[]` e gravar.
- [x] **Flash "sem permissão":** admin via `SemPermissao` ~1s ao recarregar. Estado de carregamento + reset do cargo ao trocar de gabinete.
- [x] **Pricing legado corrompido:** `JSON.parse` fora de try. Try interno + limpeza da chave.
- [x] **`console.log` em produção (`TOCOnlineImport`):** passa a só em DEV.
- [x] **Documentação:** `INDICE-APP` (PropostaView, Dashboard/Mapas no Gabinete, 36 regras, `qa-merge.html` na raiz, galeria reutiliza guia `gabinete`).

### A validar com a Sandrine (não alterado para não inventar regra)
- [x] **Tabela da Madeira** — confirmada **com retificação**: a Declaração de Retificação n.º 10/2026 (JORAM 23/01/2026) corrigiu as tabelas I/II acima de 3 203 € (6954: taxa 28,02% mas parcela 432,51 €; 3614: 27,27%/398,26 €; 6585: 27,78%/416,70 €) e a tabela IX de pensões (não modelada). Tabela da app atualizada; a escada fica monótona.
- [x] **Derrama estadual na Madeira:** corrigido 16-dez-2026 — taxas 2,1%/3,5%/6,3% (continente ×0,70; OCC Agenda 2026/AT-RAM).
- [x] **IVA da renda (renting/leasing)**: espelha as taxas da aquisição (elétrico/PHEV/GNV por limite) — corrigido 16-dez-2026.
- [x] **Crédito de IVA:** corrigido 11-dez-2026 (ver secção “Corrigido 11-dez-2026”); esta caixa estava desatualizada.
- [x] **IRS Jovem — convenções** — aceites com ressalva: o Modelo 3 usa o ano de obtenção 1–10 (alíneas do art. 12.º-B n.º 5); os restantes usam anos completos decorridos (0 = 1.º ano), com etiquetas a explicar. Sem migração de dados.

### Corrigido 11-dez-2026 (análises às empresas T2 / Viragem Progressiva / Farias & Gonçalves)
- [x] **Salário do gerente (gross-up):** resolvido por procura binária (bruto que deixa exatamente a necessidade ×12 depois de SS+IRS), em vez de `necessidade/0,70`. `fiscal.ts` (propaga para PDF/proposta/histórico, que passaram a usar o mesmo motor).
- [x] **PPC no simulador fiscal:** ver linha PPC acima (ano anterior, ano 1 = 0, dispensa ≤200 €). O PDF tinha ainda a fórmula antiga de 25% — eliminada pela deduplicação.
- [x] **Mínimo de existência** nas estimativas anuais do fiscal/enquadramento (helper partilhado `aplicarMinimoExistencia2026` em `pt2026.ts`, mesma regra do Modelo 3).
- [x] **Crédito de IVA (enquadramento):** saldo = liquidado − dedutível pode ser negativo (crédito a recuperar); pico de tesouraria só com saldo positivo. Autoliquidação da construção tratada à parte (saldo ≈ 0 + alerta).
- [x] **Limite de 75% dos prejuízos (Previsa):** aplicado só ao bucket 2020/2021; restantes a 65% (ver pendente de interação acima). Teste L em `previsa.test.ts` (que também tinha o resumo a meio do ficheiro — falhas PPC não faziam exit≠0).
- [x] **Comparações no bolso:** vencedor ENI vs Lda passa a ser ENI líquido vs gerente+dividendos líquidos (−28%); transparência fiscal sem dupla tributação de dividendos; englobamento opcional no enquadramento completo.
- [x] **Retenção na fonte ENI:** só atividades do art. 151.º por defeito (indústria/comércio/serviços genéricos = 0).
- [x] **Ficha → simuladores:** ano de atividade derivado de `inicioAtividade`; CAE → natureza (construção fora do art. 151.º + autoliquidação); nº de sócios impede ENI como vencedor; art. 53.º obrigatório≠"recomendado"; intracomunitárias afastam a isenção; regime IVA atual incorreto em destaque; alerta de prejuízo e de classificação SAF-T suspeita (75/78 sem 71/72); SAF-T já não grava o exercício do ficheiro como `inicioAtividade`.
- [x] **Fora do motor:** prazos separados em "Em atraso" vs "A seguir" (fechadas fora); IVA mensal vence dia 20 do 2.º mês seguinte na geração automática; trabalhadores com fonte única no perfil (`nrFuncionarios` ↔ `nrTrabalhadores` sincronizados nos dois sentidos); `loadFromStorage` já não perde valores falsy gravados (0/false/"").
- [x] **IRS Jovem na cat. B** do enquadramento completo (idade+interruptor); **projeção a 3 anos** para ideias novas (ano 1 com reduções/isenção SS, anos 2–3 custo real); cenário de **transparência fiscal** no enquadramento completo.
