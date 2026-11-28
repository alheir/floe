import { compile } from './sim.js';
import { topCandidates, filesFor } from './project.js';
import { UPDUINO, parsePcf } from './board.js';
import { KINDS, uart, keypad as keypadPart, serial, seg7, sr595, sr165, decodeSerial } from './parts.js';
import { t, lang, setLang } from './i18n.js';
import { toVcd, draw, stateNames, valueAt, fmtTime } from './analyzer.js';

const $ = id => document.getElementById(id);
const svg = $('placa'), NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs, parent = svg, text) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  parent.appendChild(e);
  return e;
};

let fs = {}, tops = [], json = null, top = null, sim = null, running = false;
let ins = [], outs = [], inVal = {}, hz = 48e6, cycles = 0, simT0 = 0, wallT0 = 0, raf = 0;
// Partes: config sobrevive a Reiniciar ({kind, pins: {señal: [pin por bit]}, opts}); inst se rearma en start().
// pinBit: pin de la placa -> bit de puerto que le asigna el .pcf ({name, i, key, dir, pullup}).
let config = [], configFrom = '', inst = [], probe = null, zprobe = null, last = -1, lastZ = -1, next = 0, usedBy = {}, pinBit = {}, hasZ = false, clashes = [];
// Puente OSC (R16): une el oscilador de 12 MHz con el pin 20. Viene abierto de fábrica.
// clockPin: otro pin al que una placa portadora lleva el oscilador (upduino.json).
let oscJumper = false, clockPin = null;
// Bits entre partes: "<id>.<señal>[k]" en pins. vb["<id>.<señal>"] guarda la señal (uint32) y vgen
// cuenta sus cambios, para despertar a las partes que leen alguno.
const REF = /^(\w+)\.(\w+)\[(\d+)\]$/;
let vb = {}, vgen = 0;
const h = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

function applyLang() {
  document.documentElement.lang = lang;
  for (const e of document.querySelectorAll('[data-i18n]')) e.textContent = t(e.dataset.i18n);
  $('idioma').value = lang;
  if (sim) { $('pausa').textContent = t(running ? 'Pause' : 'Resume'); drawBoard(); drawParts(); drawAnalyzer(); }
}
$('idioma').addEventListener('change', e => { setLang(e.target.value); applyLang(); });
// Tema: '' = el del sistema. Se recuerda en este navegador (si se puede).
// <head> ya lo aplicó antes de pintar; acá sólo el selector.
$('tema').value = document.documentElement.dataset.theme ?? '';
$('tema').addEventListener('change', e => {
  const v = e.target.value;
  if (v) document.documentElement.dataset.theme = v; else delete document.documentElement.dataset.theme;
  try { localStorage.setItem('floe-theme', v); } catch { /* sin almacenamiento: dura hasta recargar */ }
  paintWave();
});
if (/\/dev\/?$/.test(location.pathname)) document.body.classList.add('dev');

const log = (msg, err = false) => { $('log').textContent = msg; $('log').className = err ? 'err' : ''; };

