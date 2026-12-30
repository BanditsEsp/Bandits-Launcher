// Los piernógrafos de la Multimission en la tableta del F-16 (Electronic Flight Bag, de EchoOneNiner).
//
// La tableta enseña las imágenes de Saved Games\DCS\Kneeboard\EFB: cada carpeta es un grupo de hojas, y las de
// EFB\Charts, los aeropuertos («LTAG Incirlik»). Las hojas y las cartas salen del MOD BANDITS que ya tiene el
// piloto, con su índice (Panel\hojas\indice.lua): una carpeta por tema, en el mismo orden que en el panel.
//
// Lo que se pone queda apuntado en EFB\bandits.json. Solo se toca eso: lo que tenga ahí el piloto se queda como está.

const fsp = require('fs/promises');
const path = require('path');

const REPO_TABLETA = 'EchoOneNiner/Electronic-Flight-Bag-for-F-16C';
const MOD_BANDITS = path.join('Mods', 'tech', 'Bandits');
const EFB = path.join('Kneeboard', 'EFB');
const APUNTE = 'bandits.json';

// Los nombres los tiene que leer DCS: sin tildes ni signos raros.
const limpio = (t) => t.normalize('NFD').replace(/:/g, ',').replace(/\//g, '-').replace(/[^\w .,()-]/g, '').replace(/\s+/g, ' ').trim();

/** El índice del mod: [{ clave, nombre, corto, hojas: [{ archivo, titulo }] }]. */
function leerIndice(lua) {
  const temas = [];
  for (const linea of lua.split(/\r?\n/)) {
    const campo = (nombre) => linea.match(new RegExp(`\\b${nombre} = "((?:[^"\\\\]|\\\\.)*)"`))?.[1].replace(/\\(.)/g, '$1');
    if (campo('clave')) temas.push({ clave: campo('clave'), nombre: campo('nombre'), corto: campo('corto'), hojas: [] });
    else if (campo('archivo') && temas.length) temas[temas.length - 1].hojas.push({ archivo: campo('archivo'), titulo: campo('titulo') });
  }
  return temas;
}

/** A qué archivo de la tableta va cada hoja del mod: [{ de: 'cas.png', a: '5 Aire-suelo/2 CAS el 9-line.png' }]. */
function repartir(temas) {
  const copias = [];
  let n = 0;
  for (const t of temas) {
    // Las cartas de una base llevan su código OACI: van a Charts, donde la tableta busca los aeropuertos.
    const deUnaBase = /^[A-Z]{4}$/.test(t.corto || '') && t.nombre.startsWith('Cartas de ');
    const carpeta = deUnaBase ? `Charts/${t.corto} ${limpio(t.nombre.slice('Cartas de '.length))}` : `${n += 1} ${limpio(t.nombre)}`;
    const cifras = String(t.hojas.length).length;
    t.hojas.forEach((h, i) => {
      const titulo = limpio(deUnaBase ? h.titulo.replace(`${t.corto}. `, '') : h.titulo);
      copias.push({ de: h.archivo, a: `${carpeta}/${String(i + 1).padStart(cifras, '0')} ${titulo}.png` });
    });
  }
  return copias;
}

class HojasTableta {
  /**
   * @param {object} o
   * @param {() => string} o.savedGames   Saved Games\DCS
   * @param {() => string[]} o.origenes   dónde puede estar el MOD BANDITS: Saved Games\DCS y lo descargado por el launcher
   */
  constructor({ savedGames, origenes, log = () => {} }) {
    Object.assign(this, { savedGames, origenes, log });
  }

  get raiz() { return path.join(this.savedGames() || '', EFB); }

  /** Lo que hay puesto: { version, archivos }, o null. Un apunte con rutas de fuera de la carpeta no vale. */
  async apunte() {
    try {
      const { version, archivos } = JSON.parse(await fsp.readFile(path.join(this.raiz, APUNTE), 'utf8'));
      const buenos = archivos.every((a) => /^(Charts\/)?[\w .,()-]+\/[\w .,()-]+\.png$/.test(a) && !a.includes('..'));
      return buenos ? { version: String(version), archivos } : null;
    } catch {
      return null;
    }
  }

  /** El MOD BANDITS que tenga el piloto: { version, dir (la carpeta de sus hojas), copias }, o null. */
  async delMod() {
    for (const origen of this.origenes().filter(Boolean)) {
      const mod = path.join(origen, MOD_BANDITS);
      const dir = path.join(mod, 'Panel', 'hojas');
      try {
        const copias = repartir(leerIndice(await fsp.readFile(path.join(dir, 'indice.lua'), 'utf8')));
        const { version } = JSON.parse((await fsp.readFile(path.join(mod, 'version.json'), 'utf8')).replace(/^\uFEFF/, ''));
        if (copias.length) return { version: String(version), dir, copias };
      } catch { /* ahí no está, o es de antes de los piernógrafos */ }
    }
    return null;
  }

  /** Para la ficha del launcher: { puestas, sePuede }. */
  async estado() {
    if (!this.savedGames()) return { puestas: false, sePuede: false };
    return { puestas: Boolean(await this.apunte()), sePuede: Boolean(await this.delMod()) };
  }

  async poner() {
    const mod = await this.delMod();
    if (!mod) throw new Error('Los piernógrafos salen del MOD BANDITS: instálalo primero, en Mods.');
    await this.quitar();
    // El apunte va antes: si algo falla a medias, se sabe qué quitar.
    await fsp.mkdir(this.raiz, { recursive: true });
    await fsp.writeFile(path.join(this.raiz, APUNTE), JSON.stringify({ version: mod.version, archivos: mod.copias.map((c) => c.a) }, null, 1));
    for (const c of mod.copias) {
      const destino = path.join(this.raiz, ...c.a.split('/'));
      await fsp.mkdir(path.dirname(destino), { recursive: true });
      await fsp.copyFile(path.join(mod.dir, c.de), destino);
    }
    return mod.copias.length;
  }

  async quitar() {
    const puesto = await this.apunte();
    if (!puesto) return;
    for (const a of puesto.archivos) await fsp.rm(path.join(this.raiz, ...a.split('/')), { force: true });
    await fsp.rm(path.join(this.raiz, APUNTE), { force: true });
    // Las carpetas que se han quedado vacías, de dentro afuera. Una con algo del piloto no se puede borrar así.
    const carpetas = new Set(puesto.archivos.map((a) => path.posix.dirname(a)));
    for (const c of [...carpetas, 'Charts', '.']) await fsp.rmdir(path.join(this.raiz, ...c.split('/'))).catch(() => {});
  }

  /** Si están puestas y el mod ha cambiado, las nuevas. */
  async alDia() {
    if (!this.savedGames()) return;
    const [puesto, mod] = [await this.apunte(), await this.delMod()];
    if (!puesto || !mod || puesto.version === mod.version) return;
    await this.poner();
    this.log(`piernógrafos de la tableta: de la ${puesto.version} a la ${mod.version}`);
  }
}

module.exports = { HojasTableta, REPO_TABLETA, leerIndice, repartir };
