// Quien viene de OVGME ya tiene su carpeta de mods. OVGME guarda cada juego en
// C:\ProgramData\OvGME\<huella>\game.dat, un bloque de tamaño fijo con textos en UTF-16.

const fsp = require('fs/promises');
const path = require('path');

const RUTA = 260 * 2; // MAX_PATH, en UTF-16
const CAMPOS = { titulo: [2, 64 * 2], raiz: [130, RUTA], mods: [1172, RUTA] };

function leerJuego(datos) {
  const campo = ([desde, largo]) => datos.subarray(desde, desde + largo).toString('utf16le').split('\0')[0];
  if (datos.length < CAMPOS.mods[0] + RUTA) return null;
  const juego = Object.fromEntries(Object.entries(CAMPOS).map(([k, v]) => [k, campo(v)]));
  return path.win32.isAbsolute(juego.raiz) && path.win32.isAbsolute(juego.mods) ? juego : null;
}

const esCarpeta = (ruta) => fsp.stat(ruta).then((s) => s.isDirectory(), () => false);
const misma = (a, b) => Boolean(a && b) && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/** Las carpetas de mods de OVGME que van a Saved Games\DCS o a la carpeta de DCS de este piloto. */
async function carpetasDeOvgme({ sg, dcs }, dir = path.join(process.env.ProgramData || '', 'OvGME')) {
  const halladas = [];
  for (const nombre of await fsp.readdir(dir).catch(() => [])) {
    const datos = await fsp.readFile(path.join(dir, nombre, 'game.dat')).catch(() => null);
    const juego = datos && leerJuego(datos);
    if (!juego || !(await esCarpeta(juego.mods))) continue;
    const raiz = misma(juego.raiz, dcs) ? 'dcs' : misma(juego.raiz, sg) ? 'sg' : null;
    if (raiz) halladas.push({ ruta: juego.mods, raiz });
  }
  return halladas;
}

module.exports = { carpetasDeOvgme, leerJuego };