// ---------- carpeta y top ----------
$('carpeta').addEventListener('change', async e => {
  fs = {};
  for (const f of e.target.files) if (/\.(v|f|hex|mem|pcf)$|^upduino\.json$/.test(f.name) && !/\/(_build|node_modules|\.git)\//.test(f.webkitRelativePath))
    fs[f.webkitRelativePath.split('/').slice(1).join('/')] = await f.text();
  useFs();
});
// Ejemplo incluido (public/examples/demo): teclado, display serie, UART, LED y FSM, sin abrir carpeta.
const DEMO = ['top_demo.v', 'top_demo.pcf', 'upduino.json'];
$('ejemplo').addEventListener('click', async () => {
  try {
    const texts = await Promise.all(DEMO.map(async f => {
      const r = await fetch(new URL(`examples/demo/${f}`, document.baseURI));
      if (!r.ok) throw new Error(`${f}: ${r.status}`);
      return r.text();
    }));
    fs = Object.fromEntries(DEMO.map((f, i) => [`demo/${f}`, texts[i]]));
    useFs();
    $('correr').click();
  } catch (e) { log(e.message, true); }
});
function useFs() {
  tops = topCandidates(fs);
  const sel = $('top');
  sel.innerHTML = '';
  for (const [i, t] of tops.entries()) sel.add(new Option(`${t.module} — ${t.path}`, i));
  sel.disabled = $('correr').disabled = $('chip').disabled = !tops.length;
  $('reporte').replaceChildren();
  log(t('{0} files, {1} top candidates.', Object.keys(fs).length, tops.length));
}
// El reporte del chip es de un top: al elegir otro, deja de valer.
$('top').addEventListener('change', () => $('reporte').replaceChildren());

// Un solo worker: el .wasm de Yosys se compila una vez. #correr está deshabilitado mientras sintetiza.
let worker = null;
// job 'sim' (para simular) o 'chip' (nextpnr). Uno a la vez: los dos botones quedan deshabilitados.
function synthInWorker(args, job = 'sim') {
  worker ??= new Worker(new URL('./synth.worker.js', import.meta.url), { type: 'module' });
  $('correr').disabled = $('chip').disabled = true;
  return new Promise((ok, fail) => {
    worker.onmessage = ({ data }) => (data.error ? fail(new Error(data.error)) : ok(data.json));
    worker.onerror = e => { worker.terminate(); worker = null; fail(new Error(e.message)); };
    worker.postMessage({ job, args, lang, chipdb: new URL('chipdb-5k.bin.gz', document.baseURI).href });
  }).finally(() => { $('correr').disabled = $('chip').disabled = !tops.length; });
}

$('correr').addEventListener('click', async () => {
  stop();
  const tp = tops[$('top').value];
  try {
    log(t('Synthesizing {0} with Yosys (WASM)…', tp.module));
    const { files, lib, data, pcf, pcfPath } = filesFor(fs, tp.path);
    const t0 = performance.now();
    json = await synthInWorker({ files, lib, data, top: tp.module });
    top = { ...tp, ...(pcf ? parsePcf(pcf) : { pins: {}, pullups: {} }), pcfPath };
    // Mismos nombres de archivo que ve Yosys (los de lib llevan lib_), para cruzarlos con el src de cada red.
    top.states = stateNames({ ...files, ...Object.fromEntries(Object.entries(lib).map(([f, c]) => [`lib_${f}`, c])) });
    top.saved = fs[`${tp.path.slice(0, tp.path.lastIndexOf('/') + 1)}upduino.json`];
    // Resistencias externas por pin ({"12": "down"}): van antes de compilar (un pull-up fija el valor inicial).
    try { top.pulls = { ...JSON.parse(top.saved ?? '{}').pulls }; } catch { top.pulls = {}; }
    start(true);
    animate('configura', 900);
    log([
      t('{0}: synthesized in {1} s, {2} FF, {3} cells.', tp.module, ((performance.now() - t0) / 1000).toFixed(1), sim.stats.ffs, sim.stats.comb),
      t('Files: {0}', [...Object.keys(files), ...Object.keys(lib)].map(f => f.replaceAll('__', '/')).join(', ')),
      t('Pins: {0}', top.pcfPath ?? t('(no .pcf: ports are not on the board)')),
      clockText(),
      ...sim.warnings.map(w => `⚠ ${w}`),
      t('Parts: {0} ({1}).', config.map(c => c.name ?? t(KINDS[c.kind].label)).join(', ') || t('none'), configFrom),
    ].join('\n'));
  } catch (err) {
    log(err.message, true);
  }
});
// ---------- síntesis real (nextpnr) ----------
let chipdbLoaded = false;
$('chip').addEventListener('click', async () => {
  const tp = tops[$('top').value];
  const { files, lib, data, pcf } = filesFor(fs, tp.path);
  const t0 = performance.now();
  $('reporte').parentElement.open = true;
  const wait = h('div', { className: 'nota', textContent: chipdbLoaded ? t('Yosys synth_ice40, nextpnr and icepack…')
    : t('Yosys synth_ice40, nextpnr and icepack… The first time it downloads the UP5K database (23 MB).') });
  $('reporte').replaceChildren(chipHead(tp), wait);
  // Si mientras tanto se cerró el reporte o se eligió otro top, wait ya no está: el resultado no vale.
  try {
    const r = await synthInWorker({ files, lib, data, top: tp.module, pcf }, 'chip');
    chipdbLoaded = true;
    if (wait.isConnected) chipReport(tp, r, (performance.now() - t0) / 1000, !!pcf);
  } catch (err) {
    if (wait.isConnected) wait.replaceWith(h('pre', { className: 'err', textContent: err.message }));
  }
});

// Primera línea del reporte: el top, el tiempo y × para cerrarlo.
const chipHead = (tp, secs) => h('div', { className: 'cabeza' }, h('b', { textContent: tp.module }),
  h('span', { className: 'nota', textContent: secs ? t('{0} s', secs.toFixed(1)) : '' }),
  h('button', { className: 'quitar', title: t('Close'), textContent: '×', onclick: () => $('reporte').replaceChildren() }));

function chipReport(tp, r, secs, hasPcf) {
  const c = r.cells, sum = re => Object.entries(c).filter(([k]) => re.test(k)).reduce((a, [, n]) => a + n, 0);
  const yosysLine = [['LUT4', sum(/^SB_LUT4$/)], ['FF', sum(/^SB_DFF/)], ['CARRY', sum(/^SB_CARRY$/)], ['BRAM', sum(/^SB_RAM40/)], ['DSP', sum(/^SB_MAC16$/)]]
    .filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(' · ');
  const NAMES = { ICESTORM_LC: 'LC', ICESTORM_RAM: 'BRAM', SB_IO: 'IO', ICESTORM_SPRAM: 'SPRAM', ICESTORM_DSP: 'DSP', SB_GB: 'GB' };
  const util = Object.entries(NAMES).filter(([k]) => r.util[k]?.used || k === 'ICESTORM_LC')
    .map(([k, n]) => `${n} ${r.util[k].used}/${r.util[k].available} (${Math.round((100 * r.util[k].used) / r.util[k].available)} %)`).join(' · ');
  const fmax = Object.entries(r.fmax).map(([clk, f]) => h('div', { className: f.achieved >= f.constraint ? 'ok' : 'err',
    textContent: t('{0}: {1} MHz ({2} at {3} MHz)', clk, f.achieved.toFixed(2), f.achieved >= f.constraint ? 'PASS' : 'FAIL', f.constraint.toFixed(2)) }));
  const bin = h('button', { textContent: t('Download {0}.bin', tp.module), onclick: () => {
    const a = h('a', { href: URL.createObjectURL(new Blob([r.bin])), download: `${tp.module}.bin` });
    a.click();
    URL.revokeObjectURL(a.href);
  } });
  $('reporte').replaceChildren(chipHead(tp, secs),
    h('div', { className: 'nota', textContent: `Yosys: ${yosysLine}` }),
    h('div', { className: 'nota', textContent: `nextpnr: ${util}` }),
    ...(fmax.length ? fmax : [h('div', { className: 'nota', textContent: t('No clock constraint: no fmax.') })]),
    ...(r.path ? [h('details', {}, h('summary', { textContent: t('Critical path') }), h('pre', { className: 'camino', textContent: r.path }))] : []),
    ...(hasPcf ? [] : [h('div', { className: 'err', textContent: t('No .pcf: nextpnr placed the pins anywhere. Do not flash this .bin.') })]),
    h('div', { className: 'opts' }, bin, h('span', { className: 'nota', textContent: t('Flash it with iceprog, which comes with Apio: apio raw -- iceprog {0}.bin', tp.module) })));
}

$('pausa').addEventListener('click', () => (running ? stop() : resume()));
$('reiniciar').addEventListener('click', () => { stop(); start(); });

// El clock sale del pin 20 (directo o como referencia del PLL) y el puente está abierto.
function noClock() {
  const c = sim?.clock, port = c?.kind === 'input' ? c.name : c?.kind === 'pll' ? c.ref : null;
  return !oscJumper && port != null && top.pins[port] === '20';
}

function clockText() {
  const c = sim.clock, mhz = +(hz / 1e6).toFixed(4);
  if (!c) return t('No flip-flops: purely combinational logic.');
  if (c.kind === 'hfosc') return t('Clock: SB_HFOSC at {0} MHz.', mhz);
  if (c.kind === 'lfosc') return t('Clock: SB_LFOSC at 10 kHz.');
  const pin = n => top.pins[n];
  if (noClock()) return t('Clock: {0} on pin 20, but the OSC jumper is open: no clock (click OSC on the board).', c.kind === 'pll' ? `PLL ← ${c.ref}` : c.name);
  const osc = n => (pin(n) === '20' ? t('12 MHz oscillator, OSC jumper') : pin(n) === clockPin ? t('12 MHz oscillator, from the board')
    : t('assumed 12 MHz: pin {0} is not the oscillator (20)', pin(n) ?? '?'));
  if (c.kind === 'pll') return t('Clock: PLL at {0} MHz, from {1}.', mhz, c.ref === 'hfosc' ? 'SB_HFOSC' : `${c.ref} (${osc(c.ref)})`);
  return t('Clock: port {0} at {1} MHz ({2}).', c.name, mhz, osc(c.name));
}

// ---------- simulación ----------
function start(fresh = false) {
  $('inicio').hidden = true;
  // Un pull-up externo es, para la lógica, igual que el del .pcf; un pull-down deja la entrada en 0.
  const pullups = { ...top.pullups };
  for (const [key, p] of Object.entries(top.pins)) if (top.pulls[p] === 'up') {
    const [, n, i = 0] = key.match(/^(.+?)(?:\[(\d+)\])?$/);
    pullups[n] = (pullups[n] ?? 0) | (1 << i);
  }
  sim = compile(json, top.module, pullups);
  hz = sim.clock?.hz ?? 12e6;
  const bitsOf = (name, width) => Array.from({ length: width }, (_, i) => ({ name, i, key: width > 1 ? `${name}[${i}]` : name }));
  ins = Object.entries(sim.inputs).filter(([n]) => !sim.clockPorts.has(n)).flatMap(([n, v]) => bitsOf(n, v.width).map(b => ({ ...b, pullup: (v.pullup >> b.i) & 1, pulldown: top.pulls[top.pins[b.key]] === 'down' })));
  outs = sim.outputs.flatMap(n => bitsOf(n, widthOf(n)).map(b => ({ ...b, cnt: 0, zc: 0, rgba: sim.drivers[n] === 'SB_RGBA_DRV' })));
  hasZ = Object.keys(sim.readZ()).length > 0;
  inVal = Object.fromEntries(Object.entries(sim.inputs).map(([n, v]) => [n, v.pullup]));
  cycles = 0;
  pinBit = {};
  for (const b of ins) if (top.pins[b.key]) pinBit[top.pins[b.key]] = { ...b, dir: 'in' };
  for (const b of outs) if (top.pins[b.key]) pinBit[top.pins[b.key]] = { ...b, dir: 'out' };
  if (fresh) loadParts();
  wireParts();
  drawBoard();
  drawParts();
  rec = null; sigs = []; lanes = []; recN = 0; view = null;   // la grabación anterior era de la simulación vieja
  setSignals(chosen ?? ports());
  drawAnalyzer();
  $('pausa').disabled = $('reiniciar').disabled = false;
  resume();
}
const widthOf = n => json.modules[top.module].ports[n].bits.length;

function resume() {
  running = true; $('pausa').textContent = t('Pause');
  simT0 = cycles / hz; wallT0 = lastFrame = performance.now(); credit = 0;
  raf = requestAnimationFrame(frame);
}
// Tiempo real 1×: cada frame suma a credit los ciclos que la placa haría en ese tiempo.
let realtime = false, credit = 0, lastFrame = 0;
$('realtime').addEventListener('change', e => {
  realtime = e.target.checked;
  simT0 = cycles / hz; wallT0 = lastFrame = performance.now(); credit = 0;
});
function stop() { running = false; cancelAnimationFrame(raf); $('pausa').textContent = t('Resume'); }

const CHUNK = 64;                                       // ciclos entre muestras de las salidas
function frame() {
  if (!running) return;
  if (noClock()) {
    sim.eval();
    const o = sim.read(), z = hasZ ? sim.readZ() : {};
    for (const b of outs) { b.cnt = (o[b.name] >>> b.i) & 1; b.zc = ((z[b.name] ?? 0) >>> b.i) & 1; }
    render(1);
    raf = requestAnimationFrame(frame);
    return;
  }
  const t0 = performance.now();
  // Tope de 0,1 s: al volver de una pestaña oculta no corre en ráfaga.
  if (realtime) credit = Math.min(credit + (t0 - lastFrame) / 1000 * hz, 0.1 * hz);
  lastFrame = t0;
  const more = () => !realtime || credit >= CHUNK;
  let samples = 0;
  try {
    while (performance.now() - t0 < 12 && more()) {
      for (let k = 0; k < 64 && more(); k++) {
        credit -= CHUNK;
        if (probe || rec) {
          // Con partes, por ciclo: se las llama cuando cambia una salida que miran o cuando lo pidieron.
          for (let i = 0; i < CHUNK; i++) {
            sim.step(); cycles++;
            if (probe) {
              const v = probe(), z = zprobe ? zprobe() : 0;
              if (v !== last || z !== lastZ || cycles >= next) { last = v; lastZ = z; next = resolve(cycles, v, z); }
            }
            if (rec && (recN += rec(cycles)) > REC_MAX) recStop(true);
          }
        } else { for (let i = 0; i < CHUNK; i++) sim.step(); cycles += CHUNK; }
        const o = sim.read();
        for (const b of outs) b.cnt += (o[b.name] >>> b.i) & 1;
        if (hasZ) { const z = sim.readZ(); for (const b of outs) b.zc += ((z[b.name] ?? 0) >>> b.i) & 1; }
        samples++;
      }
    }
  } catch (err) { stop(); log(err.message, true); return; }
  if (samples) render(samples);
  raf = requestAnimationFrame(frame);
}

// ---------- placa ----------
const pinEls = {};       // número de pin -> {circle, label}
function drawBoard() {
  svg.replaceChildren();
  const Y0 = 66, DY = 22, rows = UPDUINO.headers[0].length, H = Y0 + rows * DY;
  svg.setAttribute('viewBox', `0 0 640 ${H + 24}`);
  el('rect', { class: 'usb', x: 296, y: 6, width: 48, height: 26, rx: 3 });
  el('text', { class: 'num', x: 320, y: 23, 'text-anchor': 'middle' }, svg, 'USB');
  el('rect', { class: 'pcb', x: 200, y: 26, width: 240, height: H - 26, rx: 10 });
  const led = el('circle', { id: 'led', cx: 320, cy: 74, r: 14, fill: '#222', stroke: '#888' });
  el('text', { class: 'num', x: 320, y: 102, 'text-anchor': 'middle' }, svg, t('RGB LED'));
  led.dataset.r = led.dataset.g = led.dataset.b = 0;
  el('rect', { class: 'chip', x: 280, y: H / 2 - 40, width: 80, height: 80, rx: 3 });
  el('text', { class: 'chiptxt', x: 320, y: H / 2 + 4, 'text-anchor': 'middle' }, svg, UPDUINO.chip);
  el('text', { class: 'titulo', x: 320, y: H - 12, 'text-anchor': 'middle' }, svg, UPDUINO.name);

  UPDUINO.headers.forEach((pins, col) => {
    const x = col ? 415 : 225;
    pins.forEach((pin, row) => {
      const y = Y0 + row * DY;
      const sp = UPDUINO.special[pin];
      const rgb = UPDUINO.rgb[pin];
      const kind = sp ? ` ${sp[0]}` : UPDUINO.flash.includes(pin) ? ' flash' : rgb ? ` rgb-${rgb}` : '';
      const c = el('circle', { class: `pin${kind}`, cx: x, cy: y, r: 6.5, 'data-pin': pin });
      el('title', {}, c, sp ? t(sp[1]) : [t('FPGA pin {0}', pin), rgb && t(`RGB LED, ${rgb} ({0} of SB_RGBA_DRV; active low without it)`, UPDUINO.rgbDrv[pin]),
        UPDUINO.global[pin] && t('global clock input {0}', UPDUINO.global[pin]),
        UPDUINO.flash.includes(pin) && t('shared with the SPI flash')].filter(Boolean).join(' · '));
      el('text', { class: `num${sp ? ' esp' : ''}`, x: col ? x - 11 : x + 11, y: y + 3, 'text-anchor': col ? 'end' : 'start' }, svg,
        rgb ? `${pin} ${rgb[0].toUpperCase()}` : pin);
      const use = pinBit[pin];
      if (!use) return;
      c.classList.add('usado');
      const part = usedBy[pin];
      const lab = el('text', { class: `etq${use.dir === 'in' && !part ? ' entrada' : ''}`, x: col ? 452 : 188, y: y + 4, 'text-anchor': col ? 'start' : 'end' }, svg,
        pinLabel(col, use.dir, use.key + ({ up: ' R↑', down: ' R↓' }[top.pulls[pin]] ?? ''), part));
      pinEls[pin] = { c, lab, use };
      if (use.dir === 'in' && !part) for (const e of [c, lab]) bindInput(e, c, use);
    });
  });

  const y20 = Y0 + UPDUINO.headers[1].indexOf('20') * DY;
  const j = el('g', { class: `jumper${oscJumper ? ' cerrado' : ''}`, id: 'osc', role: 'button', tabindex: 0 });
  el('title', {}, j, t('OSC jumper (R16): connects the 12 MHz oscillator to pin 20. Click to open or close it.'));
  el('rect', { class: 'hit', x: 330, y: y20 - 9, width: 56, height: 18 }, j);
  el('text', { class: 'num', x: 354, y: y20 + 3, 'text-anchor': 'end' }, j, 'OSC');
  el('rect', { class: 'pad', x: 360, y: y20 - 4, width: 8, height: 8, rx: 1 }, j);
  el('rect', { class: 'pad', x: 374, y: y20 - 4, width: 8, height: 8, rx: 1 }, j);
  el('rect', { class: 'puente', x: 360, y: y20 - 2, width: 22, height: 4 }, j);
  // Puertos de clock (el principal o la referencia del PLL): etiqueta, sin pulsador.
  for (const n of sim?.clockPorts ?? []) {
    const pin = top.pins[n], col = UPDUINO.headers.findIndex(hd => hd.includes(pin));
    if (col < 0) continue;
    const y = Y0 + UPDUINO.headers[col].indexOf(pin) * DY;
    el('text', { class: 'etq', x: col ? 452 : 188, y: y + 4, 'text-anchor': col ? 'start' : 'end' }, svg, pinLabel(col, 'in', n, 'clock'));
  }
  const toggle = () => {
    oscJumper = !oscJumper;
    if (!sim) return drawBoard();
    restart();
    $('log').textContent = $('log').textContent.replace(/^Clock:.*$/m, clockText());
  };
  j.addEventListener('click', toggle);
  j.addEventListener('keydown', e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), toggle()));
}

