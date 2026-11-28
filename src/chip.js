// Síntesis real para el iCE40UP5K (como apio build): Yosys synth_ice40, nextpnr-ice40 e icepack.
// En el navegador, vite.config.js hace que nextpnr baje sólo la base de datos del UP5K.
import { runNextpnrIce40, runIcepack } from '@yowasp/nextpnr-ice40';
import { sources, yosys } from './synth.js';

const run = async (fn, args, files) => {
  let out = '';
  const dec = new TextDecoder(), keep = d => { if (d) out += dec.decode(d); };
  try {
    return { res: await fn(args, files, { stdout: keep, stderr: keep }), out };
  } catch (e) {
    const err = out.split('\n').filter(l => /ERROR|error:/.test(l)).join('\n');
    throw new Error(`${args[0] === '--up5k' ? 'nextpnr' : 'icepack'}: ${err || out.trim().split('\n').slice(-5).join('\n') || e.message}`);
  }
};

// Devuelve {cells: {SB_LUT4: n, ...}, util: {ICESTORM_LC: {used, available}, ...},
// fmax: {clock: {achieved, constraint}}, path: camino crítico (texto), bin: Uint8Array}.
export async function buildChip({ files, lib = {}, data = {}, top, pcf, log }) {
  const all = sources(files, lib);
  const y = await yosys(`read_verilog ${Object.keys(all).join(' ')}; synth_ice40 -top ${top} -json chip.json; tee -q -o stat.json stat -json`,
    { ...data, ...all }, log);
  const cells = JSON.parse(y['stat.json']).design.num_cells_by_type;
  const { res: r, out } = await run(runNextpnrIce40,
    ['--up5k', '--package', 'sg48', '--json', 'chip.json', '--asc', 'chip.asc', '--report', 'report.json', ...(pcf ? ['--pcf', 'top.pcf'] : [])],
    { 'chip.json': y['chip.json'], ...(pcf && { 'top.pcf': pcf }) });
  const { res: b } = await run(runIcepack, ['chip.asc', 'chip.bin'], { 'chip.asc': r['chip.asc'] });
  const report = JSON.parse(r['report.json']);
  // Camino crítico del último reporte (después de rutear), sin las rutas a los fuentes.
  const lines = out.split('\n').map(l => l.replace(/^Info: ?/, ''));
  const i = lines.findLastIndex(l => /^Critical path report for clock/.test(l));
  const j = i < 0 ? -1 : lines.findIndex((l, k) => k > i && /ns logic, .* ns routing/.test(l));
  const path = i < 0 || j < 0 ? '' : lines.slice(i, j + 1).filter(l => !/Defined in:|\.v:\d/.test(l)).join('\n');
  return { cells, util: report.utilization, fmax: report.fmax, path, bin: b['chip.bin'] };
}
