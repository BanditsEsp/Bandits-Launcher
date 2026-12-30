// Pruebas de la tableta del F-16 (Electronic Flight Bag): el zip de su autor, con lo de Saved Games en una carpeta
// suya, y los piernógrafos de la Multimission dentro de la tableta (core/hojas-tableta.js). Todo en carpetas temporales.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const archiver = require('archiver');
const { carpetaDeSavedGames } = require('../src/core/estructura-mod');
const { GestorMods } = require('../src/core/gestor-mods');
const { HojasTableta, leerIndice, repartir } = require('../src/core/hojas-tableta');
const { planificar, versionDeRelease } = require('../tools/generar-manifest');

const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'prueba-tableta-'));
let ok = 0;
const paso = (t) => { ok++; console.log(`  ✔ ${t}`); };
const existe = (...p) => fs.existsSync(path.join(...p));
const leer = (...p) => fs.readFileSync(path.join(...p), 'utf8');

function escribir(dir, archivos) {
  for (const [rel, texto] of Object.entries(archivos)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), texto);
  }
  return dir;
}

const TABLETA = 'Mods/tech/A F-16C Electronic Flight Bag';
const DEL_AUTOR = {
  'README.txt': 'léeme',
  [`1 - Saved Games DCS/${TABLETA}/entry.lua`]: 'declare_plugin("EFB")',
  [`1 - Saved Games DCS/${TABLETA}/Cockpit/Scripts/efb.lua`]: 'tableta',
  '1 - Saved Games DCS/Scripts/Hooks/EFB.lua': 'gancho',
  '2 - OvGME/Electronic Flight Bag/CoreMods/aircraft/F-16C/Shapes/f16.edm': 'cambia un archivo de ED',
};

// El MOD BANDITS con dos temas y una base, como el índice que escribe tools/hojas de la misión.
const indice = (temas) => `return {\n${temas.map(([clave, nombre, corto, hojas]) => `  { clave = "${clave}", nombre = "${nombre}", corto = "${corto}", hojas = {\n${
  hojas.map(([archivo, titulo]) => `    { archivo = "${archivo}", titulo = "${titulo}" },`).join('\n')}\n  } },`).join('\n')}\n}\n`;
const conMod = (dir, version, temas) => escribir(path.join(dir, 'Mods', 'tech', 'Bandits'), {
  'version.json': `\uFEFF{"version": "${version}"}`,
  'Panel/hojas/indice.lua': indice(temas),
  ...Object.fromEntries(temas.flatMap(([, , , hojas]) => hojas.map(([a]) => [`Panel/hojas/${a}`, `${a} de la ${version}`]))),
});
const TEMAS = [
  ['radios', 'Radios y comunicaciones', 'Radios', [['radios.png', 'Radios: Incirlik'], ['tacan.png', 'TACAN / ILS/DME']]],
  ['ltag', 'Cartas de Incirlik', 'LTAG', [['ltag_1.png', 'LTAG. Aeródromo']]],
];

