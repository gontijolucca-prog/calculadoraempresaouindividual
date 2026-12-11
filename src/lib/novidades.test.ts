/**
 * Novidades — garantias estruturais.
 * O painel abre em cada carregamento; cada entrada TEM de trazer
 * "antes" e "agora" em linguagem simples, senão o teste falha.
 */
import { NOVIDADES, ultimaNovidade, foiOculta, idsOcultos } from '../data/novidades';

let falhas = 0;
const ok = (cond: boolean, nome: string, detalhe = '') => {
  if (cond) console.log(`✓ ${nome}${detalhe ? ` = ${detalhe}` : ''}`);
  else { falhas++; console.error(`✗ FALHOU: ${nome} ${detalhe}`); }
};

const AO90_BANIDAS = ['óptimo', 'óptima', 'óptimos', ' óptimo'];

for (const v of NOVIDADES) {
  ok(!!v.id && v.id.length >= 8, `novidade tem id`, v.id);
  ok(/^\d{4}-\d{2}-\d{2}$/.test(v.data), `novidade ${v.id} tem data ISO`, v.data);
  ok(!!v.titulo && v.titulo.length <= 60, `novidade ${v.id} tem título curto`, v.titulo);
  ok(!!v.resumo && v.resumo.length >= 20, `novidade ${v.id} tem resumo`, `${v.resumo.length} chars`);
  ok(v.itens.length >= 1, `novidade ${v.id} tem itens`, `${v.itens.length}`);
  for (const it of v.itens) {
    ok(!!it.titulo, `item de ${v.id} tem título`);
    ok(it.antes.length >= 20, `item "${it.titulo}" explica o antes`, `${it.antes.length} chars`);
    ok(it.agora.length >= 20, `item "${it.titulo}" explica o agora`, `${it.agora.length} chars`);
    ok(['nova', 'correcao', 'melhoria'].includes(it.tipo), `item "${it.titulo}" tem tipo válido`, it.tipo);
    const texto = `${it.titulo} ${it.antes} ${it.agora}`.toLowerCase();
    ok(!AO90_BANIDAS.some((p) => texto.includes(p)), `item "${it.titulo}" cumpre AO90`);
    if (it.onde) ok(!!it.onde.rotulo && !!it.onde.vista, `item "${it.titulo}" tem destino válido`);
  }
}

{
  const ids = NOVIDADES.map((v) => v.id);
  ok(new Set(ids).size === ids.length, 'ids de versão únicos');
  ok(ultimaNovidade() === NOVIDADES[0], 'ultimaNovidade é a entrada 0');
}

// Sem window (node): nada oculto, sem rebentar.
ok(foiOculta('2026-12-10-novidades') === false, 'sem storage nada está oculto');
ok(Array.isArray(idsOcultos()), 'idsOcultos devolve array');

if (falhas > 0) { console.error(`\n${falhas} verificação(ões) falharam.`); process.exit(1); }
console.log('\nTodos os casos golden de Novidades passaram.');
