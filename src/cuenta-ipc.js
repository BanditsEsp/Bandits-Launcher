// Lo que la interfaz puede pedir sobre la cuenta del escuadrón (vista «Perfil»).
// Va aparte de main.js para que la cuenta no se mezcle con skins, mods y DCS: en
// main.js solo hay una llamada a registrarCuenta().

const { ipcMain, shell, safeStorage, BrowserWindow } = require('electron');
const { Cuenta, ErrorCuenta, urlsDeImagenes } = require('./core/cuenta');
const { Recursos } = require('./core/recursos');

// Las imágenes del perfil vienen de la web, de su almacenamiento (s3.banditsesp.com)
// y de Discord (avatares y emojis de los módulos).
const HOSTS_IMAGENES = ['banditsesp.com', 'discordapp.com', 'discord.com'];

// Errores en un objeto y no lanzados: así la interfaz recibe el código (sin-sesion,
// cancelado, sin-conexion...) y no el texto que añade Electron a las excepciones.
const conError = (fn) => async (...args) => {
  try {
    return await fn(...args);
  } catch (err) {
    if (!(err instanceof ErrorCuenta)) console.warn('[cuenta]', err);
    return { error: err instanceof ErrorCuenta ? err.message : 'No se ha podido completar.', codigo: err.codigo || 'error' };
  }
};

// alPerfil(perfil): cada vez que se lee el perfil (para el Panel BANDITS de DCS, core/perfil-panel.js).
async function registrarCuenta({ dirDatos, web, alCambiar, alPerfil = () => {} }) {
  const origenWeb = new URL(web).origin;
  const cuenta = new Cuenta({
    web: origenWeb,
    dirDatos,
    cifrado: safeStorage,
    abrirNavegador: (url) => shell.openExternal(url),
    log: (m) => console.log('[cuenta]', m),
    alCambiar,
  });
  await cuenta.cargar();

  const hostWeb = new URL(origenWeb).hostname.replace(/^www\./, '');
  const imagenes = new Recursos({ dirDatos, hostsPermitidos: [hostWeb, ...HOSTS_IMAGENES] });

  const traerAlFrente = () => {
    const v = BrowserWindow.getAllWindows()[0];
    if (v) { v.show(); if (v.isMinimized()) v.restore(); v.focus(); }
  };

  ipcMain.handle('cuenta-estado', () => cuenta.estado());

  // El código de verificación llega a la interfaz en cuanto se sabe, antes de que
  // termine la espera (que puede durar minutos).
  ipcMain.handle('cuenta-iniciar', conError(async (e) => {
    const estado = await cuenta.iniciarSesion((codigo) => { if (!e.sender.isDestroyed()) e.sender.send('cuenta-codigo', codigo); });
    traerAlFrente();
    return estado;
  }));

  ipcMain.handle('cuenta-cancelar', () => { cuenta.cancelar(); return cuenta.estado(); });

  ipcMain.handle('cuenta-cerrar', conError(() => cuenta.cerrarSesion()));

  ipcMain.handle('cuenta-perfil', conError(async () => {
    const perfil = await cuenta.perfil();
    for (const u of urlsDeImagenes(perfil)) cuenta.imagenes.add(u);
    alPerfil(perfil);
    return { perfil };
  }));

  // Vista «Cualificaciones»: solo se permiten los iconos de sus aviones.
  ipcMain.handle('cuenta-cualificaciones', conError(async () => {
    const datos = await cuenta.cualificaciones();
    for (const plan of datos?.planes || []) for (const a of plan.aeronaves || []) if (typeof a.icono === 'string') cuenta.imagenes.add(a.icono);
    return { datos };
  }));

  ipcMain.handle('cuenta-imagen', async (_e, url) => {
    if (!cuenta.imagenes.has(url)) throw new Error('Imagen no permitida');
    return new Uint8Array(await imagenes.obtener(url));
  });

  // Enlaces del perfil (ficha completa, misiones): solo a la web del escuadrón.
  ipcMain.handle('cuenta-abrir-web', (_e, url) => {
    try {
      if (typeof url === 'string' && new URL(url).origin === origenWeb) return shell.openExternal(url);
    } catch { /* URL mal formada */ }
    return null;
  });

  return cuenta;
}

module.exports = { registrarCuenta, conError };
