// Pruebas de «Mis mods» (core/mis-mods.js): dónde va cada mod, y que activar, quitar y deshacer dejen DCS
// exactamente como estaba. Todo en carpetas temporales, con un DCS y un Saved Games de mentira.

const assert = require('assert');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { reconocer } = require('../src/core/estructura-mod');
const { MisMods, CARPETA } = require('../src/core/mis-mods');
const { planConPermisos, ordenConPermisos } = require('../src/core/permisos-mods');
const { hacer } = require('../src/core/plan-mods');
const { descomprimir, programas } = require('../src/core/descomprimir');
const { leerJuego, carpetasDeOvgme } = require('../src/core/ovgme');

const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'prueba-mis-mods-'));
let ok = 0;
const paso = (t) => { ok++; console.log(`  ✔ ${t}`); };
const existe = (p) => fs.existsSync(p);
const leer = (p) => fs.readFileSync(p, 'utf8');

function escribir(dir, archivos) {
  for (const [rel, texto] of Object.entries(archivos)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), texto);
  }
}

// La foto de una carpeta: cada archivo con su contenido, y las carpetas vacías.
function foto(dir) {
  const salida = {};
  const mirar = (d) => {
    const hijos = fs.readdirSync(d, { withFileTypes: true });
    if (!hijos.length) salida[`${path.relative(dir, d)}/`] = null;
    for (const e of hijos) {
      const abs = path.join(d, e.name);
      if (e.isDirectory()) mirar(abs);
      else salida[path.relative(dir, abs)] = leer(abs);
    }
  };
  mirar(dir);
  return salida;
}

let n = 0;
async function preparar(opciones = {}) {
  const base = path.join(raiz, `caso-${++n} de José`); // con espacio y tilde, como una carpeta de usuario
  const sg = path.join(base, 'Saved Games', 'DCS');
  const dcs = path.join(base, 'DCS World');
  escribir(sg, { 'Config/options.lua': 'opciones', 'Mods/tech/Otro/entry.lua': 'otro' });
  escribir(dcs, {
    'bin/DCS.exe': 'exe',
    'Bazar/World/textures/pista.dds': 'pista de ED',
    'CoreMods/aircraft/FA-18C/Cockpit/panel.dds': 'panel de ED',
    'Mods/aircraft/Uh-1H/entry.lua': 'huey',
    'Scripts/MissionScripting.lua': 'sanitizado',
    'Sounds/sdef/a.sdef': 'sonido',
  });
  const papelera = path.join(base, 'papelera');
  const mm = new MisMods({
    dirDatos: path.join(base, 'datos'),
    raices: () => ({ sg, dcs, ...opciones.raices?.() }),
    aLaPapelera: async (ruta) => { await fsp.mkdir(papelera, { recursive: true }); await fsp.rename(ruta, path.join(papelera, path.basename(ruta))); },
    ovgme: async () => [],
    ...opciones.mm,
  });
  await mm.cargar();
  const biblioteca = path.join(base, 'Saved Games', CARPETA);
  const mod = (nombre, archivos) => { escribir(path.join(biblioteca, nombre), archivos); return path.join(biblioteca, nombre); };
  const de = async (id) => (await mm.resumen({ releer: true })).mods.find((m) => m.id === id);
  return { base, sg, dcs, mm, biblioteca, mod, de, papelera };
}

