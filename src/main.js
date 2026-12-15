const { app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu } = require('electron');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { GestorMods } = require('./core/gestor-mods');
const { obtenerManifest, obtenerNoticias, obtenerMedia, obtenerLista } = require('./core/repositorio');
const { Recursos } = require('./core/recursos');
const opcionesDcs = require('./core/opciones-dcs');
const modulosDcs = require('./core/modulos-dcs');
const { PresenciaDiscord } = require('./core/discord');
const { detectarSavedGames, detectarDcsExe, carpetasLiveriesCoreMods } = require('./core/rutas');
const { lanzarDcs, dcsEnEjecucion, reparacionDcs, abrirReparacion, lanzarDesinstalacion } = require('./core/lanzador');

const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf8'));
if (!app.isPackaged && process.env.LAUNCHER_URL_BASE) config.urlBase = process.env.LAUNCHER_URL_BASE;
const dirDatos = app.getPath('userData');
const archivoAjustes = path.join(dirDatos, 'ajustes.json');
const archivoCacheManifest = path.join(dirDatos, 'manifest-cache.json');

let ventana;
let ajustes = {};
let manifest = { mods: [], errores: [] };
let noticias = { launcher: [], escuadron: [] };
let sinConexion = false;
let dcsAbierto = false;
const inicioLauncher = Date.now();
const discord = new PresenciaDiscord({ ...(config.discord || {}), log: (m) => console.log('[discord]', m) });
function presenciaHangar() {
  discord.poner({ detalles: 'En el hangar', estado: 'Preparando el vuelo', desde: inicioLauncher });
}
function presenciaVolando() {
  discord.poner({ detalles: 'Volando en DCS World', estado: `Con ${config.nombreEscuadron}`, desde: Date.now() });
}
let fondos = config.recursos?.fondos || [];
let enlaces = config.enlaces || [];
const hostWeb = new URL(config.web || 'https://banditsesp.com').hostname.replace(/^www\./, '');
const recursos = new Recursos({ dirDatos, hostsPermitidos: [hostWeb] });
if (!app.isPackaged && process.env.LAUNCHER_URL_BASE) recursos.permitido = () => true;
const gestor = new GestorMods({ dirDatos, log: (m) => console.log('[mods]', m) });

let cola = Promise.resolve();
const enCola = (fn) => (cola = cola.then(fn, fn));

const enviar = (canal, datos) => ventana?.webContents.send(canal, datos);

async function guardarAjustes() {
  await fsp.writeFile(archivoAjustes, JSON.stringify(ajustes, null, 2));
}

async function cargarAjustes() {
  try { ajustes = JSON.parse(await fsp.readFile(archivoAjustes, 'utf8')); } catch { ajustes = {}; }
  ajustes.savedGames ||= await detectarSavedGames();
  if (!ajustes.dcsExe || !fs.existsSync(ajustes.dcsExe)) ajustes.dcsExe = (await detectarDcsExe()) || ajustes.dcsExe || '';
  ajustes.argumentos ??= '';
  ajustes.modoSesion ??= true;
  ajustes.autoActualizar ??= true;
  ajustes.saltarLauncherDcs ??= true;
  ajustes.discord ??= true;
  await guardarAjustes();
}

async function refrescarRepositorio() {
  try {
    manifest = await obtenerManifest(config);
    await fsp.writeFile(archivoCacheManifest, JSON.stringify(manifest));
    sinConexion = false;
  } catch (err) {
    console.warn('Sin conexión con el repositorio:', err.message);
    sinConexion = true;
    try { manifest = JSON.parse(await fsp.readFile(archivoCacheManifest, 'utf8')); } catch { /* sin caché */ }
  }
  const nuevas = await obtenerNoticias(config);
  if (!nuevas.fallo || !(noticias.launcher.length || noticias.escuadron.length)) noticias = nuevas;
  const media = await obtenerMedia(config);
  if (media?.fondos.length) fondos = media.fondos.filter((f) => recursos.permitido(f.url));
  if (media?.enlaces.length) enlaces = media.enlaces;
}

