const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');
const extract = require('extract-zip');
const { GANCHO, ajustarPermiso } = require('./permiso-panel');
const { carpetaDeSavedGames } = require('./estructura-mod');

const SUFIJO_RESPALDO = '.respaldo-launcher';
// Aquí van las skins y mods propios del piloto mientras están desactivados (DCS no mira esta carpeta).
const CARPETA_DESACTIVADOS = 'Bandits Launcher - desactivados';
// Y aquí, su versión cuando elige cambiarla por la del escuadrón (tampoco la mira DCS).
const CARPETA_ANTERIORES = 'Bandits Launcher - versiones anteriores';

// Un mod que trae su propio instalador (PoBit) se actualiza desde él, y guarda en su carpeta las copias con
// las que se quita de DCS: el launcher lo descarga una vez y no lo cambia por otro. Los programas (SRS,
// Tacview) no: su instalador es de usar y tirar.
const seActualizaSolo = (mod) => mod.tipo === 'instalador' && mod.categoria !== 'dependencia';

const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

// Piezas de una skin o mod, relativas a Saved Games\DCS: su carpeta (Liveries/<avión>/<skin>,
// Mods/<tipo>/<mod>) o, en carpetas que comparten varios mods (Scripts, Kneeboard...), cada archivo.
function piezasDe(destino, archivos) {
  const piezas = new Set();
  for (const rel of archivos) {
    const p = (destino === '.' ? rel : `${destino}/${rel}`).split('/');
    piezas.add(['Liveries', 'Mods'].includes(p[0]) && p.length > 3 ? p.slice(0, 3).join('/') : p.join('/'));
  }
  return [...piezas];
}

