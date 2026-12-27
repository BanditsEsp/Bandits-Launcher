// El piernógrafo de DCS (launcher 1.10.0).
//
// DCS enseña en el piernógrafo las imágenes de Saved Games\DCS\Kneeboard\ (en todos
// los aviones) y las de Kneeboard\<tipo>\ (solo en ese avión; el tipo es el nombre
// interno del módulo: F-16C_50, FA-18C_hornet...). Las ordena por nombre.
//
// El launcher pone aquí dos cosas, y SOLO toca archivos que empiezan por BND_:
//   - los piernógrafos del escuadrón (Admin › Documentación en la web):
//       BND_E_<id del documento>_<NN>.<ext>
//   - las hojas que añade el propio piloto desde «Mi piernógrafo»:
//       BND_P_<NN>_<nombre>.<ext>
// Las imágenes que el piloto puso ahí por su cuenta (sin BND_) también salen en «Mi
// piernógrafo» (2.0.3): solo se tocan si él las mueve (pasan a BND_P_) o las quita.
//
// Desde el 1.5.0, el MOD BANDITS enseña también estas hojas. Los títulos de las del escuadrón se los
// deja el launcher en Config\BanditsPanel\piernografos.json: { "12": "Cartas de Incirlik" }.

const fsp = require('fs/promises');
const path = require('path');
const { carpetaValida } = require('./documentacion');

// DCS solo lee PNG y JPG en el piernógrafo (WebP no: la web ya los pasa a PNG al subirlos).
const IMAGEN = /\.(png|jpe?g)$/i;
const MAX_HOJAS = 99;
const nn = (i) => String(i + 1).padStart(2, '0');
const DEL_PILOTO = /^BND_P_(\d{2})_(.+)$/;
const esHoja = (n) => IMAGEN.test(n) && !/^BND_E_/i.test(n);
const delEscuadron = (id) => new RegExp(`^BND_E_${id}_\\d{2}\\.[a-z]+$`, 'i');