function urlsDeRecursos() {
  const r = config.recursos || {};
  return new Set([...Object.values(r.fuentes || {}), ...fondos.map((f) => f.url)].filter(Boolean));
}

function estadoParaInterfaz(extra = {}) {
  if (detectados.length) {
    extra = { ...extra, detectados };
    detectados = [];
  }
  const mods = manifest.mods.map((m) => {
    const e = gestor.entrada(m.id) || {};
    const decidido = m.obligatorio || gestor.decidido(m.id);
    return {
      ...m,
      pendiente: !decidido,
      seleccionado: m.obligatorio || (decidido && e.seleccionado !== false),
      activo: Boolean(e.activo),
      externo: Boolean(e.externo),
      versionLocal: e.version || null,
      alDia: e.version === m.version,
    };
  });
  return {
    nombreEscuadron: config.nombreEscuadron,
    lema: config.lema || '',
    web: config.web,
    enlaces: enlaces.map((e) => ({ texto: e.texto, url: e.url })),
    recursos: { emblema: config.recursos?.emblema, fuentes: config.recursos?.fuentes || {}, fondos },
    version: app.getVersion(),
    actualizacion,
    ajustes,
    mods,
    noticias,
    avisosManifest: manifest.errores,
    sinConexion,
    dcsAbierto,
    ...extra,
  };
}

const listas = new Map();
function listaDe(mod) {
  const clave = `${mod.id}@${mod.version}`;
  if (!listas.has(clave)) listas.set(clave, obtenerLista(config, mod).catch(() => { listas.delete(clave); return null; }));
  return listas.get(clave);
}

let detectados = [];

async function sincronizar() {
  const r = await gestor.sincronizar(manifest.mods, {
    savedGames: ajustes.savedGames,
    raicesLiveries: carpetasLiveriesCoreMods(ajustes.dcsExe),
    obtenerLista: listaDe,
    onProgreso: (p) => enviar('progreso', p),
  });
  detectados.push(...r.detectados);
  if (!ajustes.modoSesion) await gestor.aplicarSeleccion(ajustes.savedGames);
  return { errores: r.errores, cancelado: r.cancelado };
}

// Skins y mods nuevos que el piloto ya tenía puestos a mano: se dan por instalados sin preguntar.
async function detectarEnPc() {
  if (dcsAbierto || !ajustes.savedGames) return;
  const encontrados = await gestor.detectar(manifest.mods, {
    savedGames: ajustes.savedGames,
    raicesLiveries: carpetasLiveriesCoreMods(ajustes.dcsExe),
    obtenerLista: listaDe,
    onProgreso: (p) => enviar('progreso', p),
    soloPendientes: true,
  });
  if (encontrados.length) {
    if (!ajustes.modoSesion) await gestor.aplicarSeleccion(ajustes.savedGames);
    detectados.push(...encontrados);
    enviar('estado', estadoParaInterfaz());
  }
}

async function alCerrarDcs() {
  await enCola(async () => {
    dcsAbierto = false;
    presenciaHangar();
    if (ajustes.modoSesion) {
      await gestor.desactivarTodos();
      gestor.estado.sesionActiva = false;
      await gestor.guardar();
    }
    enviar('estado', estadoParaInterfaz());
    salirDeBandeja();
  });
}

// Mientras DCS está en marcha el launcher se oculta en la bandeja del sistema.
let bandeja = null;
function aBandeja() {
  if (!ventana) return;
  ventana.hide();
  if (bandeja) return;
  bandeja = new Tray(path.join(__dirname, 'interfaz', 'emblema.png'));
  bandeja.setToolTip(`${app.getName()} · DCS en marcha`);
  bandeja.setContextMenu(Menu.buildFromTemplate([{ label: 'Mostrar launcher', click: mostrarVentana }]));
  bandeja.on('click', mostrarVentana);
}
function mostrarVentana() {
  if (ventana) { ventana.show(); ventana.restore(); ventana.focus(); }
}
function salirDeBandeja() {
  bandeja?.destroy();
  bandeja = null;
  mostrarVentana();
}

