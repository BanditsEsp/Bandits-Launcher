const { spawn, execFile } = require('child_process');
const path = require('path');

function enEjecucion(imagen) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(false);
    execFile('tasklist', ['/FI', `IMAGENAME eq ${imagen}`, '/NH'], { windowsHide: true }, (err, stdout) => {
      resolve(!err && String(stdout).toLowerCase().includes(imagen.toLowerCase()));
    });
  });
}
const dcsEnEjecucion = () => enEjecucion('DCS.exe');

// Programas que se abren junto a DCS (AITrack, OpenTrack): si ya están abiertos no se abren otra vez.
async function abrirPrograma(exe) {
  if (await enEjecucion(path.basename(exe))) return;
  spawn(exe, [], { cwd: path.dirname(exe), detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
}

function separarArgumentos(texto = '') {
  return (texto.match(/"[^"]*"|\S+/g) || []).map((a) => a.replace(/^"|"$/g, ''));
}

// Argumentos con los que se abre DCS:
// - «--no-launcher» entra directo al juego (salvo con el botón «Launcher de DCS»);
// - «--force_enable_VR» / «--force_disable_VR» entran con o sin el visor, sin tocar options.lua;
//   si se elige Monitor o VR, se quitan los que el piloto hubiera puesto a mano para que no choquen.
const ARG_VR = { vr: '--force_enable_VR', monitor: '--force_disable_VR' };
function argumentosDcs({ propios = '', conLauncherDcs = false, saltarLauncherDcs = true, modoVr = null } = {}) {
  let args = conLauncherDcs ? propios.replace(/--no-launcher/g, '') : propios;
  if (ARG_VR[modoVr]) args = args.replace(/--force_(enable|disable)_VR/gi, '');
  args = args.replace(/\s+/g, ' ').trim();
  const saltar = !conLauncherDcs && saltarLauncherDcs && !/--no-launcher/.test(args);
  return [saltar ? '--no-launcher' : '', ARG_VR[modoVr] || '', args].filter(Boolean).join(' ');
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
  const timer = setInterval(async () => {
    const corriendo = await dcsEnEjecucion();
    if (corriendo) visto = true;
    else if (visto || Date.now() - inicio > esperaInicialMs) fin();
  }, intervaloMs);
  return hijo;
}

// Reparación oficial de DCS: el DCS_updater de la versión standalone o «Verificar archivos» de Steam.
function reparacionDcs(exe) {
  if (/[\\/]steamapps[\\/]/i.test(exe)) return { tipo: 'steam', url: 'steam://validate/223750' };
  const p = exe.includes('\\') ? path.win32 : path;
  const raiz = p.dirname(p.dirname(exe));
  return { tipo: 'updater', exe: p.join(raiz, 'bin', 'DCS_updater.exe'), raiz };
}

function abrirReparacion(updater) {
  return new Promise((resolve, reject) => {
    const comillas = (t) => `'${t.replace(/'/g, "''")}'`;
    const orden = `Start-Process -FilePath ${comillas(updater)} -ArgumentList 'repair' -WorkingDirectory ${comillas(path.dirname(updater))}`;
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', orden], { windowsHide: true }, (err) => {
      if (err) reject(new Error('No se pudo abrir la reparación (¿cancelaste el permiso de Windows?).'));
      else resolve();
    });
  });
}

// Desinstalar: cuando el launcher ya se ha cerrado, el desinstalador oficial (silencioso)
// y después la carpeta de datos (ajustes y skins y mods descargados).
function ordenDesinstalar({ pid, datos, desinstalador }) {
  const comillas = (t) => `'${String(t).replace(/'/g, "''")}'`;
  return [
    `Wait-Process -Id ${Number(pid)} -ErrorAction SilentlyContinue`,
    'Start-Sleep -Seconds 2',
    `Start-Process -FilePath ${comillas(desinstalador)} -ArgumentList '/S' -Wait`,
    `Remove-Item -LiteralPath ${comillas(datos)} -Recurse -Force -ErrorAction SilentlyContinue`,
  ].join('; ');
}

function lanzarDesinstalacion(opciones) {
  spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ordenDesinstalar(opciones)], {
    detached: true, stdio: 'ignore', windowsHide: true,
  }).unref();
}

module.exports = { lanzarDcs, argumentosDcs, dcsEnEjecucion, abrirPrograma, separarArgumentos, reparacionDcs, abrirReparacion, ordenDesinstalar, lanzarDesinstalacion };
