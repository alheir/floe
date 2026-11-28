// Equivalencia ciclo a ciclo sim.js vs Icarus con clocks derivados, ripple, negedge, compuerta,
// pulsador como clock, salida en Z y $sdffce (reset con enable). Además, SB_IO de salida (sin modelo en Icarus) a mano.
//   node --experimental-wasm-exnref test/clocks/run.mjs
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { synth } from '../../src/synth.js';
import { compile } from '../../src/sim.js';
import { toVcd, stateNames, valueAt } from '../../src/analyzer.js';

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
  return `${[o.q_div, o.q_rip, o.q_neg, o.q_btn, o.q_gate, o.q_wrap, o.q_lat, o.q_lat2].map(x => x.toString(16)).join(' ')} ${bin(o.bus, z.bus ?? 0, 4)}`;
});

let bad = 0;
for (let i = 0; i < N; i++) if (ref[i] !== got[i]) { if (bad++ < 5) console.log(`ciclo ${i}: icarus "${ref[i]}" sim.js "${got[i]}"`); }
console.log(`clocks: ${N} ciclos, ${bad} diferencias (${sim.stats.derived} clocks derivados, ${sim.stats.negedge} FF en negedge, ${sim.stats.latches} latches)`);
assert.ok(sim.warnings.some(w => /latch inferred for lat \(clk_top\.v:\d+\)/.test(w)), `aviso del latch: ${sim.warnings}`);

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

// Pull-up desde el .pcf: el pin suelto arranca en 1.
{
  const j = await synth({ files: { 'pu.v': 'module pu(input wire [1:0] b, output wire [1:0] y); assign y = b; endmodule' }, top: 'pu' });
  assert.equal(compile(j, 'pu').read().y, 0);
  const s3 = compile(j, 'pu', { b: 2 });
  assert.equal(s3.inputs.b.pullup, 2);
  assert.equal(s3.read().y, 2);
}
console.log('pull-up del .pcf: OK');

