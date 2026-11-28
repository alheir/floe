// Proyecto cargado desde una carpeta: {ruta relativa: texto}. Elige qué archivos van a Yosys.
import { t } from './i18n.js';


const modulesIn = src => [...src.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '').matchAll(/^\s*module\s+(\w+)/gm)].map(m => m[1]);
// Nombres que aparecen como `tipo [#(...)] instancia [rango] (`: sobra algo (palabras clave), no falta nada.
const instantiated = src => [...src.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '')
  .matchAll(/\b(\w+)\s*(?:#|\w+\s*(?:\[[^\]]*\]\s*)?\()/g)].map(m => m[1]);
const dirOf = p => p.slice(0, p.lastIndexOf('/') + 1);
const isDesign = p => p.endsWith('.v') && !p.endsWith('_tb.v') && !/(^|\/)con_error\//.test(p);

// Normaliza a/b/../c -> a/c
function join(dir, rel) {
  const out = [];
  for (const part of (dir + rel).split('/')) {
    if (part === '..') out.pop();
    else if (part && part !== '.') out.push(part);
  }
  return out.join('/');
}

// Entre varias definiciones de un módulo: lib/ o ext/ primero, después la que comparte más
// carpetas con el top. Empate con contenido distinto -> null (ambiguo).
function closest(paths, dir, fs) {
  const shared = p => { const a = dir.split('/'), b = p.split('/'); let i = 0; while (i < a.length - 1 && a[i] === b[i]) i++; return i; };
  const score = p => shared(p) * 2 + (/(^|\/)(lib|ext)\//.test(p) ? 1 : 0);
  const best = Math.max(...paths.map(score));
  const tied = paths.filter(p => score(p) === best);
  return new Set(tied.map(p => fs[p].replace(/\r/g, ''))).size === 1 ? tied[0] : null;
}

// Candidatos a top: módulos de top_*.v primero, después el resto (sin testbenches).
export function topCandidates(fs) {
  const tops = [], rest = [];
  for (const [p, code] of Object.entries(fs)) if (isDesign(p))
    for (const m of modulesIn(code)) (/(^|\/)top_[^/]*\.v$/.test(p) ? tops : rest).push({ module: m, path: p });
  const by = (a, b) => a.path.localeCompare(b.path);
  return [...tops.sort(by), ...rest.sort(by)];
}

// Archivos para sintetizar `top` (definido en topPath):
// propios = la carpeta del top + fuentes.f; biblioteca = el resto del árbol, un archivo por módulo,
// con prioridad para carpetas lib/ y ext/, y descartando módulos definidos en más de un lugar.
export function filesFor(fs, topPath) {
  const dir = dirOf(topPath);
  const own = Object.keys(fs).filter(p => dirOf(p) === dir && isDesign(p));
  const f = fs[`${dir}fuentes.f`];
  if (f) for (const l of f.split(/\r?\n/).map(s => s.trim()).filter(Boolean)) {
    const p = join(dir, l);
    if (!(p in fs)) throw new Error(t('fuentes.f names {0}, which is not in the loaded folder', l));
    own.push(p);
  }
  const defined = new Set(own.flatMap(p => modulesIn(fs[p])));
  const where = new Map();                       // módulo -> [rutas]
  for (const p of Object.keys(fs)) if (isDesign(p) && !own.includes(p))
    for (const m of modulesIn(fs[p])) where.set(m, [...(where.get(m) ?? []), p]);
  // Sólo lo que se instancia, transitivamente (archivos ajenos pueden no compilar solos).
  const lib = {};
  const pending = own.flatMap(p => instantiated(fs[p]));
  while (pending.length) {
    const m = pending.pop();
    if (defined.has(m) || !where.has(m)) continue;     // propio, primitiva SB_* o palabra que no es módulo
    defined.add(m);
    const pick = closest(where.get(m), dir, fs);
    if (!pick) throw new Error(t('module {0} is defined in several places with different content: {1}. List the right one in fuentes.f', m, where.get(m).join(', ')));
    if (pick in lib) continue;
    lib[pick] = fs[pick];
    modulesIn(fs[pick]).forEach(x => defined.add(x));
    pending.push(...instantiated(fs[pick]));
  }
  const data = Object.fromEntries(Object.keys(fs).filter(p => dirOf(p) === dir && /\.(hex|mem)$/.test(p)).map(p => [p.slice(dir.length), fs[p]]));
  const base = topPath.slice(dir.length, -2);
  const pcfPath = Object.keys(fs).find(p => p === `${dir}${base}.pcf`) ?? Object.keys(fs).find(p => dirOf(p) === dir && p.endsWith('.pcf'));
  return {
    files: Object.fromEntries(own.map(p => [p.replaceAll('/', '__'), fs[p]])),
    lib: Object.fromEntries(Object.entries(lib).map(([p, c]) => [p.replaceAll('/', '__'), c])),
    data, pcf: pcfPath ? fs[pcfPath] : null, pcfPath,
  };
}
