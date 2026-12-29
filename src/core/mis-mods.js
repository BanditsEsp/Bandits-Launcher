// «Mis mods»: los mods que el piloto se baja por su cuenta, con la idea de OVGME. Están en una carpeta
// fuera de DCS (uno por carpeta o comprimido), y se activan y se quitan sin perder nada de lo que había.
//
// Para cada archivo de DCS que tocan los mods se guarda una pila: el original (si lo había) y los mods que
// lo ponen, del primero que se activó al último. En DCS está siempre el de arriba. Por eso se pueden
// activar dos mods que comparten archivos y quitarlos en cualquier orden.
//
// Todos los cambios pasan por cambiar(): recibe la lista de mods que tiene que haber, la compara con lo
// que hay y saca los pasos (plan-mods.js), que se hacen enteros o se deshacen enteros.
//
// Los originales se guardan en los datos del launcher, no dentro de DCS: su reparación borra de la carpeta
// de DCS todo lo que no conoce.

const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { reconocer, EXTENSIONES } = require('./estructura-mod');
const { descomprimir } = require('./descomprimir');
const { carpetasDeOvgme } = require('./ovgme');
const { CARPETA_ANTERIORES } = require('./gestor-mods');
const { hacer, deshacer, hechosSegunDiario } = require('./plan-mods');

const CARPETA = 'Bandits Launcher - mis mods';
const MARGEN = 300 * 1024 * 1024; // el espacio libre que se deja siempre en el disco
const RAICES = ['sg', 'dcs'];

const stat = (ruta) => fsp.stat(ruta).catch(() => null);
const clave = (rel) => rel.toLowerCase();
const misma = (a, b) => clave(path.resolve(a)) === clave(path.resolve(b));
const contiene = (carpeta, ruta) => misma(carpeta, ruta) || clave(path.resolve(ruta)).startsWith(clave(path.resolve(carpeta)) + path.sep);
const nombreDe = (id) => path.basename(id).replace(EXTENSIONES, '');
const nada = () => ({ sg: { raiz: '', archivos: {}, dirs: [] }, dcs: { raiz: '', archivos: {}, dirs: [] } });
const fallo = (codigo, texto) => Object.assign(new Error(texto), { codigo });

/** Los archivos de una carpeta, con su tamaño. Los enlaces simbólicos no se siguen. */
async function listar(dir, base = '') {
  const partes = await Promise.all((await fsp.readdir(path.join(dir, base), { withFileTypes: true })).map(async (e) => {
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) return listar(dir, rel);
    return e.isFile() ? [{ rel, tam: (await fsp.stat(path.join(dir, rel))).size }] : [];
  }));
  return partes.flat();
}

async function iguales(a, b) {
  const huella = async (ruta) => {
    const h = crypto.createHash('sha256');
    for await (const trozo of fs.createReadStream(ruta)) h.update(trozo);
    return h.digest('hex');
  };
  return (await huella(a)) === (await huella(b));
}

async function sePuedeEscribir(dir) {
  const prueba = path.join(dir, `.bandits-${crypto.randomBytes(4).toString('hex')}`);
  try {
    await fsp.writeFile(prueba, '', { flag: 'wx' });
    await fsp.rm(prueba);
    return true;
  } catch {
    return false;
  }
}

class MisMods {
  /**
   * @param {object} o
   * @param {string} o.dirDatos
   * @param {() => {sg: string, dcs: string}} o.raices   Saved Games\DCS y la carpeta de DCS World ('' si no se sabe)
   * @param {() => Promise<{nombre: string, archivos: string[], carpetas: string[]}[]>} o.delEscuadron  lo que tienen
   *   puesto los mods y skins del escuadrón (rutas completas)
   * @param {(modo: string, archivoPlan: string) => Promise<object>} o.conPermisos  permisos-mods.js
   * @param {(ruta: string) => Promise<void>} o.aLaPapelera
   */
  constructor({ dirDatos, raices, delEscuadron = async () => [], conPermisos = null, aLaPapelera = null, ovgme = carpetasDeOvgme, log = () => {} }) {
    this.dir = path.join(dirDatos, 'mis-mods');
    this.archivoEstado = path.join(this.dir, 'estado.json');
    this.originales = path.join(this.dir, 'originales');
    this.descartes = path.join(this.dir, 'descartes');
    this.extraidos = path.join(this.dir, 'extraidos');
    Object.assign(this, { raices, delEscuadron, conPermisos, aLaPapelera, ovgme, log });
    this.estado = { activos: [], puestos: nada(), elecciones: {}, perfiles: [], enlazadas: [], carpetaNueva: null, retirados: [], sinOvgme: false, enCurso: false };
    this.leidos = new Map(); // id -> sus archivos, para no releer el disco en cada clic
  }

  async cargar() {
    await fsp.mkdir(this.dir, { recursive: true });
    try {
      this.estado = { ...this.estado, ...JSON.parse(await fsp.readFile(this.archivoEstado, 'utf8')) };
    } catch { /* primera vez */ }
    if (!this.estado.enCurso) await this.limpiar();
  }

