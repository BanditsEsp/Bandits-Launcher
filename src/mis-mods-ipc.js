// «Mis mods» (la segunda pestaña de Mods): lo que la interfaz puede pedir. Va aparte de main.js, como
// docs-ipc.js. Los mods, carpetas y perfiles que manda la interfaz se buscan siempre en la lista de
// core/mis-mods.js: una ruta que no esté ahí no se abre ni se borra.

const fs = require('fs');
const path = require('path');
const { ipcMain, shell, dialog } = require('electron');
const { MisMods } = require('./core/mis-mods');
const { AVIONES } = require('./core/estructura-mod');
const { planConPermisos } = require('./core/permisos-mods');

/**
 * @param {object} o
 * @param {string} o.dirDatos
 * @param {() => object} o.ajustes                 los de main.js (savedGames, dcsExe)
 * @param {() => object[]} o.delEscuadron          GestorMods.puestosEnDcs()
 * @param {() => import('electron').BrowserWindow} o.ventana
 * @param {(fn: () => Promise<any>) => Promise<any>} o.enCola   un cambio cada vez en todo el launcher
 * @param {() => Promise<boolean>} o.dcsAbierto
 */
function registrarMisMods({ dirDatos, ajustes, delEscuadron, ventana, enCola, dcsAbierto }) {
  const misMods = new MisMods({
    dirDatos,
    raices: () => {
      const { savedGames, dcsExe } = ajustes();
      return { sg: savedGames, dcs: dcsExe && fs.existsSync(dcsExe) ? path.dirname(path.dirname(dcsExe)) : '' };
    },
    delEscuadron: async () => delEscuadron(),
    conPermisos: (modo, plan) => planConPermisos(modo, plan, { ventana: ventana()?.getNativeWindowHandle().readBigUInt64LE() }),
    aLaPapelera: (ruta) => shell.trashItem(ruta),
    log: (m) => console.log('[mis-mods]', m),
  });

  // La copia puede tener miles de archivos: a la interfaz le basta con saberlo unas veces por segundo.
  let ultimo = 0;
  const avanzar = (p) => {
    if (p.fase === 'copiando' && p.total && p.hechos < p.total && Date.now() - ultimo < 100) return;
    ultimo = Date.now();
    ventana()?.webContents.send('mis-mods-progreso', p);
  };

  // Lo que cambia algo devuelve la lista nueva y, además, lo que haya que contarle al piloto.
  const cambio = (canal, fn, { conDcs = false } = {}) => ipcMain.handle(canal, (_e, ...args) => enCola(async () => {
    if (!conDcs && (await dcsAbierto())) throw new Error('Cierra DCS antes de cambiar los mods.');
    const extra = await fn(...args);
    return { ...(await misMods.resumen()), ...extra };
  }));

  ipcMain.handle('mm-ver', () => enCola(() => misMods.resumen({ releer: true })));
  ipcMain.handle('mm-aviones', () => AVIONES);

  // Lo que tiene que decidir el piloto (qué versión, qué avión, a dónde va) vuelve como pregunta, no como error.
  cambio('mm-activar', (id, seguro) => misMods.activar(id, { seguro: seguro === true }, avanzar).catch((err) => {
    if (['opciones', 'avion', 'desconocido'].includes(err.codigo)) return { pregunta: err.codigo };
    throw err;
  }));
  cambio('mm-desactivar', (id) => misMods.desactivar(id, avanzar));
  cambio('mm-desactivar-todos', () => misMods.desactivarTodos(avanzar));
  cambio('mm-elegir', (id, eleccion) => misMods.elegir(id, eleccion), { conDcs: true });
  cambio('mm-borrar', (id) => misMods.borrar(id));
  cambio('mm-reponer', () => misMods.reponer(avanzar));
  cambio('mm-arreglar', () => misMods.arreglar());
  cambio('mm-retirados', (poner) => (poner === true ? misMods.ponerRetirados(avanzar) : misMods.olvidarRetirados()));

  cambio('mm-perfil-guardar', (nombre) => misMods.guardarPerfil(nombre), { conDcs: true });
  cambio('mm-perfil-poner', (nombre) => misMods.aplicarPerfil(nombre, avanzar));
  cambio('mm-perfil-borrar', (nombre) => misMods.borrarPerfil(nombre), { conDcs: true });

  // Añadir: lo soltado en la ventana (rutas) o lo elegido en el cuadro de Windows ('archivos' | 'carpetas').
  cambio('mm-añadir', async (que) => {
    let rutas = Array.isArray(que) ? que.map(String).filter((r) => path.isAbsolute(r)) : [];
    if (!Array.isArray(que)) {
      const carpetas = que === 'carpetas';
      const r = await dialog.showOpenDialog(ventana(), {
        title: carpetas ? 'Elige la carpeta del mod' : 'Elige el mod (.zip, .7z o .rar)',
        properties: [carpetas ? 'openDirectory' : 'openFile', 'multiSelections'],
        ...(!carpetas && { filters: [{ name: 'Comprimidos', extensions: ['zip', '7z', 'rar'] }] }),
      });
      rutas = r.canceled ? [] : r.filePaths;
    }
    return rutas.length ? misMods.añadir(rutas, avanzar) : {};
  }, { conDcs: true });

  // Usar otra carpeta de mods: la de OVGME que se ha encontrado, o una que elige el piloto.
  cambio('mm-enlazar', async (ruta) => {
    const deOvgme = (await misMods.resumen()).ovgme.find((o) => o.ruta === ruta);
    if (deOvgme) return misMods.enlazar(deOvgme.ruta, deOvgme.raiz);
    const r = await dialog.showOpenDialog(ventana(), { title: 'Elige la carpeta donde tienes los mods', properties: ['openDirectory'] });
    return r.canceled ? {} : misMods.enlazar(r.filePaths[0]);
  }, { conDcs: true });
  cambio('mm-sin-ovgme', () => misMods.noOfrecerOvgme(), { conDcs: true });
  cambio('mm-desenlazar', (ruta) => misMods.desenlazar(ruta), { conDcs: true });
  cambio('mm-nuevos-en', (ruta) => misMods.guardarNuevosEn(ruta), { conDcs: true });

  ipcMain.handle('mm-abrir', async (_e, id) => {
    await misMods.exigir(id);
    if (fs.statSync(id).isFile()) return shell.showItemInFolder(id);
    return shell.openPath(id);
  });
  ipcMain.handle('mm-abrir-carpeta', async (_e, ruta) => {
    if (!misMods.carpetas().includes(ruta)) throw new Error('Esa carpeta no está en la lista.');
    await fs.promises.mkdir(ruta, { recursive: true });
    return shell.openPath(ruta);
  });

  return misMods;
}

module.exports = { registrarMisMods };
