import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { rotuloAcesso, urlCurto } from './cofreRotulos';

const clientes = [
  { id: 'c1', nome: 'Recofatima' },
  { id: 'c2', nome: 'Mykola & Vasyl, Lda' },
];

describe('cofreRotulos — empresa · serviço', () => {
  it('usa o nome atual da ficha (id manda sobre o nome gravado)', () => {
    const r = rotuloAcesso({ titulo: 'Portal das Finanças', clienteId: 'c1', clienteNome: 'Nome antigo' }, clientes);
    assert.deepEqual(r, { empresa: 'Recofatima', titulo: 'Portal das Finanças' });
  });

  it('cai para o nome gravado quando a ficha já não existe', () => {
    const r = rotuloAcesso({ titulo: 'TOConline', clienteId: 'apagado', clienteNome: 'Cliente X' }, clientes);
    assert.equal(r.empresa, 'Cliente X');
  });

  it('sem cliente devolve empresa vazia (a lista mostra só o serviço)', () => {
    assert.equal(rotuloAcesso({ titulo: 'Email pessoal' }, clientes).empresa, '');
  });

  it('tolera campos em falta', () => {
    assert.deepEqual(rotuloAcesso({}, []), { empresa: '', titulo: '' });
  });

  it('apara espaços', () => {
    const r = rotuloAcesso({ titulo: '  IVA  ', clienteNome: '  ACME  ' }, []);
    assert.deepEqual(r, { empresa: 'ACME', titulo: 'IVA' });
  });
});

describe('cofreRotulos — domínio do site', () => {
  it('mostra o domínio sem www e sem caminho', () => {
    assert.equal(urlCurto('https://www.portaldasfinancas.gov.pt/at/html/index.html'), 'portaldasfinancas.gov.pt');
  });

  it('aceita URL sem protocolo', () => {
    assert.equal(urlCurto('app.toconline.pt/login'), 'app.toconline.pt');
  });

  it('texto que não é URL devolve como está', () => {
    assert.equal(urlCurto('sem site'), 'sem site');
  });

  it('vazio devolve vazio', () => {
    assert.equal(urlCurto(''), '');
  });
});
