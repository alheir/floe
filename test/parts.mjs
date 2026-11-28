// Partes sin navegador ni Yosys: secuencias de ciclos a mano.
//   node test/parts.mjs
import assert from 'node:assert/strict';
import { uart, keypad, serial, seg7, sr595, sr165, decodeSerial } from '../src/parts.js';
import { parsePcf } from '../src/board.js';

// UART: lo que una manda por rx lo recibe la otra por tx (como un cable), a 104 y 417 ciclos/bit.
for (const cpb of [104.17, 416.67]) {
  const a = uart(cpb), b = uart(cpb), got = [];
  b.onByte = (x, err) => got.push(err ? -1 : x);
  let line = 1, nextA = 0, nextB = 0, lastLine = 1;
  a.init(() => {});
  a.send([...'Hola\r\n'].map(ch => ch.charCodeAt(0)));
  for (let c = 0; c < cpb * 10 * 8; c++) {
    if (c >= nextA) nextA = a.update(c, {}, (_, x) => { line = x; });
    if (line !== lastLine || c >= nextB) { lastLine = line; nextB = b.update(c, { tx: line }, () => {}); }
  }
  assert.equal(String.fromCharCode(...got), 'Hola\r\n', `uart a ${cpb} ciclos/bit`);
}

// UART: un glitch de un ciclo en 0 (tx antes del reset) no es un byte.
{
  const u = uart(100), got = [];
  u.onByte = x => got.push(x);
  let next = u.update(0, { tx: 0 }, () => {});
  next = u.update(1, { tx: 1 }, () => {});
  u.update(next, { tx: 1 }, () => {});
  assert.deepEqual(got, []);
}

// Teclado: la fila responde a la columna, con pull-up (activa en 0) y con pull-down (activa en 1).
{
  let fila;
  const k = keypad({ pullup: true });
  k.update(0, { col: 0b1111 }, (_, x) => { fila = x; });
  assert.equal(fila, 0b1111);
  k.press(2, 1);
  k.update(1, { col: 0b1110 }, (_, x) => { fila = x; });
  assert.equal(fila, 0b1111, 'columna 0 activa, la tecla está en la 2');
  k.update(2, { col: 0b1011 }, (_, x) => { fila = x; });
  assert.equal(fila, 0b1101);
  k.release();
  k.update(3, { col: 0b1011 }, (_, x) => { fila = x; });
  assert.equal(fila, 0b1111);

  // Columnas inactivas en Z: el valor que se lee de un bit en Z (0) no cuenta.
  const kz = keypad({ pullup: true });
  kz.press(2, 1);
  kz.update(0, { col: 0b0000 }, (_, x) => { fila = x; }, { col: 0b0100 });
  assert.equal(fila, 0b1111, 'la columna 2 está en Z');
  kz.update(1, { col: 0b0000 }, (_, x) => { fila = x; }, { col: 0b1011 });
  assert.equal(fila, 0b1101, 'la columna 2 en 0 y las otras en Z');

  const d = keypad({ pullup: false });
  d.press(0, 3);
  d.update(0, { col: 0b0001 }, (_, x) => { fila = x; });
  assert.equal(fila, 0b1000);
}

// Teclado con rebote: durante el rebote cambia, después queda apretada.
{
  let fila, cambios = 0, next = 0;
  const k = keypad({ pullup: true, bounce: 1000 });
  k.update(0, { col: 0 }, (_, x) => { fila = x; });
  k.press(0, 0);
  for (let c = 1; c < 2000; c++) if (c >= next) next = k.update(c, { col: 0 }, (_, x) => { fila = x; cambios++; });
  assert.equal(fila, 0b1110);
  assert.ok(cambios > 2, `rebote: ${cambios} cambios`);
}

// Display serie: "1530" con punto en el 1, dato tomado en el ↑ de clk
// con el valor del ciclo anterior, latch en el ↓ de data_en.
{
  const seg = { 1: 0x06, 5: 0x6d, 3: 0x4f, 0: 0x3f };
  const bitsOf = m => [0, 1, 2, 3, 4, 5, 6, 7].map(i => (m >> i) & 1);
  const frame = [seg[1] | 0x80, seg[5], seg[3], seg[0]].flatMap(bitsOf);
  const t = serial();
  let out = null;
  t.onFrame = b => { out = [...b]; };
  let c = 0;
  const put = v => t.update(c++, { en: v.latch, ...v });
  put({ data: 0, clk: 0, latch: 0 });
  for (const b of frame) {                          // data cambia en el ↓ de clk
    put({ data: b, clk: 0, latch: 1 });
    put({ data: b, clk: 1, latch: 1 });
  }
  put({ data: 0, clk: 0, latch: 1 });
  put({ data: 0, clk: 0, latch: 0 });
  assert.deepEqual(out, frame);
  assert.deepEqual(decodeSerial(out).segs, [seg[1] | 0x80, seg[5], seg[3], seg[0]]);
  assert.deepEqual(decodeSerial(out, { digitsRev: true }).segs, [seg[0], seg[3], seg[5], seg[1] | 0x80]);
  assert.deepEqual(decodeSerial(out, { activeLow: true }).segs[1], ~seg[5] & 0xff);
  assert.deepEqual(decodeSerial(frame.filter((_, i) => i % 8 !== 7)).segs, [seg[1], seg[5], seg[3], seg[0]], '28 bits');
  const bcd = [1, 5, 3, 0].flatMap(d => [3, 2, 1, 0].map(i => (d >> i) & 1));
  assert.deepEqual(decodeSerial(bcd).segs, [seg[1], seg[5], seg[3], seg[0]], '16 bits');
  assert.deepEqual(decodeSerial(bcd.map((_, i) => bcd[(i & ~3) + 3 - (i & 3)]), { bitsRev: true }).segs, [seg[1], seg[5], seg[3], seg[0]], '16 bits, LSB primero');
  assert.ok(decodeSerial(frame.slice(0, 20)).error);
}

