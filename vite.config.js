// YoWASP carga su .wasm con new URL(..., import.meta.url): no hay que pre-empaquetarlo.
// base relativa: el sitio anda en cualquier subruta (alheir.github.io/floe/).
import { fileURLToPath } from 'node:url';

// nextpnr-ice40 en el navegador: la copia de scripts/chipdb.mjs, que baja sólo la base del UP5K.
const nextpnr = fileURLToPath(new URL('./node_modules/@yowasp/nextpnr-ice40/gen/bundle-up5k.js', import.meta.url));

export default {
  base: './',
  resolve: { alias: { '@yowasp/nextpnr-ice40': nextpnr } },
  optimizeDeps: { exclude: ['@yowasp/yosys', '@yowasp/nextpnr-ice40'] },
  worker: { format: 'es' },
};
