const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');
const { createHash } = require('crypto');
// La huella de cada archivo en las listas del catálogo: los 20 primeros caracteres de su sha256.
const huella = (contenido) => createHash('sha256').update(contenido).digest('hex').slice(0, 20);
const archiver = require('archiver');
const { GestorMods, hashArchivo } = require('../src/core/gestor-mods');
const { obtenerManifest, obtenerNoticias, validarManifest, convertirIssues } = require('../src/core/repositorio');
const { separarArgumentos } = require('../src/core/lanzador');
const { planificar, pedirConReintentos, versionPropia, sigueIgual, estaAprobado, enEspera, cambiosDeCodigo, hayNueva, desdeExterno } = require('../tools/generar-manifest');
const opcionesDcs = require('../src/core/opciones-dcs');
const { GANCHO, ajustarPermiso } = require('../src/core/permiso-panel');

const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'prueba-launcher-'));
const repo = path.join(raiz, 'repo-skins');
const saved = path.join(raiz, 'Saved Games', 'DCS');
const datos = path.join(raiz, 'datos-launcher');
const skin = path.join(raiz, 'trabajo', 'Escuadron 2026');
fs.mkdirSync(repo, { recursive: true });
fs.mkdirSync(skin, { recursive: true });
fs.mkdirSync(path.join(saved, 'Liveries'), { recursive: true });
fs.writeFileSync(path.join(skin, 'description.lua'), 'name = "Escuadron 2026"\n');
fs.writeFileSync(path.join(skin, 'f16_fuselage.dds'), Buffer.alloc(300000, 7));

let ok = 0;
const paso = (t) => { ok++; console.log(`  ✔ ${t}`); };
const existe = (p) => fs.existsSync(p);

// Zip de un solo archivo sin comprimir, con el nombre tal cual (para probar rutas maliciosas sin Python).
function zipMinimo(ruta, nombre, contenido) {
  const n = Buffer.from(nombre);
  const datos = Buffer.from(contenido);
  const crc = require('zlib').crc32(datos);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4);
  local.writeUInt32LE(crc, 14); local.writeUInt32LE(datos.length, 18); local.writeUInt32LE(datos.length, 22); local.writeUInt16LE(n.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
  central.writeUInt32LE(crc, 16); central.writeUInt32LE(datos.length, 20); central.writeUInt32LE(datos.length, 24); central.writeUInt16LE(n.length, 28);
  const fin = Buffer.alloc(22);
  const inicioCentral = local.length + n.length + datos.length;
  fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(1, 8); fin.writeUInt16LE(1, 10);
  fin.writeUInt32LE(central.length + n.length, 12); fin.writeUInt32LE(inicioCentral, 16);
  fs.writeFileSync(ruta, Buffer.concat([local, n, datos, central, n, fin]));
}

function publicar(version, extra = []) {
  execFileSync('node', [path.join(__dirname, '..', 'tools', 'publicar.js'),
    '--repo-local', repo, '--carpeta', skin, '--destino', 'Liveries/F-16C_50',
    '--nombre', 'F-16C Escuadrón 2026', '--avion', 'F-16C', '--version', version, ...extra], { stdio: 'pipe' });
}

