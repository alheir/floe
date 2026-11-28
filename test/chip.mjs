// Síntesis real para el UP5K (chip.js) con el fixture led, y un error de nextpnr legible.
//   node --experimental-wasm-exnref test/chip.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildChip } from '../src/chip.js';

const led = join(dirname(fileURLToPath(import.meta.url)), 'led');
const files = { 'top_led.v': readFileSync(join(led, 'top_led.v'), 'utf8') }, pcf = readFileSync(join(led, 'top_led.pcf'), 'utf8');

const r = await buildChip({ files, top: 'top_led', pcf });
assert.equal(r.cells.SB_LUT4, 3);
assert.equal(r.util.ICESTORM_LC.used, 6);
assert.equal(r.util.ICESTORM_LC.available, 5280);
assert.ok(r.fmax.clk.achieved > r.fmax.clk.constraint, 'top_led cierra timing a 48 MHz');
assert.match(r.path, /^Critical path report for clock 'clk'[^]*ns logic, [\d.]+ ns routing$/);
assert.equal(r.bin.length, 104090, 'tamaño de un bitstream del UP5K');

// Un pin que no existe en el SG48: el error de nextpnr, no un "exit code 1".
await assert.rejects(buildChip({ files, top: 'top_led', pcf: pcf.replace(/btn\s+2/, 'btn 99') }), /nextpnr: .*99/);
console.log(`chip: OK (LC ${r.util.ICESTORM_LC.used}, ${r.fmax.clk.achieved.toFixed(1)} MHz)`);
