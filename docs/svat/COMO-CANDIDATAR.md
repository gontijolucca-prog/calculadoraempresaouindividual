# Como candidatar ao SVAT (procedimento; só depois de cumprir os requisitos)

Este é o procedimento previsto na Portaria n.º 293/2017 e no Mod. 334/334.1.
Candidatura **submetida** em 23/12/2026 no e-balcão (pedido n.º **1-8000621689**,
estado **REGISTADA**). Aguarda notificação da AT; **ainda não há selo atribuído**.

## Pré-condições obrigatórias

1. Todos os requisitos a) a i) do artigo 3.º, n.º 2 implementados e testados
   na versão que vai a testes (ver `MATRIZ-CONFORMIDADE.md`).
2. Entidade produtora definida (produtor titular dos direitos de autor) com NIF, representante legal
   e assinatura definidos; não usar dados de clientes ou de terceiros.
3. Nome comercial do programa, versão a candidatar, contactos e documentação
   pronta (memória descritiva, matriz, dicionário de dados, manual, anexos
   técnicos e, se aplicável, n.º de depósito ASSOFT).
4. Testes internos completos e validação do SAF-T contra o XSD 1.04_01 e o
   validador oficial.

## Passos

1. Confirmar os dados do produtor e do representante legal (Campos 01 e 26
   do Mod. 334.1) e a versão do programa (Campo 06).
2. Preencher a **Declaração de Selo de Validação AT (SVAT)** — Mod. 334 —
   assinalando cada funcionalidade a) a i) como implementada (SIM) ou não
   implementada (NÃO), conforme o estado real e comprovável.
3. Submeter no Portal das Finanças:
   **e-balcão > Outras Obrigações > SVAT > Submissão**, anexando os elementos
   técnicos que a AT solicitar (dicionário de dados incluído).
4. Guardar o comprovativo de submissão.
5. Aguardar notificação da AT (prazo legal de 30 dias após a receção do
   pedido) com a indicação dos elementos necessários à análise e aos testes.
6. Disponibilizar o programa, a documentação e o suporte necessário à
   realização dos testes de conformidade.
7. Se aprovado: a AT atribui o SVAT à empresa produtora, com menção do
   programa e da versão testada. Guardar a decisão no arquivo do produto.
8. O selo tem validade de 24 meses; a renovação é pedida pelo produtor antes
   do fim da validade; a AT pode exigir novos testes.

## Limites

- A AT pode anular ou verificar novamente o selo; comunicar alterações de
  propriedade intelectual ou cessação de atividade quando aplicável.
- Não comunicar “certificado pela AT” enquanto não houver atribuição oficial.
- O selo não cobre a veracidade da contabilidade dos clientes; é um selo
  sobre o software e a exportação SAF-T.

## O que falta fazer neste repositório antes destes passos

Estado em 23/12/2026: **fechado** (ver `MATRIZ-CONFORMIDADE.md` e
`EVIDENCIAS-2026-12-23.md`).

- [x] Teste de aceitação com contas reais de cada perfil e teste de concorrência
  com duas sessões reais (workflow `svat-aceitacao.yml`, run 51304433800: 24/24).
- [x] Ciclo contabilístico completo 2026/2027 e validação no XSD oficial e no
  validador oficial da AT (`validador_v1_04.exe`: NO_ERRORS nos dois ficheiros).
- [x] XSD oficial integrado no CI (`deploy.yml`).
- [x] Ensaio formal do restauro do artefacto diário encriptado
  (`restauracao-ensaio.yml`, run 51307117254: 13 918 documentos restaurados em
  emulador local, amostras iguais, limpeza total) e política de retenção
  (diário 30 dias + arquivo mensal cifrado em release + cópia JSON externa).
- [x] Manual, dicionário de dados, matriz de conformidade e versão candidata
  (1.0.0 / tag `v1.0.0-svat`).

Preenchido e submetido em 23/12/2026 (pedido n.º 1-8000621689, estado
REGISTADA). A AT tem 30 dias após a receção para notificar o produtor dos
elementos necessários à análise e realização dos testes de conformidade.
Ainda não há selo atribuído.