// Etiqueta de un pin, de afuera hacia el pin: [parte] flecha señal. La flecha apunta a la placa en las
// entradas y hacia afuera en las salidas; en la columna derecha se lee al revés.
function pinLabel(col, dir, key, from = '') {
  const arrow = (dir === 'in') === !col ? '→' : '←';
  const parts = [from, arrow, key].filter(Boolean);
  return (col ? parts.reverse() : parts).join(' ');
}

function bindInput(target, c, b) {
  const put = v => { inVal[b.name] = (inVal[b.name] & ~(1 << b.i)) | (v << b.i); sim.set(b.name, inVal[b.name]); };
  c.classList.add('entrada');
  if (b.pullup || b.pulldown) {
    // Pulsador: a GND con pull-up (lee 0 mientras se mantiene), a 3V3 con pull-down (lee 1).
    const rest = b.pullup ? 1 : 0;
    const up = () => { put(rest); c.classList.remove('apretado'); };
    target.addEventListener('pointerdown', e => { if (e.button) return; e.preventDefault(); target.setPointerCapture?.(e.pointerId); put(rest ^ 1); c.classList.add('apretado'); });
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  } else {
    target.addEventListener('click', () => { const v = ((inVal[b.name] >> b.i) & 1) ^ 1; put(v); c.classList.toggle('apretado', !!v); });
  }
  // Clic derecho: resistencia externa ninguna -> pull-up -> pull-down (se guarda en upduino.json).
  target.addEventListener('contextmenu', e => {
    e.preventDefault();
    const pin = c.dataset.pin, next = { undefined: 'up', up: 'down', down: undefined }[top.pulls[pin]];
    if (next) top.pulls[pin] = next; else delete top.pulls[pin];
    restart();
  });
}