/** El nombre de una hoja del piloto, solo con letras, números, - y _ (como mucho 40). */
function nombreLimpio(archivo) {
  const base = path.basename(archivo, path.extname(archivo)).normalize('NFD').replace(/[̀-ͯ]/g, '');
  return base.replace(/[^A-Za-z0-9-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'hoja';
}

class Piernografo {
  /**
   * @param {object} o
   * @param {string} o.savedGames  Saved Games\DCS
   */
  constructor({ savedGames }) {
    this.raiz = path.join(savedGames, 'Kneeboard');
    this.titulos = path.join(savedGames, 'Config', 'BanditsPanel', 'piernografos.json');
  }

  /** La carpeta de un avión (o la común con null). Una carpeta rara lanza un error. */
  carpeta(tipo) {
    if (tipo === null || tipo === undefined || tipo === '') return this.raiz;
    if (!carpetaValida(tipo)) throw new Error('Esa carpeta del piernógrafo no es válida.');
    return path.join(this.raiz, tipo);
  }

  async todasLasCarpetas() {
    const carpetas = [this.raiz];
    try {
      for (const e of await fsp.readdir(this.raiz, { withFileTypes: true })) if (e.isDirectory()) carpetas.push(path.join(this.raiz, e.name));
    } catch { /* aún no hay Kneeboard */ }
    return carpetas;
  }

  async borrarDondeSea(patron) {
    for (const dir of await this.todasLasCarpetas()) {
      let nombres = [];
      try { nombres = await fsp.readdir(dir); } catch { continue; }
      for (const n of nombres) if (patron.test(n)) await fsp.rm(path.join(dir, n), { force: true });
    }
  }

  /**
   * Pone (o pone al día) un piernógrafo del escuadrón: sus hojas, en orden, en las
   * carpetas de su avión o en la común. Primero quita las suyas de todas partes, por
   * si ha cambiado de avión o tiene menos hojas.
   */
  async instalarEscuadron(doc, rutasLocales) {
    const destinos = (doc.carpetasDcs?.length ? doc.carpetasDcs : [null]).map((c) => this.carpeta(c));
    await this.quitarEscuadron(doc.id);
    const hojas = rutasLocales.filter((r) => IMAGEN.test(r)).slice(0, MAX_HOJAS);
    for (const dir of destinos) {
      await fsp.mkdir(dir, { recursive: true });
      for (const [i, ruta] of hojas.entries()) {
        const { datos, ext } = await this.leerHoja(ruta);
        await fsp.writeFile(path.join(dir, `BND_E_${doc.id}_${nn(i)}${ext}`), datos);
      }
    }
  }

  async quitarEscuadron(docId) {
    if (!Number.isInteger(docId)) return;
    await this.borrarDondeSea(delEscuadron(docId));
  }

  /** Quita los piernógrafos del escuadrón que ya no están publicados. Devuelve sus ids. */
  async sincronizar(publicados) {
    const instalados = new Set();
    for (const dir of await this.todasLasCarpetas()) {
      let nombres = [];
      try { nombres = await fsp.readdir(dir); } catch { continue; }
      for (const n of nombres) {
        const m = n.match(/^BND_E_(\d+)_\d{2}\./);
        if (m) instalados.add(Number(m[1]));
      }
    }
    const quitados = [...instalados].filter((id) => !publicados.has(id)).sort((a, b) => a - b);
    for (const id of quitados) await this.quitarEscuadron(id);
    return quitados;
  }

  /** Los títulos de los piernógrafos del escuadrón que el piloto tiene puestos, para el MOD BANDITS. */
  async guardarTitulos(docs) {
    if (!docs.length) return fsp.rm(this.titulos, { force: true });
    await fsp.mkdir(path.dirname(this.titulos), { recursive: true });
    return fsp.writeFile(this.titulos, JSON.stringify(Object.fromEntries(docs.map((d) => [d.id, d.titulo]))));
  }

  /** Las hojas del piloto en esa carpeta (todas las imágenes menos las del escuadrón), en el orden de DCS. */
  async listarPropias(tipo) {
    const dir = this.carpeta(tipo);
    let entradas = [];
    try { entradas = await fsp.readdir(dir, { withFileTypes: true }); } catch { return []; }
    return entradas.filter((e) => e.isFile() && esHoja(e.name)).map((e) => e.name).sort().map((archivo) => ({ archivo, ruta: path.join(dir, archivo) }));
  }

  /** Añade imágenes del PC al final de «Mi piernógrafo». Lo que no es imagen se ignora. */
  async añadirPropias(tipo, rutas) {
    const dir = this.carpeta(tipo);
    const hay = await this.listarPropias(tipo);
    const nuevas = rutas.filter((r) => IMAGEN.test(r));
    if (hay.length + nuevas.length > MAX_HOJAS) throw new Error(`Como mucho ${MAX_HOJAS} hojas por carpeta.`);
    await fsp.mkdir(dir, { recursive: true });
    let siguiente = Math.max(0, ...hay.map((h) => Number(h.archivo.match(DEL_PILOTO)?.[1] || 0)));
    for (const ruta of nuevas) {
      const { datos, ext } = await this.leerHoja(ruta);
      await fsp.writeFile(path.join(dir, `BND_P_${nn(siguiente++)}_${nombreLimpio(ruta)}${ext}`), datos);
    }
    return this.listarPropias(tipo);
  }

  /** Renumera las hojas del piloto en el orden que llega (las que falten van detrás). Las suyas sin BND_ pasan a BND_P_. */
  async ordenarPropias(tipo, archivosEnOrden) {
    const dir = this.carpeta(tipo);
    const hay = (await this.listarPropias(tipo)).map((h) => h.archivo);
    const orden = [...archivosEnOrden.filter((a) => hay.includes(a)), ...hay.filter((a) => !archivosEnOrden.includes(a))];
    // En dos pasadas, para no pisar un nombre que aún existe.
    const temporales = [];
    for (const [i, a] of orden.entries()) {
      const tmp = `BND_T_${i}_${a}`;
      await fsp.rename(path.join(dir, a), path.join(dir, tmp));
      temporales.push([tmp, a]);
    }
    for (const [i, [tmp, a]] of temporales.entries()) {
      const nombre = DEL_PILOTO.test(a) ? a.replace(/^BND_P_\d{2}_/, `BND_P_${nn(i)}_`) : `BND_P_${nn(i)}_${nombreLimpio(a)}${path.extname(a).toLowerCase()}`;
      await fsp.rename(path.join(dir, tmp), path.join(dir, nombre));
    }
    return this.listarPropias(tipo);
  }

  async quitarPropia(tipo, archivo) {
    const dir = this.carpeta(tipo);
    if (typeof archivo !== 'string' || path.basename(archivo) !== archivo || !esHoja(archivo)) {
      throw new Error('Eso no es una hoja de «Mi piernógrafo».');
    }
    await fsp.rm(path.join(dir, archivo), { force: true });
    return this.listarPropias(tipo);
  }

  /** El contenido de una hoja y su extensión (.jpeg pasa a .jpg). */
  async leerHoja(ruta) {
    const ext = path.extname(ruta).toLowerCase();
    return { datos: await fsp.readFile(ruta), ext: ext === '.jpeg' ? '.jpg' : ext };
  }
}

module.exports = { Piernografo, nombreLimpio };
