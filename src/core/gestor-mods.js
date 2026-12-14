// Descarga, guarda y activa/desactiva skins y mods.
//
// Idea clave: los archivos descargados viven en la carpeta del launcher (almacén),
// nunca en la instalación de DCS. "Activar" un mod = enlazarlo/copiarlo dentro de
// Saved Games\DCS y apuntar cada archivo puesto. "Desactivar" = quitar exactamente esos
// archivos y restaurar lo que hubiera antes. Así DCS queda limpio cuando el mod está apagado.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');
const extract = require('extract-zip');

const SUFIJO_RESPALDO = '.respaldo-launcher';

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

class GestorMods {
  constructor({ dirDatos, log = () => {} }) {
    this.dirDatos = dirDatos;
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
    // Limpiar descargas a medias de una ejecución anterior.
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

  // ¿El piloto ya ha dicho sí o no a este mod? (las instalaciones de antes de esta función cuentan como decididas)
  decidido(id) {
    const e = this.estado.mods[id];
    if (!e) return false;
    return 'decidido' in e ? Boolean(e.decidido) : true;
  }

  // ---------- Descarga ----------

  async descargar(mod, onProgreso = () => {}) {
    const marca = `${mod.id}-${crypto.randomBytes(4).toString('hex')}`;
    const zip = path.join(this.tmp, marca + '.zip');
    const carpetaTmp = path.join(this.tmp, marca);
    const final = path.join(this.almacen, mod.id, mod.version.replace(/[^\w.-]/g, '_'));

    const res = await fetch(mod.url, { redirect: 'follow' });
    if (!res.ok || !res.body) throw new Error(`Descarga fallida de ${mod.nombre} (HTTP ${res.status})`);
    const total = Number(res.headers.get('content-length')) || mod.tamano || 0;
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
    await pipeline(Readable.fromWeb(res.body), contador, fs.createWriteStream(zip));
    onProgreso({ id: mod.id, recibido, total: total || recibido });

    const digest = hash.digest('hex');
    if (mod.sha256 && digest !== mod.sha256) {
      await fsp.rm(zip, { force: true });
      throw new Error(`${mod.nombre}: el archivo descargado está dañado (sha256 no coincide). Vuelve a intentarlo.`);
    }

    onProgreso({ id: mod.id, fase: 'descomprimiendo' });
    await extract(zip, { dir: carpetaTmp }); // extract-zip bloquea rutas que intenten salir de la carpeta
    await fsp.rm(zip, { force: true });
    await fsp.rm(final, { recursive: true, force: true });
    await fsp.mkdir(path.dirname(final), { recursive: true });
    await fsp.rename(carpetaTmp, final);
    return final;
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

  // ---------- Activar / desactivar ----------

  async activar(id, savedGames) {
    const e = this.entrada(id);
    if (!e || !e.version) throw new Error(`El mod ${id} no está descargado`);
    if (e.activo) return;
    const origen = this.carpetaAlmacen(id, e.version);
    const raizDestino = path.join(savedGames, e.destino);
    const archivos = await listarArchivos(origen);

    e.raiz = savedGames;
    e.archivos = [];
    e.dirsCreados = [];
    e.respaldos = [];
    e.activo = true; // se marca antes para que un fallo a medias se pueda deshacer
    await this.guardar();

    try {
      // Crear carpetas que falten, apuntando cuáles creamos nosotros.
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
          // Ya había un archivo con ese nombre (p. ej. la skin instalada a mano antes): se guarda y se restaura al desactivar.
          let respaldo = dst + SUFIJO_RESPALDO;
          let n = 1;
          while (await existe(respaldo)) respaldo = `${dst}${SUFIJO_RESPALDO}${n++}`;
          await fsp.rename(dst, respaldo);
          e.respaldos.push({ archivo: path.relative(savedGames, dst), respaldo: path.relative(savedGames, respaldo) });
        }
        try {
          await fsp.link(src, dst); // enlace: instantáneo y sin duplicar espacio
        } catch {
          await fsp.copyFile(src, dst); // otra unidad u otro sistema de archivos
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
    for (const rel of dirs) await fsp.rmdir(path.join(raiz, rel)).catch(() => {}); // solo si quedó vacía
    e.activo = false;
    e.archivos = [];
    e.respaldos = [];
    e.dirsCreados = [];
    await this.guardar();
    this.log(`Desactivado ${id}`);
  }

  async desactivarTodos() {
    for (const id of Object.keys(this.estado.mods)) await this.desactivar(id);
  }

  // ---------- Sincronizar con el manifest ----------

  // Deja el almacén igual que el manifest: descarga lo nuevo/actualizado y quita lo retirado.
  async sincronizar(mods, { savedGames, onProgreso = () => {} } = {}) {
    const ids = new Set(mods.map((m) => m.id));
    const errores = [];

    // Mods retirados del repositorio: se desactivan y se borran.
    for (const id of Object.keys(this.estado.mods)) {
      if (!ids.has(id)) {
        await this.desactivar(id);
        await fsp.rm(path.join(this.almacen, id), { recursive: true, force: true });
        delete this.estado.mods[id];
        this.log(`Retirado ${id}`);
      }
    }

    for (const mod of mods) {
      // Lo nuevo queda pendiente hasta que el piloto lo acepte (salvo lo obligatorio).
      const e = (this.estado.mods[mod.id] ||= { seleccionado: false, decidido: false, activo: false, version: null });
      e.destino = mod.destino;
      if (mod.obligatorio) { e.seleccionado = true; e.decidido = true; }
      const enAlmacen = e.version && (await existe(this.carpetaAlmacen(mod.id, e.version)));
      if (!e.seleccionado || (enAlmacen && e.version === mod.version)) continue;

      try {
        await this.descargar(mod, onProgreso);
        const estabaActivo = e.activo;
        if (estabaActivo) await this.desactivar(mod.id);
        e.version = mod.version;
        await this.guardar();
        await this.borrarVersionesViejas(mod.id, mod.version);
        if (estabaActivo && savedGames) await this.activar(mod.id, savedGames);
        onProgreso({ id: mod.id, fase: 'listo' });
      } catch (err) {
        errores.push(err.message);
        onProgreso({ id: mod.id, fase: 'error', mensaje: err.message });
      }
    }
    await this.guardar();
    return { errores };
  }

  // Activa los seleccionados y desactiva el resto.
  async aplicarSeleccion(savedGames) {
    for (const [id, e] of Object.entries(this.estado.mods)) {
      if (e.seleccionado && e.version) await this.activar(id, savedGames);
      else await this.desactivar(id);
    }
  }

  async seleccionar(id, valor) {
    // Si el mod es nuevo todavía no tiene entrada: se crea (sincronizar rellenará el resto).
    const e = (this.estado.mods[id] ||= { activo: false, version: null });
    e.seleccionado = Boolean(valor);
    e.decidido = true;
    await this.guardar();
  }

  async borrarDescarga(id) {
    await this.desactivar(id);
    await fsp.rm(path.join(this.almacen, id), { recursive: true, force: true });
    const e = this.entrada(id);
    if (e) e.version = null;
    await this.guardar();
  }
}

module.exports = { GestorMods, listarArchivos };
