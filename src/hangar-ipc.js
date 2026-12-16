// Lo que la interfaz pide de la web además del perfil: el servidor de DCS, las
// próximas operaciones y abrir la página del autor de un mod. Va aparte de main.js,
// como cuenta-ipc.js: en main.js solo hay una llamada a registrarHangar().

const { ipcMain, shell, clipboard } = require('electron');
const { conError } = require('./cuenta-ipc');

const urlHttps = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : null);

/**
 * @param {object} o
 * @param {import('./core/cuenta').Cuenta} o.cuenta
 * @param {() => Array<object>} o.mods  el catálogo que tiene main.js ahora mismo
 */
function registrarHangar({ cuenta, mods }) {
  // Las imágenes que trae cada respuesta son las únicas que luego se pueden pedir.
  const permitir = (...urls) => { for (const u of urls) if (urlHttps(u)) cuenta.imagenes.add(u); };

  ipcMain.handle('hangar-servidor', conError(async () => {
    const servidor = await cuenta.servidor();
    permitir(servidor?.iconoMapa);
    return { servidor };
  }));

  ipcMain.handle('hangar-operaciones', conError(async () => {
    const datos = await cuenta.operaciones();
    const operaciones = (Array.isArray(datos?.operaciones) ? datos.operaciones : []).slice(0, 6);
    permitir(...operaciones.map((o) => o.imagen));
    return { operaciones };
  }));

  // Fotos, parches e iconos del catálogo: se permiten al pintar el hangar.
  ipcMain.handle('hangar-permitir-imagenes', () => {
    for (const m of mods()) permitir(...m.imagenes, m.parche, m.iconoAvion, m.fuerza?.logo);
    return true;
  });

  // Página de releases del autor de un mod de GitHub (PoBit, AH-6…): solo la del catálogo.
  ipcMain.handle('hangar-abrir-origen', (_e, id) => {
    const url = mods().find((m) => m.id === id)?.origen?.url;
    if (url && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases$/.test(url)) return shell.openExternal(url);
    return null;
  });

  // Copiar la dirección o la contraseña del servidor. La interfaz va en sandbox y no
  // tiene portapapeles propio: lo hace el proceso principal, solo con texto corto.
  ipcMain.handle('copiar', (_e, texto) => {
    if (typeof texto === 'string' && texto.length > 0 && texto.length <= 200) clipboard.writeText(texto);
  });
}

module.exports = { registrarHangar };
