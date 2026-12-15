const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');
const archiver = require('archiver');
const { GestorMods, hashArchivo } = require('../src/core/gestor-mods');
const { obtenerManifest, obtenerNoticias, validarManifest, convertirIssues } = require('../src/core/repositorio');
const { separarArgumentos } = require('../src/core/lanzador');
const { planificar } = require('../tools/generar-manifest');
const opcionesDcs = require('../src/core/opciones-dcs');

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
  assert.throws(() => caso('s.zip', { 'Bandits/description.lua': 'livery = {}' }), /no se reconoce el avión/);
  paso('GitHub deduce el avión y ordena skins sueltas, carpetas y mods (y rechaza Config/)');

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
    const sg = path.join(raiz, 'SG2', 'DCS');
    const dir = path.join(sg, 'Liveries', 'F-16C_50', 'Viper Bandits');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'description.lua'), 'name = "Viper Bandits"\n');
    fs.writeFileSync(path.join(dir, 'fuselaje.dds'), Buffer.alloc(200000, 3));
    fs.writeFileSync(path.join(dir, 'notas-mias.txt'), 'esto es mío');
    const archivos = [];
    for (const n of ['description.lua', 'fuselaje.dds']) {
      const abs = path.join(dir, n);
      archivos.push([`Liveries/F-16C_50/Viper Bandits/${n}`, fs.statSync(abs).size, (await hashArchivo(abs)).slice(0, 20)]);
    }
    const lista = { version: '3', archivos };
    const mod = { id: 'viper-bandits', nombre: 'Viper Bandits', tipo: 'livery', destino: '.', version: '3', url: 'http://127.0.0.1:1/no', sha256: 'x',
      muestra: { ruta: 'Liveries/F-16C_50/Viper Bandits/fuselaje.dds', tamano: 200000 } };
    const otro = { ...mod, id: 'viper-otra', nombre: 'Viper otra', muestra: { ...mod.muestra } };
    const gd = new GestorMods({ dirDatos: path.join(raiz, 'datos-det') });
    await gd.cargar();
    let pedidas = 0;
    const obtenerLista = async (m) => { pedidas++; return m.id === 'viper-otra' ? { version: '3', archivos: [[archivos[0][0], archivos[0][1], 'f'.repeat(20)], archivos[1]] } : lista; };
    const r = await gd.sincronizar([mod, otro], { savedGames: sg, obtenerLista });
    assert.deepStrictEqual(r.detectados, ['Viper Bandits'], 'la idéntica se reconoce, la distinta no');
    assert.deepStrictEqual(r.errores.length, 0);
    assert.strictEqual(gd.entrada('viper-bandits').version, '3');
    assert.strictEqual(gd.entrada('viper-bandits').seleccionado, true);
    assert.ok(existe(path.join(gd.carpetaAlmacen('viper-bandits', '3'), 'Liveries/F-16C_50/Viper Bandits/fuselaje.dds')));
    assert.strictEqual(gd.entrada('viper-otra').version, null, 'la distinta no se adopta ni se descarga (estaba pendiente)');
    assert.strictEqual(gd.entrada('viper-otra').comprobado, '3', 'no se vuelve a comprobar');
    const antes = pedidas;
    await gd.detectar([otro], { savedGames: sg, obtenerLista, soloPendientes: true });
    assert.strictEqual(pedidas, antes, 'no repite la comprobación');

    await gd.activar('viper-bandits', sg);
    await gd.desactivar('viper-bandits');
    assert.ok(existe(path.join(dir, 'fuselaje.dds')) && existe(path.join(dir, 'notas-mias.txt')), 'los archivos del piloto siguen ahí');
    assert.strictEqual(fs.readFileSync(path.join(dir, 'fuselaje.dds')).length, 200000);
    assert.ok(!fs.readdirSync(dir).some((f) => f.includes('respaldo')), 'sin restos de respaldos');
    await gd.borrarDescarga('viper-bandits');
    assert.ok(existe(path.join(dir, 'fuselaje.dds')), 'borrar del launcher no borra la copia del piloto');
  }
  paso('detecta skins que el piloto ya tiene y no las vuelve a descargar');

  {
    const sg = path.join(raiz, 'SG3', 'DCS');
    const liveriesCore = path.join(raiz, 'DCS World', 'CoreMods', 'aircraft', 'FA-18C', 'Liveries');
    const dir = path.join(liveriesCore, 'FA-18C_hornet', 'VFA-88');
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(path.join(raiz, 'DCS World', 'bin'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'description.lua'), 'name = "VFA-88"\n');
    fs.writeFileSync(path.join(dir, 'casco.dds'), Buffer.alloc(150000, 5));
    const archivos = [];
    for (const n of ['casco.dds', 'description.lua']) {
      const abs = path.join(dir, n);
      archivos.push([`Liveries/FA-18C_hornet/VFA-88/${n}`, fs.statSync(abs).size, (await hashArchivo(abs)).slice(0, 20)]);
    }
    const { carpetasLiveriesCoreMods } = require('../src/core/rutas');
    const raices = carpetasLiveriesCoreMods(path.join(raiz, 'DCS World', 'bin', 'DCS.exe'));
    assert.deepStrictEqual(raices, [liveriesCore]);
    const mod = { id: 'vfa-88', nombre: 'VFA-88', tipo: 'livery', destino: '.', version: '1', url: 'http://127.0.0.1:1/no', sha256: 'x',
      muestra: { ruta: 'Liveries/FA-18C_hornet/VFA-88/casco.dds', tamano: 150000 } };
    const gc = new GestorMods({ dirDatos: path.join(raiz, 'datos-core') });
    await gc.cargar();
    const r = await gc.sincronizar([mod], { savedGames: sg, raicesLiveries: raices, obtenerLista: async () => ({ version: '1', archivos }) });
    assert.deepStrictEqual(r.detectados, ['VFA-88 (en CoreMods)']);
    assert.deepStrictEqual(r.errores, [], 'no intenta descargarla');
    assert.strictEqual(gc.entrada('vfa-88').externo, liveriesCore);
    assert.ok(!existe(path.join(raiz, 'datos-core', 'almacen', 'vfa-88')), 'no la copia al almacén');
    await gc.aplicarSeleccion(sg);
    assert.ok(!existe(path.join(sg, 'Liveries')), 'no la pone también en Saved Games');
    fs.rmSync(dir, { recursive: true });
    const r2 = await gc.sincronizar([mod], { savedGames: sg, raicesLiveries: raices, obtenerLista: async () => ({ version: '1', archivos }) });
    assert.strictEqual(gc.entrada('vfa-88').externo, undefined, 'si la quitan de CoreMods la gestiona el launcher');
    assert.strictEqual(r2.errores.length, 1, 'y la intenta descargar');
  }
  paso('skins puestas a mano en CoreMods: se reconocen y no se duplican');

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
    const { escuadronDe, iconoModulo } = require('../src/interfaz/escuadrones');
    const casos = {
      '2nd batallion AC Nomads': 'Escuadrón Nomads',
      'BHELMA X 290': 'BHELMA X',
      'BHELTRA VII 454 1': 'BHELTRA VII',
      'F-16C BANDITS LOW VIS': 'Escuadrón Bandits',
      'Spain 161th c 16-72 QH HIGH VIS': 'Escuadrón 161 Quebrantahuesos',
      'Spain 161th c 16-95 Quebrantahuesos': 'Escuadrón 161 Quebrantahuesos',
      'USAF 41st TMS Iron Titans': 'Escuadrón Titans',
      'VFA-88 Angry Badgers CAG': 'Escuadrón Badgers',
      'Skin cualquiera': 'Otras',
    };
    for (const [nombre, esperado] of Object.entries(casos)) assert.strictEqual(escuadronDe(nombre), esperado, nombre);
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

  {
    const md = require('../src/core/modulos-dcs');
    const dcs = path.join(raiz, 'DCS Modulos');
    fs.mkdirSync(path.join(dcs, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(dcs, 'autoupdate.cfg'), JSON.stringify({ branch: 'release', modules: ['WORLD', 'CAUCASUS_terrain', 'FA-18C', 'malo; calc'] }));
    assert.deepStrictEqual(await md.instalados(path.join(dcs, 'bin', 'DCS.exe')), ['CAUCASUS_terrain', 'FA-18C'], 'sin WORLD ni IDs raros');
    assert.ok(md.esSteam('D:\\SteamLibrary\\steamapps\\common\\DCSWorld\\bin\\DCS.exe'));
    for (const malo of ["F-16C'; calc", 'a b', '../x', '', '-install']) assert.ok(!md.idValido(malo), malo);
    await assert.rejects(md.ejecutarUpdater(path.join(dcs, 'bin', 'DCS.exe'), 'install', "x';calc"), /no válido/);
    await assert.rejects(md.ejecutarUpdater(path.join(dcs, 'bin', 'DCS.exe'), 'format', 'F-16C'), /no válido/);

    // Login de ED contra un servidor de prueba: la cookie del login tiene que llegar a la lista de licencias.
    const pedidas = [];
    const ed = http.createServer((req, res) => {
      let cuerpo = '';
      req.on('data', (d) => { cuerpo += d; }).on('end', () => {
        pedidas.push({ url: req.url, cookie: req.headers.cookie, agente: req.headers['user-agent'], cuerpo });
        if (req.url === '/login') {
          const ok = new URLSearchParams(cuerpo).get('password') === 'buena';
          res.writeHead(ok ? 200 : 401, ok ? { 'Set-Cookie': 'sesion=abc; Path=/; HttpOnly' } : {});
          return res.end();
        }
        if (req.url === '/licencias') return res.end(req.headers.cookie === 'sesion=abc' ? 'Licencias:<br>F-16C<br>SYRIA_terrain<br>F-16C<br>WORLD' : 'Licencias:');
        res.end();
      });
    });
    await new Promise((r) => ed.listen(0, r));
    const b = `http://127.0.0.1:${ed.address().port}`;
    const urls = { login: `${b}/login`, licencias: `${b}/licencias`, logout: `${b}/logout` };
    assert.deepStrictEqual(await md.licencias('piloto', 'buena', urls), ['F-16C', 'SYRIA_terrain']);
    assert.strictEqual(pedidas[0].agente, 'DCS_Updater/');
    assert.ok(pedidas.some((p) => p.url === '/logout' && p.cookie === 'sesion=abc'), 'cierra la sesión');
    await assert.rejects(md.licencias('piloto', 'mala', urls), /incorrectos/);
    ed.close();

    const { infoModulo } = require('../src/interfaz/escuadrones');
    assert.deepStrictEqual(infoModulo('SYRIA_terrain'), { nombre: 'Siria', icono: 'modulos/siria.png', escuadron: true, mapa: true });
    assert.strictEqual(infoModulo('FA-18C').nombre, 'F/A-18C Hornet');
    assert.strictEqual(infoModulo('MI-24P').nombre, 'MI-24P');
    assert.strictEqual(infoModulo('NUEVO_MAPA_terrain').nombre, 'NUEVO MAPA');
  }
  paso('módulos de DCS: instalados, login de ED sin guardar contraseña e IDs seguros');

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

  const { ordenDesinstalar } = require('../src/core/lanzador');
  const orden = ordenDesinstalar({ pid: '123; calc', datos: "C:\\Users\\O'Neil\\AppData\\Roaming\\Bandits Launcher", desinstalador: 'C:\\x\\Uninstall Bandits Launcher.exe' });
  assert.ok(orden.startsWith('Wait-Process -Id NaN'), 'el pid solo puede ser un número');
  assert.ok(orden.includes("-LiteralPath 'C:\\Users\\O''Neil\\AppData\\Roaming\\Bandits Launcher'"), 'rutas entre comillas simples escapadas');
  assert.ok(orden.indexOf('Uninstall') < orden.indexOf('Remove-Item'), 'primero el desinstalador, luego los datos');
  paso('desinstalar: espera a que se cierre, desinstala y borra solo sus datos');

  servidor.closeAllConnections();
  servidor.close();
  fs.rmSync(raiz, { recursive: true, force: true });
  console.log(`\n${ok} comprobaciones OK`);
})().catch((e) => { console.error(e); process.exit(1); });