// Display multiplexado: cada dígito 1/4 del tiempo; dígitos activos en 0.
{
  const d = seg7();
  d.digLow = true;
  const pat = [0x06, 0x5b, 0x4f, 0x66];               // 1 2 3 4
  for (let c = 0; c < 4000; c += 100) d.update(c, { seg: pat[(c / 100) % 4], dig: ~(1 << ((c / 100) % 4)) & 15 });
  const f = d.read(4000);
  for (let k = 0; k < 4; k++) for (let s = 0; s < 8; s++) assert.equal(f[k * 8 + s], (pat[k] >> s) & 1 ? 0.25 : 0, `dígito ${k} seg ${s}`);
  const g = d.read(4100);                            // desde cero: sólo el último estado (dígito 4, "4")
  assert.equal(g[3 * 8 + 1], 1);
  assert.equal(g[1], 0);
}

// 595: 32 bits entran por ser (el primero termina en el 31); q no cambia hasta ↑rclk, y con los
// dos flancos juntos toma lo de antes del corrimiento.
{
  const r = sr595(), word = 0xa5c3_0f81;
  let q = null, c = 0;
  const put = v => r.update(c++, v, (_, x) => { q = x; });
  r.init((_, x) => { q = x; });
  put({ ser: 0, sclk: 0, rclk: 0 });
  for (let i = 31; i >= 0; i--) { const b = (word >>> i) & 1; put({ ser: b, sclk: 0, rclk: 0 }); put({ ser: b, sclk: 1, rclk: 0 }); }
  assert.equal(q, 0, 'sin ↑rclk, q sigue en 0');
  put({ ser: 0, sclk: 0, rclk: 0 });
  put({ ser: 0, sclk: 1, rclk: 1 });
  assert.equal(q, word, 'q toma el registro de antes del corrimiento');
  put({ ser: 0, sclk: 0, rclk: 0 });
  put({ ser: 0, sclk: 0, rclk: 1 });
  assert.equal(q, (word << 1) >>> 0);
}

// 165: con shld = 0 carga d (y sigue sus cambios); con shld = 1, cada ↑sclk saca el bit siguiente.
{
  const r = sr165(), word = 0x8000_0001 | 0x1234_5670;
  let ser = null, c = 0;
  const put = v => r.update(c++, v, (_, x) => { ser = x; });
  put({ shld: 0, sclk: 0, d: 0 });
  assert.equal(ser, 0);
  put({ shld: 0, sclk: 0, d: word });
  const got = [ser];
  put({ shld: 1, sclk: 0, d: 0 });
  for (let i = 0; i < 31; i++) { put({ shld: 1, sclk: 1, d: 0 }); got.push(ser); put({ shld: 1, sclk: 0, d: 0 }); }
  assert.equal(parseInt(got.join(''), 2) >>> 0, word >>> 0, 'sale el 31 primero');
  put({ shld: 1, sclk: 1, d: 0 });
  assert.equal(ser, 0, 'entra 0 por el bit 0');
}

// Un solo chip (8 bits): lo que entra primero termina en el 7; el 165 saca primero el 7.
{
  const r = sr595(8);
  let q = null, c = 0;
  const put = v => r.update(c++, v, (_, x) => { q = x; });
  put({ ser: 0, sclk: 0, rclk: 0 });
  for (const b of [1, 0, 1, 1, 0, 0, 1, 0, 1]) { put({ ser: b, sclk: 0, rclk: 0 }); put({ ser: b, sclk: 1, rclk: 0 }); }
  put({ ser: 0, sclk: 0, rclk: 1 });
  assert.equal(q, 0b01100101, 'el primer bit ya salió por el 7');
  const i = sr165(8), got = [];
  let ser, ci = 0;
  const pi = v => i.update(ci++, v, (_, x) => { ser = x; });
  pi({ shld: 0, sclk: 0, d: 0x1a5 });              // el bit 8 no existe
  got.push(ser);
  pi({ shld: 1, sclk: 0, d: 0 });
  for (let k = 0; k < 7; k++) { pi({ shld: 1, sclk: 1, d: 0 }); got.push(ser); pi({ shld: 1, sclk: 0, d: 0 }); }
  assert.equal(got.join(''), '10100101');
}

// .pcf: -pullup yes por bit; -pullup_resistor no se toma como nombre de puerto.
{
  const { pins, pullups } = parsePcf('set_io -nowarn -pullup yes -pullup_resistor 10K btn 2\nset_io -pullup yes row[2] 38 # x\nset_io -pullup no led 39\nset_io row[0] 36');
  assert.deepEqual(pins, { btn: '2', 'row[2]': '38', led: '39', 'row[0]': '36' });
  assert.deepEqual(pullups, { btn: 1, row: 4 });
}

console.log('parts OK');
