// QA de integração — corre o código REAL (cache local) num browser.
// Cria fichas de teste só no localStorage deste ambiente e verifica:
// 1) clientesUnicos colapsa fantasmas do mesmo NIF
// 2) fundirClientesDuplicados funde dados e soft-deleta as cópias
// 3) apagarClientesFantasma apaga (soft) o que não tem password
// Não escreve nada na cloud (sem auth, o Firestore falha em silêncio).
import { listClientesCache, saveClientesCache, fundirClientesDuplicados, type GabineteCliente } from './lib/gabinete';
import { apagarClientesFantasma } from './lib/dedupeAcao';
import { clientesUnicos } from './lib/mapaClientes';
import './index.css';

const cli = (o: Partial<GabineteCliente> & { id: string; nome: string }): GabineteCliente => ({
  nif: '', regimeIva: 'trimestral', tipoEntidade: 'LDA', createdAt: 1, updatedAt: 1, ...o,
} as GabineteCliente);

const resultados: { nome: string; ok: boolean; detalhe?: string }[] = [];
const check = (nome: string, ok: boolean, detalhe?: string) => resultados.push({ nome, ok, detalhe });
const progresso = (t: string) => { const el = document.getElementById('progresso'); if (el) el.textContent = t; };

async function correr() {
  // —— Cenário A: 3 fantasmas do mesmo NIF, um com telefone, outro com email
  const manter = cli({ id: 'qa_a1', nome: 'QA Fantasma, Lda', nif: '599999918', email: 'geral@qa.pt', createdAt: 1 });
  const copia1 = cli({ id: 'qa_a2', nome: 'QA Fantasma, Lda', nif: '599999918', telefone: '910000000', createdAt: 2 });
  const copia2 = cli({ id: 'qa_a3', nome: 'QA Fantasma, Lda', nif: '599999918', createdAt: 3 });
  const outro = cli({ id: 'qa_b1', nome: 'QA Distinta, Lda', nif: '599999926', createdAt: 4 });
  saveClientesCache([manter, copia1, copia2, outro]);

  progresso('passo 2: clientesUnicos');
  const u1 = clientesUnicos(listClientesCache());
  check('fantasmas colapsam numa linha', u1.visiveis.filter(c => c.nif === '599999918').length === 1, `visíveis=${u1.visiveis.length}`);
  check('grupo tem 2 cópias a apagar', u1.grupos[0]?.apagar.length === 2, `apagar=${u1.grupos[0]?.apagar.length}`);
  check('ficha distinta não é tocada', u1.visiveis.some(c => c.id === 'qa_b1'));

  // —— Fusão real
  progresso('passo 3: fundir');
  const movidos = await fundirClientesDuplicados('qa_a1', ['qa_a2', 'qa_a3']);
  progresso('passo 4: verificar fusão');
  const depois = listClientesCache();
  const m = depois.find(c => c.id === 'qa_a1');
  check('fusão não apaga a ficha que fica', !!m && !m.deletedAt);
  check('dados das cópias passam para a ficha', (m as GabineteCliente & { telefone?: string })?.telefone === '910000000', `telefone=${(m as never as { telefone?: string })?.telefone}`);
  check('cópias ficam soft-deleted (Lixeira)', !!depois.find(c => c.id === 'qa_a2')?.deletedAt && !!depois.find(c => c.id === 'qa_a3')?.deletedAt);
  check('mapa passa a mostrar 2 clientes', clientesUnicos(depois).visiveis.length === 2, `visíveis=${clientesUnicos(depois).visiveis.length}`);
  check('fusão reporta registos movidos', typeof movidos === 'number');

  // —— Cenário B: limpeza de fantasmas sem password
  saveClientesCache([
    cli({ id: 'qa_c1', nome: 'QA Limpeza, Lda', nif: '599999942', createdAt: 1 }),
    cli({ id: 'qa_c2', nome: 'QA Limpeza, Lda', nif: '599999942', createdAt: 2 }),
    cli({ id: 'qa_c3', nome: 'QA Com Senha, Lda', nif: '599999950', createdAt: 3 }),
  ]);
  const u2 = clientesUnicos(listClientesCache());
  const candidatos = u2.grupos.flatMap(g => g.apagar);
  check('só a cópia repetida entra na limpeza', candidatos.length === 1 && candidatos[0].id === 'qa_c2', `candidatos=${candidatos.map(c => c.id).join(',')}`);
  progresso('passo 5: apagar fantasmas');
  const r = await apagarClientesFantasma(candidatos);
  check('limpeza apaga a cópia', r.apagadas === 1, `apagadas=${r.apagadas} falhas=${r.falhas.length}`);
  check('cliente com senha continua vivo', !listClientesCache().find(c => c.id === 'qa_c3')?.deletedAt);
  check('limpeza é reversível (soft delete)', !!listClientesCache().find(c => c.id === 'qa_c2')?.deletedAt);

  // limpar vestígios locais
  saveClientesCache([]);
  render();
}

function render() {
  const ok = resultados.filter(r => r.ok).length;
  const el = document.getElementById('root')!;
  el.innerHTML = `
    <div style="font:14px/1.5 system-ui;padding:24px">
      <h1 style="font-size:18px;margin:0 0 8px">QA fantasmas — ${ok}/${resultados.length}</h1>
      <p style="margin:0 0 16px;color:${ok === resultados.length ? '#047857' : '#b91c1c'};font-weight:700">
        ${ok === resultados.length ? 'TODOS OS TESTES PASSARAM' : 'FALHAS — ver abaixo'}
      </p>
      ${resultados.map(r => `<div style="margin:2px 0;color:${r.ok ? '#047857' : '#b91c1c'}">${r.ok ? '✓' : '✗'} ${r.nome}${r.detalhe ? ` <span style="color:#6b7280">(${r.detalhe})</span>` : ''}</div>`).join('')}
      <pre id="qa-json" style="margin-top:16px;font-size:11px;color:#6b7280">${JSON.stringify(resultados)}</pre>
    </div>`;
}

document.getElementById('root')!.innerHTML = '<div style="font:14px system-ui;padding:24px">a correr… <b id="progresso">passo 1</b></div>';
void correr().catch((e) => {
  const el = document.getElementById('root')!;
  el.innerHTML = `<pre style="color:#b91c1c;padding:20px;white-space:pre-wrap">FALHOU: ${String(e && (e.stack || e.message || e))}</pre>`;
});
