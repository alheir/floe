// UPduino v3.1 como datos. Headers según amaranth_boards/upduino_v3.py (OSS CAD Suite de Apio):
// "-" son pines de alimentación. LED RGB en 39/40/41, activo en bajo si no pasa por SB_RGBA_DRV.
export const UPDUINO = {
  name: 'UPduino v3.1 (iCE40UP5K)',
  headers: [
    { name: 'JP5', pins: '41 39 40 - - - 23 25 26 27 32 35 31 37 34 43 36 42 38 28'.split(' ') },
    { name: 'JP6', pins: '20 10 - - 12 21 13 19 18 11 9 6 44 4 3 48 45 47 46 2'.split(' ') },
  ],
  rgb: { 41: 'red', 39: 'green', 40: 'blue' },
};

// set_io [opciones] puerto[i] pin  ->  {"puerto[i]": "pin"}
export function parsePcf(text) {
  const map = {};
  for (const line of text.split(/\r?\n/)) {
    const t = line.replace(/#.*/, '').trim().split(/\s+/);
    if (t[0] !== 'set_io') continue;
    const args = t.slice(1).filter((a, i, all) => !a.startsWith('-') && !(i > 0 && all[i - 1] === '-pullup'));
    if (args.length >= 2) map[args[0]] = args[1];
  }
  return map;
}
