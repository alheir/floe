// Equivalencia ciclo a ciclo sim.js vs Icarus con clocks derivados, ripple, negedge, compuerta,
// pulsador como clock y salida en Z. Además, SB_IO de salida (sin modelo en Icarus) a mano.
//   node --experimental-wasm-exnref test/clocks/run.mjs
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { synth } from '../../src/synth.js';
import { compile } from '../../src/sim.js';

const here = dirname(fileURLToPath(import.meta.url));

let seed = 7;
const rnd = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
const stim = [];
let btn = 0, en = 0, oe = 0;
for (let i = 0; i < 3000; i++) {
  if (rnd(7) === 0) btn ^= 1;
  if (rnd(11) === 0) en ^= 1;
  if (rnd(13) === 0) oe ^= 1;
  stim.push((btn << 2) | (en << 1) | oe);
}
const N = stim.length;
writeFileSync(join(here, 'stim.hex'), stim.map(v => v.toString(16)).join('\n'));

execFileSync('iverilog', ['-g2005', `-DN=${N}`, '-o', 'clk.vvp', 'clk_top.v', 'clk_tb.v'], { cwd: here });
execFileSync('vvp', ['-n', 'clk.vvp'], { cwd: here });
const ref = readFileSync(join(here, 'icarus.txt'), 'utf8').trim().split(/\r?\n/);

const json = await synth({ files: { 'clk_top.v': readFileSync(join(here, 'clk_top.v'), 'utf8') }, top: 'clk_top' });
const sim = compile(json, 'clk_top');
const bin = (v, z, w) => Array.from({ length: w }, (_, i) => ((z >> (w - 1 - i)) & 1 ? 'z' : (v >> (w - 1 - i)) & 1)).join('');
const got = stim.map(v => {
  sim.set('btn', v >> 2); sim.set('en', (v >> 1) & 1); sim.set('oe', v & 1);
  sim.step();
  const o = sim.read(), z = sim.readZ();
  return `${[o.q_div, o.q_rip, o.q_neg, o.q_btn, o.q_gate].map(x => x.toString(16)).join(' ')} ${bin(o.bus, z.bus ?? 0, 4)}`;
});

let bad = 0;
for (let i = 0; i < N; i++) if (ref[i] !== got[i]) { if (bad++ < 5) console.log(`ciclo ${i}: icarus "${ref[i]}" sim.js "${got[i]}"`); }
console.log(`clocks: ${N} ciclos, ${bad} diferencias (${sim.stats.derived} clocks derivados, ${sim.stats.negedge} FF en negedge)`);

// SB_IO de salida: con OUTPUT_ENABLE (tres estados) y sin él (siempre manejado).
const io = `module io_top(input wire oe, input wire d, output wire p, output wire q);
  SB_IO #(.PIN_TYPE(6'b1010_01)) a (.PACKAGE_PIN(p), .OUTPUT_ENABLE(oe), .D_OUT_0(d));
  SB_IO #(.PIN_TYPE(6'b0110_01)) b (.PACKAGE_PIN(q), .D_OUT_0(d));
endmodule`;
const s2 = compile(await synth({ files: { 'io_top.v': io }, top: 'io_top' }), 'io_top');
for (const [o, d] of [[0, 1], [1, 1], [1, 0], [0, 0]]) {
  s2.set('oe', o); s2.set('d', d); s2.eval();
  const r = s2.read(), z = s2.readZ();
  assert.equal(z.p, o ? 0 : 1, `SB_IO con oe=${o}: Z`);
  if (o) assert.equal(r.p, d);
  assert.equal(r.q, d);
  assert.equal(z.q, undefined, 'sin OUTPUT_ENABLE no puede quedar en Z');
}
console.log('SB_IO de salida: OK');
process.exit(bad ? 1 : 0);
