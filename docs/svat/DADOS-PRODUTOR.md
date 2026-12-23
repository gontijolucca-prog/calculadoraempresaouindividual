# Dados do produtor — Mod. 334 / Mod. 334.1 (rascunho, a preencher)

> Estado: **rascunho — não submetido**. Os campos entre `[ ]` têm de ser
> confirmados pelo Lucca antes de preencher a declaração no Portal das
> Finanças. Não usar dados da Sandrine nem da RecoFatima.

## Quadro 1 — NIF do produtor do programa

- **Campo 01 — NIF do produtor de programa:** `[NIF do Lucca / empresa produtora, 9 algarismos]`
- **Entidade produtora (detentora dos direitos de autor):** `[nome legal]`
- **Email de contacto para o e-balcão:** `[email]`
- **Telefone:** `[telefone]`

## Quadro 2 — Tipo de declaração

- **Campo 02 — 1.ª Declaração:** `X` (nas restantes: em branco)

## Quadro 3 — Identificação do programa

- **Campo 05 — Nome / Designação comercial do programa:** `Estudo 360` (até 255
  caracteres; tem de coincidir com a 1.ª parte do `ProductID` do SAF-T)
- **Campo 06 — Versão do programa:** `1.0.0` (até 30 caracteres; coincide com
  `ProductVersion`)
- **Campo 07 — N.º de depósito na ASSOFT:** `[se existir; caso contrário deixar em branco]`

## Quadro 4 — Declaração de conformidade das funcionalidades da aplicação

Assinalar **SIM** nos campos 08, 10, 12, 14, 16, 18, 20, 22 e 24 (todos os
requisitos a) a i) verificados — ver `MATRIZ-CONFORMIDADE.md` e
`EVIDENCIAS-2026-12-23.md`); **NÃO** nos campos 09, 11, 13, 15, 17, 19, 21, 23 e 25.

| Alínea | Funcionalidade | SIM | NÃO |
|---|---|---|---|
| a) | Gestão de utilizadores / perfis | X | |
| b) | Documentação abrangente | X | |
| c) | Controlo interno (integridade, integralidade, fiabilidade) | X | |
| d) | Prevenir, detetar, reverter e corrigir erros | X | |
| e) | Impedir alteração/eliminação de processamentos já efetuados | X | |
| f) | Pistas de auditoria e reconstrução | X | |
| g) | Arquivo, salvaguarda e restauro | X | |
| h) | Exportação SAF-T (PT) correta | X | |
| i) | Conteúdo do SAF-T = totalidade dos processamentos | X | |

## Quadro 5 — Identificação do representante legal

- **Campo 26 — NIF do representante legal:** `[NIF do representante legal, 9 algarismos]`
- **Nome do representante legal:** `[nome]`

## Verificações antes de assinar/submeter

- [ ] Confirmar NIF do produtor e do representante legal
- [ ] Confirmar nome comercial do programa e versão `1.0.0`
- [ ] Confirmar se existe n.º de depósito ASSOFT
- [ ] Confirmar contacto de email/telefone para o e-balcão
- [ ] Anexar documentos técnicos pedidos pela AT (se aplicável)
- [ ] Submeter apenas em **Portal das Finanças > e-balcão > Outras Obrigações > SVAT > Submissão**
- [ ] Guardar comprovativo de submissão em `docs/svat/`