  async guardar() {
    await fsp.writeFile(`${this.archivoEstado}.tmp`, JSON.stringify(this.estado, null, 1));
    await fsp.rename(`${this.archivoEstado}.tmp`, this.archivoEstado);
  }

  // Lo que ya no hace falta: originales que DCS ha cambiado por otros y comprimidos de mods desactivados.
  async limpiar() {
    await fsp.rm(this.descartes, { recursive: true, force: true }).catch(() => {});
    const nuevos = this.carpetas()[0]; // lo que se estaba añadiendo cuando se cerró el launcher
    for (const nombre of await fsp.readdir(nuevos).catch(() => [])) {
      if (/^\.[0-9a-f]{8}$/.test(nombre)) await fsp.rm(path.join(nuevos, nombre), { recursive: true, force: true }).catch(() => {});
    }
    const enUso = new Set(this.estado.activos.map((id) => path.basename(this.carpetaExtraida(id))));
    for (const nombre of await fsp.readdir(this.extraidos).catch(() => [])) {
      if (!enUso.has(nombre)) await fsp.rm(path.join(this.extraidos, nombre), { recursive: true, force: true }).catch(() => {});
    }
  }

  // ── La biblioteca: dónde están los mods ─────────────────────────────────────

  carpetaPropia() {
    return path.join(path.dirname(this.raices().sg), CARPETA);
  }

  /** La primera es donde se guardan los nuevos. */
  carpetas() {
    const propia = this.carpetaPropia();
    const todas = [this.estado.carpetaNueva || propia, propia, ...this.estado.enlazadas.map((c) => c.ruta)];
    return todas.filter((c, i) => todas.findIndex((x) => misma(x, c)) === i);
  }

  async enlazar(ruta, raiz = null) {
    const { sg, dcs } = this.raices();
    if (path.parse(ruta).root === ruta) throw new Error('Elige una carpeta, no un disco entero.');
    if ([sg, dcs].filter(Boolean).some((r) => contiene(r, ruta) || contiene(ruta, r))) throw new Error('Esa carpeta es de DCS. Los mods tienen que estar en una carpeta aparte.');
    if (!(await stat(ruta))?.isDirectory()) throw new Error('Esa carpeta no existe.');
    if (this.carpetas().some((c) => misma(c, ruta))) return;
    this.estado.enlazadas.push({ ruta, raiz });
    await this.guardar();
  }

  /** El piloto no quiere usar la carpeta de OVGME: no se le ofrece más (en «Carpetas» la puede elegir). */
  async noOfrecerOvgme() {
    this.estado.sinOvgme = true;
    await this.guardar();
  }

  /** Deja de mirar una carpeta. No borra nada. */
  async desenlazar(ruta) {
    if (this.estado.activos.some((id) => misma(path.dirname(id), ruta))) throw new Error('Tiene mods activados. Desactívalos antes.');
    this.estado.enlazadas = this.estado.enlazadas.filter((c) => !misma(c.ruta, ruta));
    if (this.estado.carpetaNueva && misma(this.estado.carpetaNueva, ruta)) this.estado.carpetaNueva = null;
    await this.guardar();
  }

  /** Dónde se guardan los nuevos: una de las que ya están. */
  async guardarNuevosEn(ruta) {
    if (!this.carpetas().some((c) => misma(c, ruta))) throw new Error('Esa carpeta no está en la lista.');
    this.estado.carpetaNueva = misma(ruta, this.carpetaPropia()) ? null : ruta;
    await this.guardar();
  }

  async enBiblioteca() {
    const ids = [];
    for (const carpeta of this.carpetas()) {
      for (const e of await fsp.readdir(carpeta, { withFileTypes: true }).catch(() => [])) {
        if (!e.name.startsWith('.') && (e.isDirectory() || (e.isFile() && EXTENSIONES.test(e.name)))) ids.push(path.join(carpeta, e.name));
      }
    }
    return ids;
  }

  // ── Leer un mod ─────────────────────────────────────────────────────────────

  carpetaExtraida(id) {
    return path.join(this.extraidos, crypto.createHash('sha256').update(clave(id)).digest('hex').slice(0, 16));
  }

  // La carpeta con sus archivos: la suya o, si es un comprimido, donde se ha descomprimido (null: aún no).
  async carpetaDe(id) {
    const st = await stat(id);
    if (st?.isDirectory()) return id;
    return st && (await stat(this.carpetaExtraida(id))) ? this.carpetaExtraida(id) : null;
  }

  async leer(id) {
    const carpeta = await this.carpetaDe(id);
    if (!carpeta) return null;
    if (!this.leidos.has(id)) this.leidos.set(id, await listar(carpeta));
    const archivos = this.leidos.get(id);
    const { sg, dcs } = this.raices();
    const hay = (raiz) => (rel) => Boolean(raiz) && fs.existsSync(path.join(raiz, rel));
    const plan = reconocer(archivos.map((a) => a.rel), {
      nombre: nombreDe(id),
      leer: (rel) => { try { return fs.readFileSync(path.join(carpeta, rel), 'latin1'); } catch { return ''; } },
      enDcs: hay(dcs),
      enSg: hay(sg),
      raiz: this.estado.enlazadas.find((c) => misma(c.ruta, path.dirname(id)))?.raiz || null,
      ...this.estado.elecciones[id],
    });
    return { carpeta, archivos, plan };
  }

