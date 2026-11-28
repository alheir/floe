// UPduino v3.1 como datos: las dos tiras de 24 pines, de arriba (lado del USB) hacia abajo.
// Números = pin del FPGA (lo que usa el .pcf); el resto, alimentación y configuración. Fuente: el
// pinout de la documentación de tinyVision (docs/source/features/specs.rst, v3.0 y 3.1), que
// coincide con amaranth_boards/upduino_v3.py. La serigrafía de la v3.0 intercambia GND y 12M (der.).
// LED RGB en 41/39/40, activo en bajo si no pasa por SB_RGBA_DRV.
export const UPDUINO = {
  name: 'UPduino v3.1',
  chip: 'iCE40UP5K',
  headers: [
    'GND VIO RST DONE 41 39 40 5V 3V3 GND 23 25 26 27 32 35 31 37 34 43 36 42 38 28'.split(' '),
    '16 15 17 14 20 10 GND 12M 12 21 13 19 18 11 9 6 44 4 3 48 45 47 46 2'.split(' '),
  ],
  rgb: { 41: 'red', 39: 'green', 40: 'blue' },
  rgbDrv: { 41: 'RGB2', 39: 'RGB0', 40: 'RGB1' },   // salida de SB_RGBA_DRV que va a cada pin
  flash: ['14', '15', '16', '17'],                 // compartidos con la flash SPI
  global: { 35: 'G0', 37: 'G1', 20: 'G3', 44: 'G6' },
  // Pines que no son del FPGA: clase para el dibujo y descripción.
  special: {
    GND: ['gnd', 'GND'], VIO: ['pwr', 'VIO: I/O bank supply'], RST: ['cfg', 'RST: FPGA reset (CRESET_B)'],
    DONE: ['cfg', 'DONE: configuration done (CDONE)'], '5V': ['v5', '+5 V from USB'], '3V3': ['v33', '+3.3 V'],
    '12M': ['cfg', '12 MHz oscillator output (to pin 20 with the OSC jumper)'],
  },
};

// set_io [opciones] puerto[i] pin  ->  pins: {"puerto[i]": "pin"}, pullups: {puerto: máscara de bits}.
// -pullup yes enciende el pull-up del pin, como PULLUP en SB_IO (nextpnr hace lo mismo).
export function parsePcf(text) {
  const pins = {}, pullups = {};
  for (const line of text.split(/\r?\n/)) {
    const t = line.replace(/#.*/, '').trim().split(/\s+/);
    if (t[0] !== 'set_io') continue;
    const args = [], opts = {};
    for (let i = 1; i < t.length; i++) {
      if (/^-pullup(_resistor)?$/.test(t[i])) opts[t[i]] = t[++i];       // opciones con valor
      else if (!t[i].startsWith('-')) args.push(t[i]);
    }
    if (args.length < 2) continue;
    pins[args[0]] = args[1];
    if (opts['-pullup'] === 'yes') {
      const [, name, i = 0] = args[0].match(/^(.+?)(?:\[(\d+)\])?$/);
      pullups[name] = (pullups[name] ?? 0) | (1 << i);
    }
  }
  return { pins, pullups };
}
