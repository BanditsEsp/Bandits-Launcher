// Gestor de módulos de DCS (solo la versión standalone), como el del launcher oficial:
// - instalados: los que DCS apunta en <DCS>/autoupdate.cfg ("modules").
// - comprados: la lista de licencias de la cuenta de Eagle Dynamics (mismo método que el updater
//   y que DCSServerBot). La contraseña solo se usa para esa petición; nunca se guarda.
// - instalar / desinstalar: el updater oficial, con su propia ventana de progreso.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { execFile } = require('child_process');

const URLS = {
  login: 'https://api.digitalcombatsimulator.com/gameapi/login/',
  licencias: 'https://www.digitalcombatsimulator.com/checklicenses.php',
  logout: 'https://api.digitalcombatsimulator.com/gameapi/logout/',
};
const AGENTE = { 'User-Agent': 'DCS_Updater/' };
const NO_MODULOS = new Set(['WORLD']); // el propio DCS World, no se instala ni se quita

const raizDcs = (exe) => path.dirname(path.dirname(exe));
const esSteam = (exe) => /[\\/]steamapps[\\/]/i.test(exe);
// Los IDs acaban en la línea de órdenes de PowerShell: solo letras, números, guion, punto y guion bajo.
const idValido = (id) => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(id);

async function instalados(exe) {
  const datos = JSON.parse(await fsp.readFile(path.join(raizDcs(exe), 'autoupdate.cfg'), 'utf8'));
  return (Array.isArray(datos.modules) ? datos.modules : []).filter((id) => idValido(id) && !NO_MODULOS.has(id));
}

// checklicenses.php devuelve las licencias separadas por <br>; la primera línea no es un módulo.
function leerLicencias(texto) {
  return [...new Set(String(texto).split('<br>').slice(1).map((s) => s.trim()).filter((id) => idValido(id) && !NO_MODULOS.has(id)))];
}

async function licencias(usuario, clave, urls = URLS) {
  const r1 = await fetch(urls.login, {
    method: 'POST',
    headers: { ...AGENTE, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ login: usuario, password: clave }).toString(),
    redirect: 'manual',
  });
  if (r1.status >= 400) throw new Error(r1.status === 401 || r1.status === 403 ? 'Usuario o contraseña incorrectos.' : `Eagle Dynamics respondió con un error (HTTP ${r1.status}).`);
  const galletas = { ...AGENTE, Cookie: r1.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') };
  try {
    const r2 = await fetch(urls.licencias, { headers: galletas });
    if (!r2.ok) throw new Error(`Eagle Dynamics respondió con un error (HTTP ${r2.status}).`);
    const lista = leerLicencias(await r2.text());
    if (!lista.length) throw new Error('No se han podido leer tus módulos. Revisa el usuario y la contraseña.');
    return lista;
  } finally {
    await fetch(urls.logout, { headers: galletas }).catch(() => {});
  }
}

// Abre el updater oficial (pide permiso de administrador si hace falta) y espera a que termine.
function ejecutarUpdater(exe, accion, id) {
  if (!['install', 'uninstall'].includes(accion) || !idValido(id)) return Promise.reject(new Error('Módulo no válido.'));
  const updater = path.join(raizDcs(exe), 'bin', 'DCS_updater.exe');
  if (!fs.existsSync(updater)) return Promise.reject(new Error(`No se encuentra DCS_updater.exe en ${path.dirname(updater)}.`));
  const comillas = (t) => `'${t.replace(/'/g, "''")}'`;
  const orden = `$p = Start-Process -FilePath ${comillas(updater)} -ArgumentList '${accion}','${id}' -WorkingDirectory ${comillas(path.dirname(updater))} -Wait -PassThru; exit $p.ExitCode`;
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', orden], { windowsHide: true }, (err) => {
      if (err) reject(new Error(`El updater de DCS no terminó bien${err.code ? ` (código ${err.code})` : ''}. ¿Cancelaste el permiso de Windows?`));
      else resolve();
    });
  });
}

module.exports = { instalados, licencias, leerLicencias, ejecutarUpdater, idValido, esSteam, URLS };