async function subcarpetas(dir) {
  try {
    return (await fsp.readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return [];
  }
}

async function idsDePlugin(dir) {
  try {
    const lua = await fsp.readFile(path.join(dir, 'entry.lua'), 'latin1');
    return [/declare_plugin\s*\(\s*["']([^"']+)/, /shortName\s*=\s*["']([^"']+)/].map((re) => (lua.match(re) || [])[1]).filter(Boolean);
  } catch {
    return [];
  }
}

// Qué skins y mods hay en una carpeta tipo Saved Games\DCS: «Liveries/<avión>/<skin>» y
// «Mods/<carpeta o id del entry.lua>», normalizados, con su ruta real.
async function indexar(base) {
  const indice = new Map();
  for (const avion of await subcarpetas(path.join(base, 'Liveries'))) {
    for (const skin of await subcarpetas(path.join(base, 'Liveries', avion))) {
      indice.set(`Liveries/${norm(avion)}/${norm(skin)}`, `Liveries/${avion}/${skin}`);
    }
  }
  for (const tipo of await subcarpetas(path.join(base, 'Mods'))) {
    for (const carpeta of await subcarpetas(path.join(base, 'Mods', tipo))) {
      const real = `Mods/${tipo}/${carpeta}`;
      for (const clave of [carpeta, ...(await idsDePlugin(path.join(base, real)))]) {
        if (!indice.has(`Mods/${norm(clave)}`)) indice.set(`Mods/${norm(clave)}`, real);
      }
    }
  }
  return indice;
}

async function listarArchivos(dir, base = dir) {
  const salida = [];
  for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) salida.push(...(await listarArchivos(abs, base)));
    else if (e.isFile()) salida.push(path.relative(base, abs));
  }
  return salida;
}

function existe(p) {
  return fsp.access(p).then(() => true, () => false);
}

async function hashArchivo(ruta) {
  const h = crypto.createHash('sha256');
  for await (const trozo of fs.createReadStream(ruta, { highWaterMark: 1 << 20 })) h.update(trozo);
  return h.digest('hex');
}

class GestorMods {
  // borrarConPermisos(rutas): borra como administrador (aviso de Windows) lo que no se deja borrar
  // sin permisos, como una skin vieja en la carpeta de DCS dentro de Archivos de programa.
  // alCambiarPanel(savedGames): se llama cada vez que se ponen o se quitan mods (perfil-panel.js).
  // dejarSitio(rutas) y esDeMisMods(ruta): los mods del piloto (mis-mods.js), que ponen archivos en las
  // mismas carpetas. Se apartan de donde vaya uno del escuadrón y no se toman por skins puestas a mano.
  constructor({ dirDatos, log = () => {}, borrarConPermisos = null, alCambiarPanel = null, dejarSitio = null, esDeMisMods = () => false }) {
    this.dirDatos = dirDatos;
    this.dejarSitio = dejarSitio;
    this.esDeMisMods = esDeMisMods;
    this.alCambiarPanel = alCambiarPanel;
    this.borrarConPermisos = borrarConPermisos;
    this.almacen = path.join(dirDatos, 'almacen');
    this.tmp = path.join(dirDatos, 'almacen', '.tmp');
    this.archivoEstado = path.join(dirDatos, 'estado.json');
    this.log = log;
    this.estado = { mods: {}, sesionActiva: false };
  }

  async cargar() {
    await fsp.mkdir(this.tmp, { recursive: true });
    try {
      this.estado = JSON.parse(await fsp.readFile(this.archivoEstado, 'utf8'));
      this.estado.mods ||= {};
    } catch { /* primera vez */ }
    for (const f of await fsp.readdir(this.tmp)) await fsp.rm(path.join(this.tmp, f), { recursive: true, force: true });
  }

  async guardar() {
    const tmp = this.archivoEstado + '.tmp';
    await fsp.writeFile(tmp, JSON.stringify(this.estado, null, 2));
    await fsp.rename(tmp, this.archivoEstado);
  }

  entrada(id) {
    return this.estado.mods[id];
  }

  decidido(id) {
    const e = this.estado.mods[id];
    if (!e) return false;
    return 'decidido' in e ? Boolean(e.decidido) : true;
  }

  async descargar(mod, onProgreso = () => {}, signal = undefined) {
    const marca = `${mod.id}-${crypto.randomBytes(4).toString('hex')}`;
    const zip = path.join(this.tmp, marca + '.zip');
    try {
      return await this.descargarEn(mod, onProgreso, signal, zip, path.join(this.tmp, marca));
    } catch (err) {
      await fsp.rm(zip, { force: true });
      throw err;
    }
  }

  // Corta la descarga en curso (y las que quedan en la cola de sincronizar).
  cancelar() {
    this.abortador?.abort();
  }

  async descargarEn(mod, onProgreso, signal, zip, carpetaTmp) {
    const final = path.join(this.almacen, mod.id, mod.version.replace(/[^\w.-]/g, '_'));

    const res = await fetch(mod.url, { redirect: 'follow', signal });
    if (!res.ok || !res.body) throw new Error(`Descarga fallida de ${mod.nombre} (HTTP ${res.status})`);
    const total = Number(res.headers.get('content-length')) || mod.tamano || 0;
    // El autor ha cambiado su archivo desde que se hizo el catálogo: se sabe por el tamaño, sin bajarlo entero.
    if (mod.sha256 && mod.tamano && total !== mod.tamano && !res.headers.get('content-encoding')) {
      await res.body.cancel().catch(() => {});
      throw Object.assign(new Error(`${mod.nombre}: su autor ha cambiado el archivo y el catálogo todavía no lo tiene. Vuelve a intentarlo dentro de unos minutos.`), { codigo: 'huella' });
    }
    const hash = crypto.createHash('sha256');
    let recibido = 0;
    let ultimoAviso = 0;
    const contador = new Transform({
      transform(trozo, _enc, cb) {
        hash.update(trozo);
        recibido += trozo.length;
        const ahora = Date.now();
        if (ahora - ultimoAviso > 150) { ultimoAviso = ahora; onProgreso({ id: mod.id, recibido, total }); }
        cb(null, trozo);
      },
    });
    await pipeline(Readable.fromWeb(res.body), contador, fs.createWriteStream(zip), { signal });
    onProgreso({ id: mod.id, recibido, total: total || recibido });

    const digest = hash.digest('hex');
    if (mod.sha256 && digest !== mod.sha256) {
      await fsp.rm(zip, { force: true });
      throw Object.assign(new Error(`${mod.nombre}: descarga dañada, vuelve a intentarlo.`), { codigo: 'huella' });
    }

    onProgreso({ id: mod.id, fase: 'descomprimiendo' });
    await extract(zip, { dir: carpetaTmp });
    await fsp.rm(zip, { force: true });
    await fsp.rm(final, { recursive: true, force: true });
    await fsp.mkdir(path.dirname(final), { recursive: true });
    // Si lo de Saved Games viene en una carpeta del autor, el mod es esa carpeta: lo de al lado no se guarda.
    const dentro = mod.tipo === 'instalador' ? null : carpetaDeSavedGames((await listarArchivos(carpetaTmp)).map((a) => a.split(path.sep).join('/')));
    await fsp.rename(path.join(carpetaTmp, dentro || ''), final);
    await fsp.rm(carpetaTmp, { recursive: true, force: true });
    return final;
  }

  // Si el archivo no es el que dice el catálogo, se relee (releer) por si ya está el nuevo y se repite una vez.
  async descargarAlDia(mod, onProgreso, signal, releer) {
    try {
      await this.descargar(mod, onProgreso, signal);
      return mod;
    } catch (err) {
      const nuevo = err.codigo === 'huella' ? await releer?.(mod.id) : null;
      if (!nuevo || (nuevo.sha256 === mod.sha256 && nuevo.tamano === mod.tamano)) throw err;
      await this.descargar(nuevo, onProgreso, signal);
      return nuevo;
    }
  }

  carpetaAlmacen(id, version) {
    return path.join(this.almacen, id, String(version).replace(/[^\w.-]/g, '_'));
  }

  async borrarVersionesViejas(id, versionActual) {
    const dir = path.join(this.almacen, id);
    if (!(await existe(dir))) return;
    const conservar = path.basename(this.carpetaAlmacen(id, versionActual));
    for (const v of await fsp.readdir(dir)) {
      if (v !== conservar) await fsp.rm(path.join(dir, v), { recursive: true, force: true });
    }
  }

  async activar(id, savedGames) {
    const e = this.entrada(id);
    if (!e || !e.version) throw new Error(`El mod ${id} no está descargado`);
    if (e.activo || e.tipo === 'instalador' || e.externo || e.propio) return;
    const origen = this.carpetaAlmacen(id, e.version);
    const raizDestino = path.join(savedGames, e.destino);
    const archivos = await listarArchivos(origen);
    await this.dejarSitio?.(archivos.map((rel) => path.join(raizDestino, rel)));

    e.raiz = savedGames;
    e.archivos = [];
    e.dirsCreados = [];
    e.respaldos = [];
    e.activo = true;
    await this.guardar();

    try {
      const crearDir = async (absDir) => {
        const rel = path.relative(savedGames, absDir);
        const partes = rel.split(path.sep);
        let actual = savedGames;
        for (const p of partes) {
          actual = path.join(actual, p);
          if (!(await existe(actual))) {
            await fsp.mkdir(actual);
            e.dirsCreados.push(path.relative(savedGames, actual));
          }
        }
      };
      await fsp.mkdir(savedGames, { recursive: true });

      for (const rel of archivos) {
        const src = path.join(origen, rel);
        const dst = path.join(raizDestino, rel);
        await crearDir(path.dirname(dst));
        if (await existe(dst)) {
          let respaldo = dst + SUFIJO_RESPALDO;
          let n = 1;
          while (await existe(respaldo)) respaldo = `${dst}${SUFIJO_RESPALDO}${n++}`;
          await fsp.rename(dst, respaldo);
          e.respaldos.push({ archivo: path.relative(savedGames, dst), respaldo: path.relative(savedGames, respaldo) });
        }
        try {
          await fsp.link(src, dst);
        } catch {
          await fsp.copyFile(src, dst);
        }
        e.archivos.push(path.relative(savedGames, dst));
      }
      await this.guardar();
      this.log(`Activado ${id} (${archivos.length} archivos)`);
    } catch (err) {
      await this.desactivar(id).catch(() => {});
      throw err;
    }
  }

  async desactivar(id) {
    const e = this.entrada(id);
    if (!e || !e.activo) return;
    const raiz = e.raiz;
    for (const rel of e.archivos || []) await fsp.rm(path.join(raiz, rel), { force: true });
    for (const r of (e.respaldos || []).slice().reverse()) {
      const resp = path.join(raiz, r.respaldo);
      if (await existe(resp)) await fsp.rename(resp, path.join(raiz, r.archivo)).catch(() => {});
    }
    const dirs = (e.dirsCreados || []).slice().sort((a, b) => b.length - a.length);
    for (const rel of dirs) await fsp.rmdir(path.join(raiz, rel)).catch(() => {});
    e.activo = false;
    e.archivos = [];
    e.respaldos = [];
    e.dirsCreados = [];
    await this.guardar();
    this.log(`Desactivado ${id}`);
    await this.permisoDelPanel(raiz);
  }

  // El permiso de DCS que necesita el panel del MOD BANDITS (permiso-panel.js). Si no se puede escribir,
  // el mod queda puesto igual: el propio panel avisa en DCS de que le falta.
  async permisoDelPanel(savedGames) {
    const hecho = await ajustarPermiso(savedGames).catch((e) => `sin cambiar: ${e.message}`);
    if (hecho) this.log(`Permiso del panel en autoexec.cfg: ${hecho}`);
    this.alCambiarPanel?.(savedGames); // sin esperar: no puede retrasar a los mods
  }

  // Las rutas que ocupan en DCS las skins y mods del escuadrón, para que los del piloto no las pisen.
  puestosEnDcs(mods, savedGames) {
    return Object.entries(this.estado.mods).map(([id, e]) => ({
      nombre: mods.find((m) => m.id === id)?.nombre || id, // sin conexión no hay catálogo, pero siguen puestos
      archivos: e.activo ? e.archivos.map((rel) => path.join(e.raiz, rel)) : [],
      carpetas: [...(e.propio && e.seleccionado ? e.propio.piezas.map((rel) => path.join(savedGames, rel)) : []), ...(Array.isArray(e.externo) ? e.externo : [])],
    })).filter((m) => m.archivos.length || m.carpetas.length);
  }

  async desactivarTodos() {
    for (const id of Object.keys(this.estado.mods)) await this.desactivar(id);
  }

  // ¿Se instaló así, enlazando al almacén los archivos del piloto? (versiones 1.2 a 1.4).
  // Esas skins no se podían desactivar: se pasan a «propias» y se borran solo los enlaces del almacén.
  async adoptadaAntes(mod, e, savedGames) {
    if (e.activo || !e.version || !mod.muestra || !savedGames) return false;
    const opciones = { bigint: true };
    const a = await fsp.stat(path.join(this.carpetaAlmacen(mod.id, e.version), mod.muestra.ruta), opciones).catch(() => null);
    const b = await fsp.stat(path.join(savedGames, mod.destino, mod.muestra.ruta), opciones).catch(() => null);
    return Boolean(a && b && a.ino !== 0n && a.ino === b.ino && a.dev === b.dev);
  }

  // Busca una skin o mod en una carpeta tipo Saved Games\DCS: por su carpeta (sin fijarse en
  // mayúsculas, espacios ni signos) y, los mods, también por el id de su entry.lua o su nombre.
  // Devuelve las rutas reales de sus piezas y si los archivos coinciden con los del escuadrón.
  async buscarEn(base, indice, mod, piezas, archivos) {
    const reales = [];
    for (const pieza of piezas) {
      const p = pieza.split('/');
      let real = null;
      if (p[0] === 'Liveries' && p.length === 3) real = indice.get(`Liveries/${norm(p[1])}/${norm(p[2])}`);
      else if (p[0] === 'Mods' && p.length === 3) real = indice.get(`Mods/${norm(p[2])}`) || (piezas.length === 1 ? indice.get(`Mods/${norm(mod.nombre)}`) : null);
      else if (await existe(path.join(base, pieza))) real = pieza;
      if (!real) return null;
      reales.push([pieza, real]);
    }
    // «Nuestra»: están todos los archivos del escuadrón y con el mismo tamaño, así que es una
    // versión del escuadrón (quizá vieja). «Igual»: además, cada archivo tiene la misma huella
    // (sha256) que en la lista. Solo el tamaño no basta: las .dds de la misma resolución pesan
    // siempre lo mismo aunque cambie el dibujo (la 161th c.16-95 del 22-dic).
    let nuestra = archivos.length > 0;
    let igual = nuestra;
    for (const [rel, tam, huella] of archivos) {
      const completo = mod.destino === '.' ? rel : `${mod.destino}/${rel}`;
      const par = reales.find(([pieza]) => completo === pieza || completo.startsWith(`${pieza}/`));
      const abs = par && path.join(base, par[1] + completo.slice(par[0].length));
      const st = abs && (await fsp.stat(abs).catch(() => null));
      if (!st?.isFile() || st.size !== tam) { nuestra = igual = false; break; }
      if (igual && (!huella || !(await hashArchivo(abs)).startsWith(huella))) igual = false;
    }
    return { piezas: reales.map(([, real]) => real), igual, nuestra };
  }

  // ¿Sigue en el PC lo que se encontró (activado o en la carpeta de desactivados)?
  async sigueAhi(e, savedGames) {
    if (Array.isArray(e.externo)) return (await Promise.all(e.externo.map(existe))).every(Boolean);
    if (e.propio && savedGames) {
      for (const rel of e.propio.piezas) {
        if (!(await existe(path.join(savedGames, rel))) && !(await existe(path.join(savedGames, CARPETA_DESACTIVADOS, rel)))) return false;
      }
      return true;
    }
    return false;
  }

  // Busca en el PC las skins y mods que el piloto ya tiene puestos por su cuenta, para no volver a
  // descargarlos. En Saved Games quedan como «propios» (se pueden desactivar: el launcher mueve su
  // carpeta). En la carpeta de DCS (CoreMods, Bazar, Mods) son «externos»: no se desactivan, pero
  // se comparan igual (externoInfo) y, si son viejos, se cambian por la del escuadrón.
  async detectar(mods, { savedGames, sitiosDcs = [], obtenerLista, onProgreso = () => {} } = {}) {
    const encontrados = [];
    const indices = new Map();
    // Las que la 2.2.3 dio por iguales solo por el tamaño (sin «nuestra») se olvidan para volver a
    // compararlas, ahora también por huella. Solo las activas: las desactivadas no están en su sitio.
    for (const mod of mods) {
      const x = this.estado.mods[mod.id];
      if (x?.propio?.igual && x.propio.nuestra === undefined && x.seleccionado) delete x.propio;
      // Las de la carpeta de DCS hasta la 2.2.5 no se comparaban (siempre «al día»): otra vez.
      if (Array.isArray(x?.externo) && x.externoInfo === undefined) delete x.externo;
    }
    // Cada carpeta es de una sola skin o mod (si dos entradas apuntan a la misma, se queda la primera).
    const usadas = new Set(Object.values(this.estado.mods).flatMap((x) => (x.propio ? x.propio.piezas.map((p) => path.join(savedGames || '', p)) : Array.isArray(x.externo) ? x.externo : [])));
    const indiceDe = async (base) => {
      if (!indices.has(base)) indices.set(base, await indexar(base));
      return indices.get(base);
    };
    for (const mod of mods) {
      if (mod.tipo === 'instalador') continue;
      const e = (this.estado.mods[mod.id] ||= { seleccionado: false, decidido: false, activo: false, version: null });
      e.destino = mod.destino;
      e.tipo = mod.tipo;
      if (typeof e.externo === 'string') delete e.externo; // formato de la 1.3/1.4: se vuelve a buscar
      if (e.propio || e.externo) {
        if (await this.sigueAhi(e, savedGames)) continue;
        delete e.propio;
        delete e.externo;
        await this.guardar();
      }
      if (e.activo) continue;
      if (e.version && (await existe(this.carpetaAlmacen(mod.id, e.version)))) {
        if (!(await this.adoptadaAntes(mod, e, savedGames))) continue;
        await fsp.rm(path.join(this.almacen, mod.id), { recursive: true, force: true });
        e.version = null;
      }

      let archivos = [];
      try { archivos = (await obtenerLista?.(mod))?.archivos || []; } catch { /* sin lista: solo con la muestra */ }
      const piezas = piezasDe(mod.destino, archivos.length ? archivos.map(([rel]) => rel) : mod.muestra ? [mod.muestra.ruta] : []);
      if (!piezas.length) continue;

      let hallado = null;
      let base = null;
      try {
        for (const sitio of [savedGames, ...sitiosDcs].filter(Boolean)) {
          hallado = await this.buscarEn(sitio, await indiceDe(sitio), mod, piezas, archivos);
          if (hallado) { base = sitio; break; }
        }
      } catch (err) {
        this.log(`No se pudo comprobar ${mod.id}: ${err.message}`);
      }
      if (!hallado) continue;
      const absolutas = hallado.piezas.map((rel) => path.join(base, rel));
      if (absolutas.some((a) => usadas.has(a) || this.esDeMisMods(a))) continue;
      absolutas.forEach((a) => usadas.add(a));

      // La versión del escuadrón con la que se comparó: si publica otra, la del piloto ya no es igual.
      if (base === savedGames) e.propio = { ...hallado, version: mod.version };
      else {
        e.externo = absolutas;
        // Sin lista no se puede comparar: se deja como está (no se borra nada de la carpeta de DCS).
        e.externoInfo = archivos.length ? { igual: hallado.igual, nuestra: hallado.nuestra, version: mod.version } : null;
      }
      e.seleccionado = true;
      e.decidido = true;
      await this.guardar();
      onProgreso({ id: mod.id, fase: 'detectado' });
      const donde = path.join(base, hallado.piezas[0]);
      this.log(`${mod.id} ya estaba en ${donde}`);
      encontrados.push(`${mod.nombre} (${donde})`);
    }
    return encontrados;
  }

  // Activa o desactiva una skin o mod propio del piloto moviendo su carpeta entre Saved Games\DCS
  // y Saved Games\DCS\Bandits Launcher - desactivados (DCS no mira ahí). Nunca borra nada.
  async moverPropio(id, savedGames) {
    const e = this.entrada(id);
    if (!e?.propio || !savedGames) return;
    for (const rel of e.propio.piezas) {
      const enDcs = path.join(savedGames, rel);
      const guardada = path.join(savedGames, CARPETA_DESACTIVADOS, rel);
      const [desde, hasta] = e.seleccionado ? [guardada, enDcs] : [enDcs, guardada];
      if (!(await existe(desde)) || (await existe(hasta))) continue;
      await fsp.mkdir(path.dirname(hasta), { recursive: true });
      await fsp.rename(desde, hasta);
    }
    if (e.propio.piezas.includes(GANCHO)) await this.permisoDelPanel(savedGames);
    this.log(`${e.seleccionado ? 'Activado' : 'Desactivado'} ${id} (propio)`);
  }

  // Deja activadas todas las propias (al desinstalar el launcher o si el escuadrón la retira).
  async restaurarPropios(savedGames) {
    for (const [id, e] of Object.entries(this.estado.mods)) {
      if (!e.propio || e.seleccionado) continue;
      e.seleccionado = true;
      await this.moverPropio(id, savedGames);
    }
    await this.guardar();
  }

  // Dónde está una skin o mod en el PC: la carpeta que se abre con «Abrir ubicación».
  async ubicacion(mod, savedGames) {
    const e = this.entrada(mod.id) || {};
    if (Array.isArray(e.externo)) return e.externo[0];
    if (e.propio) return path.join(savedGames, e.seleccionado ? '' : CARPETA_DESACTIVADOS, e.propio.piezas[0]);
    if (!e.version) return null;
    const almacen = this.carpetaAlmacen(mod.id, e.version);
    if (e.tipo === 'instalador') return almacen;
    const pieza = (await this.piezas(mod))[0];
    if (!pieza) return almacen;
    return e.activo ? path.join(savedGames, pieza) : path.join(almacen, mod.destino === '.' ? pieza : path.relative(mod.destino, pieza));
  }

  // Dónde lo pone el launcher dentro de Saved Games\DCS (sus carpetas o archivos sueltos).
  async piezas(mod) {
    const e = this.entrada(mod.id);
    if (!e?.version) return [];
    const archivos = await listarArchivos(this.carpetaAlmacen(mod.id, e.version)).catch(() => []);
    return piezasDe(mod.destino, archivos.map((a) => a.split(path.sep).join('/')));
  }

  async sincronizar(mods, { savedGames, sitiosDcs, obtenerLista, guardarCopias = true, releer = null, onProgreso = () => {} } = {}) {
    const ids = new Set(mods.map((m) => m.id));
    const errores = [];
    let cancelado = false;
    const apartados = [];
    this.abortador = new AbortController();
    const { signal } = this.abortador;
    const detectados = obtenerLista ? await this.detectar(mods, { savedGames, sitiosDcs, obtenerLista, onProgreso }) : [];

    for (const id of Object.keys(this.estado.mods)) {
      if (!ids.has(id)) {
        // Si era una propia desactivada, se le devuelve a su sitio: el launcher deja de gestionarla.
        if (this.estado.mods[id].propio && !this.estado.mods[id].seleccionado) {
          this.estado.mods[id].seleccionado = true;
          await this.moverPropio(id, savedGames);
        }
        await this.desactivar(id);
        await fsp.rm(path.join(this.almacen, id), { recursive: true, force: true });
        delete this.estado.mods[id];
        this.log(`Retirado ${id}`);
      }
    }

    for (const publicado of mods) {
      let mod = publicado;
      const e = (this.estado.mods[mod.id] ||= { seleccionado: false, decidido: false, activo: false, version: null });
      e.destino = mod.destino;
      e.tipo = mod.tipo;
      // Puesta a mano y no es la que publica ahora el escuadrón: se actualiza como las demás.
      // Si era una versión nuestra (vieja), se borra; si era otra suya, se guarda copia (salvo
      // que en Ajustes haya quitado «Guardar copia de mis versiones antiguas»).
      // Igual con las de la carpeta de DCS (la nueva va a Saved Games y la vieja se borra de allí).
      const suya = (e.propio && e.seleccionado) ? e.propio : e.externo ? e.externoInfo || {} : null;
      if (suya && !e.reemplazar && !this.alDia(mod.id, mod)) {
        e.reemplazar = suya.igual || suya.nuestra || guardarCopias === false ? 'borrar' : true;
      }
      // Ya la tiene el piloto: no se descarga, salvo que haya que cambiar la suya por la nuestra.
      if ((e.externo || e.propio) && !e.reemplazar) continue;
      const enAlmacen = e.version && (await existe(this.carpetaAlmacen(mod.id, e.version)));
      if (!e.seleccionado || (enAlmacen && (e.version === mod.version || (seActualizaSolo(mod) && !e.entero)))) continue;
      if (signal.aborted) { cancelado = true; break; }
      // Ya tenía otra versión: es una actualización, y se le cuenta (avisos-mods.js). De una suya
      // solo se sabe cuál era si coincidía con una del escuadrón.
      const tenia = e.version || suya ? { de: e.version || (suya?.igual ? suya.version : null), a: mod.version } : null;

      try {
        mod = await this.descargarAlDia(mod, onProgreso, signal, releer);
        const estabaActivo = e.activo;
        if (estabaActivo) await this.desactivar(mod.id);
        // Solo con la nuestra ya descargada se aparta la suya: si falla, se queda como estaba.
        if (e.propio) apartados.push(await this.apartarPropio(mod, savedGames));
        else if (e.externo) apartados.push(await this.apartarExterno(mod, savedGames));
        e.version = mod.version;
        if (tenia) e.actualizada = tenia;
        else delete e.actualizada;
        await this.guardar();
        if (!seActualizaSolo(mod)) await this.borrarVersionesViejas(mod.id, mod.version);
        if (estabaActivo && savedGames) await this.activar(mod.id, savedGames);
        onProgreso({ id: mod.id, fase: 'listo' });
      } catch (err) {
        delete e.reemplazar; // cancelado o con error: sigue con la suya hasta la próxima vez
        if (signal.aborted) {
          cancelado = true;
          onProgreso({ id: mod.id, fase: 'nada' });
          break;
        }
        errores.push(err.message);
        onProgreso({ id: mod.id, fase: 'error', mensaje: err.message });
      } finally {
        delete e.entero;
      }
    }
    this.abortador = null;
    await this.guardar();
    return { errores, detectados, cancelado, apartados };
  }

  async aplicarSeleccion(savedGames) {
    for (const [id, e] of Object.entries(this.estado.mods)) {
      if (e.propio) await this.moverPropio(id, savedGames);
      else if (e.seleccionado && e.version) await this.activar(id, savedGames);
      else await this.desactivar(id);
    }
    await this.permisoDelPanel(savedGames);
  }

  // ¿Tiene el piloto la versión que publica ahora el escuadrón? Las que puso él a mano solo
  // cuentan como al día si son iguales (mismos archivos, tamaños y huellas) a la publicada cuando se
  // compararon y el escuadrón no ha publicado otra después. Una vieja o distinta no lo está y le
  // sale «Actualización» igual que a las que descargó el launcher. Lo mismo con las de la carpeta de
  // DCS (externas); solo si no se pudieron comparar (sin lista) se dan por buenas.
  alDia(id, mod) {
    const e = this.entrada(id) || {};
    if (seActualizaSolo(mod) && e.version) return true; // si hay otra, novedad()
    if (e.externo) return !e.externoInfo || (Boolean(e.externoInfo.igual) && e.externoInfo.version === mod.version);
    if (e.propio) return Boolean(e.propio.igual) && e.propio.version === mod.version;
    return e.version === mod.version;
  }

  // ¿Ha sacado el autor otra versión de un mod con su propio instalador? Hasta que el piloto lo abre para
  // actualizarlo: lo que hace después dentro de él no lo sabe el launcher.
  novedad(id, mod) {
    const e = this.entrada(id);
    return Boolean(seActualizaSolo(mod) && e?.version && ![e.version, e.abierta].includes(mod.version));
  }

  async abiertoInstalador(id, mod) {
    if (!this.novedad(id, mod)) return;
    this.entrada(id).abierta = mod.version;
    await this.guardar();
  }

  // Bajar el paquete entero aunque ya tenga uno (el suyo está estropeado o es de los que no se actualizan):
  // va a otra carpeta y la de antes se queda.
  async pedirEntero(id) {
    this.entrada(id).entero = true;
    await this.guardar();
  }

  // Mueve la versión del piloto (esté activa o desactivada) a Saved Games\DCS\Bandits Launcher -
  // versiones anteriores, con las mismas carpetas. Si ya hay una copia, numera. Si era una nuestra,
  // o en Ajustes no quiere copias (reemplazar === 'borrar'), se borra.
  async apartarPropio(mod, savedGames) {
    const e = this.entrada(mod.id);
    const borrar = e.reemplazar === 'borrar';
    let donde = null;
    for (const rel of e.propio.piezas) {
      const desde = [path.join(savedGames, rel), path.join(savedGames, CARPETA_DESACTIVADOS, rel)];
      const origen = (await existe(desde[0])) ? desde[0] : (await existe(desde[1])) ? desde[1] : null;
      if (!origen) continue;
      if (borrar) {
        await fsp.rm(origen, { recursive: true, force: true });
        continue;
      }
      let hasta = path.join(savedGames, CARPETA_ANTERIORES, rel);
      for (let n = 2; await existe(hasta); n++) hasta = path.join(savedGames, CARPETA_ANTERIORES, `${rel} (${n})`);
      await fsp.mkdir(path.dirname(hasta), { recursive: true });
      await fsp.rename(origen, hasta);
      donde ||= hasta;
    }
    delete e.propio;
    delete e.reemplazar;
    this.log(`${mod.id}: la versión del piloto ${borrar ? 'se ha borrado' : `pasa a ${donde || '(no estaba)'}`}`);
    return { nombre: mod.nombre, donde, borrada: borrar };
  }

  // La de la carpeta de DCS, al cambiarla por la del escuadrón: copia en Saved Games\DCS\Bandits
  // Launcher - versiones anteriores (si era otra suya y quiere copias) y se borra de allí. Si no
  // se puede borrar (no acepta el aviso de permisos), error: no se pone la nueva y sigue la suya.
  async apartarExterno(mod, savedGames) {
    const e = this.entrada(mod.id);
    const borrar = e.reemplazar === 'borrar' || !savedGames;
    let donde = null;
    if (!borrar) {
      for (const abs of e.externo) {
        if (!(await existe(abs))) continue;
        const rel = path.join(path.basename(path.dirname(path.dirname(abs))), path.basename(path.dirname(abs)), path.basename(abs));
        let hasta = path.join(savedGames, CARPETA_ANTERIORES, rel);
        for (let n = 2; await existe(hasta); n++) hasta = path.join(savedGames, CARPETA_ANTERIORES, `${rel} (${n})`);
        await fsp.cp(abs, hasta, { recursive: true });
        donde ||= hasta;
      }
    }
    const quedan = await this.borrarRutas(e.externo);
    if (quedan.length) throw new Error(`No se ha podido borrar la versión vieja de la carpeta de DCS (hay que aceptar el aviso de permisos de Windows). Bórrala a mano: ${quedan.join(', ')}`);
    delete e.externo;
    delete e.externoInfo;
    delete e.reemplazar;
    this.log(`${mod.id}: la versión de la carpeta de DCS ${borrar ? 'se ha borrado' : `pasa a ${donde}`}`);
    return { nombre: mod.nombre, donde, borrada: borrar };
  }

  // Borra carpetas o archivos sueltos. Lo que Windows no deja (EPERM/EACCES: la carpeta de DCS en
  // Archivos de programa) se borra de una vez con permisos de administrador. Devuelve lo que queda.
  async borrarRuta(ruta) {
    await fsp.rm(ruta, { recursive: true, force: true });
  }

  async borrarRutas(rutas) {
    const sinPermiso = [];
    for (const r of rutas) {
      try {
        await this.borrarRuta(r);
      } catch (err) {
        if (err.code !== 'EPERM' && err.code !== 'EACCES') throw err;
        sinPermiso.push(r);
      }
    }
    if (sinPermiso.length && this.borrarConPermisos) {
      try { await this.borrarConPermisos(sinPermiso); } catch (err) { this.log(`Borrar con permisos: ${err.message}`); }
    }
    const quedan = [];
    for (const r of sinPermiso) if (await existe(r)) quedan.push(r);
    return quedan;
  }

  // Ajustes › «Borrar mis skins puestas a mano»: dónde tiene el piloto copias suyas de cada skin o
  // mod. Las propias (Saved Games, activas o desactivadas), las de la carpeta de DCS y cualquier otra
  // con el mismo nombre en la carpeta de DCS, aunque el launcher ya lleve la suya en Saved Games
  // (DCS vería las dos). Solo carpetas Liveries/<avión>/<skin> o Mods/<tipo>/<mod>.
  async copiasDelPiloto(mods, { savedGames, sitiosDcs = [], obtenerLista } = {}) {
    const res = [];
    const indices = new Map();
    for (const mod of mods) {
      if (mod.tipo === 'instalador') continue;
      const e = this.entrada(mod.id) || {};
      const rutas = new Set();
      if (e.propio && savedGames) {
        for (const rel of e.propio.piezas) {
          for (const b of [savedGames, path.join(savedGames, CARPETA_DESACTIVADOS)]) {
            if (await existe(path.join(b, rel))) rutas.add(path.join(b, rel));
          }
        }
      }
      for (const abs of Array.isArray(e.externo) ? e.externo : []) if (await existe(abs)) rutas.add(abs);
      let archivos = [];
      try { archivos = (await obtenerLista?.(mod))?.archivos || []; } catch { /* solo con la muestra */ }
      const piezas = piezasDe(mod.destino, archivos.length ? archivos.map(([rel]) => rel) : mod.muestra ? [mod.muestra.ruta] : [])
        .filter((p) => /^(Liveries|Mods)\/[^/]+\/[^/]+$/.test(p));
      if (piezas.length) {
        for (const sitio of sitiosDcs) {
          if (!indices.has(sitio)) indices.set(sitio, await indexar(sitio));
          const hallado = await this.buscarEn(sitio, indices.get(sitio), mod, piezas, []);
          for (const rel of hallado?.piezas || []) rutas.add(path.join(sitio, rel));
        }
      }
      if (rutas.size) res.push({ id: mod.id, rutas: [...rutas] });
    }
    return res;
  }

  // Borra esas copias (una sola petición de permisos para todas). Las que eran propias o externas
  // quedan sin instalar; lo que lleva el launcher no se toca. Devuelve las rutas que no se borraron.
  async borrarCopias(copias, savedGames) {
    const quedan = await this.borrarRutas(copias.flatMap((c) => c.rutas));
    for (const { id, rutas } of copias) {
      const e = this.entrada(id);
      if (!e || rutas.some((r) => quedan.includes(r))) continue;
      if (e.propio && savedGames) {
        for (const rel of e.propio.piezas) await fsp.rm(path.join(savedGames, CARPETA_DESACTIVADOS, rel), { recursive: true, force: true });
      }
      if (!e.propio && !e.externo) continue;
      delete e.propio;
      delete e.externo;
      delete e.externoInfo;
      delete e.reemplazar;
      await this.borrarDescarga(id);
      this.log(`Borrada la copia del piloto: ${id}`);
    }
    await this.guardar();
    return quedan;
  }

  async seleccionar(id, valor) {
    const e = (this.estado.mods[id] ||= { activo: false, version: null });
    e.seleccionado = Boolean(valor);
    e.decidido = true;
    await this.guardar();
  }

  // El icono de borrar de su ficha: además de lo descargado por el launcher, borra lo que puso el
  // piloto a mano en Saved Games (activo o desactivado) o lo que está en la carpeta de DCS. Queda
  // sin instalar y la del escuadrón se pone con su botón «Instalar». Solo carpetas o archivos de esa
  // skin o mod: nunca una ruta vacía, con «..» o de un solo nivel (como Liveries entera).
  async borrarDelPc(id, savedGames) {
    const e = this.entrada(id);
    if (!e) return;
    const segura = (rel) => {
      const partes = String(rel || '').split(/[\\/]/).filter(Boolean);
      return partes.length >= 2 && !partes.includes('..');
    };
    if (e.propio && savedGames) {
      for (const rel of e.propio.piezas.filter(segura)) {
        for (const base of [savedGames, path.join(savedGames, CARPETA_DESACTIVADOS)]) {
          await fsp.rm(path.join(base, rel), { recursive: true, force: true });
        }
      }
      delete e.propio;
      delete e.reemplazar;
      await this.permisoDelPanel(savedGames);
    }
    if (Array.isArray(e.externo)) {
      const quedan = await this.borrarRutas(e.externo.filter((a) => path.isAbsolute(a) && segura(a)));
      if (quedan.length) throw new Error(`No se ha podido borrar de la carpeta de DCS (hay que aceptar el aviso de permisos de Windows). Bórrala a mano: ${quedan.join(', ')}`);
      delete e.externo;
      delete e.externoInfo;
    }
    this.log(`Borrado del PC: ${id}`);
    await this.borrarDescarga(id);
  }

  async borrarDescarga(id) {
    const e = this.entrada(id);
    if (e?.propio || e?.externo) return; // son archivos del piloto: el launcher nunca los borra
    await this.desactivar(id);
    await fsp.rm(path.join(this.almacen, id), { recursive: true, force: true });
    if (e) {
      e.version = null;
      e.seleccionado = false;
      e.decidido = true;
    }
    await this.guardar();
  }
}

module.exports = { GestorMods, seActualizaSolo, listarArchivos, hashArchivo, piezasDe, CARPETA_DESACTIVADOS, CARPETA_ANTERIORES };
