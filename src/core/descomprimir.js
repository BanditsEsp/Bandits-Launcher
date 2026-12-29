// Descomprime lo que se baja el piloto. Los .zip, con la librería del launcher. Los .7z y .rar, con lo
// que haya en el PC: 7-Zip, WinRAR o el «tar» de Windows (el de Windows 11 sabe abrirlos).

const { execFile, spawn } = require('child_process');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const extract = require('extract-zip');

const existe = (ruta) => Boolean(ruta) && fs.existsSync(ruta);

function programas(env = process.env) {
  const carpetas = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs')].filter(Boolean);
  const buscar = (...partes) => carpetas.map((c) => path.join(c, ...partes)).find(existe);
  return {
    sieteZip: buscar('7-Zip', '7z.exe'),
    winrar: buscar('WinRAR', 'WinRAR.exe'),
    tar: [env.SystemRoot && path.join(env.SystemRoot, 'System32', 'tar.exe')].find(existe),
  };
}

// La contraseña falsa es para que un comprimido con contraseña falle en vez de quedarse esperándola.
const con7Zip = (exe, archivo, destino) => new Promise((resolve, reject) => {
  execFile(exe, ['x', '-y', '-p-', '-bd', `-o${destino}`, '--', archivo], { windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (err) => (err ? reject(err) : resolve()));
});
const conWinRar = (exe, archivo, destino) => new Promise((resolve, reject) => {
  execFile(exe, ['x', '-ibck', '-inul', '-y', '-p-', '--', archivo, `${destino}${path.sep}`], { windowsHide: true }, (err) => (err ? reject(err) : resolve()));
});
// El archivo entra ya abierto y se extrae en la carpeta en la que está: así las tildes de la ruta no estorban.
const conTar = (exe, archivo, destino) => new Promise((resolve, reject) => {
  const entrada = fs.openSync(archivo, 'r');
  const p = spawn(exe, ['-xf', '-'], { cwd: destino, windowsHide: true, stdio: [entrada, 'ignore', 'ignore'] });
  fs.closeSync(entrada);
  p.on('error', reject);
  p.on('close', (codigo) => (codigo === 0 ? resolve() : reject(new Error(`tar terminó con ${codigo}`))));
});

/** Descomprime `archivo` en `destino`, una carpeta que no existe todavía. Si falla, no deja nada. */
async function descomprimir(archivo, destino, { hay = programas() } = {}) {
  const zip = /\.zip$/i.test(archivo);
  const intentos = [
    zip && (() => extract(archivo, { dir: destino })),
    hay.sieteZip && (() => con7Zip(hay.sieteZip, archivo, destino)),
    hay.winrar && (() => conWinRar(hay.winrar, archivo, destino)),
    hay.tar && (() => conTar(hay.tar, archivo, destino)),
  ].filter(Boolean);
  for (const intento of intentos) {
    await fsp.rm(destino, { recursive: true, force: true });
    await fsp.mkdir(destino, { recursive: true });
    const bien = await intento().then(() => true, () => false);
    if (bien && (await fsp.readdir(destino)).length) return;
  }
  await fsp.rm(destino, { recursive: true, force: true });
  throw new Error(`No se ha podido descomprimir ${path.basename(archivo)}. Puede estar dañado o tener contraseña.${zip || hay.sieteZip || hay.winrar ? '' : ' Con 7-Zip instalado, el launcher lo usa para los .7z y .rar.'} También puedes descomprimirlo tú y añadir la carpeta.`);
}

module.exports = { descomprimir, programas };