function render(samples) {
  const rgb = { red: 0, green: 0, blue: 0 };
  for (const b of outs) {
    const duty = b.cnt / samples, z = b.zc / samples > 0.5; b.cnt = b.zc = 0;
    const pin = top.pins[b.key];
    const color = UPDUINO.rgb[pin];
    if (color) rgb[color] = b.rgba ? duty : 1 - duty;       // sin SB_RGBA_DRV el LED es activo en bajo
    if (pinEls[pin]) { pinEls[pin].c.classList.toggle('on', !z && duty > 0.5); pinEls[pin].c.classList.toggle('z', z); }
  }
  for (const x of inst) x.paint?.();
  paintWave();
  const ch = v => Math.round(40 + 215 * v);
  $('led').setAttribute('fill', `rgb(${ch(rgb.red)}, ${ch(rgb.green)}, ${ch(rgb.blue)})`);
  const simT = cycles / hz, wall = (performance.now() - wallT0) / 1000;
  const ratio = (simT - simT0) / wall;
  if (noClock()) { $('estado').textContent = t('No clock: the OSC jumper is open (click OSC on the board).'); return; }
  $('estado').textContent = t('sim time {0} s · {1} M cycles/s · {2}', simT.toFixed(3), (ratio * hz / 1e6).toFixed(1),
    ratio >= 1 ? t('real time or faster') : t(realtime ? 'real time: cannot keep up, {0}× slower' : '{0}× slower than the board', (1 / ratio).toFixed(0)));
}

// ---------- partes ----------
const DEFAULTS = {
  uart: { baud: 115200, crlf: true }, keypad: { bounce: true },
  serial: { latchRise: false, digitsRev: false, bitsRev: false, activeLow: false }, seg7: { segLow: false, digLow: false },
  leds: { n: 8 }, switches: { n: 8, momentary: false }, sr595: { chips: 1 }, sr165: { chips: 1 },
};
const isChain = c => c.kind === 'sr595' || c.kind === 'sr165';
const chainBits = c => 8 * (c.opts.chips ?? 4);
// Largo de una señal: el fijo de KINDS, o opts.n en LEDs y llaves.
const sizeOf = (kind, s, opts) => (KINDS[kind].signals[s].resize ? opts.n : KINDS[kind].signals[s].width);
const byNum = (a, b) => a.localeCompare(b, undefined, { numeric: true });
// Pines que sirven para una señal: los que el .pcf asigna a un bit de puerto con esa dirección.
const pinsFor = d => Object.keys(pinBit).filter(p => pinBit[p].dir === d.dir).sort(byNum);
const connected = (c, s) => c.pins[s]?.some(Boolean);

// Sugerencia por nombre: los bits de los puertos que coinciden con re, en orden (fila[3:0] o r0..r3).
function newPart(kind) {
  const pins = {};
  for (const [s, d] of Object.entries(KINDS[kind].signals)) {
    if (!d.re) continue;                              // src/sink: sin pines
    const cand = pinsFor(d).filter(p => d.re.test(pinBit[p].name))
      .sort((a, b) => byNum(pinBit[a].name, pinBit[b].name) || pinBit[a].i - pinBit[b].i);
    pins[s] = Array.from({ length: sizeOf(kind, s, DEFAULTS[kind] ?? {}) }, (_, k) => cand[k] ?? '');
  }
  return { kind, pins, opts: { ...DEFAULTS[kind] } };
}

// upduino.json de la carpeta del top si está; si no, las partes que encuentran sus puertos por nombre.
function loadParts() {
  chosen = null; clockPin = null;
  if (top.saved) {
    try {
      const j = JSON.parse(top.saved);
      if (typeof j.osc === 'boolean') oscJumper = j.osc;
      if (j.clockPin) clockPin = String(j.clockPin);
      if (Array.isArray(j.signals)) chosen = j.signals.map(String);
      config = (j.parts ?? []).filter(x => KINDS[x.kind]).map(x => {
        const c = newPart(x.kind), opts = { ...c.opts, ...x.opts };
        // Sin n ni chips (upduino.json anteriores): tantos bits como pines traiga, y cadenas de 32 bits.
        for (const s of Object.keys(c.pins)) if (KINDS[x.kind].signals[s].resize && x.opts?.n == null && x.pins?.[s]) opts.n = Math.min(16, Math.max(1, x.pins[s].reduce((m, p, k) => (p ? k + 1 : m), 0)));
        if (isChain(c) && x.opts?.chips == null) opts.chips = 4;
        for (const s of Object.keys(c.pins)) c.pins[s] = Array.from({ length: sizeOf(x.kind, s, opts) }, (_, k) => String(x.pins?.[s]?.[k] ?? c.pins[s][k] ?? ''));
        return { ...c, ...(x.id && { id: String(x.id) }), ...(x.name && { name: String(x.name) }), opts };
      });
      configFrom = t('from upduino.json');
      return;
    } catch (e) { configFrom = t('invalid upduino.json ({0}); suggested by name', e.message); }
  } else configFrom = top.pcfPath ? t('suggested by port name') : t('no .pcf, no pins to connect them to');
  config = Object.keys(KINDS).map(newPart).filter(c => KINDS[c.kind].needs.some(g => g.every(s => connected(c, s))));
}

function saveParts() {
  const j = { osc: oscJumper, ...(clockPin && { clockPin }), ...(Object.keys(top.pulls).length && { pulls: top.pulls }), parts: config.map(({ id, name, kind, pins, opts }) => ({ ...(id && { id }), ...(name && { name }), kind, pins, opts })), ...(chosen && { signals: chosen }) };
  const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(j, null, 2) + '\n'], { type: 'application/json' })), download: 'upduino.json' });
  a.click();
  URL.revokeObjectURL(a.href);
}

