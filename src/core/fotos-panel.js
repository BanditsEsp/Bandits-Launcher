// Las fotos de los que están en el servidor, para que el Panel BANDITS las enseñe en cada misión. DCS no
// puede pedirlas: mientras se vuela, el launcher se las va dejando en Saved Games\DCS\Config\BanditsPanel:
//   pilotos.json    { v: 1, pilotos: [{ nombre, dcs, foto }] }: su indicativo en la web, su nombre en DCS (si la web lo da) y su archivo
//   pilotos\*.png   las fotos, cuadradas; el nombre del archivo cambia con la foto
// Solo con el MOD BANDITS puesto y la sesión iniciada. Nada de lo que falle aquí sale de aquí.
const fsp = require('fs/promises');
const path = require('path');
const { createHash } = require('crypto');
const { GANCHO } = require('./permiso-panel');
const { escribir, conMargen } = require('./perfil-panel');

const LADO = 96; // en el panel miden 28 y, con la letra más grande en 4K, unas 95
const TOPE = 64; // pilotos en una sesión
// Quien no tiene foto en la web lleva el emblema del ala: para eso, su inicial.
const SIN_FOTO = /\/images\/emblem\.png(\?|$)/i;
const archivoDe = (url) => `${createHash('sha256').update(url).digest('hex').slice(0, 16)}.png`;

class FotosPanel {
  /**
   * @param {object} o
   * @param {() => boolean} o.conectado                       si hay sesión
   * @param {() => Promise<object>} o.leerServidor            lo que contesta la web en /api/launcher/servidor
   * @param {(url: string) => Promise<Buffer>} o.leerImagen
   * @param {(datos: Buffer, modo: string, lado: number) => Promise<Buffer>} o.aPng
   */
  constructor({ conectado, leerServidor, leerImagen, aPng, log = () => {}, margenMs = 15000 }) {
    Object.assign(this, { conectado, leerServidor, leerImagen, aPng, log, margenMs });
    this.vistos = new Map(); // los de esta sesión, por su nombre: quien sale y vuelve a entrar no pierde la foto
    this.imagenes = new Map(); // PNG ya convertidos, por su dirección; null si no se pudo
    this.turno = Promise.resolve();
  }

  // Los que hay ahora en el servidor, sumados a los de antes. De una en una y sin lanzar errores nunca.
  actualizar(savedGames) {
    this.turno = this.turno.then(() => this.ajustar(savedGames)).catch((e) => this.log(`fotos sin actualizar: ${e.message}`));
    return this.turno;
  }

  // Al cerrar DCS, al salir de la cuenta o al quitar el mod.
  quitar(savedGames) {
    this.turno = this.turno.then(() => this.borrar(savedGames)).catch((e) => this.log(`fotos sin borrar: ${e.message}`));
    return this.turno;
  }

  async ajustar(savedGames) {
    if (!savedGames) return;
    const conMod = await fsp.access(path.join(savedGames, GANCHO)).then(() => true, () => false);
    if (!this.conectado() || !conMod) { await this.borrar(savedGames); return; }
    const pilotos = (await conMargen(this.leerServidor(), this.margenMs))?.sala?.pilotos;
    for (const p of Array.isArray(pilotos) ? pilotos : []) {
      if (!p?.nombre || !/^https:\/\//.test(p.avatar || '') || SIN_FOTO.test(p.avatar)) continue;
      this.vistos.delete(p.nombre); // al final: si hay que quitar a alguien, a quien hace más que no se ve
      this.vistos.set(p.nombre, { nombre: p.nombre, dcs: p.dcs || undefined, avatar: p.avatar });
      if (this.vistos.size > TOPE) this.vistos.delete(this.vistos.keys().next().value);
    }

    const dir = path.join(savedGames, 'Config', 'BanditsPanel');
    await fsp.mkdir(path.join(dir, 'pilotos'), { recursive: true });
    const lista = [];
    for (const { nombre, dcs, avatar } of this.vistos.values()) {
      const png = await this.convertida(avatar);
      if (!png) continue;
      const foto = archivoDe(avatar);
      await escribir(path.join(dir, 'pilotos', foto), png);
      lista.push({ nombre, dcs, foto });
    }
    await escribir(path.join(dir, 'pilotos.json'), Buffer.from(JSON.stringify({ v: 1, pilotos: lista }, null, 1)));
  }

  async convertida(url) {
    if (!this.imagenes.has(url)) {
      const png = await conMargen((async () => this.aPng(await this.leerImagen(url), 'cubrir', LADO))(), this.margenMs)
        .catch((e) => { this.log(`una foto no se ha podido poner: ${e.message}`); return null; });
      this.imagenes.set(url, png);
    }
    return this.imagenes.get(url);
  }

  async borrar(savedGames) {
    this.vistos.clear();
    for (const [url, png] of this.imagenes) if (!png) this.imagenes.delete(url); // las que fallaron se prueban la próxima vez
    if (!savedGames) return;
    const dir = path.join(savedGames, 'Config', 'BanditsPanel');
    await fsp.rm(path.join(dir, 'pilotos.json'), { force: true });
    await fsp.rm(path.join(dir, 'pilotos'), { recursive: true, force: true });
    await fsp.rmdir(dir).catch(() => {}); // solo si queda vacía
  }
}

module.exports = { FotosPanel };
