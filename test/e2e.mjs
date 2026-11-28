// Pruebas en Chromium headless: abre test/ como carpeta de proyecto y corre cada fixture con sus
// partes. test/seg7 trae su upduino.json.
//   node test/e2e.mjs
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { cpSync, rmSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'test', '_fixture');
const proj = join(out, 'proj');
rmSync(out, { recursive: true, force: true });
mkdirSync(proj, { recursive: true });
for (const d of ['led', 'echo', 'serial', 'seg7', 'keypadz', 'pll', 'chain', 'pull']) cpSync(join(root, 'test', d), join(proj, d), { recursive: true });

const server = await createServer({ root, logLevel: 'error', server: { port: 5199 } });
await server.listen();
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
const errores = [];
page.on('pageerror', e => errores.push(e.message));
page.on('console', m => m.type() === 'error' && errores.push(m.text()));
const fail = msg => { throw new Error(msg); };

async function correr(sufijo) {
  const idx = await page.$eval('#top', (s, x) => [...s.options].findIndex(o => o.text.endsWith(x)), sufijo);
  if (idx < 0) fail(`no aparece ${sufijo} en la lista`);
  await page.selectOption('#top', String(idx));
  await page.click('#correr');
  await page.waitForFunction(() => { const l = document.querySelector('#log'); return l.className === 'err' || /synthesized in/.test(l.textContent); }, null, { timeout: 120_000 });
  if ((await page.$eval('#log', e => e.className)) === 'err') fail(`la síntesis falló: ${await page.textContent('#log')}`);
}
const hold = async (loc, ms) => {
  await loc.dispatchEvent('pointerdown', { pointerId: 1 });
  await page.waitForTimeout(ms);
  await loc.dispatchEvent('pointerup', { pointerId: 1 });
};
const shows = (w, label) => page.waitForFunction(w => {
  const e = [...document.querySelectorAll('.display rect, .display circle')];
  return w.every((m, d) => e.slice(d * 8, d * 8 + 8).every((s, i) => s.classList.contains('on') === !!((m >> i) & 1)));
}, w, { timeout: 10_000 }).catch(() => fail(`${label}: el display no muestra lo esperado`));

