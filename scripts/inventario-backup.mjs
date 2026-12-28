#!/usr/bin/env node
/**
 * F0 — Inventário do backup cifrado E360B1 (contagens por coleção/subcoleção).
 *
 * Descifra o backup apenas em memória e imprime/exporta SÓ NÚMEROS (sem PII:
 * sem ids de gabinetes, emails, nomes nem conteúdo de documentos).
 *
 * Uso:
 *   BACKUP_KEY=… node scripts/inventario-backup.mjs <backup.enc> [--saida <ficheiro.json>]
 *
 * Por omissão grava `docs/evidencias/d1-inventario-AAAAMMDD.json`.
 * `--sem-ficheiro` só imprime (não escreve nada).
 */
import fs from 'node:fs';
import path from 'node:path';
import { decifrarBackup, construirPlano } from './lib/d1-migracao.mjs';

function argValor(nome) {
  const i = process.argv.indexOf(nome);
  return i >= 0 ? process.argv[i + 1] : null;
}

const ficheiro = process.argv[2];
if (!ficheiro || ficheiro.startsWith('--')) {
  console.error('Uso: node scripts/inventario-backup.mjs <backup.enc> [--saida <ficheiro.json>] [--sem-ficheiro]');
  process.exit(2);
}

let payload;
try {
  payload = decifrarBackup(fs.readFileSync(ficheiro), process.env.BACKUP_KEY);
} catch (e) {
  console.error(`✗ ${e?.message || 'falha ao ler backup'}`);
  process.exit(1);
}

const plano = construirPlano(payload);
const inv = plano.inventario;

console.log(`Backup de ${inv.backup.exportadoEm || '?'} · projeto ${inv.backup.projecto || '?'} · ${inv.backup.totalDocumentos} documentos (declarado: ${inv.backup.totalDeclarado ?? '?'})`);
if (inv.backup.totalDeclarado !== null && inv.backup.totalDeclarado !== inv.backup.totalDocumentos) {
  console.log(`⚠ contagem declarada (${inv.backup.totalDeclarado}) difere dos documentos lidos (${inv.backup.totalDocumentos})`);
}
if (inv.backup.invalidos) console.log(`⚠ documentos inválidos ignorados: ${inv.backup.invalidos}`);
console.log('Raiz: ' + Object.entries(inv.raiz).map(([k, v]) => `${k}=${v}`).join(', '));
console.log(`Gabinetes (meta): ${inv.gabinetesMeta.total} · membros: ${inv.gabinetesMeta.membros} · cargos personalizados: ${inv.gabinetesMeta.cargosPersonalizados} · settings: ${inv.gabinetesMeta.settings}`);
console.log('Gabinete docs: ' + Object.entries(inv.gabinete.porCol).map(([k, v]) => `${k}=${v}`).join(', '));
console.log(`Contabilidade: config=${inv.gabinete.contabilidade.config} lançamentos=${inv.gabinete.contabilidade.lancamentos} auditoria=${inv.gabinete.contabilidade.auditoria} fechos=${inv.gabinete.contabilidade.fechos}`);
console.log(`Empresas: snapshots=${inv.empresas.snapshots} chunks=${inv.empresas.chunks} docLegadoUsado=${inv.empresas.docLegadoUsado} legadoDuplicadoIgnorado=${inv.empresas.docLegadoDuplicadoIgnorado} sharedIgnorado=${inv.empresas.sharedIgnorado}`);
console.log('Coleções raiz: ' + Object.entries(inv.raizColecoes).map(([k, v]) => `${k}=${v}`).join(', '));
console.log('Ignorados: ' + (Object.keys(inv.ignorados).length ? Object.entries(inv.ignorados).map(([k, v]) => `${k}=${v}`).join(', ') : 'nenhum'));
if (inv.desconhecidas.total) console.log(`⚠ coleções desconhecidas: ${Object.entries(inv.desconhecidas.nomes).map(([k, v]) => `${k}=${v}`).join(', ')}`);
console.log('Tabelas D1 (linhas): ' + Object.entries(inv.contagensTabela).map(([k, v]) => `${k}=${v}`).join(', '));
console.log(`TOTAL linhas D1: ${inv.totalLinhas}`);
console.log(`Docs por gabinete: mín=${inv.gabinete.porGabinete.minimo} mediana=${inv.gabinete.porGabinete.mediana} máx=${inv.gabinete.porGabinete.maximo} · histograma=${JSON.stringify(inv.gabinete.porGabinete.histograma)}`);

if (!process.argv.includes('--sem-ficheiro')) {
  const hoje = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const saida = argValor('--saida') || path.join('docs', 'evidencias', `d1-inventario-${hoje}.json`);
  const evidencia = { ...inv, geradoEm: new Date().toISOString() };
  fs.mkdirSync(path.dirname(saida), { recursive: true });
  fs.writeFileSync(saida, JSON.stringify(evidencia, null, 2) + '\n');
  console.log(`Evidência (só números): ${saida}`);
}
