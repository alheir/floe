// Yosys en WASM -> JSON word-level listo para sim.js.
// Resuelve módulos como iverilog -y: lib/<módulo>.v entra sólo si nadie más define ese módulo.
import { runYosys } from '@yowasp/yosys';
import prims from './prims.js';
import { t } from './i18n.js';

const modulesIn = src => [...src.matchAll(/^\s*module\s+(\w+)/gm)].map(m => m[1]);

// files: {nombre: código} propios; lib: {nombre: código} candidatos; top: módulo raíz;
// data: {nombre: contenido} para $readmemh/$readmemb (mensaje.hex...).
export async function synth({ files, lib = {}, data = {}, top, log = () => {} }) {
  const all = { ...files };
  const defined = new Set(Object.values(files).flatMap(modulesIn));
  for (const [f, code] of Object.entries(lib))
    if (!modulesIn(code).some(m => defined.has(m))) all[`lib_${f}`] = code;
  all['_prims.v'] = prims;

  const script = [
    `read_verilog ${Object.keys(all).join(' ')}`,
    `hierarchy -check -top ${top}`,
    'proc; flatten; tribuf -logic; memory; opt_clean; opt; wreduce; opt_clean',
    'write_json out.json',
  ].join('; ');
  let out = '', res;
  const dec = new TextDecoder();
  try {
    res = await runYosys(['-q', '-p', script], { ...data, ...all }, {
      stdout: null,
      stderr: d => { if (d) { out += dec.decode(d); log(d); } },
    });
  } catch (e) {
    // Sin los códigos de color de la terminal, que en la página son ruido.
    throw new Error(`yosys: ${out.replace(/\x1b\[[0-9;]*m/g, '').trim() || e.message}`);
  }
  if (!res?.['out.json']) throw new Error(t('yosys produced no output:\n{0}', out));
  return JSON.parse(res['out.json']);
}
