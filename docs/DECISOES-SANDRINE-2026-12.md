# Decisões pendentes — para a Sandrine (16-dez-2026)

Resumo curto do que falta validar/decidir. Detalhe e código em
`docs/AUDITORIA-FISCAL-PENDENTE.md` (26 caixas abertas + 3 parciais).
Tudo o resto (133 caixas) está confirmado em fonte oficial ou implementado.

## A. Interpretações jurídicas — preciso da regra certa

1. **Prejuízo Cat. B organizada × IRS Jovem** em simultâneo: há dupla redução? Como tratar?
2. **Mínimo de existência no ENI puro** e **interação com IRS Jovem**: o mínimo testa o rendimento antes ou depois da parcela isenta?
3. **Prejuízos 75% (2020/21) + 65% (restantes)**: ordem/mecânica com saldos dos dois tipos.
4. **Tabela da Madeira, linha 6954**: a taxa 0,2802 < 0,3028 anterior está mesmo no Despacho 19/2026? (a retenção total continua crescente)
5. **Retenção ENI serviços**: 11,5% informativo ou 25% (art. 151.º)? Qual por profissão?
6. **Tributações autónomas (art. 88.º)**: confirmar a tabela completa em uso (viaturas 8/25/32%, representação 10%, não documentadas 50/70%, etc.).
7. **IRC simplificado em 2026**: vigência, condição da estrutura de capital, matéria coletável mínima e base da derrama (coeficientes?).
8. **Reduções de início de atividade do IRS simplificado** (art. 31.º n.º 10): só 0,75/0,35 ou também outros coeficientes?
9. **Transparência fiscal obrigatória** (art. 6.º CIRC): critérios exatos (75% do capital? todos sócios profissionais?).
10. **SS independente, rendimentos muito baixos**: mínimo de 20 €/mês — valor e condição em 2026?
11. **IVA em viaturas comerciais**: manutenção/combustível a 100% ou 50% por classificação (mercadorias vs misto)?

## B. Âmbito — modelar ou não (decisão de produto)

12. **SS independente**: opção ±25% da base; acumulação com trabalho dependente; contribuição da entidade contratante (>50% de um cliente).
13. **Mais-valias**: exclusão por reinvestimento em habitação própria (HPP).
14. **Benefício municipal de IRS por concelho**: manter manual ou atualizar a tabela todos os anos?
15. **Deficiência**: modelar as parcelas adicionais (+€84,82/+€42,41 por dependente)? Relevante?
16. **Imóveis na empresa**: pressupostos yield 4%, depreciação 2%, escritura ~0,7% servem como defaults?
17. **ENI organizada**: convenção de depreciação de 25% do investimento — manter?
18. **MOE/gerente com remuneração baixa**: base mínima de SS (1,5×IAS?) a aplicar?
19. **CAE → coeficiente**: sugerir 0,35 para serviços genéricos não listados? E a leitura das divisões 0,15 está certa?
20. **IRS Jovem no simulador de salário**: referência é o motor mensal atual ou o cálculo anual do Modelo 3?
21. **Convenções IRS Jovem 0 vs 1** entre simuladores: manter (etiquetas explicam) ou unificar?
22. **Notas informativas**: SA (capital mínimo 50 000 €, 5 acionistas) e extinção da EIRL (diploma/data) — confirmar texto.

## Já resolvido depois da lista de novembro (não precisa de rever)

- Açores/Madeira: tabelas e reduções −30%; escalões DL 212/2026
- Regime dos 15% sem limiar; IRC 2026 e derrama estadual da Madeira
- Limite global de deduções (art. 78.º); SS organizada a 25,2%
- Derrama municipal completa (308 concelhos, Ofícios 20288+20293/2026)
- IVA de caixa até 2 M€; IMT 633 931 €; ticket restaurante 100% no IRC
- PC (art. 105.º), prejuízos 65% sem prazo (art. 52.º), SS 11%/23,75%, majoração creches 40% (art. 43.º n.º 9)
- Regimes especiais de IVA implementados: pequenos retalhistas (art. 60.º) e forfetário agrícola (arts. 59.º-A/B)
