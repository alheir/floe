// Yosys fuera del hilo principal: la página no se congela mientras sintetiza.
import { synth } from './synth.js';
import { setLang } from './i18n.js';

onmessage = async ({ data }) => {
  setLang(data.lang);
  try { postMessage({ json: await synth(data.args) }); } catch (e) { postMessage({ error: e.message }); }
};