async function recuperarSesion() {
  if (!gestor.estado.sesionActiva) return;
  if (await dcsEnEjecucion()) {
    dcsAbierto = true;
    presenciaVolando();
    const t = setInterval(async () => {
      if (!(await dcsEnEjecucion())) { clearInterval(t); alCerrarDcs(); }
    }, 5000);
  } else {
    await gestor.desactivarTodos();
    gestor.estado.sesionActiva = false;
    await gestor.guardar();
  }
}

let actualizacion = { estado: 'nada' };
let actualizador = null;

function cambiarActualizacion(nuevo) {
  actualizacion = nuevo;
  enviar('actualizacion', actualizacion);
}

let ultimaComprobacion = 0;
function comprobarActualizacion(forzar = false) {
  if (!actualizador) return;
  if (!forzar && Date.now() - ultimaComprobacion < 2 * 60 * 1000) return;
  if (actualizacion.estado === 'descargando' || actualizacion.estado === 'lista') return;
  ultimaComprobacion = Date.now();
  actualizador.checkForUpdates().catch(() => {});
}

function configurarActualizador() {
  if (!app.isPackaged) return;
  try {
    const { autoUpdater } = require('electron-updater');
    actualizador = autoUpdater;
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on('update-available', (info) => {
      if (['nada', 'error', 'disponible'].includes(actualizacion.estado)) cambiarActualizacion({ estado: 'disponible', version: info.version });
    });
    autoUpdater.on('download-progress', (p) => cambiarActualizacion({ ...actualizacion, estado: 'descargando', porcentaje: Math.round(p.percent) }));
    autoUpdater.on('update-downloaded', () => {
      cambiarActualizacion({ ...actualizacion, estado: 'lista' });
      instalarActualizacion();
    });
    autoUpdater.on('error', (err) => {
      console.warn('Actualizador:', err?.message);
      if (actualizacion.estado === 'descargando') cambiarActualizacion({ ...actualizacion, estado: 'error' });
    });
    comprobarActualizacion(true);
    setInterval(() => comprobarActualizacion(true), 10 * 60 * 1000);
    ventana?.on('focus', () => comprobarActualizacion());
  } catch { /* sin actualizador */ }
}

function instalarActualizacion() {
  if (dcsAbierto) return;
  setTimeout(() => actualizador.quitAndInstall(true, true), 800);
}

