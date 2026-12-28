const { spawn, execFile } = require('child_process');
const fs = require('fs');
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

// Programas que se abren junto a DCS (AITrack, OpenTrack, TrackIR, el de las Meta Quest): si ya están abiertos no se abren otra vez.
// «Client.exe», el de las Meta Quest, es un nombre que puede llevar cualquier programa: ese se abre siempre, y si ya lo estaba solo sale su ventana.
async function abrirPrograma(exe) {
  const nombre = path.basename(exe);
  if (nombre.toLowerCase() !== 'client.exe' && (await enEjecucion(nombre))) return;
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

// El DCS_updater oficial: 'repair' para reparar, 'update' para actualizar a la última versión.
function abrirUpdater(updater, orden = 'repair') {
  return new Promise((resolve, reject) => {
    const comillas = (t) => `'${t.replace(/'/g, "''")}'`;
    const ps = `Start-Process -FilePath ${comillas(updater)} -ArgumentList '${orden}' -WorkingDirectory ${comillas(path.dirname(updater))}`;
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true }, (err) => {
      if (err) reject(new Error(`No se pudo abrir ${orden === 'update' ? 'la actualización' : 'la reparación'} (¿cancelaste el permiso de Windows?).`));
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

// -1, 0 o 1 comparando número a número («2.9.33.31054.1» < «2.9.34.31370»). null si no se pueden comparar.
function compararVersiones(a, b) {
  const pa = String(a).match(/\d+/g);
  const pb = String(b).match(/\d+/g);
  if (!pa || !pb) return null;
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = Number(pa[i] || 0) - Number(pb[i] || 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

// Versión de DCS instalada (la standalone la apunta en autoupdate.cfg). null en Steam: Steam la actualiza sola.
function versionDcsLocal(exe) {
  if (!exe) return null;
  const r = reparacionDcs(exe);
  if (r.tipo !== 'updater') return null;
  try {
    return JSON.parse(fs.readFileSync(path.join(r.raiz, 'autoupdate.cfg'), 'utf8')).version || null;
  } catch {
    return null;
  }
}

const CHANGELOG_DCS = 'https://www.digitalcombatsimulator.com/en/news/changelog/release/';
const versionMasNueva = (html) => [...String(html).matchAll(/changelog\/release\/(\d+(?:\.\d+)+)\//g)]
  .map((x) => x[1]).sort(compararVersiones).pop() || null;

// shortcut: lee la página HTML de novedades de ED (su API del updater se quedó en la 2.9.14); si cambian la página, el aviso deja de salir.
async function ultimaVersionDcs() {
  try {
    const r = await fetch(CHANGELOG_DCS, { signal: AbortSignal.timeout(10000) });
    return r.ok ? versionMasNueva(await r.text()) : null;
  } catch {
    return null;
  }
}

module.exports = {
  lanzarDcs, argumentosDcs, enEjecucion, dcsEnEjecucion, abrirPrograma, separarArgumentos, reparacionDcs, abrirUpdater, ordenDesinstalar, lanzarDesinstalacion,
  compararVersiones, versionDcsLocal, versionMasNueva, ultimaVersionDcs, CHANGELOG_DCS,
};
