// nextpnr-ice40 para el navegador. @yowasp/nextpnr-ice40 trae la base de datos de todos los iCE40
// (~230 MB en .tar); sólo hace falta la del UP5K. Este script deja:
//  - public/chipdb-5k.bin.gz (23 MB), que la página baja la primera vez que se usa nextpnr;
//  - gen/bundle-up5k.js junto al bundle del paquete (los .wasm siguen al lado), que la baja de ahí
//    en lugar de los .tar. vite.config.js apunta el paquete a esa copia; Node usa el original.
// Corre antes de dev, build y test.
//   node scripts/chipdb.mjs
import { readFileSync, writeFileSync, existsSync, statSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const gen = join(root, 'node_modules/@yowasp/nextpnr-ice40/gen');
const db = join(root, 'public/chipdb-5k.bin.gz'), bundle = join(gen, 'bundle-up5k.js');
const fresh = f => existsSync(f) && statSync(f).mtimeMs > statSync(join(gen, 'bundle.js')).mtimeMs;

if (!fresh(bundle)) {
  const code = readFileSync(join(gen, 'bundle.js'), 'utf8');
  // globalThis.CHIPDB_URL lo pone el worker. Según el servidor, el .gz llega comprimido o no
  // (Content-Encoding: gzip): se mira la firma de gzip.
  const out = code.replace(/var filesystem = async \(fetch3\) => \{[\s\S]*?\n\};/, `var filesystem = async (fetch3) => {
  const r = await fetch3(globalThis.CHIPDB_URL);
  if (!r.ok) throw new Error('chipdb-5k.bin.gz: HTTP ' + r.status);
  let db = new Uint8Array(await r.arrayBuffer());
  if (db[0] === 0x1f && db[1] === 0x8b)
    db = new Uint8Array(await new Response(new Blob([db]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  return { share: { ice40: { 'chipdb-5k.bin': db } } };
};`);
  if (out === code || /resources\.\d\.tar/.test(out)) throw new Error('no encontré la función filesystem de @yowasp/nextpnr-ice40');
  // new URL(`./${name}`, ...) (un respaldo que no se usa) hace que Vite empaquete toda la carpeta,
  // .tar incluidos. Con el nombre solo no la analiza.
  writeFileSync(bundle, out.replaceAll('new URL(`./${name}`, import.meta.url)', 'new URL(name, import.meta.url)'));
}

if (!fresh(db)) {
  // Los .tar están partidos en pedazos: juntos forman uno solo.
  const tar = Buffer.concat([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => join(gen, `nextpnr-ice40-resources.${i}.tar`)).filter(existsSync).map(f => readFileSync(f)));
  let found = false;
  for (let off = 0; off + 512 <= tar.length && !found;) {
    const name = tar.toString('latin1', off, off + 100).replace(/\0.*$/s, '');
    const size = parseInt(tar.toString('latin1', off + 124, off + 136).replace(/\0.*$/s, '').trim() || '0', 8);
    if (!name) break;
    if (name === 'ice40/chipdb-5k.bin') {
      mkdirSync(dirname(db), { recursive: true });
      writeFileSync(db, gzipSync(tar.subarray(off + 512, off + 512 + size), { level: 9 }));
      console.log(`chipdb-5k.bin: ${size} B -> ${statSync(db).size} B (gzip)`);
      found = true;
    }
    off += 512 + Math.ceil(size / 512) * 512;
  }
  if (!found) throw new Error('chipdb-5k.bin no está en los recursos de @yowasp/nextpnr-ice40');
}
