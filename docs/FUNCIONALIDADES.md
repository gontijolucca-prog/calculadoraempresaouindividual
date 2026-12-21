# Estudo 360 — como cada funcionalidade deve funcionar

Estado: ✅ = testado e provado nesta ronda · ⚠️ = existe, falta prova automática · ⛔ = bloqueado (precisa de contas/dados).

Revisão de acessos: 03/11/2026. Já não existem convites por link. Contas com email
pedem confirmação (aviso dentro da app com reenvio); colaboradores criados pelo
gabinete usam username+password e são repostos pelo dono em Equipa.

## A. Entrada e conta
| # | Funcionalidade | Como deve funcionar | Estado |
|---|---|---|---|
| A1 | Landing | Página pública, 0 erros de consola, sem overflow a 375/1024/1440 | ✅ |
| A2 | Criar conta / entrar | Conta normal com email+password; envia email de confirmação; aviso com reenvio até confirmar; login de colaborador criado pelo gabinete | ✅ (emulador) |
| A3 | Escolher gabinete | Pergunta ao entrar; lista apenas gabinetes com associação efetiva; criação pede nome+NIF | ✅ (emulador) |
| A3.1 | Confirmar acesso criado | Conta normal introduz a password secreta do gabinete; o mesmo email sozinho nunca dá acesso | ✅ (unidade + emulador) |
| A4 | Sair | Termina sessão e volta à landing | ⚠️ |
| A5 | Recuperar password | Email de reposição com link válido; mensagem neutra para emails desconhecidos; colaborador sem email é reposto em Equipa | ✅ (emulador) |

## B. Carteira e perfil
| # | Funcionalidade | Como deve funcionar | Estado |
|---|---|---|---|
| B1 | Lista de empresas | Cartões/lista, pesquisa, sem overflow no telemóvel | ✅ |
| B2 | Criar/editar empresa | Campos guardam; validação de NIF; perfil por cliente | ✅ |
| B3 | Selecionar cliente ativo | Passa a "A trabalhar em …"; simuladores e documentos usam esse cliente | ✅ |
| B4 | Perfil do cliente | Pré-preenche IRS/Salário; estado de conclusão visível | ✅ |
| B5 | Definições do escritório | Nome, NIF, cédula/OCC, morada, contactos, cor, logo | ✅ |
| B6 | Tabela de honorários | Preços por tipo de entidade, extras, IVA; alimenta todas as propostas | ✅ |

## C. Gabinete
| # | Funcionalidade | Como deve funcionar | Estado |
|---|---|---|---|
| C1 | Quadro de obrigações | Célula: — → ✓ → ✕ → —; 1 clique = 1 célula; grava logo | ✅ |
| C2 | Conflito entre dispositivos | Último a gravar ganha; aviso 1×; antigo vai para a Lixeira no clique | ✅ |
| C3 | Mapa de Controlo | Pilares por empresa; células isoladas; filtros por mês/trimestre | ✅ |
| C4 | Mapa RH | Idem, pilares próprios do RH | ✅ |
| C5 | Pilares por empresa | Editar copia o global só para esse cliente; os outros não mudam | ✅ |
| C6 | Obrigações | Criar/editar/concluir; filtro por cliente ativo e mês local | ✅ |
| C7 | Tarefas | Criar, concluir, apagar (pede confirmação) e vai para a Lixeira | ✅ |
| C8 | Agenda | Prazos de obrigações, tarefas e alertas por data | ✅ |
| C9 | Cofre | Entradas por cliente; cifra AES-GCM com passphrase; só admin/contabilista | ⚠️ cifra testada; formulário com duplicados responsivos não é fiável por script |
| C10 | Lixeira | Restaurar (deletedAt removido) e purgar; nada desaparece sem rasto | ✅ |
| C11 | Equipa | O dono cria nome, email, password e cargo; o colaborador entra diretamente no gabinete; editar, repor password e remover estão disponíveis | ✅ (emulador) |
| C11.1 | Cargos | Criar, editar e apagar cargos personalizados com lista de permissões; bloqueia apagar cargo ainda atribuído | ✅ |
| C12 | Permissões | Admin, contabilista, estagiária e cargos custom são aplicados no cliente e nas rules; um acesso não pode elevar o próprio cargo | ✅ (unidade + emulador) |
| C13 | Offline | Grava local, sincroniza ao voltar a rede; nada falha em silêncio | ✅ |
| C14 | Imprimir mapas | Só o quadro/mapa, A4 horizontal, 1 folha | ✅ |
| C15 | Exportar PDF dos mapas | jsPDF, 1 página, símbolos ✓/✕/—, colunas do mês | ✅ |

