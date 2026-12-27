// La vista «Docs» (1.10.0): lo que la interfaz puede pedir de la documentación del
// escuadrón y del piernógrafo de DCS. Va aparte de main.js, como cuenta-ipc.js: en
// main.js solo hay una llamada a registrarDocs() y otra a sincronizarPiernografo().
//
// La interfaz nunca manda URLs para descargar: pide por id lo que vino en la última
// lista de la web (validada en core/documentacion.js), y solo eso se descarga.

const path = require('path');
const fsp = require('fs/promises');
const { ipcMain, shell, dialog, BrowserWindow } = require('electron');
const { conError } = require('./cuenta-ipc');
const { validarDocumentacion, CacheDocumentos } = require('./core/documentacion');
const { Piernografo } = require('./core/piernografo');

/**
 * @param {object} o
 * @param {import('./core/cuenta').Cuenta} o.cuenta
 * @param {string} o.dirDatos
 * @param {() => object} o.ajustes          los ajustes de main.js (savedGames, piernografo)
 * @param {() => Promise<void>} o.guardar   guarda los ajustes
 * @param {() => BrowserWindow} o.ventana
 */
function registrarDocs({ cuenta, dirDatos, ajustes, guardar, ventana }) {
  const origenWeb = new URL(cuenta.web).origin;
  const cache = new CacheDocumentos({ dir: path.join(dirDatos, 'documentos') });
  const portadas = new Map(); // url -> Promise<Uint8Array>
  let ultima = null;          // la última lista validada

  const piernografo = () => new Piernografo({ savedGames: ajustes().savedGames });
  const añadidos = () => {
    const a = ajustes();
    if (!a.piernografo || typeof a.piernografo !== 'object') a.piernografo = {};
    return a.piernografo; // id del documento -> «actualizado» de la versión puesta
  };
  const documentos = () => (ultima ? [...ultima.manuales, ...ultima.guias, ...ultima.piernografos] : []);
  const buscarArchivo = (id) => documentos().flatMap((d) => d.archivos).find((a) => a.id === id);
  const descargar = (url) => cuenta.descargarArchivo(url);

  async function leerLista() {
    ultima = validarDocumentacion(await cuenta.documentacion(), origenWeb);
    for (const d of documentos()) if (d.icono) cuenta.imagenes.add(d.icono);
    for (const c of ultima.cualificaciones) if (c.icono) cuenta.imagenes.add(c.icono);
    return ultima;
  }

  ipcMain.handle('docs-lista', conError(async () => {
    const datos = await leerLista();
    if (!datos.sinConexion) cache.podar(documentos().flatMap((d) => d.archivos)).catch(() => {});
    return { datos, añadidos: Object.keys(añadidos()).map(Number) };
  }));

  // Portadas: van por la API con el token (el disco de la web es privado).
  ipcMain.handle('docs-portada', async (_e, docId) => {
    const url = documentos().find((d) => d.id === docId)?.portada;
    if (!url) throw new Error('Sin portada');
    if (!portadas.has(url)) portadas.set(url, descargar(url).then((b) => new Uint8Array(b)).catch((err) => { portadas.delete(url); throw err; }));
    return portadas.get(url);
  });

  // Abrir un archivo: un PDF en la ventana lectora; una imagen vuelve a la interfaz.
  ipcMain.handle('docs-abrir', conError(async (_e, archivoId) => {
    const archivo = buscarArchivo(archivoId);
    if (!archivo) throw new Error('Ese archivo ya no está en la lista.');
    const ruta = await cache.obtener(archivo, descargar);
    if (/^image\//.test(archivo.tipo)) return { imagen: new Uint8Array(await fsp.readFile(ruta)), tipo: archivo.tipo };
    await abrirLocal(ruta, archivo.nombre);
    return { abierto: true };
  }));

  ipcMain.handle('docs-guardar', conError(async (_e, archivoId) => {
    const archivo = buscarArchivo(archivoId);
    if (!archivo) throw new Error('Ese archivo ya no está en la lista.');
    const ruta = await cache.obtener(archivo, descargar);
    const r = await dialog.showSaveDialog(ventana(), { title: 'Guardar una copia', defaultPath: archivo.nombre });
    if (r.canceled || !r.filePath) return { guardado: false };
    await fsp.copyFile(ruta, r.filePath);
    shell.showItemInFolder(r.filePath);
    return { guardado: true };
  }));

  // El documento de una cualificación: el privado se descarga con el token (la web
  // comprueba que le toca); un enlace externo (Drive...) se abre en el navegador.
  ipcMain.handle('docs-cualificacion', conError(async (_e, url) => {
    const doc = url && (ultima?.cualificaciones || []).flatMap((c) => c.programas.flatMap((p) => p.documentos)).find((d) => d.url === url);
    if (!doc || doc.bloqueado) throw new Error('Ese documento está bloqueado o ya no está en la lista.');
    if (!doc.privado) return shell.openExternal(doc.url).then(() => ({ abierto: true }));
    const datos = await descargar(doc.url);
    const pdf = datos.subarray(0, 4).toString() === '%PDF';
    const nombre = `${doc.titulo.replace(/[^\w .()-]+/g, '_').slice(0, 80)}${pdf ? '.pdf' : ''}`;
    const dir = path.join(dirDatos, 'documentos', 'cualificaciones');
    await fsp.mkdir(dir, { recursive: true });
    const ruta = path.join(dir, nombre);
    await fsp.writeFile(ruta, datos);
    await abrirLocal(ruta, doc.titulo);
    return { abierto: true };
  }));

  // Enlaces de la lista (guías de la web, documentos y página de una operación).
  ipcMain.handle('docs-enlace', (_e, url) => {
    const permitidos = new Set([
      ...documentos().map((d) => d.enlace),
      ...(ultima?.briefings || []).flatMap((b) => [b.url, ...b.documentos.map((d) => d.url)]),
    ].filter(Boolean));
    if (permitidos.has(url)) return shell.openExternal(url);
    return null;
  });

  // ── Piernógrafo ──
  ipcMain.handle('kb-añadir-escuadron', conError(async (_e, docId) => {
    const doc = (ultima?.piernografos || []).find((d) => d.id === docId);
    if (!doc) throw new Error('Ese piernógrafo ya no está publicado.');
    if (doc.bloqueado) throw new Error('Ese piernógrafo está bloqueado por el mando.');
    await instalar(doc);
    await dejarTitulos();
    return { añadidos: Object.keys(añadidos()).map(Number) };
  }));

  ipcMain.handle('kb-quitar-escuadron', conError(async (_e, docId) => {
    await piernografo().quitarEscuadron(docId);
    delete añadidos()[docId];
    await guardar();
    await dejarTitulos();
    return { añadidos: Object.keys(añadidos()).map(Number) };
  }));

  ipcMain.handle('kb-propias', conError(async (_e, carpeta) => ({ hojas: await conImagenes(await piernografo().listarPropias(carpeta || null)) })));

  // Sin rutas: abre el diálogo para elegirlas. Con rutas: las que el piloto soltó en la vista.
  ipcMain.handle('kb-añadir-propias', conError(async (_e, carpeta, rutas) => {
    let elegidas = Array.isArray(rutas) ? rutas.filter((r) => typeof r === 'string') : null;
    if (!elegidas) {
      const r = await dialog.showOpenDialog(ventana(), {
        title: 'Elige las imágenes para tu piernógrafo',
        filters: [{ name: 'Imágenes (PNG o JPG)', extensions: ['png', 'jpg', 'jpeg'] }],
        properties: ['openFile', 'multiSelections'],
      });
      if (r.canceled) return { hojas: await conImagenes(await piernografo().listarPropias(carpeta || null)) };
      elegidas = r.filePaths;
    }
    return { hojas: await conImagenes(await piernografo().añadirPropias(carpeta || null, elegidas)) };
  }));

  ipcMain.handle('kb-ordenar', conError(async (_e, carpeta, archivos) => ({ hojas: await conImagenes(await piernografo().ordenarPropias(carpeta || null, [].concat(archivos))) })));
  ipcMain.handle('kb-quitar-propia', conError(async (_e, carpeta, archivo) => ({ hojas: await conImagenes(await piernografo().quitarPropia(carpeta || null, archivo)) })));
  ipcMain.handle('kb-abrir-carpeta', async (_e, carpeta) => {
    const dir = piernografo().carpeta(carpeta || null);
    await fsp.mkdir(dir, { recursive: true });
    return shell.openPath(dir);
  });

  async function conImagenes(hojas) {
    return Promise.all(hojas.map(async (h) => ({ archivo: h.archivo, datos: new Uint8Array(await fsp.readFile(h.ruta)) })));
  }

  async function instalar(doc) {
    const rutas = [];
    for (const archivo of doc.archivos) rutas.push(await cache.obtener(archivo, descargar));
    await piernografo().instalarEscuadron(doc, rutas);
    añadidos()[doc.id] = doc.actualizado || '';
    await guardar();
  }

  // Si no se puede, el mod les pone «Escuadrón» y el número: no es motivo para fallar.
  async function dejarTitulos() {
    const puestos = (ultima?.piernografos || []).filter((d) => d.id in añadidos());
    await piernografo().guardarTitulos(puestos).catch((err) => console.warn('[piernografo]', err.message));
  }

  /**
   * Al refrescar (al abrir el launcher y con «Actualizar»): pone al día los
   * piernógrafos del escuadrón que el piloto tiene añadidos y quita los que el
   * mando ya no publica o ha bloqueado. Sin sesión o sin conexión no toca nada.
   */
  async function sincronizarPiernografo() {
    if (!cuenta.token || !ajustes().savedGames) return;
    let datos;
    try { datos = await leerLista(); } catch { return; }
    if (datos.sinConexion) return;
    const abiertos = datos.piernografos.filter((d) => !d.bloqueado);
    const publicados = new Set(abiertos.map((d) => d.id));
    const p = piernografo();
    await p.sincronizar(publicados).catch(() => []);
    const lista = añadidos();
    for (const id of Object.keys(lista).map(Number)) {
      const doc = abiertos.find((d) => d.id === id);
      if (!doc) delete lista[id];
      else if (lista[id] !== (doc.actualizado || '')) await instalar(doc).catch((err) => console.warn('[piernografo]', err.message));
    }
    await guardar();
    await dejarTitulos();
  }

  return { sincronizarPiernografo };
}

/** Un PDF en una ventana del launcher (el visor de Chromium); lo demás, con su programa. */
async function abrirLocal(ruta, titulo) {
  if (!/\.pdf$/i.test(ruta)) {
    const error = await shell.openPath(ruta);
    if (error) throw new Error(error);
    return;
  }
  const lector = new BrowserWindow({
    width: 1100,
    height: 860,
    title: titulo,
    autoHideMenuBar: true,
    backgroundColor: '#0b1220',
    webPreferences: { plugins: true, contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  // Los enlaces de dentro del PDF se abren en el navegador, nunca en esta ventana.
  lector.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  lector.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith('file:')) return;
    e.preventDefault();
    if (/^https:\/\//.test(url)) shell.openExternal(url);
  });
  lector.on('page-title-updated', (e) => e.preventDefault());
  await lector.loadFile(ruta);
}

module.exports = { registrarDocs };