(async () => {
  console.log('El zip del autor');
  assert.strictEqual(carpetaDeSavedGames(Object.keys(DEL_AUTOR)), '1 - Saved Games DCS');
  assert.strictEqual(carpetaDeSavedGames(['Mods/tech/X/entry.lua', 'Saved Games/Mods/a.lua']), null, 'con las de DCS arriba, no se busca más');
  assert.strictEqual(carpetaDeSavedGames(['Saved Games/Config/options.lua']), null, 'no lleva carpetas de un mod');
  assert.strictEqual(carpetaDeSavedGames(['Saved Games A/Mods/a/x.lua', 'Saved Games B/Mods/b/x.lua']), null, 'dos: no se sabe cuál');
  const plan = planificar(escribir(path.join(raiz, 'autor'), DEL_AUTOR), 'EFB.zip', {});
  assert.deepStrictEqual([plan.tipo, plan.dentro, plan.copias], ['mod', '1 - Saved Games DCS', [{ origen: '', destino: '' }]]);
  paso('el catálogo sabe en qué carpeta viene lo de Saved Games');

  const asset = { name: 'EFB.zip', updated_at: '2026-12-29T10:00:00Z' };
  assert.strictEqual(versionDeRelease({ tag_name: 'v1.2' }, asset), 'v1.2');
  const [a, b] = [asset, { ...asset, updated_at: '2027-01-15T10:00:00Z' }].map((x) => versionDeRelease({ tag_name: 'release' }, x));
  assert.ok(/\d/.test(a) && a !== b, `${a} y ${b}`);
  paso('si el autor usa siempre la misma etiqueta, la versión es la fecha del archivo');

  {
    const zip = path.join(raiz, 'EFB.zip');
    await new Promise((bien, mal) => {
      const z = archiver('zip');
      z.on('error', mal);
      z.pipe(fs.createWriteStream(zip).on('close', bien));
      for (const [rel, texto] of Object.entries(DEL_AUTOR)) z.append(texto, { name: rel });
      z.finalize();
    });
    const servidor = http.createServer((_q, res) => { res.writeHead(200, { 'content-length': fs.statSync(zip).size }); fs.createReadStream(zip).pipe(res); });
    await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
    const sg = escribir(path.join(raiz, 'instalar'), { 'Config/options.lua': 'x' });
    const g = new GestorMods({ dirDatos: path.join(raiz, 'datos') });
    const mod = { id: 'tableta', nombre: 'Tableta', tipo: 'mod', categoria: 'mod', aviones: [], destino: '.', version: '29-12-2026', url: `http://127.0.0.1:${servidor.address().port}/EFB.zip` };
    await g.cargar();
    await g.seleccionar('tableta', true);
    const r = await g.sincronizar([mod], { savedGames: sg });
    assert.deepStrictEqual(r.errores, []);
    await g.aplicarSeleccion(sg);
    assert.strictEqual(leer(sg, TABLETA, 'entry.lua'), 'declare_plugin("EFB")');
    assert.strictEqual(leer(sg, 'Scripts/Hooks/EFB.lua'), 'gancho');
    assert.ok(!existe(sg, '1 - Saved Games DCS') && !existe(sg, '2 - OvGME') && !existe(sg, 'README.txt'));
    await g.borrarDelPc('tableta', sg);
    assert.ok(!existe(sg, TABLETA) && !existe(sg, 'Scripts/Hooks/EFB.lua') && existe(sg, 'Config/options.lua'));
    servidor.close();
    paso('se instala solo lo de Saved Games, y se borra entero');
  }

  console.log('Los piernógrafos');
  assert.deepStrictEqual(repartir(leerIndice(indice(TEMAS))), [
    { de: 'radios.png', a: '1 Radios y comunicaciones/1 Radios, Incirlik.png' },
    { de: 'tacan.png', a: '1 Radios y comunicaciones/2 TACAN - ILS-DME.png' },
    { de: 'ltag_1.png', a: 'Charts/LTAG Incirlik/1 Aerodromo.png' },
  ]);
  paso('una carpeta por tema, y las cartas con su aeropuerto');

  const sg = path.join(raiz, 'sg');
  const almacen = path.join(raiz, 'almacen-mod');
  const efb = path.join(sg, 'Kneeboard', 'EFB');
  const hojas = new HojasTableta({ savedGames: () => sg, origenes: () => [sg, almacen] });
  assert.deepStrictEqual(await hojas.estado(), { puestas: false, sePuede: false });
  await assert.rejects(hojas.poner(), /MOD BANDITS/);
  assert.deepStrictEqual(await new HojasTableta({ savedGames: () => null, origenes: () => [null] }).estado(), { puestas: false, sePuede: false });
  paso('sin el MOD BANDITS no hay hojas que poner, y se dice');

  conMod(almacen, '1.8.0', TEMAS); // descargado, pero sin poner en DCS: también vale
  escribir(efb, { 'Mias/lista.png': 'del piloto', 'Charts/LTAG Incirlik/mi carta.png': 'del piloto', '1 Radios y comunicaciones/apuntes.png': 'del piloto' });
  assert.strictEqual(await hojas.poner(), 3);
  assert.strictEqual(leer(efb, '1 Radios y comunicaciones/1 Radios, Incirlik.png'), 'radios.png de la 1.8.0');
  assert.strictEqual(leer(efb, 'Charts/LTAG Incirlik/1 Aerodromo.png'), 'ltag_1.png de la 1.8.0');
  assert.deepStrictEqual(await hojas.estado(), { puestas: true, sePuede: true });
  paso('se ponen en la carpeta de la tableta');

  conMod(sg, '1.9.0', [['radios', 'Radios', 'Radios', [['radios.png', 'Radios']]]]);
  await hojas.alDia();
  assert.strictEqual(leer(efb, '1 Radios/1 Radios.png'), 'radios.png de la 1.9.0');
  assert.ok(!existe(efb, '1 Radios y comunicaciones/1 Radios, Incirlik.png') && !existe(efb, 'Charts/LTAG Incirlik/1 Aerodromo.png'));
  fs.writeFileSync(path.join(efb, '1 Radios/1 Radios.png'), 'marca');
  await hojas.alDia();
  assert.strictEqual(leer(efb, '1 Radios/1 Radios.png'), 'marca', 'con la misma versión no se vuelven a copiar');
  paso('con otra versión del mod, se cambian por las nuevas');

  await hojas.quitar();
  await hojas.quitar();
  await hojas.alDia();
  assert.ok(!existe(efb, 'bandits.json') && !existe(efb, '1 Radios'));
  assert.deepStrictEqual(['Mias/lista.png', 'Charts/LTAG Incirlik/mi carta.png', '1 Radios y comunicaciones/apuntes.png'].map((x) => leer(efb, x)), Array(3).fill('del piloto'));
  paso('al quitarlas, lo que puso el piloto se queda');

  escribir(sg, { 'fuera.png': 'no se toca' });
  for (const archivos of [['../../fuera.png'], ['Charts/../../../fuera.png'], ['C:/Windows/x.png'], 'x', null]) {
    escribir(efb, { 'bandits.json': JSON.stringify({ version: '1', archivos }) });
    assert.strictEqual(await hojas.apunte(), null);
    await hojas.quitar();
  }
  assert.ok(existe(sg, 'fuera.png'));
  paso('un apunte con rutas de fuera no borra nada');

  fs.rmSync(raiz, { recursive: true, force: true });
  console.log(`\n${ok} comprobaciones de la tableta OK`);
})().catch((e) => { console.error(e); process.exit(1); });
