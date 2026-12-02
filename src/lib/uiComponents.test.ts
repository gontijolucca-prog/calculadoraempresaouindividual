// Testes de renderização (server-side, sem browser) dos componentes que
// mudaram nesta ronda. Garantem que a marcação essencial não desaparece:
// barra de contexto, glow do cartão ativo e seletor de CAE sem lupa.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BarraContexto } from '../Layouts';
import { EmpresaCard } from '../EmpresasList';
import CaePicker from '../components/CaePicker';
import type { EmpresaRecord } from './empresas';

const empresa = (over: Partial<EmpresaRecord> = {}): EmpresaRecord => ({
  id: 'e1', nome: 'Empresa Exemplo, Lda', nif: '509123456', createdAt: 1, updatedAt: Date.now(),
  ...over,
} as EmpresaRecord);

const semop = () => {};

describe('BarraContexto — barra fina de contexto', () => {
  it('mostra grupo, vista e empresa ativa', () => {
    const html = renderToStaticMarkup(createElement(BarraContexto, {
      view: 'gabinete', gabineteTab: 'mapa-rh', activeClientName: 'Mykola & Vasyl, Lda',
    }));
    assert.match(html, /data-contexto-barra/);
    assert.match(html, />Gabinete</);
    assert.match(html, /Mapa RH/);
    assert.match(html, /Mykola &amp; Vasyl, Lda/);
  });

  it('simulador mostra o grupo Simuladores', () => {
    const html = renderToStaticMarkup(createElement(BarraContexto, { view: 'irs' }));
    assert.match(html, /Simuladores/);
    assert.match(html, /IRS/);
  });

  it('sem cliente ativo não inventa chip', () => {
    const html = renderToStaticMarkup(createElement(BarraContexto, { view: 'empresas' }));
    assert.doesNotMatch(html, /A trabalhar/);
    assert.match(html, /Lista de Empresas/);
  });
});

describe('EmpresaCard — seleção e cartão ativo', () => {
  const props = {
    emp: empresa(), active: true, expanded: false,
    onToggle: semop, onNavigate: semop, onSelect: semop, onRestore: semop,
    onHistoricoChanged: semop, onUploadSaft: semop, onAskDelete: semop,
  };

  it('o cartão ativo tem ring/glow e a etiqueta "a trabalhar"', () => {
    const html = renderToStaticMarkup(createElement(EmpresaCard, props));
    assert.match(html, /ring-2/);
    assert.match(html, /shadow-\[0_0_0_4px/);
    assert.match(html, /a trabalhar/i);
  });

  it('o cartão inativo não tem o glow', () => {
    const html = renderToStaticMarkup(createElement(EmpresaCard, { ...props, active: false }));
    assert.doesNotMatch(html, /ring-2/);
    assert.doesNotMatch(html, /a trabalhar/i);
  });

  it('mostra o tooltip do SAF-T quando o ficheiro está noutro dispositivo', () => {
    const html = renderToStaticMarkup(createElement(EmpresaCard, {
      ...props, emp: empresa({ saftFileName: 'saft.xml', saftXml: '' }),
    }));
    assert.match(html, /SAF-T noutro dispositivo/);
    assert.match(html, /O que significa SAF-T noutro dispositivo/);
  });

  it('não mostra o aviso quando o SAF-T está presente', () => {
    const html = renderToStaticMarkup(createElement(EmpresaCard, {
      ...props, emp: empresa({ saftFileName: 'saft.xml', saftXml: '<AuditFile/>' }),
    }));
    assert.match(html, /SAF-T associado/);
    assert.doesNotMatch(html, /O que significa SAF-T noutro dispositivo/);
  });
});

describe('CaePicker — seletor com pesquisa', () => {
  const html = () => renderToStaticMarkup(createElement(CaePicker, {
    codigo: '10711', descricao: 'Panificação', onChange: semop, className: 'x',
  }));

  it('renderiza um combobox fechado com o valor atual', () => {
    const h = html();
    assert.match(h, /role="combobox"/);
    assert.match(h, /aria-expanded="false"/);
    assert.match(h, /10711 — Panificação/);
  });

  it('já não tem lupa (o utilizador pediu para tirar)', () => {
    const h = html();
    // a lupa era o único ícone à esquerda; sobra só o chevron
    assert.equal((h.match(/<svg/g) || []).length, 1);
  });

  it('tem o atributo de acessibilidade', () => {
    assert.match(html(), /aria-label="CAE — código da atividade económica"/);
  });
});