const restart = () => { stop(); start(); };
// Filas del teclado: con pull-up si su pin lo tiene; opts.pullup manda (filas cableadas a otra parte, sin pin).
const rowPullup = c => { const r0 = pinBit[c.pins.row?.find(Boolean)]; return c.opts.pullup ?? (!r0 || !!r0.pullup); };
const poke = () => { next = 0; for (const x of inst) x.next = 0; };   // que las partes corran en el próximo ciclo (acción del usuario)

function wireParts() {
  usedBy = {}; vb = {}; vgen = 0;
  const writers = {};                        // pin o bit de cadena -> partes que lo escriben
  const watched = [], idx = {};              // pin -> bit en el valor de probe
  const putBit = (key, b, x) => {
    const old = vb[key] ?? 0, nv = ((old & ~(1 << b)) | ((x & 1) << b)) >>> 0;
    if (nv !== old) { vb[key] = nv; vgen++; }
  };
  inst = config.map((c, i) => {
    delete c.last;
    const K = KINDS[c.kind];
    c.id ??= `${c.kind}${i}`;
    const outsOf = [], vrefs = [];           // vrefs: bits que lee de otras partes ({s, key, b, k}; b < 0: la señal entera)
    for (const [s, d] of Object.entries(K.signals)) {
      if (d.dir === 'src' || d.dir === 'sink') {
        vb[`${c.id}.${s}`] ??= 0;
        if (d.dir === 'sink') vrefs.push({ s, key: `${c.id}.${s}`, b: -1 });
        continue;
      }
      for (const p of c.pins[s]) if (p && !REF.test(p)) usedBy[p] = t(K.short);
      if (d.dir === 'in') c.pins[s].forEach((p, k) => p && (writers[p] ??= []).push(`${c.name ?? t(K.label)} ${bitName(c, s, k)}`));
      if (d.dir !== 'out') continue;
      outsOf.push({ s, bits: c.pins[s].map((p, k) => {
        const r = REF.exec(p);
        if (r) { vrefs.push({ s, key: `${r[1]}.${r[2]}`, b: +r[3], k }); return -1; }
        if (!p || pinBit[p]?.dir !== 'out') return -1;
        if (!(p in idx)) { idx[p] = watched.length; watched.push(pinBit[p]); }
        return idx[p];
      }) });
    }
    const set = (s, x) => {
      if (K.signals[s].dir === 'src') {
        const key = `${c.id}.${s}`;
        if (vb[key] !== x >>> 0) { vb[key] = x >>> 0; vgen++; }
        return;
      }
      c.pins[s].forEach((p, k) => {
        const r = REF.exec(p);
        if (r) return putBit(`${r[1]}.${r[2]}`, +r[3], x >> k);
        const b = pinBit[p];
        if (b?.dir !== 'in') return;
        inVal[b.name] = (inVal[b.name] & ~(1 << b.i)) | (((x >> k) & 1) << b.i);
        sim.set(b.name, inVal[b.name]);
      });
    };
    const lamp = { v: 0, update(cy, x) { this.v = x.led; return Infinity; } };
    const part = c.kind === 'uart' ? uart(hz / c.opts.baud)
      : c.kind === 'keypad' ? keypadPart({ pullup: rowPullup(c), bounce: c.opts.bounce ? Math.round(hz * 0.005) : 0 })
      : c.kind === 'serial' ? Object.assign(serial(), { latchRise: c.opts.latchRise })
      : c.kind === 'sr595' ? sr595(chainBits(c)) : c.kind === 'sr165' ? sr165(chainBits(c))
      : c.kind === 'leds' ? lamp
      : c.kind === 'switches' ? { v: 0, init(set) { set('sw', 0); }, update: () => Infinity }
      : Object.assign(seg7(), { segLow: c.opts.segLow, digLow: c.opts.digLow });
    part.init?.(set);
    // mask: sus bits en probe(); lv/lz/vg/next: lo último que vio y el ciclo que pidió.
    const mask = outsOf.flatMap(o => o.bits).reduce((m, j) => (j < 0 ? m : (m | (1 << j)) >>> 0), 0);
    return { c, part, set, outs: outsOf, vrefs, mask, lv: -1, lz: -1, vg: -1, next: 0 };
  });
  // Dos partes que escriben el mismo pin o bit: gana la última, sin aviso. Se avisa en el panel.
  clashes = Object.entries(writers).filter(([, w]) => w.length > 1)
    .map(([p, w]) => t('{0} is driven by more than one part: {1}. The last one wins.', REF.test(p) ? p : t('pin {0}', p), w.join(', ')));
  probe = watched.length ? sim.probe(watched) : null;
  zprobe = watched.length ? sim.zprobe(watched) : null;
  last = lastZ = -1; next = 0;
}

// v y z: los bits observados (valor y alta impedancia); cada parte recibe los de sus señales.
// Una parte corre sólo si cambió alguno de sus bits (de pines o de otras partes) o llegó el ciclo que pidió.
// Si una parte cambió bits que leen otras, se vuelve a pasar en el ciclo siguiente.
function resolve(cy, v, z) {
  let n = Infinity;
  const g0 = vgen;
  const pick = (w, bits) => bits.reduce((a, j, k) => (j < 0 ? a : a | (((w >>> j) & 1) << k)), 0);
  for (const x of inst) {
    const vch = x.vrefs.length && x.vg !== vgen;
    if (!vch && !(((v ^ x.lv) | (z ^ x.lz)) & x.mask) && cy < x.next) { if (x.next < n) n = x.next; continue; }
    x.lv = v; x.lz = z; x.vg = vgen;
    const vals = {}, zs = {};
    for (const o of x.outs) { vals[o.s] = pick(v, o.bits); zs[o.s] = pick(z, o.bits); }
    for (const r of x.vrefs) vals[r.s] = r.b < 0 ? vb[r.key] : ((vals[r.s] ?? 0) | (((vb[r.key] >>> r.b) & 1) << r.k)) >>> 0;
    const r = (x.next = x.part.update(cy, vals, x.set, zs));
    if (r < n) n = r;
  }
  return vgen !== g0 ? Math.min(n, cy + 1) : n;
}

const KEYS = ['123A', '456B', '789C', '*0#D'];   // fila f, columna c
let keypad = null;
const keyAt = k => { const f = KEYS.findIndex(r => r.includes(k.toUpperCase())); return f < 0 ? null : { c: KEYS[f].indexOf(k.toUpperCase()), f }; };
for (const [ev, down] of [['keydown', true], ['keyup', false]]) document.addEventListener(ev, e => {
  if (!keypad || e.repeat || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || e.key.length !== 1) return;
  const k = keyAt(e.key);
  if (!k) return;
  keypad.btn[k.f * 4 + k.c].classList.toggle('apretado', down);
  down ? keypad.part.press(k.c, k.f) : keypad.part.release();
  poke();
});

function drawParts() {
  keypad = null;
  const add = h('select', { onchange: e => {
    const p = newPart(e.target.value);
    // Las cadenas llevan un id fijo (sr595, sr595_2…): las referencias de otras partes no cambian al sacar una.
    if (isChain(p)) for (let n = 1; !p.id; n++) { const id = n > 1 ? `${p.kind}_${n}` : p.kind; if (!config.some(o => o.id === id)) p.id = id; }
    config.push(p); restart();
  } },
    h('option', { value: '', textContent: t('Add part…'), selected: true, disabled: true }),
    ...Object.entries(KINDS).map(([k, d]) => h('option', { value: k, textContent: t(d.label) })));
  const save = h('button', { textContent: t('Download upduino.json'), title: t('Save it in the top module folder and the parts load on their own'), onclick: saveParts });
  $('partes').replaceChildren(h('div', { className: 'opts' }, add, save), ...clashes.map(m => h('div', { className: 'err aviso', textContent: m })), ...inst.map(partCard));
}