(async () => {
  const servidor = http.createServer((req, res) => {
    const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (u === '/lento') { res.writeHead(200, { 'content-length': 10000000 }); return res.write(Buffer.alloc(100000)); }
    let archivo = path.join(repo, u);
    if (u.startsWith('/releases/')) archivo = path.join(repo, '_zips', path.basename(u));
    if (!archivo.startsWith(repo) || !existe(archivo)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-length': fs.statSync(archivo).size });
    fs.createReadStream(archivo).pipe(res);
  });
  await new Promise((r) => servidor.listen(0, r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const config = { urlBase: base };
  const apuntarALocal = () => {
    const f = path.join(repo, 'manifest.json');
    const m = JSON.parse(fs.readFileSync(f, 'utf8'));
    for (const mod of m.mods) mod.url = `${base}/releases/${path.basename(mod.url)}`;
    fs.writeFileSync(f, JSON.stringify(m));
  };

  console.log('Publicar');
  publicar('1.0.0');
  apuntarALocal();
  fs.writeFileSync(path.join(repo, 'news.json'), JSON.stringify({ noticias: [{ titulo: 'Misión del viernes', fecha: '2026-12-18', texto: 'Briefing 20:00' }] }));
  let manifest = await obtenerManifest(config);
  assert.strictEqual(manifest.mods.length, 1);
  assert.strictEqual(manifest.mods[0].id, 'f-16c-escuadron-2026');
  assert.ok(/^[0-9a-f]{64}$/.test(manifest.mods[0].sha256));
  paso('publicar.js crea zip, sha256 y entrada en manifest');
  assert.strictEqual((await obtenerNoticias(config)).escuadron[0].titulo, 'Misión del viernes');
  paso('noticias leídas');
  {
    // Cada versión publica su novedad: si package.json sube de versión sin escribirla en
    // news.json, este test falla y la Action «Compilar launcher» no publica.
    const { version } = require('../package.json');
    const { launcher } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'news.json'), 'utf8'));
    assert.strictEqual(launcher.length, 3, 'news.json lleva exactamente 3 novedades del launcher (borra la más vieja)');
    assert.strictEqual(launcher[0].version, version, `falta la novedad de la ${version} arriba del todo en news.json`);
    for (const n of launcher) assert.ok(n.titulo && n.fecha && n.texto, 'cada novedad lleva título, fecha y texto');
    fs.writeFileSync(path.join(repo, 'news.json'), JSON.stringify({ launcher: [1, 2, 3, 4, 5].map((i) => ({ titulo: `N${i}`, fecha: 'x', texto: 'y' })) }));
    assert.deepStrictEqual((await obtenerNoticias(config)).launcher.map((n) => n.titulo), ['N1', 'N2', 'N3'], 'el launcher enseña solo 3');
  }
  paso('novedades del launcher: la de esta versión, y solo 3');
  const issues = convertirIssues([
    { title: 'Operación viernes', body: '## Briefing\r\nA las **20:00** en [Discord](https://x)', created_at: '2026-12-14T10:00:00Z', author_association: 'OWNER' },
    { title: 'Spam', body: 'compra ya', created_at: '2026-12-14T10:00:00Z', author_association: 'NONE' },
    { title: 'PR', pull_request: {}, created_at: '2026-12-14T10:00:00Z', author_association: 'OWNER' },
  ]);
  assert.strictEqual(issues.length, 1);
  assert.strictEqual(issues[0].texto, 'Briefing\nA las 20:00 en Discord');
  assert.ok(/14 dic/.test(issues[0].fecha));
  paso('noticias desde Issues: solo administradores, texto limpio');

  console.log('Descargar y activar');
  const dirSkinDcs = path.join(saved, 'Liveries', 'F-16C_50', 'Escuadron 2026');
  fs.mkdirSync(dirSkinDcs, { recursive: true });
  fs.writeFileSync(path.join(dirSkinDcs, 'description.lua'), 'VIEJA');

  const g = new GestorMods({ dirDatos: datos });
  await g.cargar();
  await g.sincronizar(manifest.mods, { savedGames: saved });
  assert.ok(!g.decidido('f-16c-escuadron-2026'));
  assert.ok(!existe(path.join(datos, 'almacen', 'f-16c-escuadron-2026')), 'no descarga sin aceptar');
  paso('skin nueva: queda pendiente y no se descarga sola');
  await g.seleccionar('f-16c-escuadron-2026', true);
  const progresos = [];
  const r1 = await g.sincronizar(manifest.mods, { savedGames: saved, onProgreso: (p) => progresos.push(p) });
  assert.deepStrictEqual(r1.errores, []);
  assert.ok(progresos.some((p) => p.recibido > 0));
  assert.ok(!existe(path.join(dirSkinDcs, 'f16_fuselage.dds')), 'sincronizar no debe tocar Saved Games');
  paso('descarga verificada, sin tocar DCS todavía');

  await g.aplicarSeleccion(saved);
  assert.strictEqual(fs.readFileSync(path.join(dirSkinDcs, 'description.lua'), 'utf8'), 'name = "Escuadron 2026"\n');
  assert.ok(existe(path.join(dirSkinDcs, 'f16_fuselage.dds')));
  assert.ok(existe(path.join(dirSkinDcs, 'description.lua.respaldo-launcher')));
  paso('activada en Saved Games (y el archivo previo respaldado)');

  await g.desactivarTodos();
  assert.strictEqual(fs.readFileSync(path.join(dirSkinDcs, 'description.lua'), 'utf8'), 'VIEJA');
  assert.ok(!existe(path.join(dirSkinDcs, 'f16_fuselage.dds')));
  assert.ok(!existe(path.join(dirSkinDcs, 'description.lua.respaldo-launcher')));
  paso('desactivada: DCS queda exactamente como estaba');

  fs.rmSync(path.join(saved, 'Liveries', 'F-16C_50'), { recursive: true });
  await g.aplicarSeleccion(saved);
  assert.ok(existe(path.join(dirSkinDcs, 'f16_fuselage.dds')));
  await g.desactivarTodos();
  assert.ok(!existe(path.join(saved, 'Liveries', 'F-16C_50')));
  assert.ok(existe(path.join(saved, 'Liveries')), 'no borra carpetas que ya existían');
  paso('limpia las carpetas que creó y respeta las existentes');

  {
    // El panel del MOD BANDITS necesita un permiso de DCS en Config\autoexec.cfg: está solo mientras el mod está puesto.
    const sg = path.join(raiz, 'permiso', 'DCS');
    const cfg = path.join(sg, 'Config', 'autoexec.cfg');
    const leer = () => fs.readFileSync(cfg, 'latin1');
    const gp = new GestorMods({ dirDatos: path.join(raiz, 'permiso', 'datos') });
    await gp.cargar();
    const almacen = gp.carpetaAlmacen('mod-bandits', '1');
    fs.mkdirSync(path.join(almacen, path.dirname(GANCHO)), { recursive: true });
    fs.writeFileSync(path.join(almacen, GANCHO), '-- panel');
    gp.estado.mods['mod-bandits'] = { seleccionado: true, version: '1', destino: '.', tipo: 'mod', activo: false };

    await gp.aplicarSeleccion(sg);
    const bloque = leer();
    assert.match(bloque, /table\.insert\(net\.allow_unsafe_api, "userhooks"\)/);
    assert.match(bloque, /table\.insert\(net\.allow_dostring_in, "gui"\)/);
    await gp.aplicarSeleccion(sg);
    assert.strictEqual(leer(), bloque, 'no se repite');
    // Quien tiene el permiso de antes de la 2.5.3 recibe el nuevo al abrir el launcher
    fs.writeFileSync(cfg, bloque.replace('"gui"', '"server"'), 'latin1');
    await gp.aplicarSeleccion(sg);
    assert.strictEqual(leer(), bloque, 'el permiso viejo se cambia por el nuevo');
    gp.estado.mods['mod-bandits'].seleccionado = false;
    await gp.aplicarSeleccion(sg);
    assert.ok(!existe(cfg), 'si el archivo era solo nuestro, no queda');

    // Un autoexec.cfg del piloto: se respeta byte a byte, tenga el salto de línea final o no
    for (const suyo of ['options.graphics.maxfps = 90 -- mío: ñ\r\n', 'log.set_output("x")\nnet.allow_unsafe_api = { "gui" }\n', 'a = 1']) {
      fs.mkdirSync(path.dirname(cfg), { recursive: true });
      fs.writeFileSync(cfg, suyo, 'latin1');
      gp.estado.mods['mod-bandits'].seleccionado = true;
      await gp.aplicarSeleccion(sg);
      assert.ok(leer().startsWith(suyo) && leer().includes('allow_dostring_in'), 'lo nuestro va detrás de lo suyo');
      if (suyo.includes('\n')) assert.strictEqual(/[^\r]\n/.test(leer()), !suyo.includes('\r\n'), 'con sus mismos saltos de línea');
      // lo que escriba después también se conserva
      fs.appendFileSync(cfg, 'b = 2');
      await gp.desactivarTodos();
      assert.strictEqual(leer().replace(/\r?\n/g, ''), `${suyo}b = 2`.replace(/\r?\n/g, ''));
      fs.writeFileSync(cfg, suyo, 'latin1');
      await gp.aplicarSeleccion(sg);
      await gp.desactivarTodos();
      if (suyo.endsWith('\n')) assert.strictEqual(leer(), suyo);
      fs.rmSync(cfg);
    }

    // Sin el panel no se crea nada, y si no se puede escribir el mod se instala igual
    await ajustarPermiso(path.join(raiz, 'permiso', 'otra'));
    assert.ok(!existe(path.join(raiz, 'permiso', 'otra')));
    fs.mkdirSync(cfg);
    await gp.aplicarSeleccion(sg);
    assert.ok(existe(path.join(sg, GANCHO)), 'el mod queda puesto aunque falle el permiso');
    await gp.desactivarTodos();
    paso('permiso del panel del MOD BANDITS: se pone con el mod, se quita con él y respeta el autoexec.cfg del piloto');
  }

  console.log('Actualizar');
  await g.aplicarSeleccion(saved);
  fs.writeFileSync(path.join(skin, 'f16_fuselage.dds'), Buffer.alloc(300000, 9));
  publicar('1.1.0');
  apuntarALocal();
  manifest = await obtenerManifest(config);
  const r2 = await g.sincronizar(manifest.mods, { savedGames: saved });
  assert.deepStrictEqual(r2.errores, []);
  assert.strictEqual(fs.readFileSync(path.join(dirSkinDcs, 'f16_fuselage.dds'))[0], 9);
  assert.deepStrictEqual(fs.readdirSync(path.join(datos, 'almacen', 'f-16c-escuadron-2026')), ['1.1.0']);
  paso('nueva versión descargada, reactivada y la vieja borrada');

  const g2 = new GestorMods({ dirDatos: datos });
  await g2.cargar();
  assert.strictEqual(g2.entrada('f-16c-escuadron-2026').activo, true);
  paso('el estado sobrevive a reiniciar el launcher');

  console.log('Seguridad');
  const malo = { ...manifest.mods[0], id: 'dañado', version: '9', sha256: 'a'.repeat(64) };
  malo.id = 'danado';
  await g.seleccionar('danado', true);
  const r3 = await g.sincronizar([...manifest.mods, malo], { savedGames: saved });
  assert.ok(r3.errores[0].includes('dañada'));
  paso('rechaza descargas con sha256 incorrecto');

  const v = validarManifest({ mods: [
    { id: 'a', destino: '../../Windows', url: 'https://x/a.zip', version: '1' },
    { id: 'b', destino: 'C:/DCS World/Mods', url: 'https://x/b.zip', version: '1' },
    { id: 'c', destino: 'Liveries/A-10C', url: 'https://x/c.zip', version: '1' },
  ] });
  assert.deepStrictEqual(v.mods.map((m) => m.id), ['c']);
  paso('destinos fuera de Saved Games\\DCS rechazados');

  const zipMalo = path.join(repo, '_zips', 'malo.zip');
  zipMinimo(zipMalo, '../../fuera.txt', 'x');
  await g.seleccionar('zipslip', true);
  const r4 = await g.sincronizar([...manifest.mods, { ...manifest.mods[0], id: 'zipslip', url: `${base}/releases/malo.zip`, sha256: null }], { savedGames: saved });
  assert.strictEqual(r4.errores.length, 1);
  assert.ok(!existe(path.join(datos, 'fuera.txt')) && !existe(path.join(datos, 'almacen', 'fuera.txt')));
  paso('zip con rutas maliciosas bloqueado');

  console.log('Retirar');
  await g.sincronizar([], { savedGames: saved });
  assert.ok(!existe(dirSkinDcs));
  assert.ok(!existe(path.join(datos, 'almacen', 'f-16c-escuadron-2026')));
  paso('skin retirada del repo → quitada de DCS y del disco');

  const caso = (nombre, archivos) => {
    const d = fs.mkdtempSync(path.join(raiz, 'caso-'));
    for (const [rel, txt] of Object.entries(archivos)) { fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); fs.writeFileSync(path.join(d, rel), txt); }
    return planificar(d, nombre, {});
  };
  const hornet = '{"f18c1", DIFFUSE, "x", false};';
  assert.deepStrictEqual(caso('VFA-88.Angry.Badgers.CAG.zip', { 'description.lua': hornet, 'a.dds': 'x' }).copias, [{ origen: '', destino: 'Liveries/FA-18C_hornet/VFA-88 Angry Badgers CAG' }]);
  assert.deepStrictEqual(caso('x.rar', { 'Iron Titans/description.lua': '{"C-130J_ext_01", DIFFUSE, "a", false};' }).copias, [{ origen: 'Iron Titans', destino: 'Liveries/C-130J-30/Iron Titans' }]);
  assert.strictEqual(caso('y.zip', { 'F-16C_50/Bandits/description.lua': 'livery = {}' }).copias[0].destino, 'Liveries/F-16C_50/Bandits');
  assert.strictEqual(caso('m.zip', { 'Mods/aircraft/Algo/entry.lua': 'x', 'Kneeboard/F-16C_50/1.png': 'x' }).tipo, 'mod');
  assert.throws(() => caso('c.zip', { 'Config/options.lua': 'x' }), /Config/);
  const rango = caso('476RangeTargets.zip', { 'entry.lua': 'declare_plugin("x", { shortName = \'476 vFG - Range Targets\', })', 'Shapes/a.edm': 'x' });
  assert.deepStrictEqual(rango.copias, [{ origen: '', destino: 'Mods/tech/476 vFG - Range Targets' }]);
  assert.strictEqual(rango.tipo, 'mod');
  assert.strictEqual(caso('m.zip', { 'MiAvion/entry.lua': 'make_flyable("x")' }).copias[0].destino, 'Mods/aircraft/MiAvion');
  assert.strictEqual(caso('a.zip', { 'description.lua': '{"AH-64D_bottom_1", 0, "x", false};' }).copias[0].destino, 'Liveries/AH-64D_BLK_II/a');
  assert.strictEqual(caso('BHELMA.X.290.zip', { 'description.lua': '{"uh1_main", 0, "x", false};' }).copias[0].destino, 'Liveries/UH-1H/BHELMA X 290');
  assert.strictEqual(caso('b.zip', { 'description.lua': '{"ch-47f_tex01", 0, "x", false};' }).copias[0].destino, 'Liveries/CH-47F/b');
  // En la Action (Linux) importan las mayúsculas: hay skins con «Description.lua».
  assert.strictEqual(caso('BHELTRA.VII.453.zip', { 'Description.lua': '{"uh1_main", 0, "x", false};' }).copias[0].destino, 'Liveries/UH-1H/BHELTRA VII 453');
  assert.strictEqual(caso('c.zip', { 'Halcon/DESCRIPTION.LUA': '{"uh1_main", 0, "x", false};' }).copias[0].destino, 'Liveries/UH-1H/Halcon');
  assert.throws(() => caso('s.zip', { 'Bandits/description.lua': 'livery = {}' }), /no se reconoce el avión/);
  // El F-14B y el F-14B(U) llevan las mismas texturas; DCS busca sus skins en carpetas distintas.
  const tomcat = '{"HB_F14_EXT_01", 0, "HB_F14_EXT_01", false};';
  for (const [nombre, carpeta] of [['VF-182.F-14B.zip', 'F-14B/VF-182 F-14B'], ['VF-182.F-14B.U.zip', 'F-14BU/VF-182 F-14B U'],
    ['VF-182.CAG.F-14B.U.zip', 'F-14BU/VF-182 CAG F-14B U'], ['F-14B(U) Cobras.zip', 'F-14BU/F-14B(U) Cobras'], ['f14bu_x.zip', 'F-14BU/f14bu x'],
    ['F-14B.USS.Nimitz.zip', 'F-14B/F-14B USS Nimitz']]) {
    assert.strictEqual(caso(nombre, { 'description.lua': tomcat }).copias[0].destino, `Liveries/${carpeta}`);
  }
  paso('GitHub deduce el avión y ordena skins sueltas, carpetas y mods (y rechaza Config/)');

  {
    const version = (texto) => {
      const d = fs.mkdtempSync(path.join(raiz, 'version-'));
      fs.mkdirSync(path.join(d, 'Mods', 'tech', 'Bandits'), { recursive: true });
      if (texto !== null) fs.writeFileSync(path.join(d, 'Mods', 'tech', 'Bandits', 'version.json'), texto);
      return versionPropia(d);
    };
    assert.strictEqual(version('{"version": "1.2.1"}'), '1.2.1');
    assert.strictEqual(version('\uFEFF{"version": "1.3"}'), '1.3');
    for (const mala of [null, '{', '{}', '{"version": "nueva"}', '{"version": "../1"}']) assert.strictEqual(version(mala), null, String(mala));
    paso('el mod que lleva su version.json sale con su número, no con la fecha');

    const url = 'https://github.com/autor/mod/releases/download/v1/mod.zip';
    const build = { url, sha256: 'a'.repeat(64) };
    assert.ok(sigueIgual(build, { browser_download_url: url, digest: `sha256:${'a'.repeat(64)}` }));
    assert.ok(!sigueIgual(build, { browser_download_url: url, digest: `sha256:${'b'.repeat(64)}` }), 'el autor lo ha vuelto a subir');
    assert.ok(sigueIgual(build, { browser_download_url: url, digest: null }), 'sin huella no se puede saber');
    assert.ok(sigueIgual({ url: 'https://nuestra/copia.zip', sha256: 'c'.repeat(64) }, { browser_download_url: url, digest: `sha256:${'b'.repeat(64)}` }), 'se reparte nuestra copia');
    paso('si el autor cambia el archivo sin cambiar la versión, el catálogo se entera');
  }

  {
    // Los mods de GitHub y Drive no se publican hasta que alguien aprueba la huella de su archivo.
    const [h1, h2] = ['a'.repeat(64), 'b'.repeat(64)];
    assert.ok(estaAprobado({ pobit: h1 }, 'pobit', h1));
    for (const mal of [{}, { pobit: h2 }, { otro: h1 }, { pobit: true }, { pobit: 'v3.5.5' }, { pobit: '' }]) assert.ok(!estaAprobado(mal, 'pobit', h1), JSON.stringify(mal));
    assert.ok(!estaAprobado({}, 'pobit', undefined));

    const espera = { pobit: { version: 'v2', origen: 'a/b/x.zip', sha256: h1 } };
    const mirado = { version: 'v2', origen: 'a/b/x.zip', digest: `sha256:${h1}` };
    assert.ok(enEspera(espera, {}, 'pobit', mirado));
    assert.ok(!enEspera(espera, {}, 'pobit', { ...mirado, version: 'v3' }), 'otra versión: hay que mirarla');
    assert.ok(!enEspera(espera, {}, 'pobit', { ...mirado, digest: `sha256:${h2}` }), 'mismo número, otro archivo: hay que mirarla');
    assert.ok(!enEspera(espera, {}, 'pobit', { ...mirado, origen: 'otro/repo/x.zip', digest: null }), 'viene de otro sitio: hay que mirarla');
    assert.ok(!enEspera(espera, { pobit: h1 }, 'pobit', mirado), 'ya aprobada');

    assert.deepStrictEqual(cambiosDeCodigo(
      [['Mods/igual.lua', 1, 'a'], ['Mods/cambia.dll', 1, 'b'], ['docs/ejemplo.txt', 1, 'c'], ['Mods/fuera.lua', 1, 'd'], ['Mods/sigue.txt', 1, 'e'], ['Mods/foto.dds', 1, 'f']],
      [['mods/IGUAL.lua', 1, 'a'], ['Mods/cambia.dll', 1, 'b2'], ['Scripts/Hooks/inicio.lua', 1, 'c'], ['Mods/NUEVO.EXE', 1, 'x'], ['Mods/sigue.txt', 1, 'e'], ['Mods/copia.lua', 1, 'e'], ['Mods/foto.dds', 1, 'f2']],
    ), { nuevos: ['Mods/NUEVO.EXE', 'Mods/copia.lua'], cambiados: ['Mods/cambia.dll'], movidos: ['docs/ejemplo.txt → Scripts/Hooks/inicio.lua'], borrados: ['Mods/fuera.lua'] });

    // De los que se reparte nuestra copia, el cambio se ve con la huella del archivo del que salió.
    const copia = { url: 'https://github.com/escuadron/copia.zip', sha256: h1 };
    const delAutor = (h) => ({ browser_download_url: 'https://github.com/autor/x.exe', digest: `sha256:${h}` });
    assert.ok(sigueIgual(copia, delAutor(h2), { publicado: h1, origen: h2 }));
    assert.ok(!sigueIgual(copia, delAutor('c'.repeat(64)), { publicado: h1, origen: h2 }), 'mismo número, otro archivo');

    const exe = Buffer.from('instalador nuevo');
    const huellaExe = require('crypto').createHash('sha256').update(exe).digest('hex');
    const url = 'https://github.com/autor/mod/releases/download/v2/mod.exe';
    const fetchReal = global.fetch;
    let descargas = 0;
    global.fetch = async (u) => {
      if (String(u).endsWith('/releases/latest')) return new Response(JSON.stringify({ tag_name: 'v2', assets: [{ name: 'mod.exe', size: exe.length, digest: `sha256:${huellaExe}`, browser_download_url: url }] }));
      if (u === url) { descargas++; return new Response(exe); }
      throw new Error(`petición inesperada: ${u}`);
    };
    try {
      const publicada = { version: 'v1', sha256: h1, tipo: 'instalador', ejecutable: 'mod.exe', url: 'https://github.com/autor/mod/releases/download/v1/mod.exe' };
      const it = { id: 'mod-de-prueba', nombre: 'Mod', origen: 'github', github: 'autor/mod', instalador: true, ejecutable: 'mod.exe', build: publicada };
      const pendientes = {};
      const aprobacion = { aprobados: {}, pendientes, origenes: {} };
      const pasada = (previo) => desdeExterno(it, { assets: [] }, previo, aprobacion);
      assert.strictEqual(await hayNueva(it, aprobacion), true);
      assert.deepStrictEqual(await pasada(publicada), { build: publicada, ultima: 'v2' }, 'sigue la que ya estaba');
      assert.strictEqual(pendientes['mod-de-prueba'].sha256, huellaExe);
      assert.deepStrictEqual(pendientes['mod-de-prueba'].archivos.nuevos, ['mod.exe']);
      assert.strictEqual(pendientes['mod-de-prueba'].enlace, url);
      await pasada(publicada);
      assert.strictEqual(descargas, 1, 'la que espera no se descarga en cada pasada');
      assert.strictEqual(await hayNueva(it, aprobacion), false, 'ni hace trabajar a la Action cada 10 minutos');
      assert.strictEqual(await hayNueva(it, { ...aprobacion, aprobados: { 'mod-de-prueba': huellaExe } }), true, 'al aprobarla, sí');
      await assert.rejects(pasada(null), /espera aprobación/, 'un mod nuevo no sale sin aprobar');
    } finally {
      global.fetch = fetchReal;
    }
    paso('un mod de GitHub o Drive no se publica hasta que se aprueba su huella');

    // El script entero, como lo lanza la Action cada 10 minutos.
    const items = [];
    const pipeline = http.createServer((_req, res) => res.end(JSON.stringify({ items })));
    await new Promise((r) => pipeline.listen(0, '127.0.0.1', r));
    const salida = path.join(raiz, 'github-output.txt');
    const comprobar = async () => {
      fs.writeFileSync(salida, '');
      await require('util').promisify(require('child_process').execFile)(process.execPath, [path.join(__dirname, '..', 'tools', 'generar-manifest.js'), '--comprobar'],
        { env: { ...process.env, HANGAR_API: `http://127.0.0.1:${pipeline.address().port}`, HANGAR_PIPELINE_TOKEN: 'prueba', GITHUB_OUTPUT: salida, NODE_USE_ENV_PROXY: '' } });
      return fs.readFileSync(salida, 'utf8').trim();
    };
    try {
      assert.strictEqual(await comprobar(), 'trabajo=false');
      items.push({ id: 'pieza-nueva-de-prueba', nombre: 'Nueva', origen: 'archivo', asset: 'x.zip' });
      assert.strictEqual(await comprobar(), 'trabajo=true');
    } finally {
      pipeline.close();
    }
    paso('la comprobación de cada 10 minutos funciona de principio a fin');
  }

  {
    // La web puede contestar 429 (límite de peticiones) o 503 un momento: la Action espera
    // (lo que diga Retry-After) y reintenta, en vez de fallar con la skin ya subida (22-dic).
    let veces = 0;
    const limite = http.createServer((req, res) => {
      veces++;
      if (req.url === '/siempre' || veces <= 2) {
        res.writeHead(429, { 'Retry-After': '3', 'Content-Type': 'application/json' });
        return res.end('{"message":"Too Many Attempts."}');
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
    await new Promise((r) => limite.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${limite.address().port}`;
    const esperas = [];
    const esperar = async (ms) => { esperas.push(ms); };
    const bien = await pedirConReintentos(`${url}/`, {}, { esperar });
    assert.strictEqual(bien.status, 200);
    assert.deepStrictEqual(await bien.json(), { ok: true });
    assert.deepStrictEqual(esperas, [3000, 3000], 'espera lo que pide Retry-After');
    esperas.length = 0;
    const mal = await pedirConReintentos(`${url}/siempre`, {}, { esperar, intentos: 3 });
    assert.strictEqual(mal.status, 429, 'tras los intentos devuelve el último error');
    assert.strictEqual(esperas.length, 2);
    limite.close();
  }
  paso('Action: si la web contesta 429 o 503, espera y reintenta');

  const zipRaiz = path.join(repo, '_zips', 'raiz.zip');
  zipMinimo(zipRaiz, 'Kneeboard/F-16C_50/01.png', 'x');
  const modRaiz = { ...manifest.mods[0], id: 'kneeboard', tipo: 'mod', destino: '.', url: `${base}/releases/raiz.zip`, sha256: null, version: '1' };
  await g.seleccionar('kneeboard', true);
  await g.sincronizar([modRaiz], { savedGames: saved });
  await g.aplicarSeleccion(saved);
  assert.ok(existe(path.join(saved, 'Kneeboard', 'F-16C_50', '01.png')));
  await g.desactivarTodos();
  assert.ok(!existe(path.join(saved, 'Kneeboard')));
  await g.sincronizar([], { savedGames: saved });
  paso('mods con la estructura de Saved Games se instalan y se quitan');

  const inst = { ...modRaiz, id: 'pobit', tipo: 'instalador', ejecutable: 'F16V-PoBit/F16V-PoBit.exe' };
  assert.strictEqual(validarManifest({ mods: [{ ...inst, ejecutable: '../malo.exe' }] }).mods.length, 0);
  assert.strictEqual(validarManifest({ mods: [inst] }).mods[0].ejecutable, 'F16V-PoBit/F16V-PoBit.exe');
  await g.seleccionar('pobit', true);
  await g.sincronizar([inst], { savedGames: saved });
  await g.aplicarSeleccion(saved);
  assert.ok(existe(g.carpetaAlmacen('pobit', inst.version)), 'se descarga');
  assert.ok(!existe(path.join(saved, 'Kneeboard')), 'pero no se copia a Saved Games');
  assert.strictEqual(g.entrada('pobit').activo, false);
  await g.borrarDescarga('pobit');
  assert.ok(!existe(path.join(datos, 'almacen', 'pobit')), 'borrado del PC');
  assert.strictEqual(g.entrada('pobit').seleccionado, false);
  await g.sincronizar([inst], { savedGames: saved });
  assert.ok(!existe(path.join(datos, 'almacen', 'pobit')), 'no se vuelve a bajar solo');
  await g.seleccionar('pobit', true);
  await g.sincronizar([inst], { savedGames: saved });
  assert.ok(existe(g.carpetaAlmacen('pobit', inst.version)), 'se puede volver a instalar');
  {
    // PoBit guarda en la carpeta de su instalador las copias con las que se quita de DCS, y se actualiza desde él.
    const copias = path.join(g.carpetaAlmacen('pobit', inst.version), 'copias.txt');
    fs.writeFileSync(copias, 'mis copias');
    const nueva = { ...inst, version: '2' };
    assert.ok(g.novedad('pobit', nueva) && !g.novedad('pobit', inst));
    assert.ok(g.alDia('pobit', nueva), 'el launcher no tiene nada que descargar');
    const { avisosDeMods, marcarVistos } = require('../src/core/avisos-mods');
    assert.deepStrictEqual(avisosDeMods([nueva], g).map((x) => [x.estado, x.de, x.a]), [['instalador', '1', '2']]);
    await marcarVistos(g, avisosDeMods([nueva], g));
    assert.deepStrictEqual(avisosDeMods([nueva], g, Date.now() + 9e9), [], 'se dice una vez por versión');
    await g.sincronizar([nueva], { savedGames: saved });
    assert.strictEqual(g.entrada('pobit').version, '1', 'no se vuelve a bajar entero');
    assert.ok(existe(copias));
    await g.abiertoInstalador('pobit', nueva);
    assert.ok(!g.novedad('pobit', nueva), 'abierto para actualizarlo: ya no se avisa de esa versión');
    await g.pedirEntero('pobit');
    await g.sincronizar([nueva], { savedGames: saved });
    assert.strictEqual(g.entrada('pobit').version, '2');
    assert.ok(existe(g.carpetaAlmacen('pobit', '2')) && existe(copias), 'el paquete entero va a otra carpeta');
    await g.sincronizar([{ ...nueva, version: '3' }], { savedGames: saved });
    assert.strictEqual(g.entrada('pobit').version, '2', 'lo de «entero» vale para una vez');
    const srs = { ...nueva, id: 'srs', categoria: 'dependencia' };
    await g.seleccionar('srs', true);
    await g.sincronizar([nueva, srs], { savedGames: saved });
    assert.ok(!g.alDia('srs', { ...srs, version: '3' }), 'SRS y Tacview sí se vuelven a bajar');
    await g.sincronizar([nueva, { ...srs, version: '3' }], { savedGames: saved });
    assert.strictEqual(g.entrada('srs').version, '3');
    paso('un instalador que se actualiza solo conserva su carpeta, y se abre en vez de bajarlo otra vez');
  }
  {
    // El instalador de PoBit se abre siempre como administrador: sin permisos falla a medias.
    const { abrirComoAdmin } = require('../src/core/abrir-como-admin');
    const { seActualizaSolo } = require('../src/core/gestor-mods');
    assert.ok(seActualizaSolo(inst) && !seActualizaSolo({ ...inst, categoria: 'dependencia' }), 'SRS y Tacview ya piden ellos los permisos');
    const ordenes = [];
    const windows = (err, salida) => (programa, args, _o, cb) => {
      ordenes.push(Buffer.from(args.at(-1), 'base64').toString('utf16le'));
      cb(err, salida);
    };
    const exe = "C:\\Users\\O'Brien\\Bandits Launcher\\F16V-PoBit.exe";
    await abrirComoAdmin(exe, { ventana: 1234n, ejecutar: windows(null, '') });
    assert.ok(ordenes[0].includes("$i.FileName = 'C:\\Users\\O''Brien\\Bandits Launcher\\F16V-PoBit.exe'"), 'una comilla en la ruta no rompe la orden');
    assert.ok(ordenes[0].includes("$i.WorkingDirectory = 'C:\\Users\\O''Brien\\Bandits Launcher'"));
    assert.ok(ordenes[0].includes("$i.Verb = 'runas'") && ordenes[0].includes('[IntPtr]1234'));
    await assert.rejects(abrirComoAdmin(exe, { ejecutar: windows(new Error('1'), 'codigo=1223\r\n') }), /acepta el aviso de Windows/);
    await assert.rejects(abrirComoAdmin(exe, { ejecutar: windows(new Error('1'), 'codigo=5\r\n') }), /error 5 de Windows/);
    paso('el instalador de PoBit se abre como administrador, y si no se da permiso se dice');
  }
  {
    // El autor cambia su archivo después de leer el catálogo: se relee y se repite una vez.
    const zip = path.join(repo, '_zips', 'raiz.zip');
    const bueno = { ...modRaiz, id: 'resubido', sha256: createHash('sha256').update(fs.readFileSync(zip)).digest('hex'), tamano: fs.statSync(zip).size };
    const viejo = { ...bueno, sha256: 'b'.repeat(64), tamano: bueno.tamano + 5 };
    await g.seleccionar('resubido', true);
    const avances = [];
    const sin = await g.sincronizar([viejo], { savedGames: saved, onProgreso: (x) => avances.push(x) });
    assert.match(sin.errores[0], /su autor ha cambiado el archivo/);
    assert.ok(!avances.some((x) => x.recibido), 'el tamaño ya no cuadra: no se baja para nada');
    let releido = 0;
    const con = await g.sincronizar([viejo], { savedGames: saved, releer: async (id) => { releido++; return id === 'resubido' ? bueno : null; } });
    assert.deepStrictEqual([con.errores, releido], [[], 1]);
    assert.strictEqual(g.entrada('resubido').version, bueno.version);
    await g.borrarDescarga('resubido');
    await g.seleccionar('resubido', true);
    const igual = await g.sincronizar([viejo], { savedGames: saved, releer: async () => viejo });
    assert.strictEqual(igual.errores.length, 1, 'el catálogo aún no lo sabe: se dice y no se insiste');
    paso('si el autor cambia su archivo, se relee el catálogo y se descarga el bueno');
  }
  {
    // La tarjeta tras un fallo: tiene que seguir dejando reintentar, abrir la carpeta y borrar.
    const { accionesTarjeta } = require('../src/interfaz/tarjeta');
    const m = { tipo: 'instalador', seleccionado: true, versionLocal: 'v3.5', alDia: true, novedad: true };
    const deLaTarjeta = (extra, progreso) => accionesTarjeta({ ...m, ...extra }, progreso);
    assert.deepStrictEqual(deLaTarjeta({}, null), ['actualizar-instalador', 'entero', 'borrar', 'carpeta']);
    assert.deepStrictEqual(deLaTarjeta({}, { fase: 'error' }), ['actualizar-instalador', 'entero', 'borrar', 'carpeta']);
    assert.deepStrictEqual(deLaTarjeta({}, { fase: 'descomprimiendo' }), [], 'mientras descarga no se toca');
    assert.deepStrictEqual(deLaTarjeta({ novedad: false }, null), ['abrir-instalador', 'borrar', 'carpeta']);
    assert.deepStrictEqual(deLaTarjeta({ versionLocal: null, novedad: false }, { fase: 'error' }), ['descargar']);
    const skinEn = (extra, progreso) => accionesTarjeta({ tipo: 'livery', seleccionado: true, versionLocal: '1', alDia: true, ...extra }, progreso);
    assert.deepStrictEqual(skinEn({}), ['desactivar', 'borrar', 'carpeta']);
    assert.deepStrictEqual(skinEn({ alDia: false }, { fase: 'error' }), ['actualizar', 'desactivar', 'borrar', 'carpeta']);
    assert.deepStrictEqual(skinEn({ seleccionado: false }), ['activar', 'borrar', 'carpeta']);
    assert.deepStrictEqual(skinEn({ seleccionado: false, versionLocal: null }), ['instalar']);
    assert.deepStrictEqual(skinEn({ versionLocal: null }), ['instalar']);
    assert.deepStrictEqual(skinEn({ versionLocal: null, externo: {}, alDia: false }), ['actualizar', 'borrar', 'carpeta']);
    assert.deepStrictEqual(skinEn({ versionLocal: null, propio: {}, alDia: true }), ['desactivar', 'borrar', 'carpeta']);
    paso('tras un error la tarjeta conserva sus botones: reintentar, borrar y abrir la carpeta');
  }
  await g.sincronizar([], { savedGames: saved });
  paso('instaladores externos: se descargan pero nunca se instalan solos; borrar y reinstalar');

  const optOriginal = fs.readFileSync(path.join(__dirname, 'fixtures', 'options.lua'), 'utf8');
  const vg = opcionesDcs.leerTexto(optOriginal);
  assert.strictEqual(vg.textures, 2); assert.strictEqual(vg.shadows, 4); assert.strictEqual(vg.visibRange, 'High');
  assert.strictEqual(vg.resolucion, '1920x1080'); assert.strictEqual(vg.launcherDcs, true); assert.strictEqual(vg.SSLR, true);
  const optNuevo = opcionesDcs.aplicarTexto(optOriginal, { textures: 1, resolucion: '2560x1440', SSLR: false, launcherDcs: false });
  const cambiadas = optNuevo.split('\n').filter((l, i) => l !== optOriginal.split('\n')[i]);
  assert.strictEqual(cambiadas.length, 6, 'solo cambian textures, width, height, aspect, SSLR y launcher');
  assert.ok(optNuevo.includes('["hmdEye"] = 1,') && optNuevo.includes('["volume"] = 50,'), 'el resto queda igual');
  assert.throws(() => opcionesDcs.aplicarTexto(optOriginal, { shadows: 9 }), /no válido/);
  assert.throws(() => opcionesDcs.aplicarTexto(optOriginal, { Config: 1 }), /desconocido/);
  const sinSync = optOriginal.replace(/\t\t\["sync"\] = false,\n/, '');
  assert.strictEqual(opcionesDcs.leerTexto(opcionesDcs.aplicarTexto(sinSync, { sync: true })).sync, true);
  const sg = path.join(raiz, 'SG', 'DCS');
  fs.mkdirSync(path.join(sg, 'Config'), { recursive: true });
  fs.writeFileSync(opcionesDcs.rutaOptions(sg), optOriginal);
  await opcionesDcs.escribir(sg, opcionesDcs.PRESETS.bajo);
  assert.strictEqual((await opcionesDcs.leer(sg)).valores.visibRange, 'Low');
  assert.strictEqual((await opcionesDcs.copias(sg)).length, 1);
  await opcionesDcs.restaurar(sg);
  assert.strictEqual(fs.readFileSync(opcionesDcs.rutaOptions(sg), 'utf8'), optOriginal);
  paso('gráficos: cambia solo lo pedido, guarda copia y deshace exacto');

  // Todas las opciones del menú de DCS: cada clave existe en un options.lua real (el de fixtures).
  const sinLeer = Object.keys(opcionesDcs.CAMPOS).filter((id) => vg[id] === undefined);
  assert.deepStrictEqual(sinLeer, [], 'todas las opciones se leen del options.lua real');
  assert.strictEqual(vg.mirrorsResolution, 1); assert.strictEqual(vg.avionics, 1); assert.strictEqual(vg.vrIpd, 63.5);
  assert.strictEqual(vg.multiMonitorSetup, '1camera'); assert.strictEqual(vg.motionBlur, 0);
  const conEspejos = opcionesDcs.aplicarTexto(optOriginal, { mirrorsResolution: 3, civTraffic: '', motionBlur: 2, vrEspejoOjo: 2 });
  const cambiosEspejos = conEspejos.split('\n').filter((l, i) => l !== optOriginal.split('\n')[i]);
  assert.deepStrictEqual(cambiosEspejos.map((l) => l.trim()), ['["mirror_source"] = 2,', '["civTraffic"] = "",', '["motionBlur"] = 2,', '["mirrorsResolution"] = 3,']);
  assert.ok(conEspejos.includes('\t\t\t["mirrorsResolution"] = 3,'), 'dentro de views.cockpit');
  assert.throws(() => opcionesDcs.aplicarTexto(optOriginal, { motionBlur: true }), /no válido/);
  assert.throws(() => opcionesDcs.aplicarTexto(optOriginal, { mirrorsResolution: 2 }), /no válido/);
  assert.strictEqual(opcionesDcs.leerTexto(opcionesDcs.aplicarTexto(optOriginal, { multiMonitorSetup: 'Camera+GUI' })).multiMonitorSetup, 'Camera+GUI');
  assert.throws(() => opcionesDcs.aplicarTexto(optOriginal, { multiMonitorSetup: 'a"b' }), /no válido/);
  const dcsRaiz = path.join(raiz, 'DCS World');
  fs.mkdirSync(path.join(dcsRaiz, 'bin'), { recursive: true });
  fs.mkdirSync(path.join(dcsRaiz, 'Config', 'MonitorSetup'), { recursive: true });
  fs.mkdirSync(path.join(sg, 'Config', 'MonitorSetup'), { recursive: true });
  fs.writeFileSync(path.join(dcsRaiz, 'Config', 'MonitorSetup', '1camera.lua'), "_ = function(p) return p end\nname = _('1 Screen')\n");
  fs.writeFileSync(path.join(dcsRaiz, 'Config', 'MonitorSetup', 'Camera+GUI.lua'), "name = _('Camera + GUI')\n");
  fs.writeFileSync(path.join(sg, 'Config', 'MonitorSetup', 'mio.lua'), "name = 'Mi cabina'\n");
  assert.deepStrictEqual(await opcionesDcs.monitores(sg, path.join(dcsRaiz, 'bin', 'DCS.exe')), [['1camera', '1 Screen'], ['Camera+GUI', 'Camera + GUI'], ['mio', 'Mi cabina']]);
  paso('gráficos: todas las opciones de DCS (cabina, VR, escalado), con sus valores reales y los monitores');

  const { argumentosDcs } = require('../src/core/lanzador');
  assert.strictEqual(argumentosDcs({ propios: '', modoVr: 'vr' }), '--no-launcher --force_enable_VR');
  assert.strictEqual(argumentosDcs({ propios: '--force_enable_VR  -w x', modoVr: 'monitor' }), '--no-launcher --force_disable_VR -w x');
  assert.strictEqual(argumentosDcs({ propios: '--no-launcher', conLauncherDcs: true, modoVr: 'vr' }), '--force_enable_VR');
  assert.strictEqual(argumentosDcs({ propios: '--force_enable_VR', saltarLauncherDcs: false }), '--force_enable_VR');
  paso('lanzar: con o sin VR por argumentos, sin duplicar los del piloto'); 

  // Piernógrafo (1.10.0): solo toca lo suyo (BND_) en Saved Games\DCS\Kneeboard.
  {
    const { Piernografo } = require('../src/core/piernografo');
    const sg = path.join(raiz, 'sg-piernografo');
    const kb = path.join(sg, 'Kneeboard');
    const hoja = (n, txt) => { const r = path.join(raiz, n); fs.writeFileSync(r, txt); return r; };
    const lista = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);
    fs.mkdirSync(path.join(kb, 'F-16C_50'), { recursive: true });
    fs.writeFileSync(path.join(kb, 'F-16C_50', 'mia.png'), 'del piloto');
    fs.writeFileSync(path.join(kb, 'mia-comun.png'), 'del piloto');
    const p = new Piernografo({ savedGames: sg });

    await p.instalarEscuadron({ id: 5, carpetasDcs: ['F-16C_50'] }, [hoja('a.png', '1'), hoja('b.jpg', '2')]);
    assert.deepStrictEqual(lista(path.join(kb, 'F-16C_50')), ['BND_E_5_01.png', 'BND_E_5_02.jpg', 'mia.png']);
    await p.instalarEscuadron({ id: 5, carpetasDcs: [] }, [hoja('c.png', '3')]);
    assert.deepStrictEqual(lista(path.join(kb, 'F-16C_50')), ['mia.png'], 'cambia a la carpeta común: se va de la del avión');
    assert.deepStrictEqual(lista(kb).filter((n) => n.endsWith('.png')), ['BND_E_5_01.png', 'mia-comun.png']);
    await p.instalarEscuadron({ id: 6, carpetasDcs: ['F-16C_50'] }, [hoja('d.png', '4')]);
    assert.deepStrictEqual(await p.sincronizar(new Set([6])), [5], 'lo despublicado se quita');
    assert.deepStrictEqual(lista(kb).filter((n) => n.endsWith('.png')), ['mia-comun.png']);
    await p.quitarEscuadron(6);
    assert.deepStrictEqual(lista(path.join(kb, 'F-16C_50')), ['mia.png'], 'los archivos del piloto siguen ahí');

    await p.añadirPropias('F-16C_50', [hoja('é raro.png', 'x'), hoja('foto.JPEG', 'jpg'), hoja('foto.webp', 'webp'), hoja('notas.txt', 'no')]);
    assert.deepStrictEqual(lista(path.join(kb, 'F-16C_50')), ['BND_P_01_e_raro.png', 'BND_P_02_foto.jpg', 'mia.png'], 'nombre limpio, .jpeg como .jpg y fuera lo que DCS no lee (webp, txt)');
    await p.instalarEscuadron({ id: 7, carpetasDcs: ['F-16C_50'] }, [hoja('e.png', '5')]);
    assert.deepStrictEqual((await p.listarPropias('F-16C_50')).map((h) => h.archivo), ['BND_P_01_e_raro.png', 'BND_P_02_foto.jpg', 'mia.png'], 'también las que el piloto puso a mano; las del escuadrón no');
    assert.deepStrictEqual((await p.listarPropias(null)).map((h) => h.archivo), ['mia-comun.png']);
    await p.ordenarPropias('F-16C_50', ['BND_P_02_foto.jpg', 'mia.png', 'BND_P_01_e_raro.png']);
    assert.deepStrictEqual((await p.listarPropias('F-16C_50')).map((h) => h.archivo), ['BND_P_01_foto.jpg', 'BND_P_02_mia.png', 'BND_P_03_e_raro.png'], 'al moverlas, las suyas pasan a BND_P_');
    await p.añadirPropias('F-16C_50', [hoja('f.png', 'f')]);
    await p.quitarPropia('F-16C_50', 'BND_P_01_foto.jpg');
    await assert.rejects(p.quitarPropia('F-16C_50', 'BND_E_7_01.png'), /no es una hoja/);
    await assert.rejects(p.añadirPropias('..\\Windows', [hoja('z.png', 'z')]), /carpeta/);
    await p.quitarEscuadron(7);
    assert.deepStrictEqual(lista(path.join(kb, 'F-16C_50')), ['BND_P_02_mia.png', 'BND_P_03_e_raro.png', 'BND_P_04_f.png']);

    const titulos = path.join(sg, 'Config', 'BanditsPanel', 'piernografos.json');
    await p.guardarTitulos([{ id: 12, titulo: 'Cartas de Incirlik' }, { id: 7, titulo: 'BCR 1 «F-16»' }]);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(titulos, 'utf8')), { 7: 'BCR 1 «F-16»', 12: 'Cartas de Incirlik' }, 'los títulos, para el MOD BANDITS');
    await p.guardarTitulos([]);
    assert.ok(!fs.existsSync(titulos), 'sin ninguno puesto, no queda el archivo');
    paso('piernógrafo: hojas del escuadrón y del piloto (también las suyas de antes), con nombres limpios');
  }

  const { PresenciaDiscord } = require('../src/core/discord');
  const pd = new PresenciaDiscord({ clientId: '1582114865823227946', imagen: 'x', botones: [{ texto: 'Web', url: 'https://banditsesp.com' }] });
  pd.poner({ detalles: 'En el hangar', estado: 'Preparando el vuelo', desde: Date.now() });
  pd.activar(true);
  await new Promise((r) => setTimeout(r, 1500));
  // Con Discord abierto en el PC de pruebas sí conecta: solo se comprueba el caso sin Discord.
  const discordAbierto = process.platform === 'win32' && /Discord\.exe/i.test(execFileSync('tasklist', ['/FI', 'IMAGENAME eq Discord.exe', '/NH'], { encoding: 'utf8' }));
  if (!discordAbierto) assert.strictEqual(pd.listo, false);
  pd.activar(false);
  assert.strictEqual(pd.actividad.buttons[0].label, 'Web');
  paso('Discord: sin Discord abierto no falla y reintenta en silencio');

  assert.deepStrictEqual(separarArgumentos('--force_enable_VR --ruta "C:\\Mi carpeta"'), ['--force_enable_VR', '--ruta', 'C:\\Mi carpeta']);
  paso('argumentos de lanzamiento con comillas');

  {
    // Skins y mods que el piloto ya tiene en Saved Games: se reconocen aunque sean otra versión o
    // la carpeta se llame un poco distinta, no se descargan y se pueden desactivar sin perder nada.
    const sg = path.join(raiz, 'SG2', 'DCS');
    const escribir = (rel, contenido) => { fs.mkdirSync(path.dirname(path.join(sg, rel)), { recursive: true }); fs.writeFileSync(path.join(sg, rel), contenido); };
    escribir('Liveries/F-16C_50/Viper Bandits/description.lua', 'name = "Viper Bandits"\n');
    escribir('Liveries/F-16C_50/Viper Bandits/fuselaje.dds', Buffer.alloc(200000, 3));
    escribir('Liveries/F-16C_50/Viper Bandits/notas-mias.txt', 'esto es mío');
    escribir('Liveries/FA-18C_hornet/VFA 88 Angry-Badgers CAG/casco.dds', Buffer.alloc(1000, 1)); // otra versión, nombre algo distinto
    escribir('Mods/tech/SAM Sites Asset Pack/entry.lua', 'declare_plugin("2SAP", { shortName = "2SAP" })'); // otra carpeta, mismo id
    const lista = (id, rels) => ({ version: '1', archivos: rels.map((r) => [r, r.endsWith('fuselaje.dds') ? 200000 : 23, 'a'.repeat(20)]) });
    const viper = { id: 'viper', nombre: 'Viper Bandits', tipo: 'livery', destino: '.', version: '1', url: 'http://127.0.0.1:1/no', muestra: { ruta: 'Liveries/F-16C_50/Viper Bandits/fuselaje.dds', tamano: 200000 } };
    const vfa = { ...viper, id: 'vfa', nombre: 'VFA-88 Angry Badgers CAG', muestra: { ruta: 'Liveries/FA-18C_hornet/VFA-88 Angry Badgers CAG/casco.dds', tamano: 5000 } };
    const sap = { ...viper, id: 'sap', nombre: 'SAMSitesAssetPack', tipo: 'mod', muestra: { ruta: 'Mods/tech/2SAP/entry.lua', tamano: 47 } };
    const civil = { ...viper, id: 'civil', nombre: 'Civil Aircraft Mod', tipo: 'mod', muestra: { ruta: 'Mods/tech/Civil Aircraft Mod/entry.lua', tamano: 10 } };
    const listas = {
      viper: { version: '1', archivos: [['Liveries/F-16C_50/Viper Bandits/description.lua', 23, huella('name = "Viper Bandits"\n')], ['Liveries/F-16C_50/Viper Bandits/fuselaje.dds', 200000, huella(Buffer.alloc(200000, 3))]] },
      vfa: lista('vfa', ['Liveries/FA-18C_hornet/VFA-88 Angry Badgers CAG/casco.dds']),
      sap: lista('sap', ['Mods/tech/2SAP/entry.lua']),
      civil: lista('civil', ['Mods/tech/Civil Aircraft Mod/entry.lua']),
    };
    const gd = new GestorMods({ dirDatos: path.join(raiz, 'datos-det') });
    await gd.cargar();
    const obtenerLista = async (m) => listas[m.id];
    const r = await gd.sincronizar([viper, vfa, sap, civil], { savedGames: sg, obtenerLista });
    assert.strictEqual(r.detectados.length, 3, r.detectados.join(' | '));
    // La igual no se descarga; las distintas (vfa, sap) se actualizan. Aquí la URL no responde:
    // fallan las dos y cada una se queda con la suya.
    assert.strictEqual(r.errores.length, 2, 'solo intenta descargar las que no son iguales a la publicada');
    assert.deepStrictEqual(gd.entrada('viper').propio, { piezas: ['Liveries/F-16C_50/Viper Bandits'], igual: true, nuestra: true, version: '1' });
    assert.deepStrictEqual(gd.entrada('vfa').propio, { piezas: ['Liveries/FA-18C_hornet/VFA 88 Angry-Badgers CAG'], igual: false, nuestra: false, version: '1' }, 'otra versión y otro nombre');
    assert.deepStrictEqual(gd.entrada('sap').propio.piezas, ['Mods/tech/SAM Sites Asset Pack'], 'por el id de su entry.lua');
    assert.strictEqual(gd.entrada('civil').propio, undefined, 'la que no tiene sigue pendiente');
    assert.ok(!existe(path.join(raiz, 'datos-det', 'almacen', 'viper')), 'no copia nada al almacén');

    await gd.seleccionar('vfa', false);
    await gd.moverPropio('vfa', sg);
    const guardada = path.join(sg, 'Bandits Launcher - desactivados', 'Liveries', 'FA-18C_hornet', 'VFA 88 Angry-Badgers CAG', 'casco.dds');
    assert.ok(!existe(path.join(sg, 'Liveries', 'FA-18C_hornet', 'VFA 88 Angry-Badgers CAG')) && existe(guardada), 'desactivar la saca de DCS sin borrarla');
    await gd.sincronizar([viper, vfa, sap, civil], { savedGames: sg, obtenerLista });
    assert.strictEqual(gd.entrada('vfa').seleccionado, false, 'desactivada se queda desactivada');
    await gd.restaurarPropios(sg);
    assert.ok(existe(path.join(sg, 'Liveries', 'FA-18C_hornet', 'VFA 88 Angry-Badgers CAG', 'casco.dds')), 'restaurar la devuelve a su sitio');
    await gd.borrarDescarga('viper');
    assert.ok(existe(path.join(sg, 'Liveries', 'F-16C_50', 'Viper Bandits', 'notas-mias.txt')), 'borrar lo descargado (o «no usadas») nunca toca lo del piloto');
    assert.strictEqual(await gd.ubicacion(viper, sg), path.join(sg, 'Liveries', 'F-16C_50', 'Viper Bandits'));

    // Pero el icono de borrar de su ficha sí: borra su carpeta (esté activa o desactivada) y
    // queda como no instalada, para poner la del escuadrón con el interruptor (22-dic).
    await gd.seleccionar('vfa', false);
    await gd.moverPropio('vfa', sg);
    await gd.borrarDelPc('viper', sg);
    await gd.borrarDelPc('vfa', sg);
    assert.ok(!existe(path.join(sg, 'Liveries', 'F-16C_50', 'Viper Bandits')), 'la suya, borrada');
    assert.ok(!existe(path.join(sg, 'Bandits Launcher - desactivados', 'Liveries', 'FA-18C_hornet', 'VFA 88 Angry-Badgers CAG')), 'también desactivada');
    assert.ok(existe(path.join(sg, 'Liveries', 'F-16C_50')), 'solo su carpeta, no la del avión');
    for (const id of ['viper', 'vfa']) {
      const e = gd.entrada(id);
      assert.ok(!e.propio && !e.version && e.seleccionado === false && e.decidido, `${id}: queda sin instalar`);
    }
    await gd.detectar([viper, vfa], { savedGames: sg, obtenerLista });
    assert.ok(!gd.entrada('viper').propio, 'no vuelve a salir como suya');
    fs.rmSync(path.join(sg, 'Mods'), { recursive: true });
    await gd.detectar([sap], { savedGames: sg, obtenerLista });
    assert.strictEqual(gd.entrada('sap').propio, undefined, 'si la quita del PC, deja de contar como instalada');

    // Las de las versiones 1.2–1.4 (enlazadas al almacén) pasan a propias para poder desactivarlas.
    escribir('Liveries/UH-1H/Vieja/piel.dds', Buffer.alloc(3000, 2));
    const vieja = { ...viper, id: 'vieja', nombre: 'Vieja', muestra: { ruta: 'Liveries/UH-1H/Vieja/piel.dds', tamano: 3000 } };
    fs.mkdirSync(path.join(gd.carpetaAlmacen('vieja', '1'), 'Liveries', 'UH-1H', 'Vieja'), { recursive: true });
    fs.linkSync(path.join(sg, 'Liveries/UH-1H/Vieja/piel.dds'), path.join(gd.carpetaAlmacen('vieja', '1'), 'Liveries/UH-1H/Vieja/piel.dds'));
    Object.assign((gd.estado.mods.vieja = { seleccionado: true, decidido: true, activo: false, version: '1' }));
    await gd.detectar([vieja], { savedGames: sg, obtenerLista: async () => null });
    assert.deepStrictEqual(gd.entrada('vieja').propio?.piezas, ['Liveries/UH-1H/Vieja']);
    assert.ok(!existe(path.join(raiz, 'datos-det', 'almacen', 'vieja')) && existe(path.join(sg, 'Liveries/UH-1H/Vieja/piel.dds')), 'se borra el enlace, no la skin');
  }
  paso('skins y mods que el piloto ya tiene: se reconocen, no se descargan y se pueden desactivar');

  {
    // Tiene otro AH-6 puesto por su cuenta: no está al día y se actualiza como los demás. Se
    // descarga el nuestro y, solo cuando está descargado, el suyo se aparta a «versiones anteriores».
    const sg = path.join(raiz, 'SG3', 'DCS');
    const suyo = path.join(sg, 'Mods', 'aircraft', 'AH-6', 'entry.lua');
    fs.mkdirSync(path.dirname(suyo), { recursive: true });
    fs.writeFileSync(suyo, 'declare_plugin("AH-6") -- la mía, v0.2');
    fs.mkdirSync(path.join(repo, '_zips'), { recursive: true });
    zipMinimo(path.join(repo, '_zips', 'ah6.zip'), 'Mods/aircraft/AH-6/entry.lua', 'declare_plugin("AH-6") -- la del escuadrón, v0.3');
    const ah6 = { id: 'ah6', nombre: 'AH-6', tipo: 'mod', destino: '.', version: '0.3', url: `${base}/releases/ah6.zip`, sha256: null, muestra: { ruta: 'Mods/aircraft/AH-6/entry.lua', tamano: 48 } };
    const obtenerLista = async () => ({ version: '0.3', archivos: [['Mods/aircraft/AH-6/entry.lua', 48, 'a'.repeat(20)]] });
    const ga = new GestorMods({ dirDatos: path.join(raiz, 'datos-ah6') });
    await ga.cargar();
    // Si la descarga falla, se queda con la suya (se vuelve a intentar en la próxima).
    const fallo = await ga.sincronizar([{ ...ah6, url: `${base}/releases/no-existe.zip` }], { savedGames: sg, obtenerLista });
    assert.strictEqual(fallo.errores.length, 1);
    assert.deepStrictEqual(ga.entrada('ah6').propio, { piezas: ['Mods/aircraft/AH-6'], igual: false, nuestra: false, version: '0.3' }, 'la reconoce como otra versión');
    assert.ok(!ga.entrada('ah6').reemplazar && existe(suyo), 'con error, sigue la suya');
    assert.strictEqual(ga.alDia('ah6', ah6), false, 'otra versión: le sale «Actualización»');

    const r = await ga.sincronizar([ah6], { savedGames: sg, obtenerLista });
    await ga.aplicarSeleccion(sg);
    const guardada = path.join(sg, 'Bandits Launcher - versiones anteriores', 'Mods', 'aircraft', 'AH-6');
    assert.deepStrictEqual(r.apartados, [{ nombre: 'AH-6', donde: guardada, borrada: false }]);
    assert.ok(/v0\.2/.test(fs.readFileSync(path.join(guardada, 'entry.lua'), 'utf8')), 'la suya, guardada entera');
    assert.ok(/v0\.3/.test(fs.readFileSync(suyo, 'utf8')), 'en DCS, la del escuadrón');
    assert.ok(!ga.entrada('ah6').propio && ga.entrada('ah6').activo && ga.entrada('ah6').version === '0.3');
    await ga.detectar([ah6], { savedGames: sg, obtenerLista });
    assert.ok(!ga.entrada('ah6').propio, 'no vuelve a tomarla por suya');

    // Sin copia (Ajustes › Guardar copia, apagado): la suya se borra (no va a «versiones anteriores»).
    const sg4 = path.join(raiz, 'SG4', 'DCS');
    const suyo4 = path.join(sg4, 'Mods', 'aircraft', 'AH-6', 'entry.lua');
    fs.mkdirSync(path.dirname(suyo4), { recursive: true });
    fs.writeFileSync(suyo4, 'declare_plugin("AH-6") -- la mía, v0.2');
    const gb = new GestorMods({ dirDatos: path.join(raiz, 'datos-ah6-borrar') });
    await gb.cargar();
    const rb = await gb.sincronizar([ah6], { savedGames: sg4, obtenerLista, guardarCopias: false });
    await gb.aplicarSeleccion(sg4);
    assert.deepStrictEqual(rb.apartados, [{ nombre: 'AH-6', donde: null, borrada: true }]);
    assert.ok(!existe(path.join(sg4, 'Bandits Launcher - versiones anteriores')), 'sin copia');
    assert.ok(/v0\.3/.test(fs.readFileSync(suyo4, 'utf8')), 'en DCS, la del escuadrón');
  }
  paso('otra versión del piloto (AH-6): se cambia sola por la del escuadrón y la suya se guarda o se borra, según Ajustes');

  {
    // La skin del escuadrón ya la tenía puesta a mano (se tomó por suya) y el escuadrón publica
    // otra versión: le sale «Actualización» y al actualizar la nueva reemplaza a la vieja.
    const sg = path.join(raiz, 'SG5', 'DCS');
    const rel = 'Liveries/FA-18C_hornet/Quebrantahuesos/description.lua';
    const suya = path.join(sg, ...rel.split('/'));
    fs.mkdirSync(path.dirname(suya), { recursive: true });
    fs.writeFileSync(suya, 'v1 del escuadron');
    zipMinimo(path.join(repo, '_zips', 'qh2.zip'), rel, 'v2 del escuadron, nueva');
    const v1 = { id: 'qh', nombre: 'Quebrantahuesos', tipo: 'livery', destino: '.', version: '1', url: `${base}/releases/qh1.zip`, sha256: null, muestra: { ruta: rel, tamano: 16 } };
    const v2 = { ...v1, version: '2', url: `${base}/releases/qh2.zip`, muestra: { ruta: rel, tamano: 23 } };
    const contenidos = { 1: 'v1 del escuadron', 2: 'v2 del escuadron, nueva' };
    const lista = (m) => async () => ({ version: m.version, archivos: [[rel, m.muestra.tamano, huella(contenidos[m.version])]] });
    const gq = new GestorMods({ dirDatos: path.join(raiz, 'datos-qh') });
    await gq.cargar();
    await gq.sincronizar([v1], { savedGames: sg, obtenerLista: lista(v1) });
    assert.deepStrictEqual(gq.entrada('qh').propio, { piezas: ['Liveries/FA-18C_hornet/Quebrantahuesos'], igual: true, nuestra: true, version: '1' });
    assert.strictEqual(gq.alDia('qh', v1), true, 'con la misma versión, al día');

    assert.strictEqual(gq.alDia('qh', v2), false, 'versión nueva del escuadrón: «Actualización»');
    const r = await gq.sincronizar([v2], { savedGames: sg, obtenerLista: lista(v2) });
    await gq.aplicarSeleccion(sg);
    assert.deepStrictEqual(r.errores, []);
    assert.deepStrictEqual(r.apartados, [{ nombre: 'Quebrantahuesos', donde: null, borrada: true }], 'era la del escuadrón: la vieja se borra');
    assert.strictEqual(fs.readFileSync(suya, 'utf8'), 'v2 del escuadron, nueva', 'en DCS, la nueva');
    assert.ok(!existe(path.join(sg, 'Bandits Launcher - versiones anteriores')));
    assert.ok(!gq.entrada('qh').propio && gq.entrada('qh').version === '2' && gq.alDia('qh', v2), 'ya la lleva el launcher y está al día');

    // Si la suya era otra versión distinta (no la del escuadrón), se guarda copia antes de reemplazarla.
    const sg6 = path.join(raiz, 'SG6', 'DCS');
    const suya6 = path.join(sg6, ...rel.split('/'));
    fs.mkdirSync(path.dirname(suya6), { recursive: true });
    fs.writeFileSync(suya6, 'la mía, retocada a mano');
    const gr = new GestorMods({ dirDatos: path.join(raiz, 'datos-qh6') });
    await gr.cargar();
    await gr.sincronizar([v1], { savedGames: sg6, obtenerLista: lista(v1) });
    assert.strictEqual(gr.entrada('qh').propio.igual, false);
    const r6 = await gr.sincronizar([v2], { savedGames: sg6, obtenerLista: lista(v2) });
    await gr.aplicarSeleccion(sg6);
    const copia = path.join(sg6, 'Bandits Launcher - versiones anteriores', 'Liveries', 'FA-18C_hornet', 'Quebrantahuesos');
    assert.deepStrictEqual(r6.apartados, [{ nombre: 'Quebrantahuesos', donde: copia, borrada: false }]);
    assert.strictEqual(fs.readFileSync(path.join(copia, 'description.lua'), 'utf8'), 'la mía, retocada a mano');
    assert.strictEqual(fs.readFileSync(suya6, 'utf8'), 'v2 del escuadron, nueva');

    // Desactivada por el piloto: no se toca.
    const sg7 = path.join(raiz, 'SG7', 'DCS');
    fs.mkdirSync(path.dirname(path.join(sg7, ...rel.split('/'))), { recursive: true });
    fs.writeFileSync(path.join(sg7, ...rel.split('/')), 'v1 del escuadron');
    const gs = new GestorMods({ dirDatos: path.join(raiz, 'datos-qh7') });
    await gs.cargar();
    await gs.sincronizar([v1], { savedGames: sg7, obtenerLista: lista(v1) });
    await gs.seleccionar('qh', false);
    await gs.moverPropio('qh', sg7);
    const r7 = await gs.sincronizar([v2], { savedGames: sg7, obtenerLista: lista(v2) });
    assert.deepStrictEqual(r7.apartados, []);
    assert.ok(gs.entrada('qh').propio && !gs.entrada('qh').version, 'desactivada: sigue la suya, sin descargar');

    // Caso real (22-dic): tenía la vieja puesta a mano y el launcher la vio por primera vez con la
    // nueva ya publicada. No es igual a la publicada: no cuenta como al día y se reemplaza.
    const sg8 = path.join(raiz, 'SG8', 'DCS');
    const suya8 = path.join(sg8, ...rel.split('/'));
    fs.mkdirSync(path.dirname(suya8), { recursive: true });
    fs.writeFileSync(suya8, 'v1 del escuadron');
    const gv = new GestorMods({ dirDatos: path.join(raiz, 'datos-qh8') });
    await gv.cargar();
    await gv.detectar([v2], { savedGames: sg8, obtenerLista: lista(v2) });
    assert.strictEqual(gv.entrada('qh').propio.igual, false);
    assert.strictEqual(gv.alDia('qh', v2), false, 'la vieja no cuenta como al día: «Actualización»');
    const r8 = await gv.sincronizar([v2], { savedGames: sg8, obtenerLista: lista(v2), guardarCopias: false });
    await gv.aplicarSeleccion(sg8);
    assert.deepStrictEqual(r8.apartados, [{ nombre: 'Quebrantahuesos', donde: null, borrada: true }], 'sin copia: la vieja se borra');
    assert.strictEqual(fs.readFileSync(suya8, 'utf8'), 'v2 del escuadron, nueva', 'en DCS, la nueva');
    assert.ok(gv.alDia('qh', v2), 'y ya está al día');

    // Caso real (22-dic, 2.2.3): la vieja pesa EXACTAMENTE lo mismo que la nueva (las .dds de la
    // misma resolución siempre pesan igual; solo cambió el dibujo de una). Con solo los tamaños
    // se tomaba por igual y por al día. Ahora se comparan las huellas: no es igual, sale
    // «Actualización» y, como es una versión nuestra (mismos archivos y tamaños), la vieja se borra.
    const sg9 = path.join(raiz, 'SG9', 'DCS');
    const suya9 = path.join(sg9, ...rel.split('/'));
    fs.mkdirSync(path.dirname(suya9), { recursive: true });
    fs.writeFileSync(suya9, 'v0 del escuadron, vieja'); // mismo tamaño que la v2, otro contenido
    const gh = new GestorMods({ dirDatos: path.join(raiz, 'datos-qh9') });
    await gh.cargar();
    await gh.detectar([v2], { savedGames: sg9, obtenerLista: lista(v2) });
    assert.strictEqual(gh.entrada('qh').propio.igual, false, 'mismo tamaño pero otro contenido: no es igual');
    assert.strictEqual(gh.alDia('qh', v2), false, '«Actualización»');
    const r9 = await gh.sincronizar([v2], { savedGames: sg9, obtenerLista: lista(v2) });
    await gh.aplicarSeleccion(sg9);
    assert.deepStrictEqual(r9.apartados, [{ nombre: 'Quebrantahuesos', donde: null, borrada: true }], 'versión vieja nuestra: se borra');
    assert.strictEqual(fs.readFileSync(suya9, 'utf8'), 'v2 del escuadron, nueva');
    assert.ok(!existe(path.join(sg9, 'Bandits Launcher - versiones anteriores')), 'sin copia');

    // Y las que la 2.2.3 ya dio por iguales solo por el tamaño se vuelven a comprobar una vez.
    const sg10 = path.join(raiz, 'SG10', 'DCS');
    const suya10 = path.join(sg10, ...rel.split('/'));
    fs.mkdirSync(path.dirname(suya10), { recursive: true });
    fs.writeFileSync(suya10, 'v0 del escuadron');
    const datos10 = path.join(raiz, 'datos-qh10');
    fs.mkdirSync(datos10, { recursive: true });
    fs.writeFileSync(path.join(datos10, 'estado.json'), JSON.stringify({ mods: { qh: {
      seleccionado: true, decidido: true, activo: false, version: null, destino: '.', tipo: 'livery',
      propio: { piezas: ['Liveries/FA-18C_hornet/Quebrantahuesos'], igual: true, version: '1' },
    } } }));
    const gk = new GestorMods({ dirDatos: datos10 });
    await gk.cargar();
    assert.strictEqual(gk.alDia('qh', v1), true, 'así quedó con la 2.2.3');
    await gk.detectar([v1], { savedGames: sg10, obtenerLista: lista(v1) });
    assert.strictEqual(gk.entrada('qh').propio.igual, false, 'comprobada otra vez, ahora por huella');
    assert.strictEqual(gk.alDia('qh', v1), false, 'ahora sí: «Actualización»');
  }
  paso('skin del escuadrón puesta a mano: con versión nueva sale «Actualización» y la nueva reemplaza a la vieja');

  {
    // Caso real (22-dic, 2.2.5): la vieja estaba en la carpeta de DCS (CoreMods) y se daba SIEMPRE
    // por al día. Ahora se compara igual que en Saved Games: sale «Actualización», la nueva va a
    // Saved Games y la vieja se borra de la carpeta de DCS, pidiendo permisos de administrador si
    // Windows no deja (DCS en Archivos de programa).
    const { sitiosDcs } = require('../src/core/rutas');
    const rel = 'Liveries/FA-18C_hornet/Quebrantahuesos/description.lua';
    const v2 = { id: 'qh', nombre: 'Quebrantahuesos', tipo: 'livery', destino: '.', version: '2', url: `${base}/releases/qh2.zip`, sha256: null, muestra: { ruta: rel, tamano: 23 } };
    const lista = async () => ({ version: '2', archivos: [[rel, 23, huella('v2 del escuadron, nueva')]] });
    const sinPermiso = (dcs) => async (r) => {
      if (r.startsWith(dcs)) throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
      await fs.promises.rm(r, { recursive: true, force: true });
    };

    const dcs = path.join(raiz, 'DCS11');
    const enCore = path.join(dcs, 'CoreMods', 'aircraft', 'FA-18C', 'Liveries', 'FA-18C_hornet', 'Quebrantahuesos');
    fs.mkdirSync(enCore, { recursive: true });
    fs.mkdirSync(path.join(dcs, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(enCore, 'description.lua'), 'v0 del escuadron, vieja'); // mismo tamaño, otra
    const sg = path.join(raiz, 'SG11', 'DCS');
    const pedidos = [];
    const gp = new GestorMods({
      dirDatos: path.join(raiz, 'datos-qh11'),
      borrarConPermisos: async (rutas) => { pedidos.push(...rutas); for (const r of rutas) fs.rmSync(r, { recursive: true, force: true }); },
    });
    await gp.cargar();
    gp.borrarRuta = sinPermiso(dcs);
    await gp.detectar([v2], { savedGames: sg, sitiosDcs: sitiosDcs(path.join(dcs, 'bin', 'DCS.exe')), obtenerLista: lista });
    assert.deepStrictEqual(gp.entrada('qh').externo, [enCore], 'la encuentra en CoreMods');
    assert.strictEqual(gp.alDia('qh', v2), false, 'vieja en la carpeta de DCS: «Actualización»');
    const r = await gp.sincronizar([v2], { savedGames: sg, sitiosDcs: sitiosDcs(path.join(dcs, 'bin', 'DCS.exe')), obtenerLista: lista });
    await gp.aplicarSeleccion(sg);
    assert.deepStrictEqual(r.errores, []);
    assert.deepStrictEqual(pedidos, [enCore], 'se borra con permisos de administrador');
    assert.ok(!existe(enCore), 'la vieja ya no está en CoreMods');
    assert.deepStrictEqual(r.apartados, [{ nombre: 'Quebrantahuesos', donde: null, borrada: true }]);
    assert.strictEqual(fs.readFileSync(path.join(sg, ...rel.split('/')), 'utf8'), 'v2 del escuadron, nueva', 'la nueva, en Saved Games');
    assert.ok(!gp.entrada('qh').externo && gp.alDia('qh', v2), 'ya la lleva el launcher y está al día');

    // Si no acepta el aviso de permisos de Windows: error con la ruta y todo sigue como estaba.
    const dcs2 = path.join(raiz, 'DCS12');
    const enBazar = path.join(dcs2, 'Bazar', 'Liveries', 'FA-18C_hornet', 'Quebrantahuesos');
    fs.mkdirSync(enBazar, { recursive: true });
    fs.mkdirSync(path.join(dcs2, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(enBazar, 'description.lua'), 'v0 del escuadron, vieja');
    const sitios2 = sitiosDcs(path.join(dcs2, 'bin', 'DCS.exe'));
    const sg2 = path.join(raiz, 'SG12', 'DCS');
    const gn = new GestorMods({ dirDatos: path.join(raiz, 'datos-qh12'), borrarConPermisos: async () => { throw new Error('cancelado por el usuario'); } });
    await gn.cargar();
    gn.borrarRuta = sinPermiso(dcs2);
    const rn = await gn.sincronizar([v2], { savedGames: sg2, sitiosDcs: sitios2, obtenerLista: lista });
    assert.strictEqual(rn.errores.length, 1);
    assert.ok(rn.errores[0].includes(enBazar), rn.errores[0]);
    assert.ok(existe(enBazar) && gn.entrada('qh').externo && !gn.alDia('qh', v2), 'sigue la vieja y sigue saliendo «Actualización»');
    assert.ok(!existe(path.join(sg2, 'Liveries')), 'no deja la nueva a medias');

    // Igual a la publicada (misma huella): al día y no se toca.
    fs.writeFileSync(path.join(enBazar, 'description.lua'), 'v2 del escuadron, nueva');
    const gi = new GestorMods({ dirDatos: path.join(raiz, 'datos-qh13') });
    await gi.cargar();
    await gi.detectar([v2], { savedGames: sg2, sitiosDcs: sitios2, obtenerLista: lista });
    assert.ok(gi.entrada('qh').externo && gi.alDia('qh', v2), 'igual: al día');

    // Estado de la 2.2.5 (externa sin comparar): se vuelve a comprobar una vez.
    const datos14 = path.join(raiz, 'datos-qh14');
    fs.mkdirSync(datos14, { recursive: true });
    fs.writeFileSync(path.join(datos14, 'estado.json'), JSON.stringify({ mods: { qh: {
      seleccionado: true, decidido: true, activo: false, version: null, destino: '.', tipo: 'livery', externo: [enBazar],
    } } }));
    fs.writeFileSync(path.join(enBazar, 'description.lua'), 'v0 del escuadron, vieja');
    const gk = new GestorMods({ dirDatos: datos14 });
    await gk.cargar();
    assert.strictEqual(gk.alDia('qh', v2), true, 'así quedó con la 2.2.5');
    await gk.detectar([v2], { savedGames: sg2, sitiosDcs: sitios2, obtenerLista: lista });
    assert.strictEqual(gk.alDia('qh', v2), false, 'comprobada otra vez: «Actualización»');

    // Ajustes › «Borrar mis skins puestas a mano»: la lista con dónde está cada una. También la
    // copia vieja que quedó en la carpeta de DCS aunque el launcher ya lleve la suya en Saved
    // Games (DCS vería las dos). Al borrar, lo del launcher no se toca.
    const enBazarDup = path.join(dcs, 'Bazar', 'Liveries', 'FA-18C_hornet', 'Quebrantahuesos');
    fs.mkdirSync(enBazarDup, { recursive: true });
    fs.writeFileSync(path.join(enBazarDup, 'description.lua'), 'v0 del escuadron, vieja');
    const sitios1 = sitiosDcs(path.join(dcs, 'bin', 'DCS.exe'));
    const copias = await gp.copiasDelPiloto([v2], { savedGames: sg, sitiosDcs: sitios1, obtenerLista: lista });
    assert.deepStrictEqual(copias, [{ id: 'qh', rutas: [enBazarDup] }], 'solo la copia suelta, no la del launcher');
    const quedan = await gp.borrarCopias(copias, sg);
    assert.deepStrictEqual(quedan, []);
    assert.ok(!existe(enBazarDup) && existe(path.join(dcs, 'Bazar', 'Liveries', 'FA-18C_hornet')), 'solo su carpeta');
    assert.ok(gp.entrada('qh').version === '2' && existe(path.join(sg, ...rel.split('/'))), 'la del launcher sigue puesta');

    // Una puesta a mano en Saved Games: se lista y se borra; queda sin instalar.
    const sg3 = path.join(raiz, 'SG13', 'DCS');
    const suya = path.join(sg3, ...rel.split('/'));
    fs.mkdirSync(path.dirname(suya), { recursive: true });
    fs.writeFileSync(suya, 'la mía, retocada a mano');
    const gm = new GestorMods({ dirDatos: path.join(raiz, 'datos-qh15') });
    await gm.cargar();
    await gm.detectar([v2], { savedGames: sg3, obtenerLista: lista });
    const copias3 = await gm.copiasDelPiloto([v2], { savedGames: sg3, obtenerLista: lista });
    assert.deepStrictEqual(copias3, [{ id: 'qh', rutas: [path.dirname(suya)] }]);
    assert.deepStrictEqual(await gm.borrarCopias(copias3, sg3), []);
    assert.ok(!existe(path.dirname(suya)) && !gm.entrada('qh').propio && !gm.entrada('qh').version, 'borrada y sin instalar');
  }
  paso('skin vieja en la carpeta de DCS (CoreMods, Bazar): «Actualización», se borra con permisos y Ajustes lista y borra las puestas a mano');

  {
    // En la carpeta de DCS (CoreMods, Bazar, Mods): se reconocen pero el launcher no las toca.
    const dcs = path.join(raiz, 'DCS World');
    const sg = path.join(raiz, 'SG3', 'DCS');
    const enCore = path.join(dcs, 'CoreMods', 'aircraft', 'FA-18C', 'Liveries', 'FA-18C_hornet', 'VFA-88');
    const enBazar = path.join(dcs, 'Bazar', 'Liveries', 'UH-1H', 'BHELMA X 290');
    const enMods = path.join(dcs, 'Mods', 'tech', 'Range Targets');
    for (const d of [enCore, enBazar, enMods, path.join(dcs, 'bin')]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(enCore, 'casco.dds'), 'x');
    fs.writeFileSync(path.join(enBazar, 'piel.dds'), 'x');
    fs.writeFileSync(path.join(enMods, 'entry.lua'), "declare_plugin('476 vFG - Range Targets', {})");
    const { sitiosDcs } = require('../src/core/rutas');
    const sitios = sitiosDcs(path.join(dcs, 'bin', 'DCS.exe'));
    assert.deepStrictEqual(sitios, [dcs, path.join(dcs, 'Bazar'), path.join(dcs, 'CoreMods', 'aircraft', 'FA-18C')]);
    const base = { tipo: 'livery', destino: '.', version: '1', url: 'http://127.0.0.1:1/no' };
    const mods = [
      { ...base, id: 'vfa-88', nombre: 'VFA-88', muestra: { ruta: 'Liveries/FA-18C_hornet/VFA-88/casco.dds', tamano: 1 } },
      { ...base, id: 'bhelma', nombre: 'BHELMA X 290', muestra: { ruta: 'Liveries/UH-1H/BHELMA X 290/piel.dds', tamano: 1 } },
      { ...base, id: 'rango', nombre: '476RangeTargets', tipo: 'mod', muestra: { ruta: 'Mods/tech/476 vFG - Range Targets/entry.lua', tamano: 1 } },
    ];
    const gc = new GestorMods({ dirDatos: path.join(raiz, 'datos-core') });
    await gc.cargar();
    const r = await gc.sincronizar(mods, { savedGames: sg, sitiosDcs: sitios, obtenerLista: async () => null });
    assert.strictEqual(r.detectados.length, 3, r.detectados.join(' | '));
    assert.deepStrictEqual(r.errores, [], 'no intenta descargarlas');
    assert.deepStrictEqual(gc.entrada('vfa-88').externo, [enCore]);
    assert.deepStrictEqual(gc.entrada('bhelma').externo, [enBazar]);
    assert.deepStrictEqual(gc.entrada('rango').externo, [enMods], 'mod en la carpeta Mods de DCS, por su id');
    await gc.seleccionar('vfa-88', false);
    await gc.aplicarSeleccion(sg);
    assert.ok(existe(path.join(enCore, 'casco.dds')) && !existe(path.join(sg, 'Liveries')), 'ni la mueve ni la duplica en Saved Games');
    fs.rmSync(enCore, { recursive: true });
    await gc.seleccionar('vfa-88', true);
    const r2 = await gc.sincronizar(mods, { savedGames: sg, sitiosDcs: sitios, obtenerLista: async () => null });
    assert.strictEqual(gc.entrada('vfa-88').externo, undefined, 'si la quitan de CoreMods la gestiona el launcher');
    assert.strictEqual(r2.errores.length, 1, 'y la intenta descargar');

    // El icono de borrar de su ficha también la quita de la carpeta de DCS.
    await gc.borrarDelPc('bhelma', sg);
    assert.ok(!existe(enBazar) && existe(path.join(dcs, 'Bazar', 'Liveries', 'UH-1H')), 'solo su carpeta');
    assert.ok(!gc.entrada('bhelma').externo && gc.entrada('bhelma').seleccionado === false);
  }
  paso('skins y mods en la carpeta de DCS (CoreMods, Bazar, Mods): se reconocen y no se tocan');

  {
    const gx = new GestorMods({ dirDatos: path.join(raiz, 'datos-cancelar') });
    await gx.cargar();
    const lento = { id: 'lento', nombre: 'Lento', tipo: 'livery', destino: '.', version: '1', url: `${base}/lento`, sha256: null };
    const otro = { ...lento, id: 'otro', url: `${base}/releases/no-existe.zip` };
    await gx.seleccionar('lento', true);
    await gx.seleccionar('otro', true);
    const progresos = [];
    const pendiente = gx.sincronizar([lento, otro], { savedGames: saved, onProgreso: (p) => { progresos.push(p); if (p.recibido) gx.cancelar(); } });
    const r = await pendiente;
    assert.strictEqual(r.cancelado, true);
    assert.deepStrictEqual(r.errores, [], 'cancelar no es un error y no sigue con la siguiente');
    assert.strictEqual(gx.entrada('lento').version, null);
    assert.deepStrictEqual(fs.readdirSync(path.join(raiz, 'datos-cancelar', 'almacen', '.tmp')), [], 'sin restos de la descarga');
  }
  paso('cancelar una descarga la corta, limpia y no sigue con las demás');

  {
    const { escuadronDe, nombreEscuadron, iconoModulo } = require('../src/interfaz/escuadrones');
    const casos = {
      '2nd batallion AC Nomads': '2nd Bn 415th AR "NOMADS"',
      'BHELMA X 290': 'BHELMA X "HUEY"',
      'BHELTRA VII 454 1': 'BHELTRA VII "CHINOOK"',
      'F-16C BANDITS LOW VIS': '117th FS "BANDITS"',
      'Spain 161th c 16-72 QH HIGH VIS': 'ESC. 161 "QUEBRANTAHUESOS"',
      'Spain 161th c 16-95 Quebrantahuesos': 'ESC. 161 "QUEBRANTAHUESOS"',
      'USAF 41st TMS Iron Titans': '41st TMS "IRON TITANS"',
      'VFA-88 Angry Badgers CAG': 'VFA-88 "ANGRY BADGERS"',
      'Skin cualquiera': 'Otras',
    };
    for (const [nombre, esperado] of Object.entries(casos)) assert.strictEqual(escuadronDe(nombre), esperado, nombre);
    // La web manda la clave y su nombre interno: gana el de la página Escuadrones.
    assert.strictEqual(nombreEscuadron({ escuadron: 'BANDITS', escuadronNombre: 'Escuadrón Bandits' }), '117th FS "BANDITS"');
    assert.strictEqual(nombreEscuadron({ nombre: 'Skin cualquiera' }), 'Otras');
    assert.strictEqual(iconoModulo('F/A-18C Hornet'), 'modulos/f-18c.png');
    assert.strictEqual(iconoModulo('F-14B Tomcat'), 'modulos/f-14.png');
    assert.strictEqual(iconoModulo('CH-47F Chinook'), 'modulos/ch-47.png');
    assert.strictEqual(iconoModulo('Mi-8'), null);
    for (const f of fs.readdirSync(path.join(__dirname, '..', 'src', 'interfaz', 'modulos'))) assert.ok(/\.png$/.test(f));
    const { parcheEscuadron } = require('../src/interfaz/escuadrones');
    for (const nombre of Object.values(casos)) {
      assert.ok(existe(path.join(__dirname, '..', 'src', 'interfaz', parcheEscuadron(nombre))), `parche de ${nombre}`);
    }
    assert.strictEqual(parcheEscuadron('Otras'), 'emblema.png');
  }
  paso('escuadrón por nombre de skin e icono de módulo por avión');

  const { rutaSegura } = require('../src/core/repositorio');
  assert.ok(rutaSegura('Liveries/F-16C_50/x/a.dds'));
  for (const mala of ['../a', 'Liveries/../../x', '/etc/x', 'C:/x', '\\\\srv\\x', '']) assert.ok(!rutaSegura(mala), mala);
  const vm = validarManifest({ mods: [{ id: 'a', destino: '.', url: 'https://x/a.zip', version: '1', muestra: { ruta: '../../x', tamano: 5 } }] });
  assert.strictEqual(vm.mods[0].muestra, null);
  paso('listas de archivos: rutas fuera de Saved Games rechazadas');

  const { reparacionDcs } = require('../src/core/lanzador');
  const st = reparacionDcs('C:\\Program Files\\Eagle Dynamics\\DCS World\\bin-mt\\DCS.exe');
  assert.strictEqual(st.tipo, 'updater');
  assert.ok(/DCS World[\\/]bin[\\/]DCS_updater\.exe$/.test(st.exe), st.exe);
  assert.strictEqual(reparacionDcs('D:\\SteamLibrary\\steamapps\\common\\DCSWorld\\bin\\DCS.exe').tipo, 'steam');
  paso('reparar DCS: updater oficial o verificación de Steam');

  const { compararVersiones, versionMasNueva, versionDcsLocal } = require('../src/core/lanzador');
  assert.strictEqual(compararVersiones('2.9.34.31370', '2.9.33.31054.1'), 1);
  assert.strictEqual(compararVersiones('2.4.1.0', '2.4.1'), 0);
  assert.strictEqual(compararVersiones('sin', '1.0'), null);
  const html = '<a href="/en/news/changelog/release/2.9.9.2474/">x</a><a href="/en/news/changelog/release/2.9.34.31370/">y</a><a href="/en/news/changelog/release/2.9.33.31054.1/">z</a>';
  assert.strictEqual(versionMasNueva(html), '2.9.34.31370');
  assert.strictEqual(versionMasNueva('<html></html>'), null);
  const dcsFalso = path.join(raiz, 'DCS World');
  fs.mkdirSync(path.join(dcsFalso, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(dcsFalso, 'autoupdate.cfg'), JSON.stringify({ version: '2.9.33.31054.1' }));
  assert.strictEqual(versionDcsLocal(path.join(dcsFalso, 'bin', 'DCS.exe')), '2.9.33.31054.1');
  assert.strictEqual(versionDcsLocal('D:\\SteamLibrary\\steamapps\\common\\DCSWorld\\bin\\DCS.exe'), null);
  paso('versión de DCS: la instalada, la última publicada y cuál es más nueva');

  const { ordenDesinstalar } = require('../src/core/lanzador');
  const orden = ordenDesinstalar({ pid: '123; calc', datos: "C:\\Users\\O'Neil\\AppData\\Roaming\\Bandits Launcher", desinstalador: 'C:\\x\\Uninstall Bandits Launcher.exe' });
  assert.ok(orden.startsWith('Wait-Process -Id NaN'), 'el pid solo puede ser un número');
  assert.ok(orden.includes("-LiteralPath 'C:\\Users\\O''Neil\\AppData\\Roaming\\Bandits Launcher'"), 'rutas entre comillas simples escapadas');
  assert.ok(orden.indexOf('Uninstall') < orden.indexOf('Remove-Item'), 'primero el desinstalador, luego los datos');
  paso('desinstalar: espera a que se cierre, desinstala y borra solo sus datos');

  console.log('Cuenta del escuadrón');
  {
    const crypto = require('crypto');
    const { Cuenta, codigoVerificacion, crearPkce, urlsDeImagenes } = require('../src/core/cuenta');
    const b64 = (b) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

    const { verifier, challenge } = crearPkce();
    assert.ok(/^[A-Za-z0-9_-]{43,128}$/.test(verifier));
    assert.strictEqual(challenge, b64(crypto.createHash('sha256').update(verifier).digest()));
    paso('PKCE: verifier válido y challenge = base64url(sha256)');

    // Web falsa: guarda la respuesta del piloto por su state y comprueba el verifier
    // cuando el launcher pregunta (desde la 1.9.0 no hay vuelta a 127.0.0.1).
    const respuestas = new Map();
    let tokenValido = 'bndl_prueba';
    let peticionesLogout = 0;
    let webCaida = false;
    let peticionesDocs = 0;
    let canalPedido = null;
    const urlWebDocs = () => urlWeb;
    const web = http.createServer(async (req, res) => {
      const u = new URL(req.url, 'http://x');
      const json = (codigo, cuerpo) => { res.writeHead(codigo, { 'Content-Type': 'application/json' }); res.end(cuerpo ? JSON.stringify(cuerpo) : ''); };
      let cuerpo = '';
      for await (const t of req) cuerpo += t;
      if (u.pathname === '/api/launcher/voz') {
        if (req.headers.authorization !== `Bearer ${tokenValido}`) return json(401, { error: 'sesion' });
        canalPedido = JSON.parse(cuerpo).canal;
        return json(200, { version: 1, resultado: 'movido' });
      }
      if (u.pathname === '/api/launcher/token') {
        const b = JSON.parse(cuerpo);
        assert.ok(!b.code && !b.redirect_uri, 'solo state y verifier');
        const r = respuestas.get(b.state);
        if (!r) return json(400, { error: 'authorization_pending' });
        respuestas.delete(b.state);
        if (r.denegado) return json(400, { error: 'access_denied' });
        const vale = r.challenge === b64(crypto.createHash('sha256').update(b.code_verifier).digest());
        return vale ? json(200, { token: tokenValido, apodo: 'Dreig' }) : json(400, { error: 'invalid_grant' });
      }
      if (u.pathname === '/api/launcher/galeria') {
        return json(200, { version: 1, fotos: [{ url: 'https://s3.banditsesp.com/g/1.webp', autor: 'Dreig', avatar: 'https://banditsesp.com/a/1.png', piloto: true }, { url: 'https://s3.banditsesp.com/g/2.webp', autor: 'Otro', avatar: 'https://cdn.discordapp.com/x.png' }, { url: 'https://otro.com/x.png' }, { url: 'http://s3.banditsesp.com/inseguro.png' }] });
      }
      if (webCaida) return json(503);
      if (req.headers.authorization !== `Bearer ${tokenValido}`) return json(401, { error: 'unauthenticated' });
      if (u.pathname === '/api/launcher/hangar') {
        return json(200, { version: 1, mods: [
          { id: 'skin-bandits', nombre: 'Bandits Low Vis', categoria: 'skin', tipo: 'livery', destino: '.', version: '2026.12.14.1930', url: 'https://github.com/x/skin.zip', obligatorio: true,
            escuadron: 'BANDITS', escuadronNombre: 'Escuadrón Bandits', escuadronOrden: 2,
            fuerza: { clave: 'USAF', nombre: 'UNITED STATES AIR FORCE', orden: 1, pais: 'Estados Unidos', paisCodigo: 'US', logo: 'http://inseguro.png' }, imagenes: ['https://s3.banditsesp.com/hangar/fotos/a.webp', 'javascript:alert(1)'] },
          { id: 'srs', nombre: 'SRS', categoria: 'dependencia', tipo: 'instalador', ejecutable: 'SRS-AutoUpdater.exe', destino: '.', version: '2.4.1.0', url: 'https://github.com/x/srs.zip',
            ultimaVersion: '2.5.0.0', origen: { tipo: 'github', repo: 'ciribob/DCS-SimpleRadioStandalone' }, detectar: { programa: 'SimpleRadio' } },
        ] });
      }
      if (u.pathname === '/api/launcher/documentacion') {
        peticionesDocs++;
        const archivo = (id, nombre, contenido) => ({ id, nombre, tipo: 'application/pdf', tamano: contenido.length, sha256: crypto.createHash('sha256').update(contenido).digest('hex'), url: `${urlWebDocs()}/api/launcher/documentacion/archivo/${id}` });
        return json(200, { version: 1,
          manuales: [
            { id: 1, titulo: 'SOP F-16C', descripcion: 'Procedimientos', avion: 'F-16C Viper', carpetasDcs: ['F-16C_50'], portada: null, enlace: null, actualizado: '2026-12-16T10:00:00Z', archivos: [archivo(11, 'sop.pdf', '%PDF sop')] },
            { id: 2, titulo: 'Malo', archivos: [{ id: 12, nombre: 'x.pdf', tipo: 'application/pdf', tamano: 1, sha256: 'z', url: 'http://otro.com/x.pdf' }], carpetasDcs: ['..\\System32'] },
            { titulo: 'Sin id' },
            { id: 3, titulo: 'Cerrado', bloqueado: true, motivo: 'Al pasar el BCR 2', enlace: 'https://example.test/x', archivos: [archivo(13, 'c.pdf', '%PDF c')] },
          ],
          guias: [], piernografos: [], briefings: [{ id: 5, titulo: 'Op', inicio: '2026-12-20T19:00:00Z', pasada: false, apuntado: true, briefing: 'Hola', documentos: [{ titulo: 'Carta', url: 'javascript:alert(1)', tipo: 'link' }, { titulo: 'Bien', url: 'https://example.test/a.pdf', tipo: 'link' }], url: `${urlWebDocs()}/mission/5` }],
          cualificaciones: [{ plan: 'AQP', avion: 'F-16C', icono: null, programas: [{ nombre: 'BCR', documentos: [{ cualificacion: 1, nombre: 'BCR 1', estado: 'apto', titulo: 'BCR 1', url: 'https://docs.example.test/b1', privado: false }, { cualificacion: 2, nombre: 'BCR 2', estado: 'bloqueada', titulo: 'BCR 2', url: `${urlWebDocs()}/api/launcher/cualificacion/2`, privado: true }], bloqueadas: 2 }] }] });
      }
      if (u.pathname === '/api/launcher/documentacion/archivo/11') { res.writeHead(200); return res.end('%PDF sop'); }
      if (u.pathname === '/api/launcher/perfil') return json(200, { version: 1, piloto: { apodo: 'Dreig', avatar: 'https://cdn.discordapp.com/a.png' }, modulos: [{ nombre: 'F-16C', icono: 'https://banditsesp.com/i.png' }] });
      if (u.pathname === '/api/launcher/agradecimientos') return json(200, { version: 1, colaboradores: [{ apodo: 'Dreig', avatar: 'https://banditsesp.com/a/1.png' }, { avatar: 'https://banditsesp.com/a/2.png' }, null] });
      if (u.pathname === '/api/launcher/logout') { peticionesLogout++; return json(204); }
      json(404);
    });
    await new Promise((r) => web.listen(0, '127.0.0.1', r));
    const urlWeb = `http://127.0.0.1:${web.address().port}`;

    // «Navegador»: comprueba lo que pide el launcher y contesta como el piloto en la web.
    let abierto = null;
    const navegador = (modo) => async (url) => {
      const u = new URL(url);
      abierto = u;
      assert.strictEqual(u.origin + u.pathname, `${urlWeb}/launcher/autorizar`);
      assert.strictEqual(u.searchParams.get('code_challenge_method'), 'S256');
      assert.strictEqual(u.searchParams.get('redirect_uri'), null, 'sin 127.0.0.1');
      const state = u.searchParams.get('state');
      if (modo === 'espera') return;
      const contestar = () => respuestas.set(state, {
        challenge: modo === 'challenge-malo' ? 'x'.repeat(43) : u.searchParams.get('code_challenge'),
        denegado: modo === 'cancelar',
      });
      // El piloto tarda un poco en autorizar: el launcher pregunta varias veces.
      setTimeout(contestar, 40);
    };
    const cifrado = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`cifrado:${s}`), decryptString: (b) => b.toString().replace(/^cifrado:/, '') };
    const dirCuenta = path.join(raiz, 'cuenta');
    fs.mkdirSync(dirCuenta);
    const nueva = (modo) => new Cuenta({ web: urlWeb, dirDatos: dirCuenta, cifrado, abrirNavegador: navegador(modo), intervaloMs: 15 });

    const c = nueva('bien');
    let codigoVisto = null;
    assert.deepStrictEqual(await c.iniciarSesion((codigo) => { codigoVisto = codigo; }), { conectado: true, apodo: 'Dreig', esperando: false, codigo: null });
    assert.strictEqual(codigoVisto, codigoVerificacion(abierto.searchParams.get('state')));
    assert.strictEqual(codigoVerificacion('estado-de-prueba-1234'), '720 909', 'el mismo código que calcula la web');
    assert.ok(fs.readFileSync(path.join(dirCuenta, 'cuenta.bin'), 'utf8').startsWith('cifrado:'), 'el token se guarda cifrado');
    const otraVez = nueva('bien');
    await otraVez.cargar();
    assert.strictEqual(otraVez.estado().conectado, true, 'la sesión sigue al reabrir el launcher');
    paso('iniciar sesión: navegador, código de verificación, espera con state + PKCE y token cifrado en disco');

    const perfil = await otraVez.perfil();
    assert.strictEqual(perfil.piloto.apodo, 'Dreig');
    assert.deepStrictEqual([...urlsDeImagenes(perfil)], ['https://cdn.discordapp.com/a.png', 'https://banditsesp.com/i.png']);
    assert.ok(urlsDeImagenes({ cualificaciones: { evaluaciones: [{ evaluadorAvatar: 'https://cdn.discordapp.com/e.png' }] } }).has('https://cdn.discordapp.com/e.png'), 'la foto del evaluador también');
    paso('perfil con el token y solo sus imágenes permitidas');

    // Los créditos de Ajustes: la lista de Colaboradores sale siempre de la web.
    assert.deepStrictEqual(await otraVez.agradecimientos(), [{ apodo: 'Dreig', avatar: 'https://banditsesp.com/a/1.png' }], 'sin las filas sin apodo');
    await assert.rejects(new Cuenta({ web: urlWeb, dirDatos: dirCuenta, cifrado, abrirNavegador: () => {} }).agradecimientos(), (e) => e.codigo === 'sin-sesion');
    paso('agradecimientos: Colaboradores, solo con sesión');

    // La sala de «Servidor»: entrar a la voz y el enlace que se abre en Discord.
    const { imagenesSala, enlaceCanal } = require('../src/core/sala');
    assert.deepStrictEqual(await otraVez.entrarVoz('111111111111111111'), { version: 1, resultado: 'movido' });
    assert.strictEqual(canalPedido, '111111111111111111');
    await assert.rejects(new Cuenta({ web: urlWeb, dirDatos: dirCuenta, cifrado, abrirNavegador: () => {} }).entrarVoz('1'), (e) => e.codigo === 'sin-sesion');
    assert.strictEqual(enlaceCanal('222222222222222222', '111111111111111111', 'aBc-123', true), 'discord://-/invite/aBc-123', 'con invitación se entra en el canal');
    assert.strictEqual(enlaceCanal('222222222222222222', '111111111111111111', 'aBc-123', false), 'https://discord.gg/aBc-123');
    assert.strictEqual(enlaceCanal('222222222222222222', '111111111111111111', '../x', true), 'discord://-/channels/222222222222222222/111111111111111111', 'solo códigos de invitación');
    assert.strictEqual(enlaceCanal('222222222222222222', '111111111111111111', null, true), 'discord://-/channels/222222222222222222/111111111111111111');
    assert.strictEqual(enlaceCanal('222222222222222222', '111111111111111111', undefined, false), 'https://discord.com/channels/222222222222222222/111111111111111111');
    assert.strictEqual(enlaceCanal('222222222222222222', '1/../../x', null, true), null, 'solo identificadores de Discord');
    assert.deepStrictEqual(imagenesSala(null), []);
    assert.deepStrictEqual(imagenesSala({
      pilotos: [{ avatar: 'a', icono: 'i' }, { avatar: 'a', icono: null }],
      categorias: [{ actividades: [{ grupos: [{ pilotos: [{ avatar: 'b' }] }] }, { grupos: [] }] }],
      voz: { canales: [{ gente: [{ avatar: 'c' }] }] },
    }), ['a', 'i', 'b', 'c']);
    // La barra lateral no puede volver a tener alto fijo: en los portátiles, Ajustes se quedaba fuera de la pantalla.
    const cssBarra = fs.readFileSync(path.join(__dirname, '../src/interfaz/estilos.css'), 'utf8');
    assert.match(cssBarra, /\.rail-btn \{[^}]*flex: 0 1 62px; min-height: 0;/, 'los botones de la barra encogen');
    paso('servidor: entrar a la voz con la sesión, enlace de Discord e imágenes de la sala');

    // Hangar: de la web y solo con sesión; sin sesión, bloqueado y SIN sincronizar.
    const { leerHangar, fotosGaleria, extrasHangar, leerValores } = require('../src/core/hangar');
    const sinSesion = await leerHangar(new Cuenta({ web: urlWeb, dirDatos: dirCuenta, cifrado, abrirNavegador: () => {} }), validarManifest);
    assert.strictEqual(sinSesion.manifest.bloqueado, true);
    assert.strictEqual(sinSesion.manifest.listo, false, 'sin sesión no se sincroniza (borraría lo instalado)');
    const h = await leerHangar(otraVez, validarManifest);
    assert.strictEqual(h.manifest.listo, true);
    assert.deepStrictEqual(h.manifest.mods.map((m) => [m.id, m.categoria, m.obligatorio]), [['skin-bandits', 'skin', true], ['srs', 'dependencia', false]]);
    assert.deepStrictEqual(h.manifest.mods[0].imagenes, ['https://s3.banditsesp.com/hangar/fotos/a.webp'], 'solo fotos https');
    assert.strictEqual(h.manifest.mods[0].escuadronNombre, 'Escuadrón Bandits');
    // Orden y fuerza de la web: pasan la validación (el logo sin https se descarta).
    assert.strictEqual(h.manifest.mods[0].escuadronOrden, 2);
    assert.deepStrictEqual([h.manifest.mods[0].fuerza.pais, h.manifest.mods[0].fuerza.paisCodigo, h.manifest.mods[0].fuerza.logo], ['Estados Unidos', 'US', null]);
    assert.strictEqual(h.manifest.mods[1].ultimaVersion, '2.5.0.0');
    assert.strictEqual(h.manifest.mods[1].origen.url, 'https://github.com/ciribob/DCS-SimpleRadioStandalone/releases');
    assert.deepStrictEqual(h.manifest.mods[1].detectar, { programa: 'SimpleRadio' });
    webCaida = true;
    const caido = await leerHangar(otraVez, validarManifest);
    assert.strictEqual(caido.sinConexion, true);
    assert.strictEqual(caido.manifest.listo, true, 'sin conexión: el último hangar que se vio');
    assert.strictEqual(caido.manifest.mods.length, 2);
    webCaida = false;
    assert.deepStrictEqual(extrasHangar({ tipo: 'livery' }).categoria, 'skin', 'el manifest viejo de GitHub también vale');
    assert.strictEqual(extrasHangar({ origen: { tipo: 'github', repo: 'x/y"><script>' } }).origen.url, null);
    paso('hangar: de la web con sesión, bloqueado sin ella, caché sin conexión y campos limpios');

    const fotos = await fotosGaleria(otraVez, (u) => new URL(u).hostname.endsWith('banditsesp.com'));
    assert.deepStrictEqual(fotos, [
      { url: 'https://s3.banditsesp.com/g/1.webp', autor: 'Dreig', avatar: 'https://banditsesp.com/a/1.png', piloto: true },
      // Un avatar de un host no permitido se descarta, pero la foto se queda.
      { url: 'https://s3.banditsesp.com/g/2.webp', autor: 'Otro', avatar: null, piloto: false },
    ]);
    paso('carrusel: fotos de la galería de la web, solo https y de hosts permitidos');

    const valores = leerValores([
      'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{ABC}',
      '    DisplayName    REG_SZ    DCS-SimpleRadio Standalone',
      '    DisplayVersion    REG_SZ    2.1.0.6',
      '',
      'Fin de la búsqueda: 1 coincidencias.',
    ].join('\r\n'));
    assert.strictEqual(valores.length, 1);
    assert.deepStrictEqual(valores[0].valores, { DisplayName: 'DCS-SimpleRadio Standalone', DisplayVersion: '2.1.0.6' });
    paso('dependencias: lee la versión instalada del registro de Windows');

    // Docs (1.10.0): la lista de la web, validada, y los archivos en caché por su sha.
    {
      const { validarDocumentacion, CacheDocumentos } = require('../src/core/documentacion');
      const datos = validarDocumentacion(await otraVez.documentacion(), urlWeb);
      assert.deepStrictEqual(datos.manuales.map((d) => d.titulo), ['SOP F-16C', 'Malo', 'Cerrado'], 'sin id: fuera');
      // Bloqueado desde la web: se ve, pero sin nada que abrir, descargar ni añadir.
      const cerrado = datos.manuales[2];
      assert.ok(cerrado.bloqueado && cerrado.motivo === 'Al pasar el BCR 2' && !cerrado.archivos.length && !cerrado.enlace);
      assert.ok(!datos.manuales[0].bloqueado && datos.manuales[0].motivo === null);
      const [bcr1, bcr2] = datos.cualificaciones[0].programas[0].documentos;
      assert.ok(!bcr1.bloqueado && bcr1.url, 'la aprobada se abre');
      assert.ok(bcr2.bloqueado && bcr2.url === null && bcr2.nombre === 'BCR 2', 'la siguiente bloqueada se ve, sin enlace');
      assert.deepStrictEqual(datos.manuales[1].archivos, [], 'un archivo de otro sitio se descarta');
      assert.deepStrictEqual(datos.manuales[1].carpetasDcs, [], 'una carpeta que sale de Kneeboard se descarta');
      assert.deepStrictEqual(datos.briefings[0].documentos.map((d) => d.titulo), ['Bien'], 'solo enlaces https');
      assert.strictEqual(datos.cualificaciones[0].programas[0].bloqueadas, 2);

      const cache = new CacheDocumentos({ dir: path.join(raiz, 'docs-cache') });
      const archivo = datos.manuales[0].archivos[0];
      let descargas = 0;
      const descargar = async (url) => { descargas++; return otraVez.descargarArchivo(url); };
      const ruta = await cache.obtener(archivo, descargar);
      assert.strictEqual(fs.readFileSync(ruta, 'utf8'), '%PDF sop');
      assert.strictEqual(await cache.obtener(archivo, descargar), ruta);
      assert.strictEqual(descargas, 1, 'la segunda vez sale de la caché');
      const malo = { ...archivo, id: 99, sha256: 'a'.repeat(64) };
      await assert.rejects(cache.obtener(malo, descargar), /no coincide/);
      assert.ok(!fs.existsSync(cache.ruta(malo)), 'lo que no cuadra no se queda');
      await assert.rejects(otraVez.descargarArchivo('https://otro.com/a.pdf'), /web del escuadrón/);
      await cache.podar([]);
      assert.ok(!fs.existsSync(ruta), 'podar quita lo que ya no está en la lista');
      paso('docs: la lista se valida y los archivos se guardan en caché comprobando su sha');
    }

    if (process.platform === 'win32') {
      const { versionesInstaladas, versionDeExe } = require('../src/core/hangar');
      const dep = { id: 'tacview', nombre: 'Tacview', categoria: 'dependencia', detectar: { programa: 'NoExisteBanditsXYZ' } };
      assert.deepStrictEqual(await versionesInstaladas([dep]), { tacview: null }, 'sin ruta indicada: no instalado');
      const exe = process.execPath; // node.exe: un .exe real con su versión en el archivo
      assert.deepStrictEqual(await versionesInstaladas([dep], { tacview: exe }, async () => '1.9.4'),
        { tacview: { nombre: 'Tacview', version: '1.9.4', manual: true, ruta: exe } });
      assert.deepStrictEqual(await versionesInstaladas([dep], { tacview: path.join(dirCuenta, 'no-esta.exe') }), { tacview: null }, 'si el .exe ya no está, vuelve a «No instalado»');
      assert.match(await versionDeExe(exe), /^\d+\.\d+/, 'la versión sale del propio .exe');
      paso('dependencias: la ruta que indica el piloto cuenta si el registro no lo encuentra');
    }

    let cambios = 0;
    const avisa = new Cuenta({ web: urlWeb, dirDatos: path.join(dirCuenta, 'avisa'), cifrado, abrirNavegador: navegador('bien'), alCambiar: () => cambios++, intervaloMs: 15 });
    fs.mkdirSync(path.join(dirCuenta, 'avisa'));
    await avisa.iniciarSesion();
    await avisa.cerrarSesion();
    assert.strictEqual(cambios, 2, 'al entrar y al salir se vuelve a leer el hangar');
    paso('entrar y salir avisan para refrescar el hangar');
    peticionesLogout = 0;

    await assert.rejects(nueva('cancelar').iniciarSesion(), (e) => e.codigo === 'cancelado');
    await assert.rejects(nueva('challenge-malo').iniciarSesion(), (e) => e.codigo === 'rechazado');
    const esperando = nueva('espera');
    const promesa = esperando.iniciarSesion();
    await new Promise((r) => setTimeout(r, 80));
    assert.strictEqual(esperando.estado().esperando, true, 'sin respuesta en la web, sigue esperando');
    assert.match(esperando.estado().codigo, /^\d{3} \d{3}$/);
    esperando.cancelar();
    await assert.rejects(promesa, (e) => e.codigo === 'cancelado');
    assert.strictEqual(esperando.estado().esperando, false);
    paso('cancelar en la web, PKCE que no cuadra y cancelar en el launcher');

    tokenValido = 'bndl_otro'; // quitado desde la web
    await assert.rejects(otraVez.perfil(), (e) => e.codigo === 'sin-sesion');
    assert.strictEqual(otraVez.estado().conectado, false);
    assert.ok(!existe(path.join(dirCuenta, 'cuenta.bin')), 'con un 401 se olvida la sesión');
    paso('sesión quitada desde la web: el launcher la olvida');

    tokenValido = 'bndl_prueba';
    const cerrar = nueva('bien');
    await cerrar.iniciarSesion();
    await cerrar.cerrarSesion();
    assert.strictEqual(peticionesLogout, 1);
    assert.ok(!existe(path.join(dirCuenta, 'cuenta.bin')));
    paso('cerrar sesión: avisa a la web y borra el token del PC');

    web.close();
  }

  console.log('Avisos y perfil para el panel');
  {
    // El cuadro de «se ha actualizado»: qué se cuenta y cuántas veces.
    const { avisosDeMods, marcarVistos, UN_DIA } = require('../src/core/avisos-mods');
    const sg = path.join(raiz, 'avisos', 'DCS');
    fs.mkdirSync(sg, { recursive: true });
    fs.mkdirSync(path.join(repo, '_zips'), { recursive: true });
    const version = (id, v, extra = {}) => {
      zipMinimo(path.join(repo, '_zips', `${id}-${v}.zip`), `Liveries/F-16C_50/${id}/description.lua`, `v${v}`);
      return { id, nombre: `Skin ${id}`, avion: 'F-16C', tipo: 'livery', categoria: 'skin', destino: '.', version: v, tamano: 10, url: `${base}/releases/${id}-${v}.zip`, ...extra };
    };
    const ga = new GestorMods({ dirDatos: path.join(raiz, 'avisos', 'datos') });
    await ga.cargar();
    const de = (mods, ahora) => avisosDeMods(mods, ga, ahora).map((a) => [a.id, a.estado, a.de, a.a]);
    const uno = [version('uno', '1'), version('dos', '1')];
    await ga.sincronizar(uno, { savedGames: sg });
    await ga.seleccionar('uno', true);
    await ga.sincronizar(uno, { savedGames: sg });
    assert.deepStrictEqual(de(uno), [], 'recién instalada: no es una actualización, y la que no tiene no cuenta');

    const nuevas = [version('uno', '2'), version('dos', '2')];
    assert.deepStrictEqual(de(nuevas), [['uno', 'pendiente', '1', '2']], 'solo la instalada');
    const t0 = Date.now();
    await marcarVistos(ga, avisosDeMods(nuevas, ga, t0), { ahora: t0 });
    assert.deepStrictEqual(de(nuevas, t0 + 1000), [], 'cerrado: no sale en cada arranque');
    assert.deepStrictEqual(de(nuevas, t0 + UN_DIA), [['uno', 'pendiente', '1', '2']], 'sigue sin instalar al día siguiente: se recuerda');
    await ga.sincronizar(nuevas, { savedGames: sg });
    assert.deepStrictEqual(de(nuevas, t0 + 1000), [], 'ya se le dijo: al instalarse no se repite');

    // Actualizada sola por el launcher: se cuenta una vez, también si se cerró sin verlo.
    const terceras = [version('uno', '3'), version('dos', '3')];
    await ga.sincronizar(terceras, { savedGames: sg });
    const otra = new GestorMods({ dirDatos: path.join(raiz, 'avisos', 'datos') });
    await otra.cargar();
    const hechas = avisosDeMods(terceras, otra);
    assert.deepStrictEqual(hechas.map((a) => [a.id, a.estado, a.de, a.a]), [['uno', 'hecha', '2', '3']], 'sobrevive a cerrar el launcher');
    await marcarVistos(otra, hechas);
    assert.deepStrictEqual(avisosDeMods(terceras, otra), []);
    assert.deepStrictEqual(avisosDeMods(terceras, otra, Date.now() + 30 * UN_DIA), [], 'instalada y dicha: nunca más');

    // Con DCS abierto solo se avisa de que espera: cuando se instale, sí se dice.
    const cuartas = [version('uno', '4')];
    await marcarVistos(otra, avisosDeMods(cuartas, otra), { dcsAbierto: true });
    assert.deepStrictEqual(avisosDeMods(cuartas, otra), [], 'no se repite el mismo día');
    await otra.sincronizar(cuartas, { savedGames: sg });
    assert.deepStrictEqual(avisosDeMods(cuartas, otra).map((a) => a.estado), ['hecha']);

    // Desactivada, un programa (SRS) o sin catálogo: nada.
    await otra.seleccionar('uno', false);
    const quintas = [version('uno', '5')];
    assert.deepStrictEqual(avisosDeMods(quintas, otra), []);
    await otra.seleccionar('uno', true);
    assert.deepStrictEqual(avisosDeMods([{ ...quintas[0], categoria: 'dependencia' }], otra), []);
    assert.deepStrictEqual(avisosDeMods([], otra), []);

    // Puesta a mano y de otra versión: se avisa aunque no se sepa cuál era.
    otra.estado.mods.uno = { seleccionado: true, decidido: true, version: null, propio: { piezas: ['x'], igual: false, version: '5' } };
    assert.deepStrictEqual(avisosDeMods(quintas, otra).map((a) => [a.estado, a.de]), [['pendiente', null]]);
    paso('mods actualizados: se avisa una vez por versión, y al día siguiente si sigue sin instalar');
  }

  {
    // Los cuadros que salen solos: de uno en uno y nunca encima de otro.
    const { ColaDeCuadros, textosCuadro, cambioDeVersion } = require('../src/interfaz/avisos-mods');
    const orden = [];
    let libre = false;
    const cierres = [];
    const cuadro = (n) => () => { orden.push(n); libre = false; return new Promise((r) => cierres.push(() => { libre = true; r(); })); };
    const respirar = () => new Promise((r) => setTimeout(r, 5));
    const cola = new ColaDeCuadros(() => libre);
    cola.poner(cuadro('mods'));
    cola.poner(cuadro('otro'));
    await respirar();
    assert.deepStrictEqual(orden, [], 'hay otro cuadro abierto, o el launcher se está actualizando: espera');
    libre = true;
    cola.revisar();
    cola.revisar();
    await respirar();
    assert.deepStrictEqual(orden, ['mods'], 'solo uno aunque se avise dos veces');
    cierres.shift()();
    await respirar();
    assert.deepStrictEqual(orden, ['mods', 'otro'], 'al cerrarse el primero sale el siguiente');
    cierres.shift()();
    await respirar();
    cola.poner(() => { throw new Error('roto'); });
    cola.poner(cuadro('sigue'));
    await respirar();
    assert.deepStrictEqual(orden, ['mods', 'otro', 'sigue'], 'uno que falla no atasca la cola');

    const p = (estado, extra = {}) => ({ id: estado, nombre: 'MOD BANDITS', estado, tipo: 'mod', tamano: 1, ...extra });
    assert.deepStrictEqual(textosCuadro([p('hecha')], {}).botones.map((b) => b[1]), ['Entendido']);
    assert.deepStrictEqual(textosCuadro([p('hecha'), p('pendiente')], {}).botones.map((b) => b[1]), ['Más tarde', 'Actualizar ahora']);
    const pobit = { ...p('instalador'), nombre: 'F-16V PoBit', tipo: 'instalador' };
    const solo = textosCuadro([pobit], {});
    assert.deepStrictEqual([solo.titulo, solo.botones.map((b) => b[1])], ['Hay una versión nueva', ['Entendido']], 'el launcher no lo instala: no lo ofrece');
    assert.match(solo.texto, /^F-16V PoBit se actualiza en su propio instalador/);
    const dos = textosCuadro([p('hecha'), pobit], {});
    assert.strictEqual(dos.titulo, 'Hay versiones nuevas', 'no «instaladas»: PoBit no lo está');
    assert.match(dos.texto, /ya ha actualizado MOD BANDITS\. F-16V PoBit/);
    const volando = textosCuadro([p('pendiente')], { dcsAbierto: true });
    assert.deepStrictEqual(volando.botones.map((b) => b[1]), ['Entendido'], 'con DCS abierto no se ofrece instalar');
    assert.match(volando.texto, /DCS está abierto/);
    assert.strictEqual(cambioDeVersion('2026.12.13.1200', '2026.12.25.1831', (v) => (v.includes('.13.') ? '13 dic' : '25 dic')), '13 dic → 25 dic');
    assert.strictEqual(cambioDeVersion(null, '2', (v) => `v${v}`), 'v2');
    assert.strictEqual(cambioDeVersion('2026.12.25.0900', '2026.12.25.1831', () => '25 dic'), '25 dic', 'dos en el mismo día: no «25 dic → 25 dic»');
    paso('cuadros: en cola, nunca superpuestos, y con DCS abierto no se ofrece instalar');
  }

  {
    // Los datos del perfil que lee el Panel BANDITS dentro de DCS.
    const { PerfilPanel, datosDelPerfil } = require('../src/core/perfil-panel');
    const perfil = {
      version: 2,
      piloto: { id: 77, apodo: 'Ñandú', nombreReal: 'No Debe Salir', avatar: 'https://banditsesp.com/a.webp', situacion: { clave: 'active', texto: 'Activo' }, mando: true, perfilUrl: 'https://banditsesp.com/profile/77' },
      cifras: { horas: 123.4 },
      historial: [{ escuadron: 'Titans' }, { escuadron: 'BANDITS' }, { escuadron: 'Bandits' }, { escuadron: 'INVITADOS' }],
      cualificaciones: { evaluaciones: [
        { nombre: 'BCR 2', aeronave: { nombre: 'F-16C' }, resultado: { clave: 'repetir' } },
        { nombre: 'BCR 1', aeronave: { nombre: 'F-16C' }, resultado: { clave: 'apto' } },
        { nombre: 'BCR 2', aeronave: { nombre: 'F-16C' }, resultado: { clave: 'apto' } },
        { nombre: 'BCR 1', aeronave: null, resultado: { clave: 'apto' } },
      ] },
    };
    const cuando = new Date('2026-12-26T12:00:00Z');
    assert.deepStrictEqual(datosDelPerfil(perfil, cuando), {
      v: 1, nombre: 'Ñandú', escuadron: '117th FS "BANDITS"', escuadron_clave: 'bandits', rango: 'Mando', estado: 'Activo', horas: 123.4,
      cualificaciones: ['BCR 1 · F-16C', 'BCR 1'], actualizado: '2026-12-26T12:00:00.000Z',
    }, 'solo lo del contrato, sin nombre real ni ids; una repetida después no cuenta');
    assert.deepStrictEqual(datosDelPerfil({ piloto: { apodo: 'Solo' } }, cuando), { v: 1, nombre: 'Solo', actualizado: '2026-12-26T12:00:00.000Z' }, 'lo que no se tiene se omite');

    const sg = path.join(raiz, 'perfil', 'DCS');
    const dir = path.join(sg, 'Config', 'BanditsPanel');
    const conMod = () => { fs.mkdirSync(path.dirname(path.join(sg, GANCHO)), { recursive: true }); fs.writeFileSync(path.join(sg, GANCHO), '-- panel'); };
    const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
    let conectado = true;
    let falla = false;
    const conversiones = [];
    const panel = new PerfilPanel({
      conectado: () => conectado,
      leerImagen: async (u) => Buffer.from(u),
      aPng: async (datos, modo) => { conversiones.push(modo); if (falla) throw new Error('imagen rota'); return PNG; },
      margenMs: 200,
    });
    const archivos = () => (existe(dir) ? fs.readdirSync(dir).sort() : []);
    await panel.poner(sg, perfil);
    assert.deepStrictEqual(archivos(), [], 'sin el MOD BANDITS no se escribe nada');
    conMod();
    await panel.sincronizar(sg);
    assert.deepStrictEqual(archivos(), ['avatar.png', 'escuadron.png', 'perfil.json'], 'al instalar el mod, con el perfil que ya se tenía');
    assert.deepStrictEqual(conversiones, ['cubrir', 'encajar']);
    const escrito = JSON.parse(fs.readFileSync(path.join(dir, 'perfil.json'), 'utf8'));
    assert.strictEqual(escrito.nombre, 'Ñandú');
    // Sin la fecha: sus milisegundos pueden llevar un 77.
    assert.ok(!/77|No Debe Salir|https?:/.test(JSON.stringify({ ...escrito, actualizado: '' })), 'ni id, ni nombre real, ni enlaces');
    assert.ok(fs.readFileSync(path.join(dir, 'avatar.png')).equals(PNG));
    await panel.sincronizar(sg);
    assert.strictEqual(conversiones.length, 2, 'si no cambia nada no se vuelve a convertir');

    // Lo que falle se queda sin poner, sin lanzar nada: ni una imagen rota ni una que no contesta.
    falla = true;
    await panel.poner(sg, { ...perfil, piloto: { ...perfil.piloto, apodo: 'Otro', avatar: 'https://banditsesp.com/b.webp' } });
    assert.deepStrictEqual(archivos(), ['escuadron.png', 'perfil.json'], 'el avatar viejo no se queda con el perfil nuevo');
    const lento = new PerfilPanel({ conectado: () => true, leerImagen: async () => PNG, aPng: () => new Promise(() => {}), margenMs: 30 });
    await lento.poner(sg, perfil);
    assert.deepStrictEqual(archivos(), ['perfil.json']);
    fs.writeFileSync(path.join(raiz, 'perfil', 'archivo'), 'no es una carpeta');
    await lento.poner(path.join(raiz, 'perfil', 'archivo'), perfil);
    await lento.poner('', perfil);

    // Sin sesión, o sin el mod, los tres fuera; lo que guarde ahí el propio panel no se toca.
    falla = false;
    await panel.poner(sg, perfil);
    fs.writeFileSync(path.join(dir, 'otro.lua'), 'del panel');
    conectado = false;
    await panel.sincronizar(sg);
    assert.deepStrictEqual(archivos(), ['otro.lua']);
    fs.rmSync(path.join(dir, 'otro.lua'));
    conectado = true;
    await panel.poner(sg, perfil);
    assert.strictEqual(archivos().length, 3);

    // El gestor avisa cada vez que pone o quita mods.
    let avisos = 0;
    const gp = new GestorMods({ dirDatos: path.join(raiz, 'perfil', 'datos'), alCambiarPanel: (donde) => { avisos++; return panel.sincronizar(donde); } });
    await gp.cargar();
    gp.estado.mods['mod-bandits'] = { seleccionado: true, version: null, tipo: 'mod', propio: { piezas: [GANCHO], igual: true, version: '1' } };
    await gp.aplicarSeleccion(sg);
    assert.ok(avisos > 0 && archivos().length === 3);
    await gp.borrarDelPc('mod-bandits', sg);
    await panel.listo();
    assert.deepStrictEqual(archivos(), [], 'al quitar el mod se van');
    paso('perfil para el panel: solo con el mod y la sesión, sin datos privados, y nada de lo que falle molesta');
  }

  {
    // Las fotos de los que están en el servidor, para el Panel BANDITS.
    const { FotosPanel } = require('../src/core/fotos-panel');
    const sg = path.join(raiz, 'fotos', 'DCS');
    const dir = path.join(sg, 'Config', 'BanditsPanel');
    const lista = () => JSON.parse(fs.readFileSync(path.join(dir, 'pilotos.json'), 'utf8'));
    const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
    const WEB = 'https://banditsesp.com/storage';
    let conectado = true;
    let sala = { pilotos: [
      { nombre: 'Ñandú', dcs: 'BND | Nandu', avatar: `${WEB}/a.webp`, avion: 'F-16C' },
      { nombre: 'Gallo', avatar: `${WEB}/b.webp` },
      { nombre: 'De fuera', avatar: 'https://banditsesp.com/images/emblem.png' },
      { nombre: 'Rara', avatar: 'file:///C:/x.png' },
      { nombre: 'Rota', avatar: `${WEB}/rota.webp` },
    ] };
    const pedidas = [];
    const fotos = new FotosPanel({
      conectado: () => conectado,
      leerServidor: async () => { if (!sala) throw new Error('sin red'); return { sala }; },
      leerImagen: async (u) => { pedidas.push(u); if (u.includes('rota')) throw new Error('404'); return Buffer.from(u); },
      aPng: async (datos, modo, lado) => { assert.deepStrictEqual([modo, lado], ['cubrir', 96]); return PNG; },
      margenMs: 200,
    });
    await fotos.actualizar(sg);
    assert.ok(!existe(dir), 'sin el MOD BANDITS no se escribe nada');
    fs.mkdirSync(path.dirname(path.join(sg, GANCHO)), { recursive: true });
    fs.writeFileSync(path.join(sg, GANCHO), '-- panel');
    await fotos.actualizar(sg);
    const [a, b] = lista().pilotos;
    assert.strictEqual(lista().v, 1);
    assert.deepStrictEqual(lista().pilotos.map((p) => [p.nombre, p.dcs]), [['Ñandú', 'BND | Nandu'], ['Gallo', undefined]], 'ni el emblema de quien no tiene foto, ni la que falla, ni lo que no sea https');
    assert.ok(/^[0-9a-f]{16}\.png$/.test(a.foto) && a.foto !== b.foto, 'el panel solo acepta nombres de letras y números');
    assert.ok(fs.readFileSync(path.join(dir, 'pilotos', a.foto)).equals(PNG));

    // Quien se va no pierde la foto, quien entra se suma, y ninguna se baja dos veces.
    sala = { pilotos: [{ nombre: 'Nuevo', avatar: `${WEB}/c.webp` }, { nombre: 'Gallo', avatar: `${WEB}/b.webp` }] };
    await fotos.actualizar(sg);
    assert.deepStrictEqual(lista().pilotos.map((p) => p.nombre), ['Ñandú', 'Nuevo', 'Gallo']);
    assert.strictEqual(pedidas.length, new Set(pedidas).size);
    for (const caida of [null, { pilotos: null }]) {
      sala = caida;
      await fotos.actualizar(sg);
      assert.strictEqual(lista().pilotos.length, 3, 'si la web no contesta se quedan las que había');
    }

    // Al cerrar DCS, o sin sesión, fuera; lo demás de esa carpeta no se toca.
    fs.writeFileSync(path.join(dir, 'perfil.json'), '{}');
    await fotos.quitar(sg);
    assert.deepStrictEqual(fs.readdirSync(dir), ['perfil.json']);
    sala = { pilotos: [{ nombre: 'Gallo', avatar: `${WEB}/b.webp` }] };
    await fotos.actualizar(sg);
    assert.strictEqual(lista().pilotos.length, 1);
    conectado = false;
    await fotos.actualizar(sg);
    assert.deepStrictEqual(fs.readdirSync(dir), ['perfil.json']);
    await fotos.actualizar('');
    paso('fotos para el panel: las de los que están en el servidor, una sola vez cada una, y fuera al cerrar');
  }

  {
    // El programa de las Meta Quest: dos carpetas y dos nombres posibles.
    const { buscarMetaLink } = require('../src/core/meta-link');
    const PF = 'C:\\Program Files';
    const en = (...rutas) => (r) => rutas.includes(r);
    const viejo = `${PF}\\Oculus\\Support\\oculus-client\\OculusClient.exe`;
    const nuevo = `${PF}\\Meta Horizon\\Support\\oculus-client\\Client.exe`;
    const otroDisco = 'D:\\Oculus\\Support\\oculus-client\\OculusClient.exe';
    assert.strictEqual(buscarMetaLink({ ProgramFiles: PF }, en(viejo)), viejo);
    assert.strictEqual(buscarMetaLink({ ProgramFiles: PF }, en(viejo, nuevo)), nuevo, 'si están las dos, la nueva');
    assert.strictEqual(buscarMetaLink({ ProgramFiles: PF, OculusBase: 'D:\\Oculus\\' }, en(viejo, otroDisco)), otroDisco, 'la carpeta que eligió al instalarlo');
    assert.strictEqual(buscarMetaLink({}, () => false), '', 'si no está, lo elige el piloto');
    paso('Meta Quest: encuentra el programa de Oculus con el nombre viejo y con el nuevo');
  }

  servidor.closeAllConnections();
  servidor.close();
  fs.rmSync(raiz, { recursive: true, force: true });
  console.log(`\n${ok} comprobaciones OK`);
})().catch((e) => { console.error(e); process.exit(1); });
