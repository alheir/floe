// Yosys (y nextpnr) fuera del hilo principal: la página no se congela mientras sintetiza.
// job 'sim': JSON para sim.js; job 'chip': síntesis real para el UP5K (chip.js).
import { synth } from './synth.js';
import { setLang } from './i18n.js';

onmessage = async ({ data }) => {
  setLang(data.lang);
  globalThis.CHIPDB_URL = data.chipdb;
  try {
    if (data.job === 'chip') {
      const { buildChip } = await import('./chip.js');      // nextpnr se carga recién cuando se pide
      const r = await buildChip(data.args);
      postMessage({ json: r }, [r.bin.buffer]);
    } else postMessage({ json: await synth(data.args) });
  } catch (e) { postMessage({ error: e.message }); }
};
