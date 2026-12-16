# Decisões fiscais — RESOLVIDAS por pesquisa (16-dez-2026)

As 26 questões que estavam em aberto foram pesquisadas em fontes oficiais
(AT — códigos CIRS/CIRC/CIVA/CRCSPSS e despachos, Diário da República, OCC,
Segurança Social) e aplicadas no código. Detalhe caixa a caixa em
`docs/AUDITORIA-FISCAL-PENDENTE.md` (162 fechadas, 0 abertas).

## Correções que a pesquisa encontrou (estavam erradas)

- **Subsídios à exploração**: coeficiente 0,30 → **0,10** (art. 31.º al. f CIRS e
  art. 86.º-B al. c CIRC); redução de início de atividade também na al. f.
- **Dedução SS Cat. B** (art. 31.º n.º 2): faltava — implementada.
- **Retenção ENI art. 151.º**: 11,5% → **23%** (art. 101.º al. b); outros serviços 11,5% (al. c).
- **Mínimo de existência**: só predominantemente trabalho/art. 151.º/pensões
  (art. 70.º) e testa rendimentos brutos **com** os isentos.
- **Prejuízos PreviSa**: tetos somavam até 100% — agora teto total de 75%
  (excesso sobre 65% só de 2020/2021, art. 52.º).
- **SS mínimo €20**: também sem rendimentos (art. 163.º n.º 2) — antes era 0.
- **MOE**: base mínima de 1×IAS/mês (art. 66.º CRCSPSS) — não existia.
- **Madeira**: tabelas I/II retificadas (Declaração n.º 10/2026).
- **Combustível comercial ligeiro**: 100% → 50% gasóleo/GPL/GNV (CIVA art. 21.º).

## Implementado que faltava

- Opção SS ±25% (art. 164.º) e acumulação dependente — excesso de 4×IAS (art. 163.º n.º 4)
- Alerta entidade contratante 7%/10% (art. 140.º CRCSPSS)
- Dividendos englobados a 50% (art. 40.º-A) e reinvestimento HPP proporcional (art. 10.º)
- Parcelas de deficiência nas retenções (+84,82/+42,41/+135,71)
- Condição de capital >20% no IRC simplificado (art. 86.º-A n.º 1 d)
- Taxas IRC 2027 (18%) e 2028 (17%) no PreviSa (Lei 64/2025)

## Confirmado sem alteração de código

- TA art. 88.º (incl. PHEV/elétrico e exclusão do simplificado), transparência
  art. 6.º, benefício municipal (tabela anual no Portal das Finanças, com
  sobreposição manual), SA (arts. 273.º/276.º CSC), EIRL (DL 109-D/2021),
  depreciação de edifícios 2% (Portaria 1109/2010), IRC simplificado sem
  matéria coletável mínima (n.º 2 revogado) e derrama sobre a MC do regime.
