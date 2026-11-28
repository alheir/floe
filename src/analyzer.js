// Analizador lógico: lo que grabó sim.recorder. sigs: [{name, width}];
// lanes: [{t: [ciclos], v: [valores], z: [máscaras de bits en Z]}].

// Índice del último cambio en o antes del ciclo c (-1 si no hay).
function at(t, c) {
  let lo = 0, hi = t.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (t[m] <= c) lo = m + 1; else hi = m; }
  return lo - 1;
}

// Bits del más significativo al menos, con z donde están en alta impedancia.
const bits = (v, z, w) => Array.from({ length: w }, (_, b) => ((z >>> (w - 1 - b)) & 1 ? 'z' : (v >>> (w - 1 - b)) & 1)).join('');
const hex = (v, w) => v.toString(16).toUpperCase().padStart(Math.ceil(w / 4), '0');

// VCD para Surfer/GTKWave, en ps. end: último ciclo simulado.
export function toVcd(top, sigs, lanes, hz, end) {
  const id = i => { let s = ''; do { s += String.fromCharCode(33 + (i % 94)); i = Math.floor(i / 94); } while (i); return s; };
  const ps = cy => Math.round((cy * 1e12) / hz);
  const ev = lanes.flatMap((l, i) => l.t.map((t, k) => [t, i, l.v[k], l.z[k]])).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = ['$timescale 1ps $end', `$scope module ${top} $end`,
    ...sigs.map((s, i) => `$var wire ${s.width} ${id(i)} ${s.name}${s.width > 1 ? ` [${s.width - 1}:0]` : ''} $end`),
    '$upscope $end', '$enddefinitions $end'];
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
export function draw(cv, sigs, lanes, c0, c1) {
  const LH = 22, NW = 90, dpr = devicePixelRatio || 1;
  const W = cv.clientWidth, H = sigs.length * LH + 4;
  if (cv.width !== W * dpr || cv.height !== H * dpr) { cv.width = W * dpr; cv.height = H * dpr; cv.style.height = `${H}px`; }
  const g = cv.getContext('2d'), css = getComputedStyle(cv);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  g.font = `11px ${css.getPropertyValue('--mono')}`;
  g.textBaseline = 'middle';
  const fg = css.getPropertyValue('--fg'), muted = css.getPropertyValue('--fg-muted'), wave = css.getPropertyValue('--ok');
  const PW = W - NW, cyc = x => c0 + ((c1 - c0) * x) / PW;
  sigs.forEach((s, i) => {
    const y0 = 4 + i * LH, hi = y0 + 3, lo = y0 + LH - 5, mid = (hi + lo) / 2;
    g.fillStyle = fg;
    g.fillText(s.name, 2, mid);
    const { t, v, z } = lanes[i], all = s.width >= 32 ? 0xffffffff : 2 ** s.width - 1;
    g.strokeStyle = wave;
    g.beginPath();
    let pk = at(t, cyc(0)), segX = NW, segK = pk;
    const label = (x1) => {
      if (s.width === 1 || segK < 0) return;
      const txt = z[segK] === all ? 'Z' : z[segK] ? bits(v[segK], z[segK], s.width) : hex(v[segK], s.width);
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
}