// 4 dígitos de 7 segmentos en SVG: segs[dígito][a..g, dp].
function digits() {
  const svgD = document.createElementNS(NS, 'svg');
  svgD.setAttribute('viewBox', '0 0 212 74');
  svgD.classList.add('display');
  const segs = [0, 1, 2, 3].map(d => {
    const R = [[8, 0, 24, 6], [32, 6, 6, 26], [32, 38, 6, 26], [8, 64, 24, 6], [2, 38, 6, 26], [2, 6, 6, 26], [8, 32, 24, 6]]
      .map(([x, y, width, height]) => el('rect', { x: x + d * 52, y, width, height, rx: 2 }, svgD));
    return [...R, el('circle', { cx: 44 + d * 52, cy: 67, r: 3 }, svgD)];
  });
  return { svgD, segs };
}

// Nombre de un bit de una parte: su etiqueta (opts.labels) o señal + bit ("led3", "seg.a").
function bitName(c, s, k) {
  const d = KINDS[c.kind].signals[s];
  return String(c.opts.labels?.[k] ?? (d.bits ? `${s}.${d.bits[k]}` : d.width > 1 ? `${s}${k}` : s));
}
// Cableado de una placa en pocas líneas: tramos de bits seguidos ("led0..led15 ← out.q[16..31]").
function wiringText(c) {
  const lines = [];
  for (const [s, ps] of Object.entries(c.pins)) {
    const runs = [];
    ps.forEach((p, k) => {
      if (!p) return;
      const r = REF.exec(p), key = r ? `${r[1]}.${r[2]}` : null, b = r ? +r[3] : 0, L = runs.at(-1);
      const step = L && r && L.key === key && L.k1 === k - 1 ? b - L.b1 : 0;
      if (Math.abs(step) === 1 && (L.dir ?? step) === step) Object.assign(L, { dir: step, k1: k, b1: b });
      else if (!r && L && !L.key && L.k1 === k - 1) { L.k1 = k; L.ps.push(p); }        // pines seguidos: una línea
      else runs.push({ key, ps: [p], k0: k, k1: k, b0: b, b1: b });
    });
    const arrow = KINDS[c.kind].signals[s].dir === 'in' ? '→' : '←';
    for (const R of runs) {
      const left = R.k0 === R.k1 ? bitName(c, s, R.k0) : `${bitName(c, s, R.k0)}..${bitName(c, s, R.k1)}`;
      const right = R.key ? `${R.key}[${R.b0}${R.b1 !== R.b0 ? `..${R.b1}` : ''}]` : t(R.ps.length > 1 ? 'pins {0}' : 'pin {0}', R.ps.join(', '));
      lines.push(`${left} ${arrow} ${right}`);
    }
  }
  return lines.length ? lines : [t('Not connected: click to wire it.')];
}
// Un elemento con su número abajo (LEDs y llaves), del bit más alto al más bajo, como en la placa.
const unit = (e, txt) => h('div', { className: 'unidad' }, e, h('span', { textContent: txt }));