// Analizador: un contador de 3 bits y su entrada de habilitación, grabados ciclo a ciclo, y su VCD.
{
  const j = await synth({ files: { 'cnt.v': 'module cnt(input wire clk, input wire en, output reg [2:0] q = 0); always @(posedge clk) if (en) q <= q + 1; endmodule' }, top: 'cnt' });
  const s4 = compile(j, 'cnt');
  const sigs = [{ name: 'en', width: 1 }, { name: 'q', width: 3 }], lanes = sigs.map(() => ({ t: [], v: [], z: [] }));
  const rec = s4.recorder(sigs.map(s => s.name), lanes);
  let n = rec(0);
  s4.set('en', 1);
  for (let cy = 1; cy <= 10; cy++) { s4.step(); n += rec(cy); }
  assert.deepEqual(lanes[0], { t: [0, 1], v: [0, 1], z: [0, 0], last: 1, lastZ: 0 });
  assert.deepEqual(lanes[1].v, [0, 1, 2, 3, 4, 5, 6, 7, 0, 1, 2]);
  assert.equal(n, 2 + 11);
  const vcd = toVcd('cnt', sigs, lanes, 12e6, 0, 10);
  assert.match(vcd, /\$var wire 3 " q \[2:0\] \$end/);
  assert.match(vcd, /#83333\n1!\nb001 "\n/);               // ciclo 1 a 12 MHz = 83 333 ps
  assert.ok(vcd.endsWith('#833333\n'));
  // Grabación que empezó en el ciclo 3: el VCD arranca en 0 y anota el corrimiento.
  const v3 = toVcd('cnt', [sigs[1]], [{ t: [3, 4], v: [3, 4], z: [0, 0] }], 12e6, 3, 10);
  assert.match(v3, /^\$comment recording started at sim time 2\.5e-7 s; one sample per clock cycle \(12 MHz\) \$end\n/);
  assert.match(v3, /#0\nb011 !\n#83333\nb100 !\n#583333\n$/);
}
// Con Z: un bus de 2 bits, uno en tres estados.
{
  const j = await synth({ files: { 'tz.v': 'module tz(input wire oe, output wire [1:0] p); assign p[0] = oe ? 1\'b1 : 1\'bz; assign p[1] = 1\'b0; endmodule' }, top: 'tz' });
  const s5 = compile(j, 'tz'), sigs = [{ name: 'p', width: 2 }], lanes = [{ t: [], v: [], z: [] }];
  const rec = s5.recorder(['p'], lanes);
  rec(0); s5.set('oe', 1); s5.eval(); rec(1);
  assert.deepEqual(lanes[0].z, [1, 0]);
  assert.match(toVcd('tz', sigs, lanes, 12e6, 0, 1), /#0\nb0z !\n#83333\nb01 !\n/);
}
// Redes internas: el estado de una FSM en un submódulo, con sus nombres y en su $scope del VCD.
{
  const fsm = `module fsm(input wire clk, input wire go, output wire busy);
  localparam IDLE = 2'd0, RUN = 2'b01, DONE = 2'd2;
  reg [1:0] estado = IDLE;
  always @(posedge clk) case (estado) IDLE: if (go) estado <= RUN; RUN: estado <= DONE; default: estado <= IDLE; endcase
  assign busy = estado != IDLE;
endmodule`;
  const files = { 'fsm.v': fsm, 'ft.v': 'module ft(input wire clk, input wire go, output wire busy); fsm u (.clk(clk), .go(go), .busy(busy)); endmodule' };
  const s6 = compile(await synth({ files, top: 'ft' }), 'ft');
  const net = s6.nets.find(x => x.name === 'u.estado');
  assert.deepEqual(net, { name: 'u.estado', width: 2, file: 'fsm.v' });
  assert.ok(!s6.nets.some(x => x.name === 'clk'), 'el clock no se graba');
  // Con SB_HFOSC: ni el clock ni su alias en un submódulo; un divisor sí.
  const hf = await synth({ files: { 'hf.v': `module dv(input wire clk, output reg q = 0); always @(posedge clk) q <= ~q; endmodule
module hf(output wire led); wire clk;
  SB_HFOSC #(.CLKHF_DIV("0b00")) osc (.CLKHFPU(1'b1), .CLKHFEN(1'b1), .CLKHF(clk));
  dv u (.clk(clk), .q(led)); endmodule` }, top: 'hf' });
  const names = compile(hf, 'hf').nets.map(x => x.name);
  assert.ok(!names.includes('clk') && !names.includes('u.clk') && names.includes('u.q'), names.join(' '));
  const states = stateNames(files)['fsm.v'].estado;
  assert.deepEqual([...states], [[0, 'IDLE'], [1, 'RUN'], [2, 'DONE']]);
  const sigs = [{ name: 'busy', width: 1 }, { name: 'u.estado', width: 2 }], lanes = sigs.map(() => ({ t: [], v: [], z: [] }));
  const rec = s6.recorder(sigs.map(x => x.name), lanes);
  rec(0); s6.set('go', 1);
  for (let cy = 1; cy <= 4; cy++) { s6.step(); rec(cy); }
  assert.deepEqual(lanes[1].v, [0, 1, 2, 0, 1]);
  const st = { ...sigs[1], states };
  assert.deepEqual([-1, 0, 1, 2.5, 9].map(c => valueAt(st, lanes[1], c)), ['', 'IDLE', 'RUN', 'DONE', 'RUN']);
  assert.equal(valueAt(sigs[0], lanes[0], 1), '1');
  assert.match(toVcd('ft', sigs, lanes, 12e6, 0, 4), /\$scope module ft \$end\n\$var wire 1 ! busy \$end\n\$scope module u \$end\n\$var wire 2 " estado \[1:0\] \$end\n\$upscope \$end\n\$upscope \$end\n\$enddefinitions/);
}
console.log('analizador: OK');

// Fuentes de clock: PLL desde el puerto de 12 MHz (icepll -o 48: DIVR 0, DIVF 63, DIVQ 4) a través de
// SB_GB, PLL desde el HFOSC con GENCLK_HALF, SB_LFOSC, y el error de dos clocks independientes.
const clkSrc = async (v, top) => compile(await synth({ files: { [`${top}.v`]: v }, top }), top);
{
  const s = await clkSrc(`module p1(input wire clk12, output wire [7:0] q, output wire lock);
    wire c, g;
    SB_PLL40_PAD #(.FEEDBACK_PATH("SIMPLE"), .DIVR(4'b0000), .DIVF(7'b0111111), .DIVQ(3'b100), .FILTER_RANGE(3'b001))
      pll (.PACKAGEPIN(clk12), .PLLOUTGLOBAL(c), .LOCK(lock), .RESETB(1'b1), .BYPASS(1'b0));
    SB_GB gb (.USER_SIGNAL_TO_GLOBAL_BUFFER(c), .GLOBAL_BUFFER_OUTPUT(g));
    reg [7:0] n = 8'd0;
    always @(posedge g) n <= n + 8'd1;
    assign q = n;
  endmodule`, 'p1');
  assert.equal(s.clock.kind, 'pll');
  assert.equal(s.clock.hz, 48e6);
  assert.ok(s.clockPorts.has('clk12'), 'el puerto de referencia no es un pin clickeable');
  for (let i = 0; i < 5; i++) s.step();
  assert.equal(s.read().q, 5);
  assert.equal(s.read().lock, 1);
}
{
  const s = await clkSrc(`module p2(output wire [7:0] q);
    wire h, c;
    SB_HFOSC #(.CLKHF_DIV("0b10")) osc (.CLKHFPU(1'b1), .CLKHFEN(1'b1), .CLKHF(h));
    SB_PLL40_CORE #(.FEEDBACK_PATH("SIMPLE"), .DIVR(4'b0000), .DIVF(7'b0000111), .DIVQ(3'b000), .PLLOUT_SELECT("GENCLK_HALF"))
      pll (.REFERENCECLK(h), .PLLOUTCORE(c), .RESETB(1'b1), .BYPASS(1'b0));
    reg [7:0] n = 8'd0;
    always @(posedge c) n <= n + 8'd1;
    assign q = n;
  endmodule`, 'p2');
  assert.equal(s.clock.hz, 12e6 * 8 / 2, 'HFOSC/4 = 12 MHz, ×8, GENCLK_HALF');
}
{
  const s = await clkSrc(`module l(output wire q);
    wire c; reg r = 1'b0;
    SB_LFOSC osc (.CLKLFPU(1'b1), .CLKLFEN(1'b1), .CLKLF(c));
    always @(posedge c) r <= ~r;
    assign q = r;
  endmodule`, 'l');
  assert.deepEqual([s.clock.kind, s.clock.hz], ['lfosc', 10e3]);
}
await assert.rejects(clkSrc(`module d(input wire clk12, output wire [1:0] q);
    wire c; reg a = 1'b0, b = 1'b0;
    SB_PLL40_PAD #(.DIVF(7'd63), .DIVQ(3'd4)) pll (.PACKAGEPIN(clk12), .PLLOUTCORE(c), .RESETB(1'b1), .BYPASS(1'b0));
    always @(posedge c) a <= ~a;
    always @(posedge clk12) b <= ~b;
    assign q = {a, b};
  endmodule`, 'd'), /two independent clocks/);
console.log('PLL, SB_GB y SB_LFOSC: OK');
process.exit(bad ? 1 : 0);