  /** Lo que ha elegido el piloto de un mod: `forzar` ('sg'|'dcs'), `partes` (variantes) o `avion`. */
  async elegir(id, eleccion) {
    await this.exigir(id);
    if (this.estado.activos.includes(id)) throw new Error('Desactívalo antes de cambiar a dónde va.');
    const { forzar, partes, avion } = eleccion || {};
    const limpia = {
      ...(RAICES.includes(forzar) && { forzar }),
      ...(Array.isArray(partes) && partes.length && { partes: partes.map(String) }),
      ...(avion && { avion: String(avion).replace(/[\\/:*?"<>|]/g, '') }),
    };
    if (Object.keys(limpia).length) this.estado.elecciones[id] = limpia;
    else delete this.estado.elecciones[id];
    await this.guardar();
  }

  async exigir(id) {
    if (!(await this.enBiblioteca()).includes(id)) throw new Error('Ese mod ya no está en su carpeta.');
  }

  /** Todo lo que enseña la pestaña. `releer`: mirar otra vez el disco (el piloto puede haber cambiado algo). */
  async resumen({ releer = false } = {}) {
    if (releer) this.leidos.clear();
    const { activos, puestos, elecciones, perfiles, retirados } = this.estado;
    const biblioteca = await this.enBiblioteca();
    const suyos = new Map([...biblioteca, ...activos].map((id) => [id, { pone: { sg: 0, dcs: 0 }, tapado: new Set(), cambiados: 0, faltan: 0 }]));
    for (const raiz of RAICES) {
      for (const f of Object.values(puestos[raiz].archivos)) {
        const arriba = f.capas.at(-1).id;
        for (const { id } of f.capas) {
          suyos.get(id).pone[raiz] += 1;
          if (id !== arriba) suyos.get(id).tapado.add(nombreDe(arriba));
        }
        const como = await this.enDisco(raiz, f);
        if (como === 'falta') suyos.get(arriba).faltan += 1;
        else if (como === 'cambiado' && raiz === 'dcs') suyos.get(arriba).cambiados += 1;
      }
    }
    const mods = await Promise.all([...suyos].map(async ([id, s]) => {
      const activo = activos.includes(id);
      const leido = biblioteca.includes(id) ? await this.leer(id).catch(() => null) : null;
      const plan = leido?.plan;
      const pone = activo ? s.pone : { sg: 0, dcs: 0 };
      if (!activo) for (const c of plan?.copias || []) pone[c.raiz] += 1;
      return {
        id,
        nombre: nombreDe(id),
        carpeta: path.dirname(id),
        activo,
        orden: activos.indexOf(id),
        perdido: !biblioteca.includes(id), // activo, pero su carpeta ya no está
        comprimido: EXTENSIONES.test(id) && !leido,
        archivos: leido?.archivos.length ?? pone.sg + pone.dcs,
        tamano: leido?.archivos.reduce((n, a) => n + a.tam, 0) ?? 0,
        pone,
        ejemplo: leido?.archivos[0]?.rel || '',
        sinCopiar: (plan?.sinCopiar || []).slice(0, 30),
        opciones: plan?.opciones || null,
        problema: plan?.problema || null,
        texto: plan?.texto || '',
        eleccion: elecciones[id] || null,
        tapado: [...s.tapado],
        cambiados: s.cambiados,
        faltan: s.faltan,
      };
    }));
    mods.sort((a, b) => Number(b.activo) - Number(a.activo) || a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base', numeric: true }));
    const enOvgme = this.estado.sinOvgme ? [] : (await this.ovgme(this.raices()).catch(() => [])).filter((o) => !this.carpetas().some((c) => misma(c, o.ruta)));
    const puesto = [...activos].sort().join('|');
    return {
      mods,
      perfiles: perfiles.map((p) => ({ nombre: p.nombre, mods: p.mods.map(nombreDe), puesto: [...p.mods].sort().join('|') === puesto })),
      carpetas: await Promise.all(this.carpetas().map(async (ruta, i) => ({ ruta, nuevos: i === 0, propia: misma(ruta, this.carpetaPropia()), existe: Boolean(await stat(ruta)) }))),
      ovgme: enOvgme,
      retirados: retirados.map(nombreDe),
      aMedias: this.estado.enCurso,
      hayDcs: Boolean(this.raices().dcs),
    };
  }

  // ── Añadir y borrar ─────────────────────────────────────────────────────────

  /** Copia a la biblioteca carpetas o comprimidos. Devuelve los nombres de los añadidos y los errores. */
  async añadir(rutas, alAvanzar = () => {}) {
    const destino = this.carpetas()[0];
    const { sg, dcs } = this.raices();
    const añadidos = [];
    const errores = [];
    await fsp.mkdir(destino, { recursive: true });
    for (const ruta of rutas) {
      const nombre = path.basename(ruta);
      try {
        const st = await stat(ruta);
        if (!st) throw new Error('no existe.');
        if (this.carpetas().some((c) => misma(c, path.dirname(ruta)))) throw new Error('ya está en la lista.');
        if (st.isDirectory() && [sg, dcs, ...this.carpetas()].filter(Boolean).some((r) => contiene(ruta, r))) throw new Error('esa carpeta es la de DCS o la de los mods, no un mod.');
        if (/\.(exe|msi)$/i.test(nombre)) throw new Error('es un instalador: ábrelo tú. Aquí van los mods que se copian en DCS.');
        if (/\.miz$/i.test(nombre)) throw new Error('es una misión, no un mod: va en Saved Games\\DCS\\Missions.');
        if (!st.isDirectory() && !EXTENSIONES.test(nombre)) throw new Error('no es una carpeta ni un .zip, .7z o .rar.');
        alAvanzar({ fase: st.isDirectory() ? 'copiando' : 'descomprimiendo', nombre });
        const final = await this.sitioLibre(path.join(destino, nombreDe(ruta)));
        const tmp = path.join(destino, `.${crypto.randomBytes(4).toString('hex')}`); // a medias no sale en la lista
        try {
          if (st.isDirectory()) await fsp.cp(ruta, tmp, { recursive: true, preserveTimestamps: true });
          else await descomprimir(ruta, tmp);
          await fsp.rename(tmp, final);
        } catch (err) {
          await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
          throw err;
        }
        añadidos.push(final);
      } catch (err) {
        errores.push(err.code === 'ENOSPC' ? `${nombre}: no queda espacio en el disco.` : `${nombre}: ${err.message}`);
      }
    }
    return { añadidos, errores };
  }

  async sitioLibre(ruta) {
    let libre = ruta;
    for (let n = 2; await stat(libre); n++) libre = `${ruta} (${n})`;
    return libre;
  }

  /** A la papelera de Windows, desactivándolo antes. */
  async borrar(id) {
    await this.exigir(id);
    if (this.estado.activos.includes(id)) await this.desactivar(id);
    await this.aLaPapelera(id);
    this.leidos.delete(id);
    delete this.estado.elecciones[id];
    this.estado.retirados = this.estado.retirados.filter((x) => x !== id);
    this.estado.perfiles = this.estado.perfiles.map((p) => ({ ...p, mods: p.mods.filter((x) => x !== id) })).filter((p) => p.mods.length);
    await this.guardar();
  }

  // ── Activar y desactivar ────────────────────────────────────────────────────

  /** Los archivos de un mod con su ruta en el disco. Falla, con un código, si el piloto tiene que decidir algo. */
  async copiasDe(id, alAvanzar = () => {}) {
    if (EXTENSIONES.test(id) && (await stat(id))?.isFile() && !(await this.carpetaDe(id))) {
      alAvanzar({ fase: 'descomprimiendo', nombre: nombreDe(id) });
      await descomprimir(id, this.carpetaExtraida(id));
    }
    this.leidos.delete(id); // el piloto puede haber cambiado sus archivos
    const leido = await this.leer(id);
    if (!leido) throw new Error(`${nombreDe(id)}: ya no está en su carpeta.`);
    const { carpeta, archivos, plan } = leido;
    if (plan.opciones) throw fallo('opciones', `${nombreDe(id)} trae varias versiones: elige cuál quieres.`);
    if (plan.problema) throw fallo(plan.problema, `${nombreDe(id)}: ${plan.texto}`);
    if (plan.copias.some((c) => c.raiz === 'dcs') && !this.raices().dcs) throw new Error(`${nombreDe(id)} va en la carpeta de DCS. Indica en Ajustes dónde está DCS.exe.`);
    const tamanos = new Map(archivos.map((a) => [a.rel, a.tam]));
    return plan.copias.map((c) => ({ ...c, origen: path.join(carpeta, c.origen), tam: tamanos.get(c.origen) }));
  }

  // Con mods puestos manda la carpeta donde se pusieron, aunque el piloto la haya cambiado en Ajustes.
  rutaEnDcs(raiz, rel) {
    const p = this.estado.puestos[raiz];
    return path.join(Object.keys(p.archivos).length ? p.raiz : this.raices()[raiz], rel);
  }

  // El mod del escuadrón que ya pone alguno de estos archivos.
  async chocaConEscuadron(copias) {
    const suyas = copias.map((c) => clave(this.rutaEnDcs(c.raiz, c.destino)));
    for (const { nombre, archivos, carpetas } of await this.delEscuadron()) {
      const puestos = new Set(archivos.map(clave));
      if (suyas.some((s) => puestos.has(s) || carpetas.some((c) => s.startsWith(clave(c) + path.sep)))) return nombre;
    }
    return null;
  }

  /**
   * Activa un mod. Si comparte archivos con otro ya activo, o esos archivos ya están puestos en DCS, no toca
   * nada y devuelve la pregunta para el piloto; con `seguro` se activa igualmente.
   */
  async activar(id, { seguro = false } = {}, alAvanzar = () => {}) {
    this.exigirEntero();
    await this.exigir(id);
    if (this.estado.activos.includes(id)) return {};
    const copias = await this.copiasDe(id, alAvanzar);

    const choca = await this.chocaConEscuadron(copias);
    if (choca) throw new Error(`Cambia archivos de «${choca}», del escuadrón. Desactiva ese primero.`);

    const comparte = new Map();
    for (const c of copias) {
      const otro = this.estado.puestos[c.raiz].archivos[clave(c.destino)]?.capas.at(-1).id;
      if (otro) comparte.set(otro, (comparte.get(otro) || 0) + 1);
    }
    const yaEstaba = !comparte.size && (await this.yaPuesto(copias));
    if (yaEstaba && copias.some((c) => c.raiz === 'dcs')) {
      throw new Error(`${nombreDe(id)} ya está puesto en la carpeta de DCS, con OVGME o a mano. Quítalo allí primero y actívalo aquí: si no, no se podría volver al archivo original.`);
    }
    if (!seguro && comparte.size) return { pregunta: 'comparte', con: [...comparte].map(([otro, n]) => ({ nombre: nombreDe(otro), n })) };
    if (!seguro && yaEstaba) return { pregunta: 'ya-puesto' };

    return this.cambiar([...this.estado.activos, id], { nuevos: new Map([[id, copias]]), adoptar: yaEstaba, alAvanzar });
  }

  exigirEntero() {
    if (this.estado.enCurso) throw new Error('El último cambio se quedó a medias. Pulsa «Arreglar» antes de seguir.');
  }

  // ¿Están ya en DCS todos sus archivos, iguales? Primero el tamaño y, si coinciden todos, el contenido.
  async yaPuesto(copias) {
    for (const c of copias) {
      const st = await stat(this.rutaEnDcs(c.raiz, c.destino));
      if (!st?.isFile() || st.size !== c.tam) return false;
    }
    for (const c of copias) if (!(await iguales(c.origen, this.rutaEnDcs(c.raiz, c.destino)))) return false;
    return true;
  }

  async desactivar(id, alAvanzar) {
    return this.cambiar(this.estado.activos.filter((x) => x !== id), { alAvanzar });
  }

  async desactivarTodos(alAvanzar) {
    return this.cambiar([], { alAvanzar });
  }

  /** Vuelve a poner lo que falta o ha cambiado DCS al repararse o actualizarse. */
  async reponer(alAvanzar) {
    return this.cambiar(this.estado.activos, { reponer: true, alAvanzar });
  }

  // Cómo está en el disco un archivo que puso un mod: 'nuestro', 'cambiado' (por DCS o por el piloto) o 'falta'.
  async enDisco(raiz, f) {
    const ruta = this.rutaEnDcs(raiz, f.rel);
    const st = await stat(ruta);
    if (!st) return 'falta';
    if (st.size === f.firma?.size && st.mtimeMs === f.firma?.mtimeMs) return 'nuestro';
    if (raiz !== 'sg') return 'cambiado';
    // En Saved Games es un enlace al del mod: si el mod se escribe a sí mismo, sigue siendo el mismo archivo.
    const [a, b] = await Promise.all([ruta, f.capas.at(-1).origen].map((r) => fsp.stat(r, { bigint: true }).catch(() => null)));
    return a && b && a.ino !== 0n && a.ino === b.ino && a.dev === b.dev ? 'nuestro' : 'cambiado';
  }

  /**
   * Deja activos justo `ids`, en ese orden.
   * @param {string[]} ids
   * @param {object} o
   * @param {Map<string, object[]>} [o.nuevos]  copiasDe() de los que no estaban activos
   * @param {boolean} [o.adoptar]   lo que ya hay en DCS es el propio mod: no se guarda como original
   * @param {boolean} [o.reponer]   volver a poner los que falten o haya cambiado DCS
   */
  async cambiar(ids, { nuevos = new Map(), adoptar = false, reponer = false, alAvanzar = () => {} } = {}) {
    this.exigirEntero();
    const puestos = structuredClone(this.estado.puestos);
    const pasos = [];
    const avisos = [];
    const permitidas = [this.originales, this.descartes];
    const porFirmar = [];
    let aCopiar = 0;

    for (const raiz of RAICES) {
      const p = puestos[raiz];
      if (!Object.keys(p.archivos).length) p.raiz = this.raices()[raiz];
      if (!p.raiz) continue;
      if (raiz === 'sg') await fsp.mkdir(p.raiz, { recursive: true });
      else if (!(await stat(p.raiz))) { // DCS ya no está ahí (desinstalado o movido): no hay nada que quitar
        if ([...nuevos.values()].flat().some((c) => c.raiz === raiz)) throw new Error('No encuentro la carpeta de DCS. Revísala en Ajustes.');
        puestos[raiz] = nada()[raiz];
        continue;
      }
      permitidas.push(p.raiz);
      const enlace = raiz === 'sg';
      const enDcs = (rel) => path.join(p.raiz, rel);
      const original = (rel) => path.join(this.originales, raiz, rel);
      const descartarOriginal = async (rel) => {
        if (await stat(original(rel))) pasos.push({ t: 'mover', de: original(rel), a: path.join(this.descartes, raiz, rel) });
      };

      // Las carpetas que faltan se crean y se apuntan, para quitarlas con el último archivo.
      const hayDir = new Set();
      const crearDirs = async (rel) => {
        const partes = rel.split('/').slice(0, -1);
        for (let i = 1; i <= partes.length; i++) {
          const dir = partes.slice(0, i).join('/');
          if (hayDir.has(clave(dir))) continue;
          hayDir.add(clave(dir));
          if (await stat(enDcs(dir))) continue;
          pasos.push({ t: 'dir', ruta: enDcs(dir) });
          if (!p.dirs.some((d) => clave(d) === clave(dir))) p.dirs.push(dir);
        }
      };

      // Las de un mod que ya estaba puesto a mano también son suyas (Mods/tech/X, pero no Mods ni Mods/tech).
      const adoptarDirs = (rel) => {
        const partes = rel.split('/').slice(0, -1);
        for (let i = 3; i <= partes.length; i++) {
          const dir = partes.slice(0, i).join('/');
          if (!p.dirs.some((d) => clave(d) === clave(dir))) p.dirs.push(dir);
        }
      };

      const quiero = new Map(Object.entries(p.archivos).map(([k, f]) => [k, { rel: f.rel, capas: f.capas.filter((c) => ids.includes(c.id)) }]));
      for (const id of ids) {
        for (const c of nuevos.get(id) || []) {
          if (c.raiz !== raiz) continue;
          const k = clave(c.destino);
          if (!quiero.has(k)) quiero.set(k, { rel: c.destino, capas: [] });
          quiero.get(k).capas.push({ id, origen: c.origen });
        }
      }
      for (const { capas } of quiero.values()) capas.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));

      for (const [k, { rel, capas }] of quiero) {
        const f = p.archivos[k] || { rel, original: false, capas: [], firma: null };
        const antes = f.capas.at(-1);
        // Un mod cuya carpeta ha desaparecido no se puede volver a poner: se baja a la capa siguiente.
        while (capas.length && capas.at(-1).id !== antes?.id && !(await stat(capas.at(-1).origen))) avisos.push(nombreDe(capas.pop().id));
        const ahora = capas.at(-1);
        const ruta = enDcs(rel);
        const como = antes ? await this.enDisco(raiz, f) : (await stat(ruta)) ? 'ajeno' : 'falta';
        const sigue = antes && ahora?.id === antes.id;
        let rehacer = reponer && (como === 'falta' || (como === 'cambiado' && raiz === 'dcs'));
        if (rehacer && ahora && !(await stat(ahora.origen))) { avisos.push(nombreDe(ahora.id)); rehacer = false; }

        if (sigue && !rehacer) { p.archivos[k] = { ...f, capas }; continue; }

        let hueco = como === 'falta';
        if (como === 'nuestro') {
          pasos.push({ t: 'quitar', a: ruta, de: antes.origen, enlace });
          hueco = true;
        } else if (como === 'ajeno') {
          if (adoptar) {
            pasos.push({ t: 'quitar', a: ruta, de: ahora.origen, enlace });
            adoptarDirs(rel);
          } else {
            await descartarOriginal(rel);
            pasos.push({ t: 'mover', de: ruta, a: original(rel) });
            aCopiar += (await stat(ruta)).size;
            f.original = true;
          }
          hueco = true;
        } else if (como === 'cambiado' && raiz === 'dcs') {
          // DCS ha puesto el suyo (al repararse o actualizarse): ese es ahora el original, y el guardado ya no vale.
          await descartarOriginal(rel);
          f.original = Boolean(ahora);
          if (ahora) { pasos.push({ t: 'mover', de: ruta, a: original(rel) }); hueco = true; }
        } else if (como === 'cambiado') {
          // En Saved Games lo ha cambiado el piloto (o el propio mod): se le guarda.
          const guardado = await this.sitioLibre(path.join(p.raiz, CARPETA_ANTERIORES, nombreDe(antes.id), rel));
          pasos.push({ t: 'mover', de: ruta, a: guardado });
          hueco = true;
        }

        if (ahora && hueco) {
          await crearDirs(rel);
          pasos.push({ t: 'poner', de: ahora.origen, a: ruta, enlace });
          porFirmar.push([raiz, k, ruta]);
          if (raiz === 'dcs') aCopiar += (await stat(ahora.origen))?.size || 0;
        } else if (!ahora && hueco && f.original) {
          if (await stat(original(rel))) {
            await crearDirs(rel);
            pasos.push({ t: 'mover', de: original(rel), a: ruta });
          }
        }
        if (ahora) p.archivos[k] = { ...f, capas };
        else delete p.archivos[k];
      }

      const quedan = Object.keys(p.archivos);
      const sobran = p.dirs.filter((d) => !quedan.some((k) => k.startsWith(`${clave(d)}/`)));
      for (const d of sobran.sort((a, b) => b.length - a.length)) pasos.push({ t: 'quitardir', ruta: enDcs(d) });
      p.dirs = p.dirs.filter((d) => !sobran.includes(d));
    }

    await this.comprobarEspacio(aCopiar, puestos.dcs.raiz);
    await this.ejecutar({ raices: permitidas, pasos }, puestos.dcs.raiz, alAvanzar);

    for (const [raiz, k, ruta] of porFirmar) {
      const st = await stat(ruta);
      puestos[raiz].archivos[k].firma = st && { size: st.size, mtimeMs: st.mtimeMs };
    }
    Object.assign(this.estado, { puestos, activos: [...ids], enCurso: false });
    this.estado.retirados = this.estado.retirados.filter((id) => !ids.includes(id));
    await this.guardar();
    await this.limpiar();
    this.log(`Mis mods: ${ids.length} activos, ${pasos.length} pasos`);
    return { avisos: [...new Set(avisos)] };
  }

  async comprobarEspacio(bytes, raizDcs) {
    if (!bytes) return;
    for (const dir of [raizDcs, this.dir].filter(Boolean)) {
      const libre = await fsp.statfs(dir).then((s) => s.bavail * s.bsize, () => Infinity);
      if (libre < bytes + MARGEN) throw new Error(`No hay espacio en el disco ${path.parse(dir).root}: hacen falta ${Math.ceil((bytes + MARGEN) / 1024 ** 2)} MB libres.`);
    }
  }

  async ejecutar({ raices, pasos }, raizDcs, alAvanzar) {
    if (!pasos.length) return;
    const plan = { raices, pasos, diario: path.join(this.dir, 'diario') };
    const archivoPlan = path.join(this.dir, 'plan.json');
    await fsp.rm(plan.diario, { force: true });
    await fsp.writeFile(archivoPlan, JSON.stringify(plan));
    this.estado.enCurso = true;
    await this.guardar();

    const total = pasos.length;
    const enDcs = Boolean(raizDcs) && pasos.some((p) => [p.a, p.de, p.ruta].some((r) => r && contiene(raizDcs, r)));
    let r = { bien: false, codigo: 'EPERM', sinDeshacer: [] };
    if (!enDcs || (await sePuedeEscribir(raizDcs))) {
      r = await hacer(plan, (hechos) => alAvanzar({ fase: 'copiando', hechos, total }))
        .then(() => ({ bien: true }), (err) => ({ bien: false, codigo: err.code, ruta: err.ruta, mensaje: err.message, sinDeshacer: err.sinDeshacer || [] }));
    }
    if (!r.bien && enDcs && ['EPERM', 'EACCES'].includes(r.codigo) && !r.sinDeshacer.length && this.conPermisos) {
      alAvanzar({ fase: 'permiso' });
      const reloj = setInterval(() => fsp.stat(plan.diario).then((st) => alAvanzar({ fase: 'copiando', hechos: st.size, total }), () => {}), 300);
      r = await this.conPermisos('hacer', archivoPlan).finally(() => clearInterval(reloj));
    }
    if (r.bien) return;

    // Sin respuesta del proceso con permisos: si llegó a empezar, no se sabe cómo ha quedado.
    const aMedias = r.sinDeshacer?.length || (r.codigo === 'SIN_RESULTADO' && (await stat(plan.diario)));
    if (!aMedias) {
      this.estado.enCurso = false;
      await this.guardar();
    }
    this.log(`Mis mods: ${r.codigo} ${r.ruta || ''} ${r.mensaje || ''}`);
    const archivo = r.ruta ? path.basename(r.ruta) : 'un archivo';
    const causa = {
      CANCELADO: 'Hace falta aceptar el aviso de Windows: DCS está en una carpeta protegida.',
      ENOSPC: 'No queda espacio en el disco.',
      EBUSY: `Otro programa está usando ${archivo}. Ciérralo y vuelve a intentarlo.`,
      EPERM: `Windows no deja cambiar ${archivo}. Mira si lo está usando otro programa o lo bloquea el antivirus.`,
      EACCES: `Windows no deja cambiar ${archivo}. Mira si lo está usando otro programa o lo bloquea el antivirus.`,
      ENOENT: `Ha desaparecido ${archivo} mientras se copiaba. Vuelve a intentarlo.`,
    }[r.codigo] || `Ha fallado con ${archivo}${r.codigo ? ` (${r.codigo})` : ''}.`;
    throw new Error(aMedias ? `${causa} El cambio se ha quedado a medias: pulsa «Arreglar».` : `${causa} No se ha cambiado nada.`);
  }

  /** Deshace un cambio que se quedó a medias (se cerró el launcher, se apagó el PC…). */
  async arreglar() {
    if (!this.estado.enCurso) return;
    const archivoPlan = path.join(this.dir, 'plan.json');
    const plan = JSON.parse(await fsp.readFile(archivoPlan, 'utf8'));
    let fallos = await deshacer(plan, await hechosSegunDiario(plan));
    if (fallos.some((f) => ['EPERM', 'EACCES'].includes(f.codigo)) && this.conPermisos) {
      const r = await this.conPermisos('deshacer', archivoPlan);
      if (r.codigo === 'CANCELADO') throw new Error('Hace falta aceptar el aviso de Windows: DCS está en una carpeta protegida.');
      fallos = r.sinDeshacer || [];
    }
    if (fallos.length) throw new Error(`Falta ${path.basename(fallos[0].ruta || '')}: lo está usando otro programa. Ciérralo y vuelve a pulsar «Arreglar».`);
    this.estado.enCurso = false;
    await this.guardar();
    await this.limpiar();
  }

  // ── Perfiles: conjuntos de mods ─────────────────────────────────────────────

  async guardarPerfil(nombre) {
    const limpio = String(nombre || '').trim().slice(0, 40);
    if (!limpio) throw new Error('Ponle un nombre.');
    if (!this.estado.activos.length) throw new Error('No hay ningún mod activado.');
    const perfil = { nombre: limpio, mods: [...this.estado.activos] };
    const i = this.estado.perfiles.findIndex((p) => clave(p.nombre) === clave(limpio));
    if (i >= 0) this.estado.perfiles[i] = perfil;
    else this.estado.perfiles.push(perfil);
    await this.guardar();
  }

  async borrarPerfil(nombre) {
    this.estado.perfiles = this.estado.perfiles.filter((p) => p.nombre !== nombre);
    await this.guardar();
  }

  /** Deja puestos los mods del perfil y quita los demás. Un solo aviso de Windows para todo. */
  async aplicarPerfil(nombre, alAvanzar) {
    const perfil = this.estado.perfiles.find((p) => p.nombre === nombre);
    if (!perfil) throw new Error('Ese perfil ya no está.');
    return this.dejar(perfil.mods, alAvanzar);
  }

  // Varios a la vez. Los que no se pueden activar se saltan y se cuentan.
  async dejar(ids, alAvanzar = () => {}) {
    const biblioteca = await this.enBiblioteca();
    const { activos } = this.estado;
    const nuevos = new Map();
    const saltados = [];
    for (const id of ids.filter((x) => !activos.includes(x))) {
      try {
        if (!biblioteca.includes(id)) throw new Error(`${nombreDe(id)}: ya no está en su carpeta.`);
        const copias = await this.copiasDe(id, alAvanzar);
        const choca = await this.chocaConEscuadron(copias);
        if (choca) throw new Error(`${nombreDe(id)}: cambia archivos de «${choca}», del escuadrón.`);
        nuevos.set(id, copias);
      } catch (err) {
        saltados.push(err.message);
      }
    }
    const quedan = ids.filter((id) => activos.includes(id) || nuevos.has(id));
    return { ...(await this.cambiar(quedan, { nuevos, alAvanzar })), saltados };
  }

  // ── Lo que hace el resto del launcher ───────────────────────────────────────

  // Los activos con algún archivo en la carpeta de DCS.
  enCarpetaDcs() {
    return [...new Set(Object.values(this.estado.puestos.dcs.archivos).flatMap((f) => f.capas.map((c) => c.id)))];
  }

  /** Antes de reparar o actualizar DCS: fuera los que cambian sus archivos. Se recuerdan para volver a ponerlos. */
  async retirarDeDcs(alAvanzar) {
    const ids = this.enCarpetaDcs();
    if (!ids.length) return [];
    const { activos } = this.estado;
    await this.cambiar(activos.filter((id) => !ids.includes(id)), { alAvanzar });
    this.estado.retirados = activos.filter((id) => ids.includes(id));
    await this.guardar();
    return this.estado.retirados.map(nombreDe);
  }

  async ponerRetirados(alAvanzar) {
    const r = await this.dejar([...this.estado.activos, ...this.estado.retirados], alAvanzar);
    await this.olvidarRetirados();
    return r;
  }

  async olvidarRetirados() {
    this.estado.retirados = [];
    await this.guardar();
  }

  /** Un mod del escuadrón va a poner estas rutas: se quitan los del piloto que usan alguna. Devuelve sus nombres. */
  async cederSitio(rutas) {
    const pedidas = new Set(rutas.map(clave));
    const ids = new Set(RAICES.flatMap((raiz) => Object.values(this.estado.puestos[raiz].archivos)
      .filter((f) => pedidas.has(clave(this.rutaEnDcs(raiz, f.rel))))
      .flatMap((f) => f.capas.map((c) => c.id))));
    if (!ids.size) return [];
    await this.cambiar(this.estado.activos.filter((id) => !ids.has(id)));
    return [...ids].map(nombreDe);
  }

  /** ¿Lo ha puesto uno de los mods del piloto? Para no confundirlo con lo que ya tenía puesto a mano. */
  esMio(ruta) {
    return RAICES.some((raiz) => Object.values(this.estado.puestos[raiz].archivos).some((f) => contiene(ruta, this.rutaEnDcs(raiz, f.rel))));
  }

  /** El piloto ha cambiado en Ajustes la carpeta de DCS o la de Saved Games: se quitan de la vieja y van a la nueva. */
  async mudar(sgDeAntes = '', alAvanzar = () => {}) {
    const ahora = this.raices();
    // La biblioteca está junto a Saved Games\DCS: si cambia de sitio, la de antes se sigue mirando.
    const deAntes = sgDeAntes && path.join(path.dirname(sgDeAntes), CARPETA);
    if (deAntes && !misma(deAntes, this.carpetaPropia()) && (await stat(deAntes))) await this.enlazar(deAntes);
    const cambia = RAICES.some((r) => Object.keys(this.estado.puestos[r].archivos).length && !misma(this.estado.puestos[r].raiz, ahora[r] || '.'));
    if (!cambia) return { saltados: [] };
    const ids = [...this.estado.activos];
    await this.cambiar([], { alAvanzar });
    this.leidos.clear();
    return this.dejar(ids, alAvanzar);
  }
}

module.exports = { MisMods, CARPETA };
