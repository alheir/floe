// Partes externas de la placa: lógica pura, sin DOM.
// Cada parte declara sus señales en KINDS ('out' sale del FPGA y la parte la lee; 'in' la escribe
// la parte). Cada bit de una señal va a un pin de la placa (main.js); re sugiere los puertos por
// nombre y bits nombra los bits de una señal ancha. update(c, v, set) recibe el ciclo, los valores actuales de sus 'out' y set(señal, valor),
// y devuelve el próximo ciclo en que quiere que la llamen aunque no cambie nada (Infinity: ninguno).
// main.js la llama cada vez que cambia alguna salida observada o se llega a ese ciclo.

export const KINDS = {
  uart: {
    label: 'UART terminal', short: 'terminal',
    signals: {
      tx: { dir: 'out', width: 1, re: /(^|_)txd?$/i },
      rx: { dir: 'in', width: 1, re: /(^|_)rxd?$/i },
    },
    needs: [['tx'], ['rx']],                       // alcanza con una de las dos
  },
  keypad: {
    label: '4×4 keypad', short: 'keypad',
    signals: {
      col: { dir: 'out', width: 4, re: /^(col|column)/i },
      row: { dir: 'in', width: 4, re: /^(fila|row)/i },
    },
    needs: [['col', 'row']],
  },
  serial: {
    label: 'Serial 7-segment display', short: 'serial display',
    signals: {
      data: { dir: 'out', width: 1, re: /^(ser_?)?(data|din|ds|sdi?)$/i },
      clk: { dir: 'out', width: 1, re: /clk_?(ser|data)|ser_?clk|^s?r?sclk$|^srclk$/i },
      latch: { dir: 'out', width: 1, re: /data_?(en|ready)|latch|^r_?clk$|^load$/i },
      en: { dir: 'out', width: 1, re: /data_?en/i },
    },
    needs: [['data', 'clk', 'latch']],
  },
  seg7: {
    label: 'Multiplexed 7-segment display', short: 'display',
    signals: {
      seg: { dir: 'out', width: 8, re: /^(seg|segment)/i, bits: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'] },
      dig: { dir: 'out', width: 4, re: /^(dig|an$|anod|digit|sel)/i, bits: ['1', '2', '3', '4'] },
    },
    needs: [['seg', 'dig']],
  },
  // Cadenas de shift registers de una placa portadora. 'src': la parte lo maneja y otras partes lo
  // leen; 'sink': otras partes lo manejan. Ninguno va a pines: se cablean como "<id>.<señal>[bit]".
  // No se sugieren por nombre (re que nunca coincide): vienen del upduino.json de la placa.
  sr595: {
    label: '74HC595 chain', short: '595',
    signals: {
      ser: { dir: 'out', width: 1, re: /(?!)/ },
      sclk: { dir: 'out', width: 1, re: /(?!)/ },
      rclk: { dir: 'out', width: 1, re: /(?!)/ },
      q: { dir: 'src', width: 32 },
    },
    needs: [['ser', 'sclk', 'rclk']],
  },
  sr165: {
    label: '74HC165 chain', short: '165',
    signals: {
      shld: { dir: 'out', width: 1, re: /(?!)/ },
      sclk: { dir: 'out', width: 1, re: /(?!)/ },
      ser: { dir: 'in', width: 1, re: /(?!)/ },
      d: { dir: 'sink', width: 32 },
    },
    needs: [['shld', 'sclk', 'ser']],
  },
  leds: {
    label: 'LEDs', short: 'LED',
    signals: { led: { dir: 'out', width: 16, re: /(?!)/, resize: true } },   // resize: opts.n bits (hasta width)
    needs: [['led']],
  },
  switches: {
    label: 'Switches', short: 'switch',
    signals: { sw: { dir: 'in', width: 16, re: /(?!)/, resize: true } },
    needs: [['sw']],
  },
};

// bits = 8 por chip (hasta 4 chips).
const maskOf = bits => (bits >= 32 ? 0xffffffff : (1 << bits) - 1) >>> 0;

// 74HC595 encadenados: en ↑sclk entra ser por el bit 0 y todo corre hacia el último (bits - 1);
// en ↑rclk el registro pasa a q. Con los dos flancos juntos, q toma lo de antes del corrimiento,
// como el chip. Valores del ciclo anterior al flanco, como serial().
export function sr595(bits = 32) {
  const mask = maskOf(bits);
  let prev = { ser: 0, sclk: 0, rclk: 0 }, s = 0;
  return {
    init(set) { set('q', 0); },
    update(c, v, set) {
      const old = s;
      if (v.sclk && !prev.sclk) s = (((s << 1) | prev.ser) & mask) >>> 0;
      if (v.rclk && !prev.rclk) set('q', old);
      prev = { ...v };
      return Infinity;
    },
  };
}

// 74HC165 encadenados: con shld = 0 carga d (asincrónico); en ↑sclk con shld = 1 corre hacia el
// último bit (bits - 1), que es la salida serie (sale primero). Entra 0 por el bit 0.
export function sr165(bits = 32) {
  const mask = maskOf(bits);
  let prev = { sclk: 0, shld: 1 }, s = 0, out = -1;
  return {
    update(c, v, set) {
      if (!v.shld) s = (v.d & mask) >>> 0;
      else if (v.sclk && !prev.sclk && prev.shld) s = ((s << 1) & mask) >>> 0;
      prev = { ...v };
      const o = (s >>> (bits - 1)) & 1;
      if (o !== out) set('ser', (out = o));
      return Infinity;
    },
  };
}

// UART 8N1. cpb = ciclos de clock por bit (puede no ser entero).
export function uart(cpb) {
  let last = 1, rxs = null;                       // recepción desde tx: {t0, k, b}
  let txs = null;                                 // envío hacia rx: {b, i, t0}
  const queue = [];
  const bitAt = (b, i) => (i === 0 ? 0 : i === 9 ? 1 : (b >> (i - 1)) & 1);
  const p = {
    onByte: () => {},                             // (byte, errorDeTrama)
    send(bytes) { queue.push(...bytes); },
    pending: () => queue.length > 0 || txs !== null,
    update(c, v, set) {
      let next = Infinity;
      if (v.tx !== undefined) {
        if (!rxs && last === 1 && v.tx === 0) rxs = { t0: c, k: -1, b: 0 };
        // k = -1: mitad del start (descarta glitches); 0..7 datos; 8 stop.
        while (rxs && c >= rxs.t0 + (rxs.k + 1.5) * cpb) {
          if (rxs.k === -1) { if (v.tx !== 0) rxs = null; else rxs.k = 0; continue; }
          if (rxs.k < 8) rxs.b |= v.tx << rxs.k++;
          else { p.onByte(rxs.b, v.tx !== 1); rxs = null; }
        }
        last = v.tx;
        if (rxs) next = rxs.t0 + (rxs.k + 1.5) * cpb;
      }
      if (!txs && queue.length) txs = { b: queue.shift(), i: 0, t0: c };
      while (txs && c >= txs.t0 + txs.i * cpb) {
        if (txs.i === 10) { txs = queue.length ? { b: queue.shift(), i: 0, t0: c } : null; continue; }
        set('rx', bitAt(txs.b, txs.i++));
      }
      if (txs) next = Math.min(next, txs.t0 + txs.i * cpb);
      return next;
    },
    init(set) { set('rx', 1); },
  };
  return p;
}

// Teclado matricial: la tecla (c, f) une la columna c con la fila f.
// pullup: filas con pull-up y columna activa en 0; si no, pull-down y columna activa en 1.
// Una columna en Z (z.col) no maneja la fila: cuenta como inactiva.
// bounce: ciclos de rebote al apretar y al soltar (0 = sin rebote).
export function keypad({ pullup = true, bounce = 0 } = {}) {
  let key = null, target = false, contact = false, until = 0, toggle = Infinity, fila = -1, dirty = true;
  const p = {
    press(c, f) { key = { c, f }; target = true; dirty = true; },
    release() { target = false; dirty = true; },
    update(cy, v, set, z = {}) {
      if (dirty) { dirty = false; until = cy + bounce; toggle = bounce ? cy : Infinity; }
      if (cy >= until) { contact = target; toggle = Infinity; }
      else if (cy >= toggle) { contact = !contact; toggle = cy + Math.ceil(Math.random() * bounce / 8); }
      const active = key && contact && !((z.col >> key.c) & 1) && ((v.col >> key.c) & 1) === (pullup ? 0 : 1);
      const f = pullup ? (active ? ~(1 << key.f) & 15 : 15) : (active ? 1 << key.f : 0);
      if (f !== fila) set('row', (fila = f));
      return cy < until ? Math.min(toggle, until) : Infinity;
    },
  };
  return p;
}

// Display serie: registro de desplazamiento + latch. Corre data en cada ↑ de clk (con en = 1 si
// está conectado) y en el flanco de latch entrega los bits recibidos desde el latch anterior.
// Se usan los valores del ciclo anterior al flanco, como un registro real con su tiempo de setup.
export function serial() {
  let prev = { data: 0, clk: 0, latch: 0, en: 1 }, bits = [];
  const p = {
    latchRise: false,                              // false: ↓ (DATA_EN del enunciado); true: ↑ (RCLK)
    onFrame: () => {},
    update(c, v) {
      if (v.clk && !prev.clk && (v.en === undefined || prev.en)) {
        bits.push(prev.data);
        if (bits.length > 64) bits.shift();
      }
      if (v.latch !== prev.latch && !!v.latch === p.latchRise) { p.onFrame(bits); bits = []; }
      prev = { ...v };
      return Infinity;
    },
  };
  return p;
}

// Display de 4 dígitos que el FPGA multiplexa: seg (a..g, dp) y dig (dígito 1 = el izquierdo).
// Acumula cuánto tiempo estuvo prendido cada segmento de cada dígito; read(c) devuelve esa
// fracción (4 × 8, de 0 a 1) desde la lectura anterior, que es lo que ve el ojo.
export function seg7() {
  let lastC = 0, v = { seg: 0, dig: 0 }, total = 0;
  const acc = new Float64Array(32);
  const add = c => {
    const dt = c - lastC;
    lastC = c;
    if (dt <= 0) return;
    total += dt;
    const seg = p.segLow ? ~v.seg : v.seg, dig = p.digLow ? ~v.dig : v.dig;
    for (let d = 0; d < 4; d++) if ((dig >> d) & 1) for (let s = 0; s < 8; s++) if ((seg >> s) & 1) acc[d * 8 + s] += dt;
  };
  const p = {
    segLow: false, digLow: false,                  // activos en 0 (ánodo común, transistor PNP...)
    update(c, x) { add(c); v = x; return Infinity; },
    read(c) {
      add(c);
      const out = Array.from(acc, a => (total ? a / total : 0));
      acc.fill(0); total = 0;
      return out;
    },
  };
  return p;
}

// a..g = bits 0..6, dp = bit 7.
const HEX = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71];

// Frame -> 4 máscaras de segmentos, del dígito izquierdo al derecho. El formato sale del largo:
// 32 = 4 × (a..g, dp), 28 = 4 × (a..g), 16 = 4 dígitos de 4 bits (hex, como un decodificador).
// Por defecto el primer bit que llega es el dígito izquierdo y, dentro de cada uno, a (o el MSB).
export function decodeSerial(bits, { digitsRev = false, bitsRev = false, activeLow = false } = {}) {
  const per = bits.length / 4;
  if (![4, 7, 8].includes(per)) return { error: true };
  const digits = [0, 1, 2, 3].map(d => bits.slice(d * per, (d + 1) * per)).map(g => (bitsRev ? g.reverse() : g));
  if (digitsRev) digits.reverse();
  const segs = digits.map(g => {
    if (per === 4) return HEX[g.reduce((a, b) => (a << 1) | b, 0)];
    return g.reduce((a, b, i) => a | ((activeLow ? 1 - b : b) << i), 0);
  });
  return { segs };
}
