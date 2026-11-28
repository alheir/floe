// Textos de la interfaz: en inglés en el código y su traducción al español acá.
// t('Synthesizing {0}…', x) reemplaza {n} por el argumento n. Sin traducción, queda el inglés.
const ES = {
  // index.html
  'Open folder…': 'Abrir carpeta…',
  '(open a folder first)': '(primero abrí una carpeta)',
  'Synthesize and run': 'Sintetizar y correr',
  'Pause': 'Pausa',
  'Resume': 'Seguir',
  'Restart': 'Reiniciar',
  'Real time (1×)': 'Tiempo real (1×)',
  'Open a project folder and choose the top module.': 'Abrí una carpeta de proyecto y elegí el módulo top.',
  // main.js
  '{0} files, {1} top candidates.': '{0} archivos, {1} módulos candidatos a top.',
  'Synthesizing {0} with Yosys (WASM)…': 'Sintetizando {0} con Yosys (WASM)…',
  '{0}: synthesized in {1} s, {2} FF, {3} cells.': '{0}: sintetizado en {1} s, {2} FF, {3} celdas.',
  'Files: {0}': 'Archivos: {0}',
  'Pins: {0}': 'Pines: {0}',
  '(no .pcf: ports are not on the board)': '(sin .pcf: los puertos no aparecen en la placa)',
  'Parts: {0} ({1}).': 'Partes: {0} ({1}).',
  'none': 'ninguna',
  'Arrows point into the board for inputs and out of it for outputs. Inputs are clicked on the pin or its name:':
    'Las flechas apuntan hacia la placa en las entradas y hacia afuera en las salidas. Las entradas se clickean en el pin o en su nombre:',
  '· with pull-up (PULLUP in SB_IO or -pullup yes in the .pcf): reads 1, and 0 while you hold it down, like a button to GND.':
    '· con pull-up (PULLUP en SB_IO o -pullup yes en el .pcf): lee 1, y 0 mientras lo mantenés apretado, como un pulsador a GND.',
  '· without pull-up: each click toggles it between 0 and 1, like a switch.':
    '· sin pull-up: cada clic lo cambia entre 0 y 1, como una llave.',
  'No flip-flops: purely combinational logic.': 'Sin flip-flops: lógica combinacional pura.',
  'Clock: SB_HFOSC at {0} MHz.': 'Clock: SB_HFOSC a {0} MHz.',
  'Clock: port {0} at {1} MHz ({2}).': 'Clock: puerto {0} a {1} MHz ({2}).',
  'Clock: SB_LFOSC at 10 kHz.': 'Clock: SB_LFOSC a 10 kHz.',
  'Clock: PLL at {0} MHz, from {1}.': 'Clock: PLL a {0} MHz, desde {1}.',
  '12 MHz oscillator, OSC jumper': 'oscilador de 12 MHz, puente OSC',
  'Clock: {0} on pin 20, but the OSC jumper is open: no clock (click OSC on the board).':
    'Clock: {0} en el pin 20, pero el puente OSC está abierto: no hay clock (clic en OSC en la placa).',
  'No clock: the OSC jumper is open (click OSC on the board).': 'Sin clock: el puente OSC está abierto (clic en OSC en la placa).',
  'OSC jumper (R16): connects the 12 MHz oscillator to pin 20. Click to open or close it.':
    'Puente OSC (R16): une el oscilador de 12 MHz con el pin 20. Clic para abrirlo o cerrarlo.',
  'assumed 12 MHz: pin {0} is not the oscillator (20)': 'se asumen 12 MHz: el pin {0} no es el del oscilador (20)',
  '{0}: the PLL reference is neither a port nor an oscillator': '{0}: la referencia del PLL no es un puerto ni un oscilador',
  'sim time {0} s · {1} M cycles/s · {2}': 't simulado {0} s · {1} M ciclos/s · {2}',
  'real time or faster': 'tiempo real o más',
  '{0}× slower than the board': '{0}× más lento que la placa',
  'real time: cannot keep up, {0}× slower': 'tiempo real: no llega, {0}× más lento',
  'RGB LED': 'LED RGB',
  'FPGA pin {0}': 'pin {0} del FPGA',
  'RGB LED, red ({0} of SB_RGBA_DRV; active low without it)': 'LED RGB, rojo ({0} de SB_RGBA_DRV; sin él, activo en bajo)',
  'RGB LED, green ({0} of SB_RGBA_DRV; active low without it)': 'LED RGB, verde ({0} de SB_RGBA_DRV; sin él, activo en bajo)',
  'RGB LED, blue ({0} of SB_RGBA_DRV; active low without it)': 'LED RGB, azul ({0} de SB_RGBA_DRV; sin él, activo en bajo)',
  'global clock input {0}': 'entrada de clock global {0}',
  'shared with the SPI flash': 'compartido con la flash SPI',
  'VIO: I/O bank supply': 'VIO: alimentación del banco de E/S',
  'RST: FPGA reset (CRESET_B)': 'RST: reset del FPGA (CRESET_B)',
  'DONE: configuration done (CDONE)': 'DONE: configuración terminada (CDONE)',
  '+5 V from USB': '+5 V del USB',
  '12 MHz oscillator output (to pin 20 with the OSC jumper)': 'salida del oscilador de 12 MHz (al pin 20 con el puente OSC)',
  'from upduino.json': 'de upduino.json',
  'invalid upduino.json ({0}); suggested by name': 'upduino.json inválido ({0}); sugeridas por nombre',
  'suggested by port name': 'sugeridas por nombre de puerto',
  'no .pcf, no pins to connect them to': 'sin .pcf no hay pines para conectarlas',
  'Add part…': 'Agregar parte…',
  'Download upduino.json': 'Descargar upduino.json',
  'Save it in the top module folder and the parts load on their own': 'Guardarlo en la carpeta del top para que las partes se carguen solas',
  'Remove': 'Quitar',
  'Send on rx (Enter)…': 'Enviar por rx (Enter)…',
  'rx not connected': 'rx sin conectar',
  'append \\r\\n': 'agregar \\r\\n',
  'rows with pull-up, active column at 0': 'filas con pull-up, columna activa en 0',
  'rows without pull-up: external pull-down, active column at 1': 'filas sin pull-up: pull-down externo, columna activa en 1',
  '5 ms bounce': 'rebote de 5 ms',
  'Waiting for a frame (latch edge).': 'Esperando un frame (flanco de latch).',
  '{0} bits, in arrival order: {1}': '{0} bits, en orden de llegada: {1}',
  '{0} bits: expected 16, 28 or 32': '{0} bits: se esperan 16, 28 o 32',
  'latch on ↓': 'latch en ↓',
  'latch on ↑': 'latch en ↑',
  'right digit first': 'primero el dígito derecho',
  'reversed bits (dp/MSB first)': 'bits al revés (dp/MSB primero)',
  'segment on at 0': 'segmento en 0 = encendido',
  'segments active low': 'segmentos activos en 0',
  'digits active low': 'dígitos activos en 0',
  // parts.js
  'UART terminal': 'Terminal UART',
  '4×4 keypad': 'Teclado 4×4',
  'keypad': 'teclado',
  'Serial 7-segment display': 'Display serie de 7 segmentos',
  'serial display': 'display serie',
  'Multiplexed 7-segment display': 'Display de 7 segmentos multiplexado',
  // sim.js, project.js, synth.js
  'module {0} not found': 'no está el módulo {0}',
  '{0}: {1} bits (32 max in this version)': '{0}: {1} bits (máximo 32 en esta versión)',
  'unsupported cell: {0} ({1})': 'celda no soportada: {0} ({1})',
  'unflattened module or primitive without a model: {0}': 'módulo sin aplanar o primitiva sin modelo: {0}',
  '{0} is not connected to anything (an unconnected or commented-out port?)': '{0} no está conectada a nada (¿un puerto sin conectar o comentado?)',
  'an internal net (bit {0})': 'un net interno (bit {0})',
  '{0}: SB_IO only as input (D_IN_0) for now': '{0}: SB_IO sólo como entrada (D_IN_0) por ahora',
  'combinational loop at {0}': 'lazo combinacional en {0}',
  'no input {0}': 'no hay entrada {0}',
  'no signal {0}': 'no hay ninguna señal {0}',
  '{0}: inout ports are not supported yet': '{0}: los puertos inout todavía no están soportados',
  '{0}: SB_IO as input and output at once is not supported yet': '{0}: SB_IO como entrada y salida a la vez todavía no está soportado',
  'no FF clock comes from a port, an oscillator or a PLL (a clock made only by logic?)': 'ningún clock de FF sale de un puerto, un oscilador o un PLL (¿un clock hecho sólo con lógica?)',
  'two independent clocks ({0} and {1}): only one is simulated': 'dos clocks independientes ({0} y {1}): se simula uno solo',
  'derived clocks do not settle (a clock loop?)': 'los clocks derivados no se estabilizan (¿un lazo de clock?)',
  'parts watch {0} output pins (32 max)': 'las partes miran {0} pines de salida (máximo 32)',
  'fuentes.f names {0}, which is not in the loaded folder': 'fuentes.f nombra {0}, que no está en la carpeta cargada',
  'module {0} is defined in several places with different content: {1}. List the right one in fuentes.f':
    'el módulo {0} está definido en varios lugares con contenido distinto: {1}. Listá el que corresponde en fuentes.f',
  'yosys produced no output:\n{0}': 'yosys no generó salida:\n{0}',
  'Logic analyzer': 'Analizador lógico',
  'Record': 'Grabar',
  'Stop': 'Detener',
  'Download VCD': 'Descargar VCD',
  '{0} changes': '{0} cambios',
  'Buffer full ({0} changes): recording stopped.': 'Memoria llena ({0} cambios): se detuvo la grabación.',
  'Cycle by cycle. Recording slows the simulation down; open the VCD in Surfer.':
    'Ciclo a ciclo. Grabar hace más lenta la simulación; el VCD se abre con Surfer.',
  'Add signal… (u_fsm.state)': 'Agregar señal… (u_fsm.estado)',
  'ports only': 'sólo los puertos',
  'Live': 'En vivo',
  'Follow the last cycle again': 'Volver a seguir el último ciclo',
  'Wheel: zoom · drag: move · hover: values': 'Rueda: zoom · arrastrar: mover · pasar el mouse: valores',
  'cycle {0}': 'ciclo {0}',
};

function initial() {
  try { const s = localStorage.getItem('lang'); if (s) return s; } catch { /* sin localStorage */ }
  return typeof navigator !== 'undefined' && navigator.language?.startsWith('es') ? 'es' : 'en';
}

export let lang = typeof window === 'undefined' ? 'en' : initial();
export function setLang(l) {
  lang = l;
  try { localStorage.setItem('lang', l); } catch { /* sin localStorage */ }
}
export const t = (s, ...a) => ((lang === 'es' && ES[s]) || s).replace(/\{(\d)\}/g, (_, i) => a[i]);
