// Regressões do QA visual (correções menores). Correr: npx tsx src/lib/uiMinorFixes.test.ts
// Não há jsdom neste projeto: os testes de marcação verificam o fonte, tal como guiasAlvos.test.ts.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ler = (p: string) => fs.readFileSync(path.resolve(process.cwd(), p), 'utf8');

describe('QA visual — correções menores', () => {
  it('Agenda: no telemóvel mostra contagens por tipo e esconde os chips de texto', () => {
    const src = ler('src/Gabinete.tsx');
    assert.ok(src.includes('const resumo = resumoDia(ev);'));
    assert.ok(src.includes('flex flex-col items-start gap-0.5 sm:hidden'));
    assert.ok(src.includes('hidden sm:block space-y-0.5'));
    assert.ok(src.includes('aria-label={`${d} de ${mesLabel} — ${resumoAria}`}'));
    assert.ok(src.includes('aria-pressed={isSel}'));
  });

  it('Mapa RH: rótulos próprios do RH (não copiados da contabilidade)', () => {
    const src = ler('src/components/mapas/MapaRHView.tsx');
    for (const l of ['Nº Mapa RH', 'Pilar de RH', 'Regime IVA do cliente']) {
      assert.ok(src.includes(`label="${l}"`), `falta label ${l}`);
    }
    assert.ok(!src.includes('label="Tipo de tarefa"'));
    assert.ok(!src.includes('label="Regime IVA"'));
  });

  it('Cópia de segurança: botão PT e nome do ficheiro, sem input nativo à vista', () => {
    const src = ler('src/OfficeSettingsView.tsx');
    assert.ok(src.includes('Escolher ficheiro'));
    assert.ok(src.includes('Nenhum ficheiro escolhido'));
    assert.ok(src.includes('data-testid="backup-file"'));
    assert.ok(!src.includes('file:mr-3 file:px-3 file:py-2'));
  });

  it('Modal Novo cliente: selo "mais simples" não parte em duas linhas', () => {
    const src = ler('src/EmpresasList.tsx');
    const i = src.indexOf('mais simples');
    assert.ok(i > 0);
    const linha = src.slice(src.lastIndexOf('<span', i), i);
    assert.ok(linha.includes('whitespace-nowrap'));
  });

  it('Mapa Geral: faixas de área mantêm cor própria e hover não apaga estados', () => {
    assert.ok(ler('src/components/mapas/MapaGeralView.tsx').includes('mapa-tabela mapa-geral'));
    const css = ler('src/index.css');
    assert.ok(css.includes('.mapa-tabela.mapa-geral thead tr:first-child { background: #ffffff !important; }'));
    assert.ok(css.includes('th.bg-blue-100 { color: #1e3a8a !important; }'));
    assert.ok(css.includes(':not(.bg-emerald-50):not(.bg-zinc-50)'));
  });
});
