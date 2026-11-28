// Analizador lógico: lo que grabó sim.recorder. sigs: [{name, width}];
// lanes: [{t: [ciclos], v: [valores], z: [máscaras de bits en Z]}].

// Nombres de estado (de TurboSpice, src/hdl/states.ts): un grupo de localparam/parameter con dos o más
// constantes son los estados de las señales a las que se les asigna uno de esos nombres
// («estado <= ESPERA»). Por archivo: {archivo: {señal: Map(valor -> nombre)}}.
const vnum = s => {
  const m = /^(?:\d*\s*'[sS]?([bBoOdDhH])\s*([0-9a-fA-F_]+)|(\d[\d_]*))$/.exec(s.trim());
  if (!m) return undefined;
  const n = m[3] ? Number(m[3].replace(/_/g, '')) : parseInt(m[2].replace(/_/g, ''), { b: 2, o: 8, d: 10, h: 16 }[m[1].toLowerCase()]);
  return Number.isNaN(n) ? undefined : n;
};
export function stateNames(files) {
  const out = {};
  for (const [file, src] of Object.entries(files)) {
    const code = src.replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, ''), sig = (out[file] = {});
    for (const st of code.matchAll(/\b(?:localparam|parameter)\b\s*(?:integer\s*)?(?:\[[^\]]*\]\s*)?([^;]*);/g)) {
      const group = new Map();
      for (const item of st[1].split(',')) {
        const m = /^\s*([A-Za-z_][\w$]*)\s*=\s*(.+?)\s*$/.exec(item), v = m && vnum(m[2]);
        if (v !== undefined && v !== null) group.set(m[1], v);
      }
      if (group.size < 2) continue;
      for (const a of code.matchAll(new RegExp(`\\b([A-Za-z_][\\w$]*)\\s*<?=\\s*(${[...group.keys()].join('|')})\\s*;`, 'g'))) {
        const m = (sig[a[1]] ??= new Map());
        for (const [n, v] of group) if (!m.has(v)) m.set(v, n);
      }
    }
  }
  return out;
}

// Índice del último cambio en o antes del ciclo c (-1 si no hay).
function at(t, c) {
  let lo = 0, hi = t.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (t[m] <= c) lo = m + 1; else hi = m; }
  return lo - 1;
}

// Bits del más significativo al menos, con z donde están en alta impedancia.
const bits = (v, z, w) => Array.from({ length: w }, (_, b) => ((z >>> (w - 1 - b)) & 1 ? 'z' : (v >>> (w - 1 - b)) & 1)).join('');
const hex = (v, w) => v.toString(16).toUpperCase().padStart(Math.ceil(w / 4), '0');
// Texto del cambio k de una señal: nombre de estado, hex (buses), 0/1, Z o bits con z.
function fmt(s, { v, z }, k) {
  const all = s.width >= 32 ? 0xffffffff : 2 ** s.width - 1;
  return z[k] === all ? (s.width > 1 ? 'Z' : 'z') : z[k] ? bits(v[k], z[k], s.width) : s.states?.get(v[k]) ?? (s.width > 1 ? hex(v[k], s.width) : String(v[k] & 1));
}
// Valor de una señal en el ciclo c ('' antes de empezar a grabar).
export const valueAt = (s, lane, c) => { const k = at(lane.t, c); return k < 0 ? '' : fmt(s, lane, k); };
// Tiempo legible: 12.345 µs, 3.2100 ms, 1.234567 s.
export const fmtTime = sec => (sec < 1e-3 ? `${(sec * 1e6).toFixed(3)} µs` : sec < 1 ? `${(sec * 1e3).toFixed(4)} ms` : `${sec.toFixed(6)} s`);

// VCD para Surfer/GTKWave, en ps desde start (el ciclo en que empezó la grabación) hasta end.
export function toVcd(top, sigs, lanes, hz, start, end) {
  const id = i => { let s = ''; do { s += String.fromCharCode(33 + (i % 94)); i = Math.floor(i / 94); } while (i); return s; };
  const ps = cy => Math.round(((cy - start) * 1e12) / hz);
  const ev = lanes.flatMap((l, i) => l.t.map((t, k) => [t, i, l.v[k], l.z[k]])).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  // Redes internas (u.c.q) en su $scope, para que el visor las muestre como árbol.
  const out = [`$comment recording started at sim time ${+(start / hz).toFixed(9)} s; one sample per clock cycle (${+(hz / 1e6).toFixed(4)} MHz) $end`, '$timescale 1ps $end', `$scope module ${top} $end`];
  let open = [];
  for (const i of sigs.map((_, i) => i).sort((a, b) => (sigs[a].name < sigs[b].name ? -1 : 1))) {
    const path = sigs[i].name.split('.'), leaf = path.pop();
    let k = 0;
    while (k < open.length && open[k] === path[k]) k++;
    for (let j = open.length; j > k; j--) out.push('$upscope $end');
    for (const sc of path.slice(k)) out.push(`$scope module ${sc} $end`);
    open = path;
    out.push(`$var wire ${sigs[i].width} ${id(i)} ${leaf}${sigs[i].width > 1 ? ` [${sigs[i].width - 1}:0]` : ''} $end`);
  }
  for (let j = open.length; j >= 0; j--) out.push('$upscope $end');
  out.push('$enddefinitions $end');
  let last = -1;
  for (const [t, i, v, z] of ev) {
    if (t !== last) out.push(`#${ps((last = t))}`);
    out.push(sigs[i].width > 1 ? `b${bits(v, z, sigs[i].width)} ${id(i)}` : `${bits(v, z, 1)}${id(i)}`);
  }
  out.push(`#${ps(end)}`);
  return out.join('\n') + '\n';
}