function registrarIpc() {
  ipcMain.handle('actualizar', async () => {
    if (!actualizador) return actualizacion;
    if (dcsAbierto) throw new Error('Cierra DCS antes de actualizar el launcher.');
    if (actualizacion.estado === 'lista') instalarActualizacion();
    else if (actualizacion.estado === 'disponible' || actualizacion.estado === 'error') {
      cambiarActualizacion({ ...actualizacion, estado: 'descargando', porcentaje: 0 });
      actualizador.downloadUpdate().catch((err) => {
        console.warn('Descarga de actualización:', err?.message);
        cambiarActualizacion({ ...actualizacion, estado: 'error' });
      });
    }
    return actualizacion;
  });

  ipcMain.handle('estado', () => estadoParaInterfaz());

  ipcMain.handle('reiniciar', () => {
    app.relaunch();
    app.exit(0);
  });

  const dcsCerrado = async () => {
    if (dcsAbierto || (await dcsEnEjecucion())) throw new Error('Cierra DCS antes de cambiar los gráficos.');
  };
  ipcMain.handle('graficos-leer', async () => ({
    ...(await opcionesDcs.leer(ajustes.savedGames)),
    campos: opcionesDcs.CAMPOS,
    presets: opcionesDcs.PRESETS,
    perfiles: ajustes.perfilesGraficos || {},
    copias: (await opcionesDcs.copias(ajustes.savedGames)).length,
  }));
  ipcMain.handle('graficos-guardar', (_e, cambios) => enCola(async () => {
    await dcsCerrado();
    return opcionesDcs.escribir(ajustes.savedGames, cambios);
  }));
  ipcMain.handle('graficos-restaurar', () => enCola(async () => {
    await dcsCerrado();
    return opcionesDcs.restaurar(ajustes.savedGames);
  }));
  ipcMain.handle('graficos-perfil', async (_e, numero, valores) => {
    if (![1, 2, 3].includes(numero)) throw new Error('Perfil no válido');
    ajustes.perfilesGraficos = { ...(ajustes.perfilesGraficos || {}), [numero]: valores };
    await guardarAjustes();
    return ajustes.perfilesGraficos;
  });

  // Módulos de DCS. De la cuenta de ED solo se guarda el usuario y su lista de módulos.
  const leerModulos = async () => {
    const exe = ajustes.dcsExe;
    if (!exe || !fs.existsSync(exe)) return { soportado: false, motivo: 'Indica en Ajustes dónde está DCS.exe.' };
    if (modulosDcs.esSteam(exe)) return { soportado: false, motivo: 'Tienes DCS de Steam: ahí los módulos son DLC y se instalan y desinstalan desde Steam.' };
    try {
      return { soportado: true, instalados: await modulosDcs.instalados(exe), cuenta: ajustes.cuentaEd || null };
    } catch {
      return { soportado: false, motivo: 'No se puede leer autoupdate.cfg en la carpeta de DCS. Comprueba la ruta de DCS.exe en Ajustes.' };
    }
  };
  ipcMain.handle('modulos-leer', leerModulos);
  ipcMain.handle('modulos-entrar', async (_e, usuario, clave) => {
    if (typeof usuario !== 'string' || typeof clave !== 'string' || !usuario.trim() || !clave) throw new Error('Escribe tu usuario y contraseña de Eagle Dynamics.');
    const licencias = await modulosDcs.licencias(usuario.trim(), clave);
    ajustes.cuentaEd = { usuario: usuario.trim(), licencias, fecha: new Date().toISOString() };
    await guardarAjustes();
    return leerModulos();
  });
  ipcMain.handle('modulos-salir', async () => {
    delete ajustes.cuentaEd;
    await guardarAjustes();
    return leerModulos();
  });
  ipcMain.handle('modulos-cambiar', (_e, accion, id) => enCola(async () => {
    if (dcsAbierto || (await dcsEnEjecucion())) throw new Error('Cierra DCS antes de instalar o desinstalar módulos.');
    const actual = await leerModulos();
    if (!actual.soportado) throw new Error(actual.motivo);
    const valido = accion === 'uninstall' ? actual.instalados.includes(id) : (actual.cuenta?.licencias || []).includes(id);
    if (!valido) throw new Error('Ese módulo no está en tu lista.');
    await modulosDcs.ejecutarUpdater(ajustes.dcsExe, accion, id);
    return leerModulos();
  }));

  ipcMain.handle('refrescar', () => enCola(async () => {
    comprobarActualizacion(true);
    await refrescarRepositorio();
    await detectarEnPc();
    return estadoParaInterfaz();
  }));

  ipcMain.handle('sincronizar', () => enCola(async () => estadoParaInterfaz(await sincronizar())));

  // Fuera de la cola: tiene que poder cortar la descarga que la ocupa.
  ipcMain.handle('cancelar', () => gestor.cancelar());

  ipcMain.handle('seleccionar', (_e, id, valor) => enCola(async () => {
    const mod = manifest.mods.find((m) => m.id === id);
    if (!mod || (mod.obligatorio && !valor)) return estadoParaInterfaz();
    const antes = { ...(gestor.entrada(id) || {}) };
    await gestor.seleccionar(id, valor);
    const r = valor ? await sincronizar() : { errores: [] };
    if (r.cancelado && !gestor.entrada(id).version) {
      // Instalación cancelada: queda como estaba (si era nueva, vuelve a salir como nueva).
      Object.assign(gestor.entrada(id), { seleccionado: Boolean(antes.seleccionado), decidido: Boolean(antes.decidido) });
      await gestor.guardar();
    }
    if (!ajustes.modoSesion && !dcsAbierto) await gestor.aplicarSeleccion(ajustes.savedGames);
    return estadoParaInterfaz(r);
  }));

  ipcMain.handle('lanzar', () => enCola(async () => {
    if (dcsAbierto) return estadoParaInterfaz({ errores: ['DCS ya está abierto.'] });
    if (!ajustes.dcsExe || !fs.existsSync(ajustes.dcsExe)) {
      return estadoParaInterfaz({ errores: ['No encuentro DCS.exe. Elígelo en Ajustes.'], abrirAjustes: true });
    }
    const { errores, cancelado } = await sincronizar();
    if (cancelado) return estadoParaInterfaz({ errores, cancelado });
    await gestor.aplicarSeleccion(ajustes.savedGames);
    if (ajustes.modoSesion) {
      gestor.estado.sesionActiva = true;
      await gestor.guardar();
    }
    dcsAbierto = true;
    presenciaVolando();
    const argumentos = [ajustes.saltarLauncherDcs && !/--no-launcher/.test(ajustes.argumentos) ? '--no-launcher' : '', ajustes.argumentos].filter(Boolean).join(' ');
    lanzarDcs({ exe: ajustes.dcsExe, argumentos }, alCerrarDcs);
    aBandeja();
    return estadoParaInterfaz({ errores });
  }));

  ipcMain.handle('guardar-ajustes', (_e, nuevos) => enCola(async () => {
    if (dcsAbierto) return estadoParaInterfaz({ errores: ['Cierra DCS antes de cambiar los ajustes.'] });
    const antes = { ...ajustes };
    ajustes = {
      ...ajustes,
      savedGames: String(nuevos.savedGames || ajustes.savedGames),
      dcsExe: String(nuevos.dcsExe ?? ajustes.dcsExe),
      argumentos: String(nuevos.argumentos ?? ''),
      modoSesion: Boolean(nuevos.modoSesion),
      autoActualizar: Boolean(nuevos.autoActualizar),
      saltarLauncherDcs: Boolean(nuevos.saltarLauncherDcs),
      discord: Boolean(nuevos.discord),
    };
    await guardarAjustes();
    discord.activar(ajustes.discord);
    if (antes.savedGames !== ajustes.savedGames || ajustes.modoSesion) await gestor.desactivarTodos();
    if (!ajustes.modoSesion) await gestor.aplicarSeleccion(ajustes.savedGames);
    return estadoParaInterfaz();
  }));

  ipcMain.handle('borrar', (_e, ids) => enCola(async () => {
    if (dcsAbierto) return estadoParaInterfaz({ errores: ['Cierra DCS antes de borrar.'] });
    for (const id of [].concat(ids)) {
      const mod = manifest.mods.find((m) => m.id === id);
      if (mod?.obligatorio) continue;
      await gestor.borrarDescarga(id);
    }
    return estadoParaInterfaz();
  }));

  ipcMain.handle('desactivar-todo', () => enCola(async () => {
    if (!dcsAbierto) await gestor.desactivarTodos();
    return estadoParaInterfaz();
  }));

  ipcMain.handle('elegir-exe', async () => {
    const r = await dialog.showOpenDialog(ventana, {
      title: 'Elige DCS.exe (carpeta bin de DCS World)',
      filters: [{ name: 'DCS', extensions: ['exe'] }],
      properties: ['openFile'],
    });
    return r.canceled ? null : r.filePaths[0];
  });

  ipcMain.handle('elegir-carpeta', async () => {
    const r = await dialog.showOpenDialog(ventana, {
      title: 'Elige la carpeta Saved Games\\DCS',
      properties: ['openDirectory'],
    });
    return r.canceled ? null : r.filePaths[0];
  });

  ipcMain.handle('recurso', async (_e, url) => {
    if (!urlsDeRecursos().has(url)) throw new Error('Recurso no permitido');
    return new Uint8Array(await recursos.obtener(url));
  });

  ipcMain.handle('abrir-enlace', (_e, url) => {
    if (url === config.web || enlaces.some((e) => e.url === url)) return shell.openExternal(url);
  });

  ipcMain.handle('abrir-instalador', async (_e, id) => {
    if (dcsAbierto || (await dcsEnEjecucion())) throw new Error('Cierra DCS antes de abrir el instalador.');
    const mod = manifest.mods.find((m) => m.id === id && m.tipo === 'instalador');
    const e = gestor.entrada(id);
    if (!mod || !mod.ejecutable || !e?.version) throw new Error('Primero descárgalo.');
    const exe = path.join(gestor.carpetaAlmacen(id, e.version), ...mod.ejecutable.split('/'));
    if (!fs.existsSync(exe)) throw new Error('No se encuentra el instalador. Prueba a descargarlo de nuevo.');
    const error = await shell.openPath(exe);
    if (error) throw new Error(error);
  });

  ipcMain.on('ventana', (_e, accion) => {
    if (!ventana) return;
    if (accion === 'minimizar') ventana.minimize();
    else if (accion === 'maximizar') ventana.isMaximized() ? ventana.unmaximize() : ventana.maximize();
    else if (accion === 'cerrar') ventana.close();
  });

  ipcMain.handle('reparar-dcs', () => enCola(async () => {
    if (dcsAbierto || await dcsEnEjecucion()) throw new Error('Cierra DCS antes de repararlo.');
    if (!ajustes.dcsExe || !fs.existsSync(ajustes.dcsExe)) throw new Error('Indica en Ajustes dónde está DCS.exe.');
    const r = reparacionDcs(ajustes.dcsExe);
    if (r.tipo === 'steam') {
      await shell.openExternal(r.url);
      return 'steam';
    }
    if (!fs.existsSync(r.exe)) throw new Error(`No se encuentra DCS_updater.exe en ${path.join(r.raiz, 'bin')}.`);
    await abrirReparacion(r.exe);
    return 'updater';
  }));

  ipcMain.handle('desinstalar', () => enCola(async () => {
    if (!app.isPackaged) throw new Error('Desinstalar solo funciona en el launcher instalado.');
    if (dcsAbierto || (await dcsEnEjecucion())) throw new Error('Cierra DCS antes de desinstalar el launcher.');
    const desinstalador = path.join(path.dirname(process.execPath), `Uninstall ${app.getName()}.exe`);
    if (!fs.existsSync(desinstalador)) throw new Error('No se encuentra el desinstalador del launcher.');
    // Solo se borra la carpeta de datos del propio launcher, nunca otra.
    if (path.dirname(dirDatos) !== app.getPath('appData') || !/bandits/i.test(path.basename(dirDatos))) throw new Error('Carpeta de datos inesperada; no se borra nada.');
    await gestor.desactivarTodos();
    discord.activar(false);
    lanzarDesinstalacion({ pid: process.pid, datos: dirDatos, desinstalador });
    setTimeout(() => app.exit(0), 500);
  }));

  ipcMain.handle('abrir-carpeta', (_e, cual) => {
    const destino = cual === 'almacen' ? gestor.almacen : ajustes.savedGames;
    return shell.openPath(destino);
  });
}

