// Simulador por ciclos: compila el JSON word-level de Yosys (proc; flatten; tribuf; memory; opt) a JS.
// Un paso = un período del clock principal (SB_HFOSC, SB_LFOSC, un PLL o un puerto). Los FF con otro clock (derivado,
// con compuerta, un pulsador, un contador ripple) se disparan cuando su red tiene el flanco, en el
// mismo paso y en cascada. Palabras de hasta 32 bits; x lee como 0. Las salidas de tres estados
// llevan además un bit de habilitación por bit (readZ, zprobe).
// ponytail: <=32 bits por señal y un solo clock independiente; reset asíncrono tomado en el flanco
// de su clock. Más cuando un ejercicio lo pida.
import { t } from './i18n.js';

const UNARY = {
  $not: 'mask(~a)', $pos: 'a', $neg: 'mask(-a)',
  $reduce_and: '(a === ones(wa)) ? 1 : 0', $reduce_or: 'a ? 1 : 0', $reduce_bool: 'a ? 1 : 0',
  $reduce_xor: 'par(a)', $reduce_xnor: '1 ^ par(a)', $logic_not: 'a ? 0 : 1',
};
const BINARY = {
  $and: 'a & b', $or: 'a | b', $xor: 'a ^ b', $xnor: 'mask(~(a ^ b))',
  $add: 'mask(a + b)', $sub: 'mask(a - b)', $mul: 'mask(Math.imul(a, b))',
  $div: 'b ? mask(Math.trunc(a / b)) : 0', $mod: 'b ? mask(a % b) : 0',
  $logic_and: '(a && b) ? 1 : 0', $logic_or: '(a || b) ? 1 : 0',
  $eq: 'a === b ? 1 : 0', $ne: 'a !== b ? 1 : 0', $eqx: 'a === b ? 1 : 0', $nex: 'a !== b ? 1 : 0',
  $lt: 'a < b ? 1 : 0', $le: 'a <= b ? 1 : 0', $gt: 'a > b ? 1 : 0', $ge: 'a >= b ? 1 : 0',
  $shl: 'b >= 32 ? 0 : mask(a << b)', $sshl: 'b >= 32 ? 0 : mask(a << b)',
  $shr: 'b >= 32 ? 0 : (a >>> b)', $sshr: 'mask(a >> Math.min(b, 31))',
  $shift: 'b >= 32 ? 0 : mask(a >>> b)', $shiftx: 'b >= 32 ? 0 : mask(a >>> b)',
};
const CMP = new Set(['$eq', '$ne', '$eqx', '$nex', '$lt', '$le', '$gt', '$ge', '$logic_and', '$logic_or']);
const FF = new Set(['$dff', '$dffe', '$sdff', '$sdffe', '$sdffce', '$adff', '$adffe']);
const LATCH = new Set(['$dlatch', '$adlatch']);       // casi siempre involuntarios: if sin else en un always @*
const TRI = '$tribuf';
const SKIP = new Set(['$scopeinfo']);
// Primitivas iCE40 que quedan como caja negra (ver prims.v): sus salidas.
const PLL_OUT = ['PLLOUTCORE', 'PLLOUTGLOBAL', 'LOCK'];
const PRIM = { SB_HFOSC: ['CLKHF'], SB_LFOSC: ['CLKLF'], SB_IO: ['D_IN_0'], SB_RGBA_DRV: ['RGB0', 'RGB1', 'RGB2'],
  SB_PLL40_CORE: PLL_OUT, SB_PLL40_PAD: PLL_OUT };

const num = p => (typeof p === 'number' ? p : parseInt(String(p).replace(/[xz]/g, '0'), 2) >>> 0);