// Tira de [c0, c1] ciclos. Una columna de píxel por paso: el costo no depende de cuántos cambios haya.
// Si en una columna hubo más de un cambio, se dibuja una barra vertical (actividad).
// cur: x del cursor (px del canvas) o null. Devuelve {NW, cyc}: dónde empieza la onda y x -> ciclo.
export function draw(cv, sigs, lanes, c0, c1, cur = null) {
  const LH = 22, dpr = devicePixelRatio || 1;
  const W = cv.clientWidth, H = sigs.length * LH + 4;
  if (cv.width !== W * dpr || cv.height !== H * dpr) { cv.width = W * dpr; cv.height = H * dpr; cv.style.height = `${H}px`; }
  const g = cv.getContext('2d'), css = getComputedStyle(cv);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  g.font = `11px ${css.getPropertyValue('--mono')}`;
  g.textBaseline = 'middle';
  const fg = css.getPropertyValue('--fg'), muted = css.getPropertyValue('--fg-muted'), wave = css.getPropertyValue('--ok');
  const NW = Math.min(200, 12 + Math.max(60, ...sigs.map(s => g.measureText(s.name).width))), PW = W - NW, cyc = x => c0 + ((c1 - c0) * x) / PW;
  sigs.forEach((s, i) => {
    const y0 = 4 + i * LH, hi = y0 + 3, lo = y0 + LH - 5, mid = (hi + lo) / 2;
    g.fillStyle = fg;
    g.fillText(s.name, 2, mid);
    const { t, v, z } = lanes[i];
    g.strokeStyle = wave;
    g.beginPath();
    let pk = at(t, cyc(0)), segX = NW, segK = pk;
    const label = (x1) => {
      if (s.width === 1 || segK < 0) return;
      const txt = fmt(s, lanes[i], segK);
      if (g.measureText(txt).width + 6 < x1 - segX) { g.fillStyle = fg; g.fillText(txt, segX + 3, mid); }
    };
    for (let x = 0; x <= PW; x++) {
      const k = at(t, cyc(x)), X = NW + x;
      if (k < 0) continue;                               // antes de empezar a grabar
      if (s.width === 1) {
        const y = z[k] & 1 ? mid : v[k] & 1 ? hi : lo;          // Z: al medio
        if (pk < 0 || x === 0) g.moveTo(X, y);
        else if (k - pk > 1) { g.moveTo(X, hi); g.lineTo(X, lo); g.moveTo(X, y); }
        else if (k !== pk) g.lineTo(X, y);
        g.lineTo(X + 1, y);
      } else {
        if (k !== pk && pk >= 0) { label(X); segX = X; segK = k; g.moveTo(X - 2, hi); g.lineTo(X + 2, lo); g.moveTo(X - 2, lo); g.lineTo(X + 2, hi); }
        else if (pk < 0) { segX = X; segK = k; }
        g.moveTo(X, hi); g.lineTo(X + 1, hi); g.moveTo(X, lo); g.lineTo(X + 1, lo);
      }
      pk = k;
    }
    label(NW + PW);
    g.stroke();
    g.strokeStyle = muted;
    g.globalAlpha = 0.3;
    g.beginPath(); g.moveTo(0, y0 + LH - 1); g.lineTo(W, y0 + LH - 1); g.stroke();
    g.globalAlpha = 1;
  });
  if (cur !== null && cur >= NW) {
    const c = cyc(cur - NW);
    g.strokeStyle = fg;
    g.beginPath(); g.moveTo(cur + 0.5, 0); g.lineTo(cur + 0.5, H); g.stroke();
    sigs.forEach((s, i) => {
      const txt = valueAt(s, lanes[i], c);
      if (!txt) return;
      const w = g.measureText(txt).width + 6, x = cur + 4 + w > W ? cur - 4 - w : cur + 4, y = 4 + i * LH + (LH - 2) / 2;
      g.fillStyle = css.getPropertyValue('--bg'); g.fillRect(x, y - 7, w, 14);
      g.fillStyle = fg; g.fillText(txt, x + 3, y);
    });
  }
  return { NW, cyc: x => cyc(x - NW) };
}