function partCard(x, i) {
  const { c, part } = x, K = KINDS[c.kind];
  const opt = d => pinsFor(d).map(p => [p, `${p} · ${pinBit[p].key}`]);
  // Además de los pines, los bits de las cadenas: q de un 595 para lo que lee la parte, d de un 165 para lo que escribe.
  const chainOpts = d => (c.kind === 'sr595' || c.kind === 'sr165' ? [] : config.filter(o => o.kind === (d.dir === 'out' ? 'sr595' : 'sr165')).map(o => {
    const s = o.kind === 'sr595' ? 'q' : 'd';
    return [`${o.name ?? t(KINDS[o.kind].label)} (${o.id})`, Array.from({ length: chainBits(o) }, (_, b) => `${o.id}.${s}[${b}]`)];
  }));
  const wires = Object.entries(K.signals).filter(([s]) => c.pins[s]).map(([s, d]) => h('div', { className: 'cable' }, h('span', { textContent: s }),
    ...c.pins[s].map((p, k) => {
      const groups = chainOpts(d), known = groups.some(([, refs]) => refs.includes(p));
      const o = v => h('option', { value: v, textContent: v, selected: p === v });
      return h('label', {}, d.width > 1 ? (d.bits?.[k] ?? String(k)) : '',
        h('select', { onchange: e => { c.pins[s][k] = e.target.value; restart(); } },
          h('option', { value: '', textContent: '—' }),
          ...(REF.test(p) && !known ? [o(p)] : []),                 // referencia a una cadena que no está
          ...opt(d).map(([v, txt]) => h('option', { value: v, textContent: txt, selected: p === v })),
          ...groups.map(([label, refs]) => h('optgroup', { label }, ...refs.map(o)))));
    }),
    // Varios bits a una cadena de una vez: el primero al bit elegido y los demás seguidos.
    ...(c.pins[s].length > 1 && chainOpts(d).length ? [h('select', { className: 'llenar', onchange: e => {
      const [, key, b0] = e.target.value.match(/^(.+)\[(\d+)\]$/), max = chainBits(config.find(o => key.startsWith(`${o.id}.`)));
      c.pins[s] = c.pins[s].map((_, k) => (+b0 + k < max ? `${key}[${+b0 + k}]` : ''));
      c.wiringOpen = false;
      restart();
    } }, h('option', { value: '', textContent: t('in order from…'), selected: true, disabled: true }),
      ...chainOpts(d).map(([label, refs]) => h('optgroup', { label }, ...refs.map(v => h('option', { value: v, textContent: v })))))] : [])));
  const used = s => c.pins[s].flatMap((p, k) => (p ? [k] : []));
  const count = (k, max, text) => h('label', {}, `${text} `, h('input', { type: 'number', className: 'cuantos', min: 1, max, value: c.opts[k], onchange: e => {
    c.opts[k] = Math.max(1, Math.min(max, Math.round(+e.target.value) || 1));
    for (const s of Object.keys(c.pins)) if (KINDS[c.kind].signals[s].resize) c.pins[s] = Array.from({ length: c.opts.n }, (_, j) => c.pins[s][j] ?? '');
    restart();
  } }));
  const label = k => String(c.opts.labels?.[k] ?? k);
  const check = (k, text, fn = restart) => h('label', {}, h('input', { type: 'checkbox', checked: !!c.opts[k], onchange: e => { c.opts[k] = e.target.checked; fn(); } }), ` ${text}`);
  let body = [], cfg = [];
  if (c.kind === 'uart') {
    const pre = h('pre', { className: 'term' });
    part.onByte = (b, err) => {
      pre.textContent += err ? '�' : b === 10 ? '\n' : b === 13 ? '' : b >= 32 && b < 127 ? String.fromCharCode(b) : `\\x${b.toString(16).padStart(2, '0')}`;
      pre.scrollTop = pre.scrollHeight;
    };
    const rx = connected(c, 'rx');
    const send = h('input', { className: 'enviar', placeholder: rx ? t('Send on rx (Enter)…') : t('rx not connected'), disabled: !rx, onkeydown: e => {
      if (e.key !== 'Enter') return;
      part.send([...new TextEncoder().encode(e.target.value + (c.opts.crlf ? '\r\n' : ''))]);
      e.target.value = ''; poke();
    } });
    const baud = h('input', { type: 'number', value: c.opts.baud, min: 300, onchange: e => { c.opts.baud = +e.target.value; restart(); } });
    body = [pre, send];
    cfg = [h('label', {}, 'baud ', baud), check('crlf', t('append \\r\\n'), () => {})];
  } else if (c.kind === 'keypad') {
    const btn = KEYS.flatMap((r, f) => [...r].map((k, col) => {
      const b = h('button', { className: 'tecla', textContent: k });
      const up = () => { b.classList.remove('apretado'); part.release(); poke(); };
      b.addEventListener('pointerdown', e => { b.setPointerCapture?.(e.pointerId); b.classList.add('apretado'); part.press(col, f); poke(); });
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      return b;
    }));
    keypad = { part, btn };
    const pol = c.pins.row.some(Boolean) ? (rowPullup(c) ? t('rows with pull-up, active column at 0') : t('rows without pull-up: external pull-down, active column at 1')) : '';
    body = [h('div', { className: 'teclado' }, ...btn)];
    cfg = [check('bounce', t('5 ms bounce')), h('span', { className: 'nota' }, pol)];
  } else if (c.kind === 'serial') {
    const { svgD, segs } = digits();
    const raw = h('div', { className: 'nota crudo', textContent: t('Waiting for a frame (latch edge).') });
    const draw = () => {
      if (!c.last) return;
      const r = decodeSerial(c.last, c.opts), per = c.last.length / 4;
      segs.forEach((d, k) => d.forEach((e, s) => e.classList.toggle('on', !r.error && !!((r.segs[k] >> s) & 1))));
      const groups = Number.isInteger(per) ? [0, 1, 2, 3].map(k => c.last.slice(k * per, (k + 1) * per).join('')) : [c.last.join('')];
      raw.textContent = t('{0} bits, in arrival order: {1}', c.last.length, groups.join(' ')) + (r.error ? ` (${t('{0} bits: expected 16, 28 or 32', c.last.length)})` : '');
    };
    part.onFrame = bits => { c.last = [...bits]; draw(); };
    draw();
    const edge = h('select', { onchange: e => { c.opts.latchRise = part.latchRise = e.target.value === '1'; } },
      h('option', { value: '0', textContent: t('latch on ↓'), selected: !c.opts.latchRise }), h('option', { value: '1', textContent: t('latch on ↑'), selected: c.opts.latchRise }));
    body = [svgD, raw];
    cfg = [edge, check('digitsRev', t('right digit first'), draw), check('bitsRev', t('reversed bits (dp/MSB first)'), draw), check('activeLow', t('segment on at 0'), draw)];
  } else if (c.kind === 'sr595' || c.kind === 'sr165') {
    // 4 chips de 8 bits (arriba, 31..24), cada bit con la parte que lo usa y su valor en vivo.
    const key = `${c.id}.${c.kind === 'sr595' ? 'q' : 'd'}`, nb = chainBits(c), names = Array(nb).fill('');
    for (const o of config) for (const [s, ps] of Object.entries(o.pins)) ps.forEach((p, k) => {
      const r = REF.exec(p);
      if (r && `${r[1]}.${r[2]}` === key && +r[3] < nb) names[+r[3]] = bitName(o, s, k);
    });
    const cells = [];
    const chips = Array.from({ length: nb / 8 }, (_, j) => nb / 8 - 1 - j).map(u => h('div', { className: 'chip8' }, h('span', { className: 'nota', textContent: `${u * 8 + 7}..${u * 8}` }),
      ...[7, 6, 5, 4, 3, 2, 1, 0].map(j => {
        const b = u * 8 + j;
        return (cells[b] = h('span', { className: `bit${names[b] ? '' : ' libre'}`, textContent: names[b] || '·', title: `${key}[${b}]${names[b] ? ` · ${names[b]}` : ''}` }));
      })));
    x.paint = () => cells.forEach((e, b) => e.classList.toggle('on', !!((vb[key] >>> b) & 1)));
    x.paint();
    body = [h('div', { className: 'chips' }, ...chips), h('div', { className: 'nota' }, c.kind === 'sr595' ? t('{0}: the first bit shifted in ends up in {1}.', key, nb - 1) : t('{0}: bit {1} comes out first.', key, nb - 1))];
    cfg = [count('chips', 4, t('chips'))];
  } else if (c.kind === 'leds') {
    const ks = c.pins.led.map((_, k) => k).reverse(), lamps = ks.map(k => { const e = h('span', { className: 'lampara' }); e.dataset.bit = k; return e; });
    x.paint = () => ks.forEach((k, j) => lamps[j].classList.toggle('on', !!((part.v >> k) & 1)));
    body = [h('div', { className: 'lamparas' }, ...ks.map((k, j) => unit(lamps[j], label(k))))];
    cfg = [count('n', 16, t('LEDs'))];
  } else if (c.kind === 'switches') {
    // Llaves (cada clic alterna) o pulsadores (opts.momentary: 1 mientras se mantienen).
    const put = (k, on) => { part.v = (part.v & ~(1 << k)) | (+on << k); x.set('sw', part.v); poke(); };
    const all = c.pins.sw.map((_, k) => k);
    const btns = c.opts.momentary ? all.map(k => {
      const b = h('button', { className: 'tecla', textContent: label(k) });
      b.dataset.bit = k;
      const up = () => { b.classList.remove('apretado'); put(k, false); };
      b.addEventListener('pointerdown', e => { b.setPointerCapture?.(e.pointerId); b.classList.add('apretado'); put(k, true); });
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      return b;
    }) : [...all].reverse().map(k => {
      const b = h('button', { className: 'llave', title: label(k), onclick: () => put(k, b.classList.toggle('on')) }, h('span', { className: 'perilla' }));
      b.dataset.bit = k;
      return unit(b, label(k));
    });
    body = [h('div', { className: 'llaves' }, ...btns)];
    cfg = [count('n', 16, t('how many')), check('momentary', t('push buttons (1 while held)'))];
  } else {
    const { svgD, segs } = digits();
    // Brillo según la fracción de tiempo encendido; con 4 dígitos multiplexados, 1/4 es el máximo normal.
    x.paint = () => {
      const f = part.read(cycles);
      segs.flat().forEach((e, k) => { e.classList.toggle('on', f[k] > 0.01); e.style.opacity = f[k] > 0.01 ? Math.min(1, 0.4 + 2.4 * f[k]) : ''; });
    };
    const pol = (k, text) => check(k, text, () => { part[k] = c.opts[k]; });
    body = [svgD];
    cfg = [pol('segLow', t('segments active low')), pol('digLow', t('digits active low'))];
  }
  // Muchos bits o cableada a una cadena: el cableado en pocas líneas; al abrirlo, los selectores.
  const all = Object.values(c.pins).flat(), lines = wiringText(c);
  const wiring = all.some(p => REF.test(p)) || all.length > 4
    ? h('details', { className: 'cableado', open: c.wiringOpen ?? !all.some(Boolean), ontoggle: e => { c.wiringOpen = e.target.open; } },
      h('summary', { className: 'nota crudo' }, ...lines.map(l => h('div', { textContent: l }))), h('div', { className: 'cables' }, ...wires))
    : h('div', { className: 'cables' }, ...wires);
  // Uso a la vista; cableado y ajustes detrás de ⚙ (abierto si no hay nada conectado). Plegada por el
  // título, muestra el cableado en una línea; las cadenas arrancan plegadas (son infraestructura).
  c.cfgOpen ??= !all.some(Boolean);
  c.folded ??= isChain(c) && all.some(Boolean);
  const ajustes = h('div', { className: 'ajustes', hidden: !c.cfgOpen }, wiring, ...(cfg.length ? [h('div', { className: 'opts' }, ...cfg)] : []));
  const act = (title, text, fn) => h('button', { className: 'quitar', title, textContent: text, onclick: e => { e.preventDefault(); fn(); } });
  const gear = act(t('Wiring and options'), '⚙', () => { c.cfgOpen = ajustes.hidden; ajustes.hidden = !c.cfgOpen; gear.classList.toggle('activo', c.cfgOpen); });
  gear.classList.toggle('activo', c.cfgOpen);
  return h('details', { className: 'parte', open: !c.folded, ontoggle: e => { c.folded = !e.target.open; } },
    h('summary', {}, h('b', { textContent: c.name ?? t(K.label) }), h('span', { className: 'resumen nota', textContent: lines.join(' · ') }),
      gear, act(t('Remove'), '×', () => { config.splice(i, 1); restart(); })),
    ajustes, ...body);
}

