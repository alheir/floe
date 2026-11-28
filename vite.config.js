// YoWASP carga su .wasm con new URL(..., import.meta.url): no hay que pre-empaquetarlo.
// base relativa: el sitio anda en cualquier subruta (alheir.github.io/floe/).
export default { base: './', optimizeDeps: { exclude: ['@yowasp/yosys'] }, worker: { format: 'es' } };
