// Descarga y guarda en el PC las fotos, fuentes y emblema de la web del escuadrón.
// La primera vez se bajan de internet; después se usan desde la caché (también sin conexión).
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const MAX_BYTES = 25 * 1024 * 1024;

class Recursos {
  constructor({ dirDatos, hostsPermitidos }) {
    this.dir = path.join(dirDatos, 'recursos');
    this.hosts = hostsPermitidos; // p. ej. ['banditsesp.com']
  }

  permitido(url) {
    try {
      const u = new URL(url);
      return u.protocol === 'https:' && this.hosts.some((h) => u.hostname === h || u.hostname.endsWith('.' + h));
    } catch {
      return false;
    }
  }

  archivo(url) {
    return path.join(this.dir, crypto.createHash('sha1').update(url).digest('hex'));
  }

  async obtener(url) {
    if (!this.permitido(url)) throw new Error(`Recurso no permitido: ${url}`);
    const archivo = this.archivo(url);
    try {
      return await fsp.readFile(archivo);
    } catch { /* no está en caché */ }
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} en ${url}`);
    const datos = Buffer.from(await res.arrayBuffer());
    if (datos.length > MAX_BYTES) throw new Error(`Recurso demasiado grande: ${url}`);
    await fsp.mkdir(this.dir, { recursive: true });
    await fsp.writeFile(archivo + '.tmp', datos);
    await fsp.rename(archivo + '.tmp', archivo);
    return datos;
  }
}

module.exports = { Recursos };
