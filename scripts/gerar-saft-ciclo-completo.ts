/**
 * Gera os ficheiros SAF-T (PT) 1.04_01 do ciclo completo (2026 e 2027)
 * para validação contra o XSD oficial da AT.
 *
 * Uso: SAFT_OUT_DIR=artefactos node --import tsx scripts/gerar-saft-ciclo-completo.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { construirCicloCompleto } from '../src/lib/contabilidade/cicloCompleto';

const outDir = process.env.SAFT_OUT_DIR || 'saft-svat-out';
const ciclo = construirCicloCompleto();
fs.mkdirSync(outDir, { recursive: true });
const f2026 = path.join(outDir, 'saft-ciclo-2026.xml');
const f2027 = path.join(outDir, 'saft-ciclo-2027.xml');
fs.writeFileSync(f2026, ciclo.xml2026, 'utf8');
fs.writeFileSync(f2027, ciclo.xml2027, 'utf8');
console.log(`SAF-T 2026: ${f2026} (${ciclo.contab2026.lancamentos.length} movimentos)`);
console.log(`SAF-T 2027: ${f2027} (${ciclo.contab2027.lancamentos.length} movimentos)`);