(async () => {
  console.log('Mis mods: dónde va cada uno');
  {
    const EN_DCS = ['Mods/aircraft/Uh-1H', 'Scripts/MissionScripting.lua', 'Scripts/Aircrafts', 'Sounds/sdef', 'Doc', 'Config/Input', 'Themes'];
    const textos = {
      'A-4E-C/entry.lua': 'declare_plugin("A-4E", {})\nadd_aircraft(x)',
      'entry.lua': 'shortName = "Panel"',
      'Mi skin/description.lua': 'livery = {{"f18c1", 0, "a", false}}',
      'raro/description.lua': 'name = "x"',
      'FA-18C_hornet/uno/description.lua': '',
      'FA-18C_hornet/dos/description.lua': '',
    };
    const ver = (archivos, extra = {}) => {
      const r = reconocer(archivos, { nombre: 'Mi mod', leer: (rel) => textos[rel] || '', enDcs: (rel) => EN_DCS.some((x) => x === rel || x.startsWith(`${rel}/`)), enSg: () => false, ...extra });
      return r.copias ? r.copias.map((c) => `${c.raiz}:${c.destino}`) : r;
    };

    assert.deepStrictEqual(ver(['liveries/FA-18C_hornet/x/a.dds', 'LEEME.txt']), ['sg:Liveries/FA-18C_hornet/x/a.dds']);
    assert.deepStrictEqual(reconocer(['Mods/tech/X/entry.lua', 'LEEME.txt', 'Docs/m.pdf'], { nombre: 'x' }).sinCopiar, ['LEEME.txt', 'Docs/m.pdf']);
    assert.deepStrictEqual(ver(['Bazar/World/t.dds', 'CoreMods/aircraft/F/c.lua']), ['dcs:Bazar/World/t.dds', 'dcs:CoreMods/aircraft/F/c.lua']);
    assert.deepStrictEqual(ver(['Mods/aircraft/Uh-1H/Cockpit/x.dds', 'Mods/aircraft/A-4E-C/entry.lua']), ['dcs:Mods/aircraft/Uh-1H/Cockpit/x.dds', 'sg:Mods/aircraft/A-4E-C/entry.lua']);
    assert.deepStrictEqual(ver(['Scripts/MissionScripting.lua', 'Scripts/Hooks/h.lua', 'Scripts/Export.lua', 'Scripts/DCS-BIOS/b.lua', 'Scripts/Aircrafts/n.lua']),
      ['dcs:Scripts/MissionScripting.lua', 'sg:Scripts/Hooks/h.lua', 'sg:Scripts/Export.lua', 'sg:Scripts/DCS-BIOS/b.lua', 'dcs:Scripts/Aircrafts/n.lua']);
    assert.deepStrictEqual(ver(['Config/Input/FA/joystick/x.diff.lua', 'Config/Input/FA/default.lua', 'Config/MonitorSetup/m.lua']),
      ['sg:Config/Input/FA/joystick/x.diff.lua', 'dcs:Config/Input/FA/default.lua', 'sg:Config/MonitorSetup/m.lua']);
    assert.deepStrictEqual(ver(['Themes/a.png', 'Bazar/b.dds']), ['dcs:Themes/a.png', 'dcs:Bazar/b.dds'], 'una carpeta que solo conoce el DCS de este piloto');
    paso('las carpetas de DCS van a Saved Games o a la de DCS según lo que ya hay en cada una');

    assert.deepStrictEqual(ver(['Mod v1/Saved Games/DCS/Mods/tech/X/entry.lua', 'Mod v1/DCS World/Scripts/x.lua']), ['sg:Mods/tech/X/entry.lua', 'dcs:Scripts/x.lua']);
    assert.deepStrictEqual(ver(['a/b/DCS.openbeta/Scripts/x.lua']), ['sg:Scripts/x.lua']);
    assert.deepStrictEqual(ver(['A-4E-C/entry.lua', 'A-4E-C/Liveries/a.dds', 'A-4E-C/Scripts/x.lua']), ['sg:Mods/aircraft/A-4E-C/entry.lua', 'sg:Mods/aircraft/A-4E-C/Liveries/a.dds', 'sg:Mods/aircraft/A-4E-C/Scripts/x.lua']);
    assert.deepStrictEqual(ver(['entry.lua', 'dll/x.dll']), ['sg:Mods/tech/Panel/entry.lua', 'sg:Mods/tech/Panel/dll/x.dll']);
    assert.deepStrictEqual(ver(['Mi skin/description.lua', 'Mi skin/a.dds']), ['sg:Liveries/FA-18C_hornet/Mi skin/description.lua', 'sg:Liveries/FA-18C_hornet/Mi skin/a.dds']);
    assert.deepStrictEqual(ver(['FA-18C_hornet/uno/description.lua', 'FA-18C_hornet/dos/description.lua']), ['sg:Liveries/FA-18C_hornet/uno/description.lua', 'sg:Liveries/FA-18C_hornet/dos/description.lua']);
    assert.strictEqual(ver(['raro/description.lua']).problema, 'avion');
    assert.deepStrictEqual(ver(['raro/description.lua'], { avion: 'F-16C_50' }), ['sg:Liveries/F-16C_50/raro/description.lua']);
    paso('mods y skins sueltos, o comprimidos desde más arriba, van a su carpeta');

    const variantes = ['Mod/Verano/Bazar/t.dds', 'Mod/Invierno/Bazar/t.dds', 'Mod/leeme.txt'];
    assert.deepStrictEqual(ver(variantes).opciones, [{ prefijo: 'Mod/Verano', archivos: 1 }, { prefijo: 'Mod/Invierno', archivos: 1 }]);
    assert.deepStrictEqual(reconocer(variantes, { nombre: 'x', partes: ['Mod/Invierno'] }).copias, [{ origen: 'Mod/Invierno/Bazar/t.dds', raiz: 'dcs', destino: 'Bazar/t.dds' }]);
    assert.deepStrictEqual(ver(['1 Base/Bazar/a.dds', '2 Extra/Bazar/b.dds']), ['dcs:Bazar/a.dds', 'dcs:Bazar/b.dds'], 'si no se pisan, van todas');
    paso('un mod con varias versiones deja elegir cuál');

    assert.strictEqual(ver([]).problema, 'vacio');
    assert.strictEqual(ver(['x/setup.exe']).problema, 'instalador');
    assert.strictEqual(ver(['x/mision.miz']).problema, 'mision');
    assert.strictEqual(ver(['x/dentro.zip', 'x/leeme.txt']).problema, 'comprimidos');
    assert.strictEqual(ver(['Texturas/a.dds']).problema, 'desconocido');
    assert.deepStrictEqual(ver(['Texturas/a.dds'], { forzar: 'dcs' }), ['dcs:Texturas/a.dds']);
    assert.deepStrictEqual(ver(['Mi_mod/Texturas/a.dds'], { forzar: 'sg' }), ['sg:Texturas/a.dds']);
    paso('lo que no se reconoce lo dice, y el piloto puede elegir a dónde va');
  }

  console.log('Mis mods: activar y quitar');
  {
    const { sg, dcs, mm, mod, de } = await preparar();
    const antes = [foto(sg), foto(dcs)];
    const a = mod('Texturas A', { 'Bazar/World/textures/pista.dds': 'pista A', 'Bazar/World/textures/nueva.dds': 'nueva A', 'Bazar/Extra/x/y.dds': 'y' });
    const b = mod('Texturas B', { 'Bazar/World/textures/pista.dds': 'pista B', 'Scripts/Hooks/b.lua': 'gancho' });
    const pista = path.join(dcs, 'Bazar/World/textures/pista.dds');

    assert.deepStrictEqual((await de(a)).pone, { sg: 0, dcs: 3 });
    await mm.activar(a);
    assert.strictEqual(leer(pista), 'pista A');
    assert.strictEqual(leer(path.join(mm.originales, 'dcs/Bazar/World/textures/pista.dds')), 'pista de ED', 'el original, fuera de la carpeta de DCS');
    assert.strictEqual(fs.statSync(pista).nlink, 1, 'en la carpeta de DCS, copias: el actualizador escribe en ellas');
    paso('activar guarda el original fuera de DCS y pone el del mod');

    assert.deepStrictEqual(await mm.activar(b), { pregunta: 'comparte', con: [{ nombre: 'Texturas A', n: 1 }] });
    assert.strictEqual(leer(pista), 'pista A', 'preguntar no toca nada');
    await mm.activar(b, { seguro: true });
    assert.strictEqual(leer(pista), 'pista B');
    assert.strictEqual(fs.statSync(path.join(sg, 'Scripts/Hooks/b.lua')).nlink, 2, 'en Saved Games, un enlace: no ocupa el doble');
    assert.deepStrictEqual((await de(a)).tapado, ['Texturas B']);
    await mm.desactivar(a);
    assert.strictEqual(leer(pista), 'pista B', 'quitar el de debajo no cambia el de encima');
    assert.ok(!existe(path.join(dcs, 'Bazar/Extra')), 'las carpetas que creó se van con él');
    await mm.desactivar(b);
    assert.deepStrictEqual([foto(sg), foto(dcs)], antes);
    await mm.activar(a);
    await mm.activar(b, { seguro: true });
    await mm.desactivar(b);
    assert.strictEqual(leer(pista), 'pista A', 'al quitar el de encima vuelve el de debajo');
    await mm.desactivar(a);
    assert.deepStrictEqual([foto(sg), foto(dcs)], antes);
    paso('dos mods que comparten archivos se quitan en cualquier orden y DCS queda como estaba');

    // DCS se repara o se actualiza con el mod puesto: su archivo pasa a ser el original.
    await mm.activar(a);
    fs.writeFileSync(pista, 'pista de ED, versión nueva');
    fs.rmSync(path.join(dcs, 'Bazar/World/textures/nueva.dds'));
    assert.deepStrictEqual([(await de(a)).cambiados, (await de(a)).faltan], [1, 1]);
    await mm.reponer();
    assert.strictEqual(leer(pista), 'pista A');
    assert.ok(existe(path.join(dcs, 'Bazar/World/textures/nueva.dds')));
    assert.deepStrictEqual([(await de(a)).cambiados, (await de(a)).faltan], [0, 0]);
    await mm.desactivar(a);
    assert.strictEqual(leer(pista), 'pista de ED, versión nueva');
    await mm.activar(a);
    fs.writeFileSync(pista, 'pista de ED, la última');
    await mm.desactivar(a);
    assert.strictEqual(leer(pista), 'pista de ED, la última', 'el original viejo no pisa el nuevo de DCS');
    paso('si DCS cambia los archivos, se vuelven a poner, y al quitarlo queda el de DCS, no uno viejo');

    // Reparar o actualizar DCS: fuera los que tocan su carpeta, y luego otra vez.
    const c = mod('Solo SG', { 'Mods/tech/C/entry.lua': 'c' });
    await mm.activar(a);
    await mm.activar(c);
    assert.deepStrictEqual(await mm.retirarDeDcs(), ['Texturas A']);
    assert.deepStrictEqual(mm.estado.activos, [c]);
    assert.strictEqual(leer(pista), 'pista de ED, la última');
    assert.deepStrictEqual((await mm.resumen()).retirados, ['Texturas A']);
    await mm.ponerRetirados();
    assert.deepStrictEqual(mm.estado.activos, [c, a]);
    assert.deepStrictEqual((await mm.resumen()).retirados, []);
    paso('para reparar DCS se quitan solo los que tocan su carpeta, y se vuelven a poner de una vez');

    // Perfiles
    await mm.guardarPerfil('Todo');
    await mm.desactivar(a);
    await mm.guardarPerfil('Ligero');
    await mm.aplicarPerfil('Todo');
    assert.deepStrictEqual(mm.estado.activos, [c, a]);
    assert.deepStrictEqual((await mm.resumen()).perfiles.map((p) => [p.nombre, p.puesto]), [['Todo', true], ['Ligero', false]]);
    fs.rmSync(a, { recursive: true });
    await mm.aplicarPerfil('Ligero');
    assert.strictEqual(leer(pista), 'pista de ED, la última', 'se quita aunque ya no esté en la biblioteca');
    assert.deepStrictEqual((await mm.aplicarPerfil('Todo')).saltados, ['Texturas A: ya no está en su carpeta.']);
    await mm.borrarPerfil('Todo');
    assert.strictEqual(mm.estado.perfiles.length, 1);
    paso('perfiles: ponen los suyos y quitan los demás');
  }

  {
    const { base, sg, dcs, mm, mod, de, papelera, biblioteca } = await preparar();
    // Un mod que ya estaba puesto a mano en Saved Games se puede llevar desde aquí.
    const id = mod('Radio', { 'Mods/tech/Radio/entry.lua': 'radio' });
    escribir(sg, { 'Mods/tech/Radio/entry.lua': 'radio' });
    assert.deepStrictEqual(await mm.activar(id), { pregunta: 'ya-puesto' });
    await mm.activar(id, { seguro: true });
    await mm.desactivar(id);
    assert.ok(!existe(path.join(sg, 'Mods/tech/Radio')), 'al quitarlo no vuelve la copia que era el propio mod');
    const enDcs = mod('Cabina', { 'CoreMods/aircraft/FA-18C/Cockpit/panel.dds': 'panel de ED' });
    await assert.rejects(mm.activar(enDcs, { seguro: true }), /ya está puesto en la carpeta de DCS/);
    paso('lo que ya estaba puesto a mano u OVGME no se toma por el original');

    // Lo que el piloto cambia en Saved Games no se pierde.
    await mm.activar(id);
    const entry = path.join(sg, 'Mods/tech/Radio/entry.lua');
    fs.rmSync(entry);
    fs.writeFileSync(entry, 'radio con mis ajustes');
    await mm.desactivar(id);
    assert.strictEqual(leer(path.join(sg, 'Bandits Launcher - versiones anteriores/Radio/Mods/tech/Radio/entry.lua')), 'radio con mis ajustes');
    paso('si el piloto ha cambiado un archivo del mod en Saved Games, se le guarda');

    // Añadir y borrar
    const fuera = path.join(base, 'Descargas');
    escribir(fuera, { 'Paquete/Bazar/z.dds': 'z', 'setup.exe': '', 'mision.miz': '', 'nota.txt': '' });
    const r = await mm.añadir(['Paquete', 'Paquete', 'setup.exe', 'mision.miz', 'nota.txt'].map((x) => path.join(fuera, x)).concat(sg, path.dirname(sg)));
    assert.deepStrictEqual(r.añadidos.map((x) => path.basename(x)), ['Paquete', 'Paquete (2)']);
    assert.strictEqual(r.errores.length, 5);
    assert.ok(existe(path.join(fuera, 'Paquete/Bazar/z.dds')), 'se copia: lo del piloto se queda donde estaba');
    assert.deepStrictEqual(fs.readdirSync(biblioteca).filter((x) => x.startsWith('.')), []);
    await mm.activar(r.añadidos[0]);
    await mm.borrar(r.añadidos[0]);
    assert.ok(!existe(path.join(dcs, 'Bazar/z.dds')) && existe(path.join(papelera, 'Paquete')));
    await assert.rejects(mm.borrar(sg), /ya no está/, 'solo se borra lo que está en la lista');
    paso('añadir copia a la biblioteca; borrar lo quita de DCS y lo manda a la papelera');

    // Carpetas enlazadas (la de OVGME)
    const ovg = path.join(base, 'Mods de OVGME');
    escribir(ovg, { 'Nuevos sonidos/Sounds/otros/s.wav': 's' });
    for (const mala of [dcs, path.join(sg, 'Mods'), base, path.parse(base).root, path.join(base, 'no-existe')]) await assert.rejects(mm.enlazar(mala));
    mm.ovgme = async () => [{ ruta: ovg, raiz: 'dcs' }];
    assert.strictEqual((await mm.resumen()).ovgme.length, 1);
    await mm.enlazar(ovg, 'dcs');
    assert.deepStrictEqual((await mm.resumen()).ovgme, [], 'ya se usa: no se ofrece');
    const sonidos = path.join(ovg, 'Nuevos sonidos');
    assert.deepStrictEqual((await de(sonidos)).pone, { sg: 0, dcs: 1 }, 'en la duda, donde los ponía OVGME');
    await mm.activar(sonidos);
    await assert.rejects(mm.desenlazar(ovg), /Desactívalos/);
    await mm.desactivar(sonidos);
    await mm.guardarNuevosEn(ovg);
    assert.strictEqual(mm.carpetas()[0], ovg);
    await mm.desenlazar(ovg);
    await mm.noOfrecerOvgme();
    assert.deepStrictEqual((await mm.resumen()).ovgme, [], 'dijo que no: tampoco');
    assert.ok(existe(sonidos) && mm.carpetas().length === 1);
    paso('la carpeta de mods de OVGME se usa tal cual, y dejar de usarla no borra nada');

    // Elegir
    const raro = mod('Raro', { 'Texturas/a.dds': 'a' });
    await assert.rejects(mm.activar(raro), /No reconozco/);
    await mm.elegir(raro, { forzar: 'sg', otra: 'cosa' });
    assert.deepStrictEqual(mm.estado.elecciones[raro], { forzar: 'sg' });
    await mm.activar(raro);
    assert.ok(existe(path.join(sg, 'Texturas/a.dds')));
    await assert.rejects(mm.elegir(raro, { forzar: 'dcs' }), /Desactívalo antes/);
    await mm.desactivarTodos();
    paso('a dónde va un mod que no se reconoce se recuerda');
  }

  console.log('Mis mods: cuando algo falla');
  {
    const { sg, dcs, mm, mod, de } = await preparar();
    const antes = [foto(sg), foto(dcs)];
    // Un archivo no se puede copiar (donde va su carpeta, DCS tiene un archivo): todo como estaba.
    const malo = mod('Malo', { 'Bazar/World/textures/pista.dds': 'x', 'Bazar/nuevo/a.dds': 'a', 'Sounds/sdef/a.sdef/dentro.wav': 'w' });
    await assert.rejects(mm.activar(malo), /No se ha cambiado nada/);
    assert.deepStrictEqual([foto(sg), foto(dcs)], antes);
    assert.deepStrictEqual([mm.estado.activos, mm.estado.enCurso], [[], false]);
    paso('si falla un archivo, se deshace entero');

    // El launcher se cierra justo al acabar, antes de apuntarlo.
    const bueno = mod('Bueno', { 'Bazar/World/textures/pista.dds': 'x', 'Bazar/nuevo/a.dds': 'a', 'Scripts/Hooks/h.lua': 'h' });
    const guardar = mm.guardar.bind(mm);
    let veces = 0;
    mm.guardar = async () => { if (++veces === 2) throw new Error('apagón'); await guardar(); };
    await assert.rejects(mm.activar(bueno), /apagón/);
    mm.guardar = guardar;
    await mm.cargar();
    assert.strictEqual((await mm.resumen()).aMedias, true);
    await assert.rejects(mm.activar(bueno), /Arreglar/);
    await mm.arreglar();
    assert.deepStrictEqual([foto(sg), foto(dcs)], antes);
    assert.strictEqual((await de(bueno)).activo, false);
    // Y a la mitad, en cada uno de los pasos, con el siguiente a medio copiar.
    const diario = path.join(mm.dir, 'diario');
    const plan = JSON.parse(leer(path.join(mm.dir, 'plan.json')));
    for (let hechos = 0; hechos < plan.pasos.length; hechos++) {
      await hacer({ ...plan, pasos: plan.pasos.slice(0, hechos) });
      const p = plan.pasos[hechos];
      if (['poner', 'mover'].includes(p.t)) escribir(path.dirname(p.a), { [path.basename(p.a)]: 'a medio copiar' });
      mm.estado.enCurso = true;
      await mm.arreglar();
      assert.deepStrictEqual([foto(sg), foto(dcs)], antes, `cortado en el paso ${hechos}`);
    }
    paso('un cambio a medias se detecta al volver y «Arreglar» lo deshace, se corte donde se corte');

    // Nada fuera de sus carpetas, diga lo que diga el plan.
    const intruso = path.join(raiz, 'intruso.txt');
    fs.writeFileSync(intruso, 'x');
    for (const p of [{ t: 'quitar', a: intruso }, { t: 'poner', de: intruso, a: path.join(dcs, '..', 'y.txt') }, { t: 'quitardir', ruta: dcs }, { t: 'toString' }]) {
      await assert.rejects(hacer({ raices: [dcs], diario, pasos: [p] }), /no permitido/);
    }
    assert.ok(existe(intruso));
    paso('un paso fuera de las carpetas de DCS no se hace');
  }

  if (process.platform === 'win32') {
    // La carpeta de DCS en Archivos de programa. Aquí sin el aviso de Windows (elevar: false), que lo tiene
    // que aceptar una persona: lo demás es lo mismo.
    let permiso = 'sí';
    const pedidos = [];
    const caso = await preparar({ mm: { conPermisos: async (modo, plan) => {
      pedidos.push(modo);
      if (permiso === 'no') return { bien: false, codigo: 'CANCELADO', sinDeshacer: [] };
      cerrar(false);
      try { return await planConPermisos(modo, plan, { elevar: false }); } finally { cerrar(true); }
    } } });
    const { dcs, sg, mm, mod } = caso;
    const usuario = `${process.env.USERDOMAIN}\\${process.env.USERNAME}`;
    const cerrar = (si) => execFileSync('icacls', [dcs, ...(si ? ['/deny', `${usuario}:(OI)(CI)(WD,AD,DC,DE)`] : ['/remove:d', usuario]), '/Q'], { stdio: 'pipe' });
    const antes = [foto(sg), foto(dcs)];
    const a = mod('Uno', { 'Bazar/World/textures/pista.dds': 'uno', 'Bazar/a.dds': 'a', 'Scripts/Hooks/h.lua': 'h' });
    const b = mod('Dos', { 'CoreMods/aircraft/FA-18C/Cockpit/panel.dds': 'dos' });
    cerrar(true);
    try {
      permiso = 'no';
      await assert.rejects(mm.activar(a), /aceptar el aviso de Windows.*No se ha cambiado nada/);
      assert.strictEqual(mm.estado.enCurso, false);
      permiso = 'sí';
      const fases = new Set();
      await mm.activar(a, {}, (p) => fases.add(p.fase));
      assert.ok(fases.has('permiso'));
      await mm.activar(b);
      pedidos.length = 0;
      await mm.guardarPerfil('Los dos');
      await mm.desactivarTodos();
      assert.deepStrictEqual([foto(sg), foto(dcs)], antes);
      await mm.aplicarPerfil('Los dos');
      assert.strictEqual(leer(path.join(dcs, 'Bazar/World/textures/pista.dds')), 'uno');
      assert.deepStrictEqual(pedidos, ['hacer', 'hacer'], 'un aviso por cambio, sean los mods que sean');
      await mm.desactivarTodos();
    } finally { cerrar(false); }
    assert.deepStrictEqual([foto(sg), foto(dcs)], antes);
    assert.match(ordenConPermisos('x', 5n), /runas/);
    paso('con la carpeta de DCS protegida, Windows pregunta una vez por cambio, y si se dice que no, nada cambia');

    // .7z con el tar de Windows (Windows 11), y un comprimido que se activa sin descomprimirlo a mano.
    const { base, mm: m2, biblioteca, de } = await preparar();
    escribir(path.join(base, 'x'), { 'Ñandú/Bazar/World/textures/pista.dds': 'del 7z' });
    fs.mkdirSync(biblioteca, { recursive: true });
    const id = path.join(biblioteca, 'Comprimido.zip');
    execFileSync(programas().tar, ['-a', '-cf', 'mod.zip', 'Ñandú'], { cwd: path.join(base, 'x') });
    fs.renameSync(path.join(base, 'x', 'mod.zip'), id);
    assert.strictEqual((await de(id)).comprimido, true);
    await m2.activar(id);
    assert.strictEqual((await de(id)).comprimido, false);
    await m2.desactivar(id);
    assert.deepStrictEqual(fs.readdirSync(m2.extraidos), [], 'desactivado, no ocupa el doble');
    let siete = true;
    try { execFileSync(programas().tar, ['-a', '-cf', 'mod.7z', 'Ñandú'], { cwd: path.join(base, 'x'), stdio: 'pipe' }); } catch { siete = false; }
    if (siete) {
      const destino = path.join(base, 'fuera del 7z');
      await descomprimir(path.join(base, 'x', 'mod.7z'), destino, { hay: { tar: programas().tar } });
      assert.strictEqual(Object.values(foto(destino))[0], 'del 7z');
    }
    fs.writeFileSync(path.join(base, 'roto.rar'), 'no es un rar');
    await assert.rejects(descomprimir(path.join(base, 'roto.rar'), path.join(base, 'nada')), /No se ha podido descomprimir roto\.rar/);
    assert.ok(!existe(path.join(base, 'nada')));
    paso(`comprimidos: se activan sin descomprimirlos a mano${siete ? ', también los .7z con lo que trae Windows' : ''}`);
  }

  console.log('Mis mods: con el resto del launcher');
  {
    let puestos = [];
    const { base, sg, mm, mod } = await preparar({ mm: { delEscuadron: async () => puestos } });
    const id = mod('Skin', { 'Liveries/FA-18C_hornet/Lobo/a.dds': 'mía', 'Liveries/FA-18C_hornet/Otra/a.dds': 'otra' });
    puestos = [{ nombre: 'Lobo', archivos: [path.join(sg, 'liveries/fa-18c_hornet/lobo/A.dds')], carpetas: [] }];
    await assert.rejects(mm.activar(id), /«Lobo», del escuadrón/);
    puestos = [{ nombre: 'Lobo', archivos: [], carpetas: [path.join(sg, 'Liveries/FA-18C_hornet/Lobo')] }];
    await assert.rejects(mm.activar(id), /«Lobo», del escuadrón/);
    puestos = [];
    await mm.activar(id);
    assert.ok(mm.esMio(path.join(sg, 'Liveries', 'FA-18C_hornet', 'Lobo')) && !mm.esMio(path.join(sg, 'Mods')));
    assert.deepStrictEqual(await mm.cederSitio([path.join(sg, 'Liveries/FA-18C_hornet/Lobo/b.dds')]), []);
    assert.deepStrictEqual(await mm.cederSitio([path.join(sg, 'Liveries/FA-18C_hornet/Lobo/a.dds')]), ['Skin']);
    assert.ok(!existe(path.join(sg, 'Liveries')));
    paso('los mods del escuadrón mandan: no se pisan y se les deja sitio');

    // GestorMods: pide sitio antes de poner uno suyo y no toma por «propio» lo de Mis mods.
    const { GestorMods } = require('../src/core/gestor-mods');
    const g = new GestorMods({ dirDatos: path.join(base, 'datos'), dejarSitio: (rutas) => mm.cederSitio(rutas), esDeMisMods: (ruta) => mm.esMio(ruta) });
    await g.cargar();
    await mm.activar(id);
    const lobo = { id: 'lobo', nombre: 'Lobo', version: '1', tipo: 'livery', destino: 'Liveries/FA-18C_hornet/Lobo', muestra: { ruta: 'a.dds' } };
    const lista = async () => ({ archivos: [['a.dds', 4, '']] });
    assert.deepStrictEqual(await g.detectar([lobo], { savedGames: sg, obtenerLista: lista }), []);
    escribir(g.carpetaAlmacen('lobo', '1'), { 'a.dds': 'la del escuadrón' });
    Object.assign(g.entrada('lobo'), { version: '1', seleccionado: true, decidido: true });
    await g.activar('lobo', sg);
    assert.strictEqual(leer(path.join(sg, lobo.destino, 'a.dds')), 'la del escuadrón');
    assert.deepStrictEqual(mm.estado.activos, []);
    assert.deepStrictEqual(g.puestosEnDcs([lobo], sg), [{ nombre: 'Lobo', archivos: [path.join(sg, lobo.destino, 'a.dds')], carpetas: [] }]);
    await g.desactivar('lobo');
    assert.ok(!existe(path.join(sg, 'Liveries')), 'sin copias de respaldo del mod del piloto');
    paso('al instalar una skin del escuadrón se quita antes la del piloto que ocupa su sitio');
  }
  {
    // Cambiar en Ajustes la carpeta de DCS.
    let otra = null;
    const { base, dcs, mm, mod } = await preparar({ raices: () => (otra === null ? {} : { dcs: otra }) });
    const id = mod('Uno', { 'Bazar/World/textures/pista.dds': 'uno' });
    await mm.activar(id);
    otra = path.join(base, 'DCS nuevo');
    escribir(otra, { 'Bazar/World/textures/pista.dds': 'pista del nuevo' });
    await mm.mudar();
    assert.strictEqual(leer(path.join(dcs, 'Bazar/World/textures/pista.dds')), 'pista de ED');
    assert.strictEqual(leer(path.join(otra, 'Bazar/World/textures/pista.dds')), 'uno');
    fs.rmSync(otra, { recursive: true });
    otra = '';
    assert.deepStrictEqual((await mm.mudar()).saltados, ['Uno va en la carpeta de DCS. Indica en Ajustes dónde está DCS.exe.']);
    assert.deepStrictEqual(mm.estado.activos, []);
    paso('al cambiar la carpeta de DCS, los mods se quitan de la vieja y van a la nueva');
  }
  {
    // OVGME: el archivo donde guarda cada juego.
    const dir = path.join(raiz, 'OvGME');
    const juego = (raizJuego, mods) => {
      const b = Buffer.alloc(2732);
      b.write('DCS', 2, 'utf16le'); b.write(raizJuego, 130, 'utf16le'); b.write(mods, 1172, 'utf16le');
      return b;
    };
    const mods = path.join(raiz, 'mods de ovgme');
    fs.mkdirSync(mods);
    const dcs = 'D:\\Juegos\\DCS World';
    for (const [i, datos] of [juego('D:\\juegos\\dcs world\\', mods), juego('C:\\Otro juego', mods), juego(dcs, 'C:\\no existe'), Buffer.from('basura')].entries()) {
      fs.mkdirSync(path.join(dir, String(i)), { recursive: true });
      fs.writeFileSync(path.join(dir, String(i), 'game.dat'), datos);
    }
    assert.strictEqual(leerJuego(juego(dcs, mods)).titulo, 'DCS');
    assert.deepStrictEqual(await carpetasDeOvgme({ sg: 'C:\\sg', dcs }, dir), [{ ruta: mods, raiz: 'dcs' }]);
    assert.deepStrictEqual(await carpetasDeOvgme({ sg: 'C:\\sg', dcs }, path.join(raiz, 'nada')), []);
    paso('encuentra la carpeta de mods de quien viene de OVGME');
  }

  fs.rmSync(raiz, { recursive: true, force: true });
  console.log(`\n${ok} comprobaciones de «Mis mods» OK`);
})().catch((e) => { console.error(e); process.exit(1); });