// ---------- analizador lógico ----------
// Graba las señales elegidas ciclo a ciclo mientras está activo: por omisión los puertos (sin los de
// clock); se agregan redes internas por nombre. Sobrevive a Reiniciar encendido o apagado, pero los
// datos son de la simulación actual.
const REC_MAX = 2e6;                          // cambios en total; después se detiene
const WINDOWS = [[100e-6, '100 µs'], [1e-3, '1 ms'], [10e-3, '10 ms'], [100e-3, '100 ms'], [1, '1 s']];
let recT0 = 0, recording = false, rec = null, recN = 0, recEnd = 0, recFull = false, sigs = [], lanes = [], win = 10e-3, wave = null;
let chosen = null;                            // nombres elegidos; null = los puertos

const ports = () => [...Object.keys(sim.inputs).filter(n => !sim.clockPorts.has(n)), ...sim.outputs];
// Cambia las señales sin perder lo grabado de las que siguen.
function setSignals(names) {
  const net = new Map(sim.nets.map(x => [x.name, x])), old = new Map(sigs.map((x, i) => [x.name, lanes[i]]));
  sigs = names.filter(n => net.has(n)).map(name => {
    const x = net.get(name);
    return { name, width: x.width, states: top.states[x.file]?.[name.split('.').pop()] };
  });
  lanes = sigs.map(x => old.get(x.name) ?? { t: [], v: [], z: [] });
  if (rec) rec = sim.recorder(sigs.map(x => x.name), lanes);
}
const pick = names => { chosen = names; setSignals(names); drawAnalyzer(); };

function recStart() {
  sigs = []; lanes = [];
  setSignals(chosen ?? ports());
  rec = sim.recorder(sigs.map(x => x.name), lanes);
  recN = rec(cycles); recFull = false; recT0 = cycles;
}
function recStop(full = false) { rec = null; recEnd = cycles; recFull = full; if (full) recording = false; drawAnalyzer(); }

// view: [c0, c1] fijo después de hacer zoom o arrastrar; null = sigue al último ciclo (en vivo).
let view = null, cursorX = null, geo = null;
const span = () => { const end = rec ? cycles : recEnd; return view ?? [Math.max(0, end - win * hz), end]; };

function paintWave() {
  if (!wave) return;
  const [c0, c1] = span();
  geo = draw(wave.cv, sigs, lanes, c0, c1, cursorX);
  wave.note.textContent = recFull ? t('Buffer full ({0} changes): recording stopped.', recN) : t('{0} changes', recN);
  wave.live.hidden = !view;
  const c = cursorX !== null && cursorX >= geo.NW ? geo.cyc(cursorX) : null;
  wave.cur.textContent = c === null ? t('Wheel: zoom · drag: move · hover: values') : `t = ${fmtTime(c / hz)} (${t('cycle {0}', Math.floor(c))})  ` +
    sigs.map((x, i) => `${x.name}=${valueAt(x, lanes[i], c)}`).filter(x => !x.endsWith('=')).join('  ');
}

// Rueda: zoom alrededor del mouse. Arrastrar: mover. Al tocarla, la vista deja de seguir al último ciclo.
function bindWave(cv) {
  const xOf = e => e.clientX - cv.getBoundingClientRect().left;
  let drag = null;
  cv.addEventListener('wheel', e => {
    if (!geo) return;
    e.preventDefault();
    const [c0, c1] = span(), c = geo.cyc(Math.max(geo.NW, xOf(e))), f = e.deltaY > 0 ? 1.25 : 0.8;
    if (f < 1 && c1 - c0 < 16) return;                    // tope: unos pocos ciclos en todo el ancho
    view = [Math.max(0, c - (c - c0) * f), c + (c1 - c) * f];
    paintWave();
  }, { passive: false });
  cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); drag = { x: xOf(e), v: span() }; });
  cv.addEventListener('pointerup', () => { drag = null; });
  cv.addEventListener('pointermove', e => {
    cursorX = xOf(e);
    if (drag && geo) {
      const [c0, c1] = drag.v, d = Math.min(c0, ((xOf(e) - drag.x) * (c1 - c0)) / (cv.clientWidth - geo.NW));
      if (d) view = [c0 - d, c1 - d];
    }
    paintWave();
  });
  cv.addEventListener('pointerleave', () => { cursorX = null; paintWave(); });
}

function drawAnalyzer() {
  if (!sim?.clock) { $('analizador').replaceChildren(); wave = null; return; }
  if (recording && !rec) recStart();
  const names = sigs.map(x => x.name);
  const toggle = h('button', { textContent: t(recording ? 'Stop' : 'Record'), onclick: () => {
    recording = !recording;
    if (recording) { view = null; recStart(); drawAnalyzer(); } else recStop();
  } });
  const sel = h('select', { onchange: e => { win = +e.target.value; view = null; paintWave(); } },
    ...WINDOWS.map(([s, txt]) => h('option', { value: s, textContent: txt, selected: s === win })));
  const vcd = h('button', { textContent: t('Download VCD'), disabled: !lanes.some(l => l.t.length), onclick: () => {
    const a = h('a', { href: URL.createObjectURL(new Blob([toVcd(top.module, sigs, lanes, hz, recT0, rec ? cycles : recEnd)])), download: `${top.module}.vcd` });
    a.click();
    URL.revokeObjectURL(a.href);
  } });
  // Redes internas: primero las del top, después por profundidad.
  const depth = n => n.split('.').length;
  const avail = sim.nets.map(x => x.name).filter(n => !names.includes(n)).sort((p, q) => depth(p) - depth(q) || p.localeCompare(q));
  const add = h('input', { className: 'buscar', placeholder: t('Add signal… (u_fsm.state)'), onchange: e => {
    if (avail.includes(e.target.value)) pick([...names, e.target.value]);
  } });
  add.setAttribute('list', 'redes');                 // list es de sólo lectura como propiedad
  const chips = names.map((n, i) => h('button', { className: 'chip', textContent: `${n} ×`, title: t('Remove'),
    onclick: () => pick(names.filter((_, k) => k !== i)) }));
  const reset = h('button', { className: 'chip', textContent: t('ports only'), onclick: () => pick(ports()) });
  wave = { cv: h('canvas', { className: 'ondas' }), note: h('span', { className: 'nota' }), cur: h('div', { className: 'nota cursor' }),
    live: h('button', { textContent: t('Live'), title: t('Follow the last cycle again'), onclick: () => { view = null; paintWave(); } }) };
  bindWave(wave.cv);
  toggle.title = t('Cycle by cycle. Recording slows the simulation down.');
  vcd.title = t('For Surfer or GTKWave.');
  $('analizador').replaceChildren(
    h('div', { className: 'opts' }, toggle, sel, wave.live, vcd, wave.note),
    h('div', { className: 'opts' }, ...chips, add, h('datalist', { id: 'redes' }, ...avail.map(n => h('option', { value: n }))), reset),
    wave.cv, wave.cur);
  paintWave();
}

// Animaciones de la placa (style.css): una clase en el <svg> por un rato, así no se repiten en
// cada redibujo.
function animate(cls, ms) {
  svg.classList.remove(cls);
  void svg.getBBox();                         // que el navegador note que se sacó, para reiniciarla
  svg.classList.add(cls);
  setTimeout(() => svg.classList.remove(cls), ms);
}

applyLang();
drawBoard();
animate('arranque', 2000);