## D. Simuladores (11)
| # | Funcionalidade | Como deve funcionar | Estado |
|---|---|---|---|
| D1–D11 | Fiscal, Viaturas, Aquisição, Tickets, SS Independente, Diagnóstico, Imóveis, IMT, Salário, IRS, PreviSa | Formulário em 2 passos, cálculo imediato, guardar por cliente, PDF numa só folha | ✅ (PDF 1 folha 11/11) · ⚠️ (valores fiscais a validar) |
| D12 | N/A nos campos opcionais | Marcar desativa o campo e zera o valor | ✅ |
| D13 | Histórico de simulações | Lista por cliente, reabrir, apagar | ⚠️ |

## E. Exportações
| # | Documento | Como deve funcionar | Estado |
|---|---|---|---|
| E1–E11 | 11 relatórios de simulação | 1 folha A4, com enquadramento e escritório completos | ✅ |
| E12 | Quadro/Mapa Controlo/Mapa RH | 1 folha A4 (paisagem), filtros respeitados | ✅ |
| E13 | Proposta de Honorários | 1 folha, zoom medido, sem cortar texto | ✅ |
| E14 | Contrato de Prestação de Serviços | 1 folha com cláusulas essenciais, confidencialidade, RGPD, honorários e assinaturas; versão integral em Word | ✅ |
| E15–E21 | DR, Alterações, Fluxos, Balanço, DF — Síntese, Ata, Declaração | 1 folha cada; a síntese consolidada evita texto ilegível | ✅ |
| E22 | Proposta comercial | PDF executivo de 1 página A4; o deck visual completo mantém-se no editor e no link público | ✅ |
| E23 | CSV/Excel | Exporta o quadro em CSV (cabeçalho + linhas) | ✅ |
| E24 | PDF portátil | A4 exato, metadados, fontes standard/embutidas, sem URLs externas e apenas azul/branco — 26/26 PDFs | ✅ |

## F. Propostas
| # | Funcionalidade | Como deve funcionar | Estado |
|---|---|---|---|
| F1 | Escolha obrigatória | Ecrã com 2 cartões: Estudo360 ou Gamma; não avança sem escolher | ✅ |
| F2 | 4 perguntas | Setor, Dimensão, Faturação, Objetivo; pré-preenchidas do perfil | ✅ |
| F3 | Proposta tailored | 7 blocos: capa, diagnóstico, âmbito, equipa/prova, investimento, plano, fecho | ✅ |
| F4 | Preço | Da tabela; ajuste manual com motivo e registo de auditoria | ✅ (unidade) |
| F5 | Editor | Adicionar card (com tipo), mudar tema, autosave, regerar | ✅ |
| F6 | PDF | 1 card por página, máx. 8 | ⚠️ |
| F7 | Publicar/link | `/p/<slug>` abre sem login; revogar disponível — testado nos emuladores | ✅ (emulador) |
| F8 | Gamma | Mesmo conteúdo em texto; copiar + abrir gamma.app | ✅ |

## G. AI Contabilista
| # | Funcionalidade | Como deve funcionar | Estado |
|---|---|---|---|
| G1 | Responder | Kilo (`kilo-auto/small`), 2–6 s; fallback Go/OpenRouter/Omni | ✅ |
| G2 | Privacidade | Nomes de clientes não saem; NIF/IBAN mascarados antes de providers free | ✅ |
| G3 | Timeout/fallback | 20 s por provider; nunca fica pendurado | ✅ |
| G4 | Ações/sugestões | Navegar, abrir simulador, sugerir melhoria | ⚠️ |
| G5 | Guias | "Aprender esta página" abre o guia (também por evento) | ✅ |
| G6 | Importar clientes (API ou ficheiro) | Um só botão “Importar clientes”: ligação direta por API ao TOConline (certificado campo a campo: 24 campos × 5 clientes, 5/5 iguais), Moloni ON, Moloni clássico, InvoiceXpress e Vendus — cada um com tutorial próprio — ou ficheiro CSV/Excel (Primavera, Sage, PHC, etc.) com mapeamento ajustável, dedupe por NIF/nome e pré-visualização; credenciais isoladas por gabinete; **TOConline ao vivo**, restantes APIs com testes automáticos (ver `docs/IMPORTAR-CLIENTES.md`) | ✅ |

## H. Transversal
| # | Funcionalidade | Como deve funcionar | Estado |
|---|---|---|---|
| H1 | Orbe "A trabalhar em" | Pulsa 2 s; estático com movimento reduzido | ✅ |
| H2 | 375/1024/1440 | Sem overflow em todas as vistas | ✅ (29 ecrãs) |
| H3 | Erros de consola | 0 nas vistas e fluxos testados | ✅ |
| H4 | CI | `tsc` + testes antes de publicar | ✅ |
