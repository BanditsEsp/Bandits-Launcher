// Los datos del piloto que enseña el Panel BANDITS dentro de DCS. DCS no puede entrar en la web, así que
// el launcher le deja en Saved Games\DCS\Config\BanditsPanel:
//   perfil.json     apodo, escuadrón, situación, horas y cualificaciones (lo que no se sabe, no va)
//   avatar.png      su foto, cuadrada
//   escuadron.png   el parche del escuadrón
// Solo con el MOD BANDITS puesto y la sesión iniciada; si falta algo de eso, se borran. Es lo que el
// piloto ya ve en su vista Perfil: ni nombre real, ni correo, ni ids. Nada de lo que falle aquí sale de aquí.
const fsp = require('fs/promises');
const path = require('path');
const { GANCHO } = require('./permiso-panel');
const { ESCUADRONES } = require('../interfaz/escuadrones');

const PARCHES = path.join(__dirname, '..', 'interfaz', 'escuadrones');
const AVATAR = 'avatar.png';
const PARCHE = 'escuadron.png';
const PERFIL = 'perfil.json';

// La web no guarda «el escuadrón» de un piloto, sino con cuál va a cada misión: el que más se repite en
// las últimas (vienen de la más nueva a la más vieja; si empatan, el más reciente).
function escuadronDelHistorial(historial) {
  const veces = new Map();
  for (const m of Array.isArray(historial) ? historial : []) {
    const clave = String(m?.escuadron || '').toUpperCase();
    if (ESCUADRONES[clave]) veces.set(clave, (veces.get(clave) || 0) + 1);
  }
  return [...veces].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

// Las que tiene en vigor: la última evaluación de cada cualificación con cada avión, si fue apto.
function cualificacionesEnVigor(evaluaciones) {
  const vistas = new Set();
  const lista = [];
  for (const e of Array.isArray(evaluaciones) ? evaluaciones : []) {
    if (!e?.nombre) continue;
    const texto = [e.nombre, e.aeronave?.nombre].filter(Boolean).join(' · ').slice(0, 48);
    if (vistas.has(texto)) continue;
    vistas.add(texto);
    if (e.resultado?.clave === 'apto') lista.push(texto);
  }
  return lista;
}

function datosDelPerfil(perfil, ahora = new Date()) {
  const p = perfil?.piloto || {};
  const clave = escuadronDelHistorial(perfil?.historial);
  const cualificaciones = cualificacionesEnVigor(perfil?.cualificaciones?.evaluaciones);
  const datos = {
    v: 1,
    nombre: p.apodo,
    escuadron: clave && ESCUADRONES[clave],
    escuadron_clave: clave && clave.toLowerCase(),
    rango: p.mando ? 'Mando' : null,
    estado: p.situacion?.texto,
    horas: Number.isFinite(perfil?.cifras?.horas) ? perfil.cifras.horas : null,
    cualificaciones: cualificaciones.length ? cualificaciones : null,
    // Sin conexión llega el último perfil que se vio: con su fecha, no con la de ahora.
    actualizado: perfil?.vistoEl || ahora.toISOString(),
  };
  return Object.fromEntries(Object.entries(datos).filter(([, v]) => v != null && v !== ''));
}

const existe = (p) => fsp.access(p).then(() => true, () => false);

// Entero o nada: DCS puede estar leyéndolo.
async function escribir(archivo, datos) {
  const antes = await fsp.readFile(archivo).catch(() => null);
  if (antes?.equals(datos)) return;
  await fsp.writeFile(`${archivo}.nuevo`, datos);
  await fsp.rename(`${archivo}.nuevo`, archivo);
}

function conMargen(promesa, ms) {
  let reloj;
  const tarde = new Promise((_ok, mal) => { reloj = setTimeout(() => mal(new Error('ha tardado demasiado')), ms); });
  return Promise.race([promesa, tarde]).finally(() => clearTimeout(reloj));
}

class PerfilPanel {
  /**
   * @param {object} o
   * @param {() => boolean} o.conectado                       si hay sesión
   * @param {(url: string) => Promise<Buffer>} o.leerImagen   el avatar, de la caché o de la web
   * @param {(datos: Buffer, modo: 'cubrir'|'encajar') => Promise<Buffer>} o.aPng   a PNG de 256×256
   * @param {number} [o.margenMs]                             lo que se espera a cada imagen
   */
  constructor({ conectado, leerImagen, aPng, log = () => {}, margenMs = 15000 }) {
    Object.assign(this, { conectado, leerImagen, aPng, log, margenMs });
    this.perfil = null;
    this.leido = null; // cuándo llegó
    this.imagenes = new Map(); // PNG ya convertidos, por origen
    this.turno = Promise.resolve();
  }

  // Perfil recién leído de la web (o de su caché, sin conexión).
  poner(savedGames, perfil) {
    this.perfil = perfil;
    this.leido = new Date();
    return this.sincronizar(savedGames);
  }

  // Deja los archivos como toca ahora mismo. De una en una y sin lanzar errores nunca.
  sincronizar(savedGames) {
    if (!this.conectado()) this.perfil = null;
    this.turno = this.turno.then(() => this.ajustar(savedGames)).catch((e) => this.log(`perfil sin actualizar: ${e.message}`));
    return this.turno;
  }

  quitar(savedGames) {
    this.turno = this.turno.then(() => this.borrar(savedGames)).catch((e) => this.log(`perfil sin borrar: ${e.message}`));
    return this.turno;
  }

  // Lo que haya en marcha, sin esperar más de `ms` (antes de lanzar DCS).
  listo(ms = 3000) {
    return conMargen(this.turno, ms).catch(() => {});
  }

  async ajustar(savedGames) {
    if (!savedGames) return;
    if (!this.conectado() || !(await existe(path.join(savedGames, GANCHO)))) return this.borrar(savedGames);
    if (!this.perfil) return; // aún no ha llegado: se queda lo de la última vez
    const { perfil } = this;
    const dir = path.join(savedGames, 'Config', 'BanditsPanel');
    const datos = datosDelPerfil(perfil, this.leido);
    await fsp.mkdir(dir, { recursive: true });
    await escribir(path.join(dir, PERFIL), Buffer.from(JSON.stringify(datos, null, 2)));
    const avatar = perfil.piloto?.avatar;
    await this.imagen(path.join(dir, AVATAR), avatar, () => this.leerImagen(avatar), 'cubrir');
    const parche = datos.escuadron_clave && path.join(PARCHES, `${datos.escuadron_clave}.png`);
    await this.imagen(path.join(dir, PARCHE), parche, () => fsp.readFile(parche), 'encajar');
  }

  // Si no se puede, mejor sin imagen que con la de otro perfil.
  async imagen(archivo, origen, leer, modo) {
    try {
      if (origen && !this.imagenes.has(origen)) {
        this.imagenes.set(origen, await conMargen((async () => this.aPng(await leer(), modo))(), this.margenMs));
      }
      if (origen) await escribir(archivo, this.imagenes.get(origen));
      else await fsp.rm(archivo, { force: true });
    } catch (err) {
      this.log(`${path.basename(archivo)}: ${err.message}`);
      await fsp.rm(archivo, { force: true });
    }
  }

  async borrar(savedGames) {
    if (!savedGames) return;
    const dir = path.join(savedGames, 'Config', 'BanditsPanel');
    for (const n of [PERFIL, AVATAR, PARCHE]) await fsp.rm(path.join(dir, n), { force: true });
    await fsp.rmdir(dir).catch(() => {}); // solo si queda vacía
  }
}

module.exports = { PerfilPanel, datosDelPerfil, escribir, conMargen };