try {
  await page.goto('http://localhost:5199/');
  if (!(await page.$('circle[data-pin="2"]'))) fail('la placa debería dibujarse antes de abrir una carpeta');

  // Idioma: inglés por omisión (Chromium en en-US), español desde el selector.
  if ((await page.textContent('#correr')) !== 'Synthesize and run') fail('la interfaz debería arrancar en inglés');
  await page.selectOption('#idioma', 'es');
  if ((await page.textContent('#correr')) !== 'Sintetizar y correr') fail('el selector de idioma no pasó a español');
  await page.selectOption('#idioma', 'en');

  // Ejemplo incluido: sin carpeta, teclas -> display serie y terminal; el analizador ofrece "state".
  await page.click('#ejemplo');
  await page.waitForFunction(() => { const l = document.querySelector('#log'); return l.className === 'err' || /synthesized in/.test(l.textContent); }, null, { timeout: 120_000 });
  if (!/from upduino\.json/.test(await page.textContent('#log'))) fail(`ejemplo: ${await page.textContent('#log')}`);
  for (const k of ['1', 'A']) await hold(page.locator('.tecla', { hasText: k }), 400), await page.waitForTimeout(400);
  await shows([0, 0, 0x06, 0x77], 'ejemplo');
  await page.waitForFunction(() => document.querySelector('.term').textContent === '1A', null, { timeout: 10_000 })
    .catch(async () => fail(`ejemplo: la terminal muestra ${JSON.stringify(await page.textContent('.term'))}`));
  if (!(await page.textContent('#analizador')).includes('state')) fail('ejemplo: el analizador no ofrece state');
  console.log('ejemplo: OK');

  await page.setInputFiles('#carpeta', proj);
  await page.waitForFunction(() => document.querySelector('#top').options.length > 1);

  // Pulsador en un pin: LED apagado -> rojo tras una presión.
  await correr('led/top_led.v');
  await page.waitForTimeout(500);
  const led0 = await page.$eval('#led', e => e.getAttribute('fill'));
  await hold(page.locator('text.etq.entrada', { hasText: 'btn' }), 300);
  await page.waitForTimeout(500);
  const led1 = await page.$eval('#led', e => e.getAttribute('fill'));
  if (led0 !== 'rgb(40, 40, 40)' || led1 !== 'rgb(255, 40, 40)') fail(`led: ${led0} -> ${led1}`);
  console.log('led: OK');

  // Tiempo real 1×: en 1 s de reloj avanza ~1 s simulado.
  const simT = async () => +(await page.textContent('#estado')).match(/sim time ([\d.]+)/)[1];
  await page.check('#realtime');
  const s0 = await simT();
  await page.waitForTimeout(1000);
  const dt = (await simT()) - s0;
  await page.uncheck('#realtime');
  if (dt < 0.8 || dt > 1.2) fail(`tiempo real: avanzó ${dt.toFixed(3)} s en 1 s`);
  console.log(`tiempo real: OK (${dt.toFixed(3)} s)`);

  // Analizador: agregar una red interna, grabar, apretar el pulsador, detener y bajar el VCD.
  await page.fill('#analizador .buscar', 'on');
  await page.dispatchEvent('#analizador .buscar', 'change');
  await page.waitForSelector('#analizador .chip:text("on ×")');
  await page.click('#analizador button:text("Record")');
  await page.waitForTimeout(200);
  await hold(page.locator('text.etq.entrada', { hasText: 'btn' }), 300);
  await page.waitForTimeout(200);
  await page.click('#analizador button:text("Stop")');
  const nota = await page.textContent('#analizador .opts .nota');
  if (!/^\d+ changes$/.test(nota) || +nota.split(' ')[0] < 5) fail(`analizador: ${nota}`);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#analizador button:text("Download VCD")')]);
  const vcd = await (await import('node:fs/promises')).readFile(await dl.path(), 'utf8');
  if (!vcd.includes('$var wire 1 ! btn $end') || !/\n0!\n[^]*\n1!\n/.test(vcd) || !/\$var wire 1 (\S+) led_red \$end/.test(vcd) || !/\$var wire 1 \S+ on \$end/.test(vcd)) fail(`analizador: VCD inesperado\n${vcd.slice(0, 400)}`);
  console.log(`analizador: OK (${nota})`);

  // Cursor, zoom con la rueda y vuelta a «Live».
  const box = await page.locator('#analizador canvas').boundingBox();
  await page.mouse.move(box.x + box.width - 20, box.y + 10);
  const cur = await page.textContent('#analizador .cursor');
  if (!/^t = [\d.]+ (µs|ms|s) \(cycle \d+\).*btn=1.*led_red=0.*on=0/.test(cur)) fail(`cursor: ${cur}`);
  if (await page.isVisible('#analizador button:text("Live")')) fail('«Live» no debería verse antes del zoom');
  await page.mouse.wheel(0, -300);
  await page.waitForSelector('#analizador button:text("Live")', { state: 'visible' });
  await page.click('#analizador button:text("Live")');
  await page.waitForSelector('#analizador button:text("Live")', { state: 'hidden' });
  console.log('cursor y zoom: OK');

  // Síntesis real: nextpnr en el worker, con la base del UP5K de public/, y el .bin.
  await page.click('#chip');
  await page.waitForSelector('#reporte button:text("Download top_led.bin"), #reporte .err', { timeout: 180_000 });
  const rep = await page.textContent('#reporte');
  if (!/LC 6\/5280/.test(rep) || !/clk: [\d.]+ MHz \(PASS at 48\.00 MHz\)/.test(rep)) fail(`chip: ${rep}`);
  const [bin] = await Promise.all([page.waitForEvent('download'), page.click('#reporte button:text("Download top_led.bin")')]);
  const size = (await (await import('node:fs/promises')).stat(await bin.path())).size;
  if (size !== 104090) fail(`chip: el .bin tiene ${size} B`);
  console.log('chip: OK');

  // Eco: lo que se manda por rx vuelve por tx a la terminal.
  await correr('echo/top_echo.v');
  await page.fill('.enviar', 'hello 123');
  await page.press('.enviar', 'Enter');
  await page.waitForFunction(() => document.querySelector('.term').textContent.includes('hello 123\n'), null, { timeout: 10_000 })
    .catch(async () => fail(`eco: la terminal muestra ${JSON.stringify(await page.textContent('.term'))}`));
  console.log('eco: OK');

  // Display serie: "1.530".
  await correr('serial/top_serial.v');
  await shows([0x86, 0x6d, 0x4f, 0x3f], 'serie');
  console.log(`serie: OK (${await page.textContent('.crudo')})`);

  // Display multiplexado directo, cableado desde upduino.json (puertos sueltos, nombres raros).
  await correr('seg7/top_7seg.v');
  if (!/from upduino\.json/.test(await page.textContent('#log'))) fail('no tomó el upduino.json');
  await shows([0x06, 0x5b, 0x4f, 0x66], 'seg7');
  console.log('seg7: OK');

  // Placa portadora: cadenas 595/165 y partes cableadas a sus bits ("out.q[3]"), clock en el pin 35.
  // "123" + las filas del teclado en hex; las llaves vuelven por los LEDs.
  await correr('chain/top_chain.v');
  if (!/Clock: port clk at 12 MHz \(12 MHz oscillator, from the board\)/.test(await page.textContent('#log'))) fail(`cadena: ${await page.textContent('#log')}`);
  await shows([0x06, 0x5b, 0x4f, 0x3f], 'cadena');
  await page.click('.llave[data-bit="3"]');
  await page.waitForFunction(() => [...document.querySelectorAll('.lampara.on')].map(l => l.dataset.bit).join() === '3', null, { timeout: 10_000 })
    .catch(() => fail('cadena: la llave 3 debería prender sólo el LED 3'));
  const k7 = page.locator('.teclado .tecla', { hasText: '7' });
  await k7.dispatchEvent('pointerdown', { pointerId: 1 });
  await shows([0x06, 0x5b, 0x4f, 0x66], 'cadena, tecla 7 (fila 2)');
  await k7.dispatchEvent('pointerup', { pointerId: 1 });
  const chips = (await page.$$eval('.chips', e => e.map(x => [...x.querySelectorAll('.bit')].map(b => b.textContent).join(' ')))).join(' | ');
  if (!/led15.*led0/s.test(chips) || !chips.includes('seg.dp') || !chips.includes('row3')) fail(`cadena: el mapa de bits no nombra las partes: ${chips.slice(0, 200)}`);
  if (!(await page.textContent('#partes')).includes('led0..led15 ← out.q[16..31]')) fail('cadena: falta el cableado compacto');
  // A mano: LEDs nuevos con un bit cableado a la cadena desde el selector (optgroup de la 595).
  await page.selectOption('#partes > .opts select', 'leds');
  const nueva = page.locator('.parte').last();
  await nueva.locator('select.llenar').selectOption('out.q[16]');
  await page.click('.llave[data-bit="3"]');
  await page.waitForFunction(() => [...document.querySelectorAll('.parte')].at(-1).querySelector('.lampara[data-bit="3"]')?.classList.contains('on'), null, { timeout: 10_000 })
    .catch(() => fail('cadena: el LED cableado a mano desde out.q[16] no prende el 3 con la llave 3'));
  if (await page.$('#partes .aviso')) fail('cadena: no debería haber avisos de doble manejo todavía');
  await page.selectOption('#partes > .opts select', 'switches');
  await page.locator('.parte').last().locator('select.llenar').selectOption('in.d[16]');
  await page.waitForSelector('#partes .aviso:has-text("in.d[16] is driven by more than one part")', { timeout: 10_000 })
    .catch(() => fail('cadena: dos llaves en in.d[16] deberían avisar'));
  console.log('cadena: OK');

  // Resistencias externas (clic derecho en el pin): nada = llave, R↑ = 1 en reposo, R↓ = 0 y 1 mientras se aprieta.
  await correr('pull/top_pull.v');
  const y = async () => (await page.$eval('circle[data-pin="3"]', c => c.getAttribute('class'))).includes(' on');
  const a = () => page.locator('text.etq.entrada', { hasText: /^a/ });
  await page.waitForTimeout(300);
  if (await y()) fail('pull: sin resistencia, a arranca en 0');
  await a().click({ button: 'right' });
  await page.waitForTimeout(300);
  if (!(await a().textContent()).includes('R↑') || !(await y())) fail('pull: con pull-up externo, a debería leer 1');
  await a().click({ button: 'right' });
  await page.waitForTimeout(300);
  if (!(await a().textContent()).includes('R↓') || (await y())) fail('pull: con pull-down externo, a debería leer 0');
  await a().dispatchEvent('pointerdown', { pointerId: 1, button: 0 });
  await page.waitForTimeout(300);
  const held = await y();
  await a().dispatchEvent('pointerup', { pointerId: 1 });
  await page.waitForTimeout(300);
  if (!held || (await y())) fail('pull: con pull-down, a es 1 sólo mientras se aprieta');
  const [js] = await Promise.all([page.waitForEvent('download'), page.click('button:text("Download upduino.json")')]);
  if (JSON.parse(await (await import('node:fs/promises')).readFile(await js.path(), 'utf8')).pulls?.['2'] !== 'down') fail('pull: no se guardó en upduino.json');
  console.log('pull: OK');

  // Teclado con columnas inactivas en Z: la tecla 6 (columna 2, fila 1) deja code = 1001.
  await correr('keypadz/top_kz.v');
  await page.waitForTimeout(300);
  await hold(page.locator('.tecla', { hasText: '6' }), 600);
  await page.waitForTimeout(300);
  const pins = await page.$$eval('circle[data-pin]', cs => Object.fromEntries(cs.map(c => [c.dataset.pin, c.getAttribute('class')])));
  const code = ['27', '26', '25', '23'].map(p => (pins[p].includes('on') ? 1 : 0)).join('');
  const zcols = ['31', '37', '34', '43'].filter(p => pins[p].includes(' z')).length;
  if (code !== '1001') fail(`keypad en Z: code ${code}, se esperaba 1001`);
  if (zcols < 2) fail('las columnas inactivas deberían verse en Z');
  console.log('keypad en Z: OK');

  // PLL desde el puerto de 12 MHz. El puente OSC arranca abierto: no hay clock y se avisa. Al
  // cerrarlo, el log dice la frecuencia y el tiempo avanza. El pin 20 no es un pulsador.
  await correr('pll/top_pll.v');
  const clkLine = async () => (await page.textContent('#log')).split('\n').find(l => l.startsWith('Clock:'));
  if (!/OSC jumper is open/.test(await clkLine())) fail(`pll, puente abierto: ${await clkLine()}`);
  await page.waitForTimeout(300);
  if (!/No clock/.test(await page.textContent('#estado'))) fail('pll: con el puente abierto no debería haber clock');
  await page.click('#osc');
  await page.waitForTimeout(500);
  if ((await clkLine()) !== 'Clock: PLL at 48 MHz, from clk12 (12 MHz oscillator, OSC jumper).') fail(`pll: ${await clkLine()}`);
  if (!/sim time/.test(await page.textContent('#estado'))) fail('pll: con el puente cerrado debería correr');
  if ((await page.$eval('circle[data-pin="20"]', c => c.getAttribute('class'))).includes('entrada')) fail('pll: el pin 20 no debería ser clickeable');
  console.log('pll: OK');
  console.log(await page.textContent('#estado'));
  await page.screenshot({ path: join(out, 'partes.png') });

  if (errores.length) fail(`errores en la página: ${errores.join(' | ')}`);
  console.log('OK');
} catch (e) {
  console.log(`--- #log de la página:\n${await page.textContent('#log').catch(() => '?')}`);
  console.log(`--- consola:\n${errores.join('\n')}`);
  await page.screenshot({ path: join(out, 'falla.png') }).catch(() => {});
  process.exitCode = 1;
  console.log(e.message.split('\n')[0]);
} finally {
  await browser.close();
  await server.close();
}
