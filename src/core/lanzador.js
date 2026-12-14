// Lanza DCS y avisa cuando se cierra (para desactivar los mods en modo sesión).
const { spawn, execFile } = require('child_process');
const path = require('path');

function dcsEnEjecucion() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(false);
    execFile('tasklist', ['/FI', 'IMAGENAME eq DCS.exe', '/NH'], { windowsHide: true }, (err, stdout) => {
      resolve(!err && /DCS\.exe/i.test(stdout));
    });
  });
}

// Separa argumentos respetando comillas: --algo "C:\ruta con espacios"
function separarArgumentos(texto = '') {
  return (texto.match(/"[^"]*"|\S+/g) || []).map((a) => a.replace(/^"|"$/g, ''));
}

function lanzarDcs({ exe, argumentos, intervaloMs = 5000, esperaInicialMs = 120000 }, alCerrar) {
  const hijo = spawn(exe, separarArgumentos(argumentos), {
    cwd: path.dirname(exe),
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  hijo.unref();

  let visto = false;
  let terminado = false;
  const inicio = Date.now();
  const fin = () => {
    if (terminado) return;
    terminado = true;
    clearInterval(timer);
    alCerrar?.();
  };
  hijo.on('error', fin);
  // DCS puede reiniciarse a sí mismo (p. ej. al cambiar ajustes), por eso se vigila el proceso
  // por nombre en vez de fiarse solo del proceso que hemos abierto.
  const timer = setInterval(async () => {
    const corriendo = await dcsEnEjecucion();
    if (corriendo) visto = true;
    else if (visto || Date.now() - inicio > esperaInicialMs) fin();
  }, intervaloMs);
  return hijo;
}

module.exports = { lanzarDcs, dcsEnEjecucion, separarArgumentos };
