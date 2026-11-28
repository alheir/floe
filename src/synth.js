// Yosys en WASM -> JSON word-level listo para sim.js.
// Resuelve módulos como iverilog -y: lib/<módulo>.v entra sólo si nadie más define ese módulo.
import { runYosys } from '@yowasp/yosys';
import prims from './prims.js';
import { t } from './i18n.js';

const modulesIn = src => [...src.matchAll(/^\s*module\s+(\w+)/gm)].map(m => m[1]);

// files: {nombre: código} propios; lib: {nombre: código} candidatos. Los de lib llevan lib_ adelante.
export function sources(files, lib = {}) {
  const all = { ...files };
  const defined = new Set(Object.values(files).flatMap(modulesIn));
  for (const [f, code] of Object.entries(lib))
    if (!modulesIn(code).some(m => defined.has(m))) all[`lib_${f}`] = code;
  return all;
}

// Corre un script de Yosys sobre files ({nombre: contenido}) y devuelve los archivos resultantes.
export async function yosys(script, files, log = () => {}) {
  let out = '';
  const dec = new TextDecoder();
  try {
    return await runYosys(['-q', '-p', script], files, {
      stdout: null,
      stderr: d => { if (d) { out += dec.decode(d); log(d); } },
    });
  } catch (e) {
    // Sin los códigos de color de la terminal, que en la página son ruido.
    throw new Error(`yosys: ${out.replace(/\x1b\[[0-9;]*m/g, '').trim() || e.message}`);
  }
}

// top: módulo raíz; data: {nombre: contenido} para $readmemh/$readmemb (mensaje.hex...).
export async function synth({ files, lib = {}, data = {}, top, log }) {
  const all = { ...sources(files, lib), '_prims.v': prims };
  const script = [
    `read_verilog ${Object.keys(all).join(' ')}`,
    `hierarchy -check -top ${top}`,
    'proc; flatten; tribuf -logic; memory; opt_clean; opt; wreduce; opt_clean',
    'write_json out.json',
  ].join('; ');
  const res = await yosys(script, { ...data, ...all }, log);
  if (!res?.['out.json']) throw new Error(t('yosys produced no output'));
  return JSON.parse(res['out.json']);
}
