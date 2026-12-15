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

async function hashArchivo(ruta) {
  const h = crypto.createHash('sha256');
  for await (const trozo of fs.createReadStream(ruta, { highWaterMark: 1 << 20 })) h.update(trozo);
  return h.digest('hex');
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
      throw new Error(`${mod.nombre}: descarga dañada, vuelve a intentarlo.`);
    }

    onProgreso({ id: mod.id, fase: 'descomprimiendo' });
    await extract(zip, { dir: carpetaTmp });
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

  async activar(id, savedGames) {
    const e = this.entrada(id);
    if (!e || !e.version) throw new Error(`El mod ${id} no está descargado`);
    if (e.activo || e.tipo === 'instalador' || e.externo) return;
    const origen = this.carpetaAlmacen(id, e.version);
    const raizDestino = path.join(savedGames, e.destino);
    const archivos = await listarArchivos(origen);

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
  }

  async desactivarTodos() {
    for (const id of Object.keys(this.estado.mods)) await this.desactivar(id);
  }

  // ¿El piloto ya tiene esta skin o mod en Saved Games, idéntico archivo por archivo?
  // Si es así, se guarda en el almacén con enlaces a esos mismos archivos (sin descargar
  // ni ocupar espacio extra). Sus archivos no se tocan: al desactivar vuelven a quedar como estaban.
  // Las skins también se buscan en las carpetas Liveries de CoreMods (raicesLiveries): si está
  // allí devuelve { externo: carpeta } y no se copia nada, porque DCS ya la ve.
  async yaEnElPc(mod, { savedGames, raicesLiveries = [], obtenerLista, onProgreso = () => {} }) {
    if (!mod.muestra || !obtenerLista || mod.tipo === 'instalador') return false;
    const e = this.entrada(mod.id);
    if (e?.comprobado === mod.version) return false;
    const sitios = [];
    if (savedGames) sitios.push({ raiz: path.join(savedGames, mod.destino), ruta: (rel) => rel });
    if (mod.destino === '.' && mod.muestra.ruta.startsWith('Liveries/')) {
      for (const r of raicesLiveries) sitios.push({ raiz: r, ruta: (rel) => rel.slice('Liveries/'.length), externo: true });
    }
    let sitio = null;
    for (const s of sitios) {
      const muestra = await fsp.stat(path.join(s.raiz, s.ruta(mod.muestra.ruta))).catch(() => null);
      if (muestra?.isFile() && muestra.size === mod.muestra.tamano) { sitio = s; break; }
    }
    if (!sitio) return false;
    const raiz = sitio.raiz;

    let lista;
    try { lista = await obtenerLista(mod); } catch { return false; }
    if (!lista || lista.version !== mod.version || !lista.archivos.length) return false;
    if (sitio.externo && !lista.archivos.every(([rel]) => rel.startsWith('Liveries/'))) return false;
    lista = { ...lista, archivos: lista.archivos.map(([rel, ...resto]) => [sitio.ruta(rel), ...resto]) };

    const descartar = async () => {
      onProgreso({ id: mod.id, fase: 'nada' });
      e.comprobado = mod.version;
      await this.guardar();
      return false;
    };
    for (const [rel, tam] of lista.archivos) {
      const st = await fsp.stat(path.join(raiz, rel)).catch(() => null);
      if (!st?.isFile() || st.size !== tam) return descartar();
    }
    onProgreso({ id: mod.id, fase: 'comprobando' });
    for (const [rel, , huella] of lista.archivos) {
      if (!(await hashArchivo(path.join(raiz, rel))).startsWith(huella)) return descartar();
    }
    if (sitio.externo) return { externo: raiz };

    const carpetaTmp = path.join(this.tmp, `${mod.id}-${crypto.randomBytes(4).toString('hex')}`);
    for (const [rel] of lista.archivos) {
      const src = path.join(raiz, rel);
      const dst = path.join(carpetaTmp, rel);
      await fsp.mkdir(path.dirname(dst), { recursive: true });
      try {
        await fsp.link(src, dst);
      } catch {
        await fsp.copyFile(src, dst);
      }
    }
    const final = this.carpetaAlmacen(mod.id, mod.version);
    await fsp.rm(final, { recursive: true, force: true });
    await fsp.mkdir(path.dirname(final), { recursive: true });
    await fsp.rename(carpetaTmp, final);
    return true;
  }

  // Skin puesta a mano en CoreMods: ¿sigue allí y en la versión publicada?
  async sigueExterno(mod, e) {
    if (e.version !== mod.version) return false;
    if (!mod.muestra) return true;
    return existe(path.join(e.externo, mod.muestra.ruta.replace(/^Liveries\//, '')));
  }

  // Busca en el PC las skins y mods que aún no están en el almacén.
  // soloPendientes: solo los que el piloto aún no ha aceptado ni rechazado.
  async detectar(mods, { savedGames, raicesLiveries, obtenerLista, onProgreso = () => {}, soloPendientes = false } = {}) {
    const encontrados = [];
    for (const mod of mods) {
      const e = (this.estado.mods[mod.id] ||= { seleccionado: false, decidido: false, activo: false, version: null });
      e.destino = mod.destino;
      e.tipo = mod.tipo;
      if (e.externo) {
        if (await this.sigueExterno(mod, e)) continue;
        // Ya no está en CoreMods (o hay versión nueva): pasa a gestionarla el launcher.
        delete e.externo;
        e.version = null;
      }
      if (e.activo || (e.version && (await existe(this.carpetaAlmacen(mod.id, e.version))))) continue;
      const pendiente = !this.decidido(mod.id) && !mod.obligatorio;
      if (soloPendientes ? !pendiente : !(e.seleccionado || pendiente || mod.obligatorio)) continue;
      let hallado;
      try {
        hallado = await this.yaEnElPc(mod, { savedGames, raicesLiveries, obtenerLista, onProgreso });
        if (!hallado) continue;
      } catch (err) {
        this.log(`No se pudo comprobar ${mod.id}: ${err.message}`);
        continue;
      }
      if (hallado.externo) e.externo = hallado.externo;
      e.version = mod.version;
      e.seleccionado = true;
      e.decidido = true;
      await this.guardar();
      onProgreso({ id: mod.id, fase: 'detectado' });
      this.log(`${mod.id} ya estaba en el PC${e.externo ? ' (CoreMods)' : ''}`);
      encontrados.push(e.externo ? `${mod.nombre} (en CoreMods)` : mod.nombre);
    }
    return encontrados;
  }

  async sincronizar(mods, { savedGames, raicesLiveries, obtenerLista, onProgreso = () => {} } = {}) {
    const ids = new Set(mods.map((m) => m.id));
    const errores = [];
    let cancelado = false;
    this.abortador = new AbortController();
    const { signal } = this.abortador;
    const detectados = obtenerLista ? await this.detectar(mods, { savedGames, raicesLiveries, obtenerLista, onProgreso }) : [];

    for (const id of Object.keys(this.estado.mods)) {
      if (!ids.has(id)) {
        await this.desactivar(id);
        await fsp.rm(path.join(this.almacen, id), { recursive: true, force: true });
        delete this.estado.mods[id];
        this.log(`Retirado ${id}`);
      }
    }

    for (const mod of mods) {
      const e = (this.estado.mods[mod.id] ||= { seleccionado: false, decidido: false, activo: false, version: null });
      e.destino = mod.destino;
      e.tipo = mod.tipo;
      if (mod.obligatorio) { e.seleccionado = true; e.decidido = true; }
      if (e.externo) {
        if (await this.sigueExterno(mod, e)) continue;
        delete e.externo;
        e.version = null;
      }
      const enAlmacen = e.version && (await existe(this.carpetaAlmacen(mod.id, e.version)));
      if (!e.seleccionado || (enAlmacen && e.version === mod.version)) continue;
      if (signal.aborted) { cancelado = true; break; }

      try {
        await this.descargar(mod, onProgreso, signal);
        const estabaActivo = e.activo;
        if (estabaActivo) await this.desactivar(mod.id);
        e.version = mod.version;
        await this.guardar();
        await this.borrarVersionesViejas(mod.id, mod.version);
        if (estabaActivo && savedGames) await this.activar(mod.id, savedGames);
        onProgreso({ id: mod.id, fase: 'listo' });
      } catch (err) {
        if (signal.aborted) {
          cancelado = true;
          onProgreso({ id: mod.id, fase: 'nada' });
          break;
        }
        errores.push(err.message);
        onProgreso({ id: mod.id, fase: 'error', mensaje: err.message });
      }
    }
    this.abortador = null;
    await this.guardar();
    return { errores, detectados, cancelado };
  }

  async aplicarSeleccion(savedGames) {
    for (const [id, e] of Object.entries(this.estado.mods)) {
      if (e.seleccionado && e.version) await this.activar(id, savedGames);
      else await this.desactivar(id);
    }
  }

  async seleccionar(id, valor) {
    const e = (this.estado.mods[id] ||= { activo: false, version: null });
    e.seleccionado = Boolean(valor);
    e.decidido = true;
    await this.guardar();
  }

  async borrarDescarga(id) {
    await this.desactivar(id);
    await fsp.rm(path.join(this.almacen, id), { recursive: true, force: true });
    const e = this.entrada(id);
    if (e) {
      delete e.externo;
      e.version = null;
      e.seleccionado = false;
      e.decidido = true;
    }
    await this.guardar();
  }
}

module.exports = { GestorMods, listarArchivos, hashArchivo };