// pullups: {puerto: máscara} del .pcf (-pullup yes), además de los PULLUP de SB_IO.
export function compile(json, top, pullups = {}) {
  const mod = json.modules[top ?? Object.keys(json.modules)[0]];
  if (!mod) throw new Error(t('module {0} not found', top));
  // Nombre legible de un bit para los errores: el net más corto (sin los internos $...) que lo contiene.
  const netName = b => {
    const hits = Object.entries(mod.netnames).filter(([n, x]) => !n.startsWith('$') && x.bits.includes(b));
    if (!hits.length) return t('an internal net (bit {0})', b);
    const [n, x] = hits.sort((p, q) => p[0].length - q[0].length)[0];
    return x.bits.length > 1 ? `${n}[${x.bits.indexOf(b)}]` : n;
  };
  // Valores iniciales (reg x = ...): Yosys los deja como atributo init del net, MSB primero.
  const bitInit = new Map();
  for (const x of Object.values(mod.netnames)) {
    const v = x.attributes?.init;
    if (v === undefined) continue;
    const str = typeof v === 'number' ? v.toString(2) : String(v);
    x.bits.forEach((b, k) => typeof b === 'number' && bitInit.set(b, str[str.length - 1 - k] === '1' ? 1 : 0));
  }
  const words = [];          // {name, width}
  const src = new Map();     // bit id -> {w, off}
  const newWord = (name, bits) => {
    const w = words.length;
    if (bits.length > 32) throw new Error(t('{0}: {1} bits (32 max in this version)', name, bits.length));
    words.push({ name, width: bits.length });
    bits.forEach((b, off) => typeof b === 'number' && src.set(b, { w, off }));
    return w;
  };

  const inputs = {}, outputs = {}, portBit = new Map();   // bit -> [puerto de entrada, índice]
  for (const [name, p] of Object.entries(mod.ports))
    if (p.direction === 'inout') throw new Error(t('{0}: inout ports are not supported yet', name));
    else if (p.direction === 'input') {
      inputs[name] = { w: newWord(name, p.bits), width: p.bits.length, pullup: 0 };
      p.bits.forEach((b, i) => portBit.set(b, [name, i]));
    } else outputs[name] = p.bits;

  const cells = Object.entries(mod.cells).filter(([, c]) => !SKIP.has(c.type));
  const zcap = new Set();                                  // bits que pueden quedar en Z
  const oeWord = (name, bits) => { bits.forEach(b => typeof b === 'number' && zcap.add(b)); return newWord(`${name}.oe`, bits.map(b => (typeof b === 'number' ? -b - 1 : b))); };
  const live = b => b && b.some(x => typeof x === 'number');
  for (const [name, c] of cells) {
    if (c.type === 'SB_IO' && live(c.connections.D_OUT_0)) {
      if (live(c.connections.D_IN_0)) throw new Error(t('{0}: SB_IO as input and output at once is not supported yet', name));
      c._pin = newWord(`${name}.pin`, c.connections.PACKAGE_PIN);
      const oe = c.connections.OUTPUT_ENABLE;              // sin OUTPUT_ENABLE (o en 1), siempre manejado
      if (live(oe) || oe?.[0] === '0') c._oe = oeWord(name, c.connections.PACKAGE_PIN);
      continue;
    }
    if (c.type === TRI) { c._out = newWord(name, c.connections.Y); c._oe = oeWord(name, c.connections.Y); continue; }
    if (PRIM[c.type]) {
      c._outs = Object.fromEntries(PRIM[c.type].filter(p => c.connections[p]).map(p => [p, newWord(`${name}.${p}`, c.connections[p])]));
      continue;
    }
    if (c.type === 'SB_GB') continue;
    if (c.type.startsWith('$') && !UNARY[c.type] && !BINARY[c.type] && !FF.has(c.type) && !LATCH.has(c.type) && c.type !== '$mux' && c.type !== '$pmux' && c.type !== TRI)
      throw new Error(t('unsupported cell: {0} ({1})', c.type, name));
    if (!c.type.startsWith('$')) throw new Error(t('unflattened module or primitive without a model: {0}', c.type));
    c._out = newWord(name, FF.has(c.type) || LATCH.has(c.type) ? c.connections.Q : c.connections.Y);
  }
  for (let changed = true; changed;) {
    changed = false;
    for (const [, c] of cells) if (c.type === 'SB_GB') {
      const a = c.connections.USER_SIGNAL_TO_GLOBAL_BUFFER?.[0], y = c.connections.GLOBAL_BUFFER_OUTPUT?.[0];
      if (typeof y === 'number' && src.has(a) && !src.has(y)) { src.set(y, src.get(a)); changed = true; }
    }
  }

  // Expresión que arma un valor a partir de una lista de bits (agrupa tramos contiguos de una palabra).
  const deps = new Set();
  const gather = bits => {
    const parts = [];
    for (let i = 0; i < bits.length;) {
      const b = bits[i];
      if (typeof b !== 'number') { if (b === '1') parts.push(`${(1 << i) >>> 0}`); i++; continue; }
      const s = src.get(b);
      if (!s) throw new Error(t('{0} is not connected to anything (an unconnected or commented-out port?)', netName(b)));
      let n = 1;
      while (i + n < bits.length && typeof bits[i + n] === 'number' && src.get(bits[i + n])?.w === s.w && src.get(bits[i + n]).off === s.off + n) n++;
      deps.add(s.w);
      const m = n === 32 ? '' : ` & ${((2 ** n) - 1) >>> 0}`;
      let e = s.off ? `(s[${s.w}] >>> ${s.off})` : `s[${s.w}]`;
      if (!(s.off === 0 && n === words[s.w].width)) e = `(${e}${m})`;
      parts.push(i ? `(${e} << ${i})` : e);
      i += n;
    }
    return parts.length ? `((${parts.join(' | ')}) >>> 0)` : '0';
  };
  const signed = (c, k) => num(c.parameters?.[`${k}_SIGNED`] ?? 0) === 1;
  const sx = (e, w, W) => (W > w ? `sx(${e}, ${w}, ${W})` : e);   // extensión de signo a W bits

  // Celdas combinacionales -> {out, deps, code}
  const comb = [], ffs = [], rgba = new Set(), latches = [], warnings = [];
  // Fuentes de clock: palabra -> {kind, hz}. Los PLL se resuelven al final (necesitan su referencia).
  const sources = new Map(), plls = [];
  const wordInput = new Map(Object.entries(inputs).map(([k, v]) => [v.w, k]));
  const PORT_HZ = 12e6;                                    // un puerto de clock: el oscilador de 12 MHz
  for (const [name, c] of cells) {
    deps.clear();
    const P = c.parameters ?? {};
    if (c.type === 'SB_GB') continue;
    if (c.type === 'SB_HFOSC') {
      const div = String(P.CLKHF_DIV ?? '0b00').trim();
      if (c._outs.CLKHF !== undefined) sources.set(c._outs.CLKHF, { kind: 'hfosc', hz: 48e6 / 2 ** (div.startsWith('0b') ? parseInt(div.slice(2), 2) : num(div)) });
      continue;
    }
    if (c.type === 'SB_LFOSC') {
      if (c._outs.CLKLF !== undefined) sources.set(c._outs.CLKLF, { kind: 'lfosc', hz: 10e3 });
      continue;
    }
    if (c.type === 'SB_PLL40_CORE' || c.type === 'SB_PLL40_PAD') {
      if (c._outs.LOCK !== undefined) comb.push({ name: `${name}.LOCK`, out: c._outs.LOCK, deps: new Set(), code: '1' });
      plls.push({ name, c, P });
      continue;
    }
    if (c.type === 'SB_IO' && c._pin !== undefined) {
      // Salida (PIN_TYPE registrado o no, da igual por ciclos): el pin vale D_OUT_0 con OUTPUT_ENABLE.
      const d = gather(c.connections.D_OUT_0);
      if (c._oe === undefined) { comb.push({ name, out: c._pin, deps: new Set(deps), code: d }); continue; }
      const oe = gather(c.connections.OUTPUT_ENABLE);
      comb.push({ name, out: c._pin, deps: new Set(deps), code: `(${oe} ? ${d} : 0)` });
      comb.push({ name: `${name}.oe`, out: c._oe, deps: new Set(deps), code: `(${oe} ? 1 : 0)` });
      continue;
    }
    if (c.type === TRI) {
      const en = gather(c.connections.EN), m = mk(c.connections.Y.length);
      const a = gather(c.connections.A);
      comb.push({ name, out: c._out, deps: new Set(deps), code: `(${en} ? ${a} : 0)` });
      comb.push({ name: `${name}.oe`, out: c._oe, deps: new Set(deps), code: `(${en} ? ${m} : 0)` });
      continue;
    }
    if (c.type === 'SB_IO') {
      if (!c._outs.D_IN_0 || [c.connections.D_OUT_0, c.connections.OUTPUT_ENABLE].some(b => b && b.some(x => typeof x === 'number')))
        throw new Error(t('{0}: SB_IO only as input (D_IN_0) for now', name));
      const code = gather(c.connections.PACKAGE_PIN);
      comb.push({ name, out: c._outs.D_IN_0, deps: new Set(deps), code });
      if (num(P.PULLUP ?? 0) === 1) for (const b of c.connections.PACKAGE_PIN) {
        const pb = portBit.get(b);
        if (pb) inputs[pb[0]].pullup |= 1 << pb[1];
      }
      continue;
    }
    if (c.type === 'SB_RGBA_DRV') {
      for (const k of [0, 1, 2]) {
        const w = c._outs[`RGB${k}`];
        if (w === undefined) continue;
        deps.clear();
        const code = `(${gather(c.connections.CURREN)} & ${gather(c.connections.RGBLEDEN)} & ${gather(c.connections[`RGB${k}PWM`])})`;
        comb.push({ name: `${name}.RGB${k}`, out: w, deps: new Set(deps), code });
        rgba.add(w);
      }
      continue;
    }
    const Y = c._out, wy = words[Y].width;
    let code;
    if (FF.has(c.type)) {
      let next = gather(c.connections.D);
      // $sdffe: el reset manda sobre el enable. $sdffce: el reset sólo vale con el enable activo.
      const srst = n => (c.connections.SRST ? `(${gather(c.connections.SRST)} === ${num(P.SRST_POLARITY ?? 1)} ? ${num(P.SRST_VALUE)} : ${n})` : n);
      if (c.type === '$sdffce') next = srst(next);
      if (c.connections.EN) next = `(${gather(c.connections.EN)} === ${num(P.EN_POLARITY ?? 1)} ? ${next} : s[${Y}])`;
      if (c.type !== '$sdffce') next = srst(next);
      if (c.connections.ARST) next = `(${gather(c.connections.ARST)} === ${num(P.ARST_POLARITY ?? 1)} ? ${num(P.ARST_VALUE)} : ${next})`;
      const init = P.INIT !== undefined ? num(P.INIT) : c.connections.Q.reduce((a, b, k) => (a | ((bitInit.get(b) ?? 0) << k)) >>> 0, 0);
      ffs.push({ name, out: Y, code: next, init, clk: c.connections.CLK[0], pol: num(P.CLK_POLARITY ?? 1) });
      continue;
    }
    if (LATCH.has(c.type)) {
      // Transparente con EN activo (sigue a D); si no, mantiene lo que tenía (s[Y] de antes). No depende de
      // sí mismo: sólo de D, EN y ARST, así entra en el orden combinacional como cualquier celda.
      code = `(${gather(c.connections.EN)} === ${num(P.EN_POLARITY ?? 1)} ? ${gather(c.connections.D)} : s[${Y}])`;
      if (c.connections.ARST) code = `(${gather(c.connections.ARST)} === ${num(P.ARST_POLARITY ?? 1)} ? ${num(P.ARST_VALUE)} : ${code})`;
      deps.delete(Y);
      comb.push({ name, out: Y, deps: new Set(deps), code });
      latches.push({ out: Y, init: c.connections.Q.reduce((a, b, k) => (a | ((bitInit.get(b) ?? 0) << k)) >>> 0, 0) });
      const where = String(c.attributes?.src ?? '').split('|')[0].replace(/\.\d+-.*$/, '');
      warnings.push(t('latch inferred for {0}{1}: an if without else, or a case without default, in an always @*?', netName(c.connections.Q[0]).replace(/\[0\]$/, ''), where ? ` (${where})` : ''));
      continue;
    }
    if (c.type === '$mux') code = `(${gather(c.connections.S)} ? ${gather(c.connections.B)} : ${gather(c.connections.A)})`;
    else if (c.type === '$pmux') {
      const W = num(P.WIDTH), B = c.connections.B, S = c.connections.S;
      code = gather(c.connections.A);
      for (let k = S.length - 1; k >= 0; k--) code = `(${gather([S[k]])} ? ${gather(B.slice(k * W, (k + 1) * W))} : ${code})`;
    } else {
      const A = c.connections.A, wa = A.length;
      let a = gather(A);
      if (UNARY[c.type]) {
        if (['$not', '$pos', '$neg'].includes(c.type)) a = signed(c, 'A') ? sx(a, wa, wy) : a;
        const op = UNARY[c.type].replace('ones(wa)', String(mk(wa))).replace(/mask\(/g, `msk${wy}(`);
        code = `(a = ${a}, ${op})`;
      } else {
        const B = c.connections.B, wb = B.length, sgn = signed(c, 'A') && signed(c, 'B');
        let b = gather(B);
        const shift = /sh/.test(c.type);
        const W = CMP.has(c.type) ? Math.max(wa, wb) : wy;
        if (!shift) { if (sgn) { a = sx(a, wa, W); b = sx(b, wb, W); } }
        else if (c.type === '$sshr' && signed(c, 'A')) a = `toS(${a}, ${wa})`;
        const op = BINARY[c.type];
        if (sgn && ['$lt', '$le', '$gt', '$ge'].includes(c.type)) { a = `toS(${a}, ${W})`; b = `toS(${b}, ${W})`; }
        code = `(a = ${a}, b = ${b}, ${op.replace(/mask\(/g, `msk${wy}(`)})`;
      }
    }
    comb.push({ name, out: Y, deps: new Set(deps), code });
  }

  // Orden topológico de lo combinacional; un ciclo es un lazo combinacional (latch, oscilador).
  const byOut = new Map(comb.map(c => [c.out, c]));
  const order = [], state = new Map();
  const visit = c => {
    if (state.get(c) === 2) return;
    if (state.get(c) === 1) throw new Error(t('combinational loop at {0}', c.name));
    state.set(c, 1);
    for (const d of c.deps) if (byOut.has(d)) visit(byOut.get(d));
    state.set(c, 2); order.push(c);
  };
  comb.forEach(visit);

  // Clock principal: SB_HFOSC si algún FF lo usa; si no, el puerto con más FF. El resto de los
  // clocks se detectan por flanco (derived). Otro puerto que se llame clk sería un segundo
  // oscilador independiente: eso no se simula.
  // PLL: fout = fref·(DIVF+1)/(DIVR+1), y /2^DIVQ con FEEDBACK_PATH SIMPLE (lo que calcula icepll).
  const srcOf = b => sources.get(src.get(b)?.w);
  const inputOf = b => wordInput.get(src.get(b)?.w);
  const clockPorts = new Set();
  for (const { name, c, P } of plls) {
    const ref = (c.connections.REFERENCECLK ?? c.connections.PACKAGEPIN)?.[0];
    const fref = srcOf(ref)?.hz ?? (inputOf(ref) !== undefined ? PORT_HZ : undefined);
    if (fref === undefined) throw new Error(t('{0}: the PLL reference is neither a port nor an oscillator', name));
    if (inputOf(ref) !== undefined) clockPorts.add(inputOf(ref));
    const str = k => String(P[k] ?? '').trim().replace(/^"|"$/g, '');
    let hz = fref * (num(P.DIVF ?? 0) + 1) / (num(P.DIVR ?? 0) + 1);
    if ((str('FEEDBACK_PATH') || 'SIMPLE') === 'SIMPLE') hz /= 2 ** num(P.DIVQ ?? 0);
    if (/HALF/.test(str('PLLOUT_SELECT') || str('PLLOUT_SELECT_PORTA'))) hz /= 2;
    const out = { kind: 'pll', hz, ref: inputOf(ref) ?? srcOf(ref).kind };   // las dos salidas son la misma fuente
    for (const k of ['PLLOUTCORE', 'PLLOUTGLOBAL']) if (c._outs[k] !== undefined) sources.set(c._outs[k], out);
  }

  // Clock principal: un oscilador o PLL si algún FF lo usa; si no, el puerto con más FF. El resto se
  // detecta por flanco (derived). Dos fuentes independientes (otro oscilador, o un puerto clk) no.
  let clock = null, master = null;
  if (ffs.length) {
    master = ffs.find(f => srcOf(f.clk))?.clk;
    if (master === undefined) {
      const count = new Map();
      for (const f of ffs) if (inputOf(f.clk) !== undefined) count.set(f.clk, (count.get(f.clk) ?? 0) + 1);
      master = [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
    }
    if (master === undefined) throw new Error(t('no FF clock comes from a port, an oscillator or a PLL (a clock made only by logic?)'));
    clock = srcOf(master) ? { ...srcOf(master) } : { kind: 'input', name: inputOf(master), hz: PORT_HZ };
    if (clock.kind === 'input') clockPorts.add(clock.name);
    const label = clock.name ?? clock.kind.toUpperCase();
    for (const f of ffs) {
      const other = srcOf(f.clk), port = inputOf(f.clk);
      if (other && other !== srcOf(master))
        throw new Error(t('two independent clocks ({0} and {1}): only one is simulated', label, other.kind.toUpperCase()));
      if (f.clk !== master && port !== undefined && /clk|clock/i.test(port))
        throw new Error(t('two independent clocks ({0} and {1}): only one is simulated', label, port));
    }
  }
  const pos = ffs.filter(f => f.clk === master && f.pol === 1), neg = ffs.filter(f => f.clk === master && f.pol !== 1);
  const groups = new Map();                                // `${bit}:${pol}` -> FF con clock derivado
  for (const f of ffs) if (f.clk !== master) {
    const k = `${f.clk}:${f.pol}`;
    if (!groups.has(k)) groups.set(k, { clk: f.clk, pol: f.pol, ffs: [] });
    groups.get(k).ffs.push(f);
  }
  const der = [...groups.values()];
  const drivers = Object.fromEntries(Object.entries(outputs).map(([k, bits]) =>
    [k, typeof bits[0] === 'number' && rgba.has(src.get(bits[0])?.w) ? 'SB_RGBA_DRV' : 'logic']));

  const widths = new Set([...words.map(w => w.width), 1]);
  const helpers = [
    ...[...widths].map(w => `const msk${w} = v => (v & ${mk(w)}) >>> 0;`),
    'const sx = (v, w, W) => ((v >>> (w - 1)) & 1 ? (v | (~((2 ** w) - 1) >>> 0)) & ((2 ** W) - 1) : v) >>> 0;',
    'const toS = (v, w) => (w >= 32 ? v | 0 : (v << (32 - w)) >> (32 - w));',
    'const par = v => { v ^= v >>> 16; v ^= v >>> 8; v ^= v >>> 4; v ^= v >>> 2; v ^= v >>> 1; return v & 1; };',
  ].join('\n');
  // a y b: temporales de las celdas unarias y binarias (en vez de una función por celda).
  const evalBody = `let a = 0, b = 0;\n${order.map(c => `s[${c.out}] = ${c.code};`).join('\n')}`;
  const idx = new Map(ffs.map((f, i) => [f, i]));
  const calc = list => list.map(f => `n[${idx.get(f)}] = ${f.code};`).join('\n');
  const put = list => list.map(f => `s[${f.out}] = n[${idx.get(f)}];`).join('\n');
  const tickBody = `${calc(pos)}\n${put(pos)}`;
  // Flancos de los clocks derivados: todos los grupos con flanco en esta vuelta, juntos; se repite
  // mientras haya flancos nuevos (cascada).
  const derBody = der.length ? `for (let it = 0; it < 64; it++) {
      ${der.map((g, k) => `const c${k} = ${gather([g.clk])}, e${k} = c${k} !== pc[${k}] && c${k} === ${g.pol}; pc[${k}] = c${k};`).join('\n')}
      if (!(${der.map((_, k) => `e${k}`).join(' || ')})) return;
      ${der.map((g, k) => `if (e${k}) { ${calc(g.ffs)} }`).join('\n')}
      ${der.map((g, k) => `if (e${k}) { ${put(g.ffs)} }`).join('\n')}
      this.eval();
    }
    throw new Error(${JSON.stringify(t('derived clocks do not settle (a clock loop?)'))});` : '';
  const pcInit = der.map((g, k) => `pc[${k}] = ${gather([g.clk])};`).join('\n');
  // Clock principal como señal: sólo hace falta moverlo si hay FF en negedge o clocks derivados.
  const full = neg.length > 0 || der.length > 0;
  const ms = master !== undefined && master !== null ? src.get(master) : null;
  const setClk = v => (ms ? `s[${ms.w}] = ${v ? `(s[${ms.w}] | ${(1 << ms.off) >>> 0}) >>> 0` : `(s[${ms.w}] & ${(~(1 << ms.off)) >>> 0}) >>> 0`};` : '');
  // Al final de cada paso todo queda evaluado: el eval del principio sólo hace falta si set()
  // cambió una entrada (dirty).
  const stepBody = full
    ? `if (this.dirty) { this.dirty = false; this.eval(); this.der(); }
      ${calc(pos)} ${setClk(1)} ${put(pos)} this.eval(); this.der();
      ${calc(neg)} ${setClk(0)} ${put(neg)} this.eval(); this.der();`
    : 'if (this.dirty) { this.dirty = false; this.eval(); } this.tick(); this.eval();';
  const outBody = Object.entries(outputs).map(([k, bits]) => `${JSON.stringify(k)}: ${gather(bits)}`).join(',\n');
  // Habilitación de una lista de bits de salida: el bit de oe si es de tres estados, 0 si es una z
  // constante y 1 si no.
  const oeOf = bits => bits.map(b => (typeof b === 'number' && zcap.has(b) ? -b - 1 : b === 'z' ? '0' : '1'));
  const tri = bits => bits.some(b => (typeof b === 'number' && zcap.has(b)) || b === 'z');
  const zExpr = bits => `((~${gather(oeOf(bits))} & ${mk(bits.length)}) >>> 0)`;
  const zBody = Object.entries(outputs).filter(([, bits]) => tri(bits)).map(([k, bits]) => `${JSON.stringify(k)}: ${zExpr(bits)}`).join(',\n');

  const factory = new Function('s', 'n', 'pc', `${helpers}
    return {
      dirty: true,
      eval() { ${evalBody} },
      tick() { ${tickBody} },
      der() { ${derBody} },
      step() { ${stepBody} },
      init() { ${pcInit} },
      read() { return { ${outBody} }; },
      readZ() { return { ${zBody} }; },
    };`);
  const s = new Uint32Array(words.length), n = new Uint32Array(ffs.length), pc = new Uint32Array(der.length);
  for (const f of [...ffs, ...latches]) s[f.out] = f.init;
  for (const [n, m] of Object.entries(pullups)) if (inputs[n]) inputs[n].pullup |= m;
  for (const i of Object.values(inputs)) s[i.w] = i.pullup;    // pin suelto con pull-up = 1
  // Sin el clock principal ni los osciladores: se muestrea una vez por ciclo, así que siempre se vería igual.
  const isClock = b => srcOf(b) !== undefined || clockPorts.has(inputOf(b));
  const nets = Object.entries(mod.netnames)
    .filter(([, x]) => !x.hide_name && x.bits.length <= 32 && x.bits.some(b => typeof b === 'number')
      && x.bits.every(b => typeof b !== 'number' || (src.has(b) && !isClock(b))))
    .map(([name, x]) => ({ name, width: x.bits.length, file: x.attributes?.src?.split(':')[0] }));
  const core = factory(s, n, pc);
  core.eval();
  core.init();
  return {
    inputs, outputs: Object.keys(outputs), drivers, clock, clockPorts, words, s, warnings,
    stats: { comb: comb.length, ffs: ffs.length, derived: der.length, negedge: neg.length, latches: latches.length },
    set(name, v) { const i = inputs[name]; if (!i) throw new Error(t('no input {0}', name)); s[i.w] = v >>> 0 & mk(i.width); core.dirty = true; },
    eval: () => core.eval(), read: () => core.read(), readZ: () => core.readZ(),
    // Función que devuelve los bits de salida `refs` ([{name, i}]) concatenados (el primero en el bit 0).
    probe(refs) {
      if (refs.length > 32) throw new Error(t('parts watch {0} output pins (32 max)', refs.length));
      const bits = refs.map(r => outputs[r.name][r.i]);
      return new Function('s', `return ${gather(bits)};`).bind(null, s);
    },
    // Lo mismo para los bits en Z (1 = alta impedancia); null si ninguno puede quedar en Z.
    zprobe(refs) {
      const bits = refs.map(r => outputs[r.name][r.i]);
      return tri(bits) ? new Function('s', `return ${zExpr(bits)};`).bind(null, s) : null;
    },
    // Redes con nombre que se pueden grabar (las de sim.nets incluyen los puertos). file: de dónde salen.
    nets,
    // Analizador: rec(cy) anota en lanes[i] ({t: [], v: [], z: []}) el valor de la red names[i] y sus
    // bits en Z, si cambiaron. Devuelve cuántos cambios anotó. La primera llamada anota los nuevos.
    recorder(names, lanes) {
      const body = names.map((n, i) => {
        const bits = outputs[n] ?? mod.netnames[n]?.bits;
        if (!inputs[n] && !bits) throw new Error(t('no signal {0}', n));
        const z = !inputs[n] && tri(bits) ? zExpr(bits) : '0';
        return `v = ${inputs[n] ? `s[${inputs[n].w}]` : gather(bits)}; z = ${z}; l = L[${i}];
        if (v !== l.last || z !== l.lastZ) { l.last = v; l.lastZ = z; l.t.push(cy); l.v.push(v); l.z.push(z); k++; }`;
      }).join('\n');
      return new Function('s', 'L', 'cy', `let v, z, l, k = 0;\n${body}\nreturn k;`).bind(null, s, lanes);
    },
    // Un período del clock principal: con las entradas ya puestas, flancos y re-evaluación.
    step: () => core.step(),
  };
}

function mk(w) { return w >= 32 ? 0xffffffff : ((2 ** w) - 1); }