function crearVentana() {
  ventana = new BrowserWindow({
    width: 1180,
    height: 740,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0f172e',
    frame: false,
    title: config.nombreEscuadron,
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'interfaz', 'emblema.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  ventana.loadFile(path.join(__dirname, 'interfaz', 'index.html'));
  ventana.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  ventana.webContents.on('will-navigate', (e) => e.preventDefault());

  const avisarMax = () => enviar('ventana-max', ventana.isMaximized());
  ventana.on('maximize', avisarMax);
  ventana.on('unmaximize', avisarMax);

  ventana.on('close', (e) => {
    // Con DCS abierto hay que quitar los mods al cerrarlo: el launcher espera en la bandeja.
    if (dcsAbierto && ajustes.modoSesion) {
      e.preventDefault();
      aBandeja();
    }
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (ventana) { ventana.show(); ventana.restore(); ventana.focus(); } });

  app.whenReady().then(async () => {
    await gestor.cargar();
    await cargarAjustes();
    presenciaHangar();
    discord.activar(ajustes.discord);
    await recuperarSesion();
    await refrescarRepositorio();
    registrarIpc();
    crearVentana();
    ventana.webContents.once('did-finish-load', () => setTimeout(() => enCola(detectarEnPc), 1500));
    setInterval(() => enCola(async () => {
      await refrescarRepositorio();
      await detectarEnPc();
      enviar('estado', estadoParaInterfaz());
    }), 15 * 60 * 1000);

    configurarActualizador();
  });

  app.on('window-all-closed', () => app.quit());
}
