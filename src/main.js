const { app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu, screen } = require('electron');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { GestorMods, seActualizaSolo, CARPETA_ANTERIORES } = require('./core/gestor-mods');
const { obtenerNoticias, obtenerMedia, obtenerLista, validarManifest } = require('./core/repositorio');
const { leerHangar, fotosGaleria, podarRecursos, versionesInstaladas } = require('./core/hangar');
const { Recursos } = require('./core/recursos');
const opcionesDcs = require('./core/opciones-dcs');
const { PresenciaDiscord } = require('./core/discord');
const { detectarSavedGames, detectarDcsExe, sitiosDcs } = require('./core/rutas');
const { borrarConPermisos } = require('./core/borrar-con-permisos');
const { abrirComoAdmin } = require('./core/abrir-como-admin');
const { avisosDeMods, marcarVistos } = require('./core/avisos-mods');
const { PerfilPanel } = require('./core/perfil-panel');
const { FotosPanel } = require('./core/fotos-panel');
const { buscarMetaLink } = require('./core/meta-link');
const { HojasTableta, REPO_TABLETA } = require('./core/hojas-tableta');
const { GANCHO } = require('./core/permiso-panel');
const {
  lanzarDcs, argumentosDcs, dcsEnEjecucion, abrirPrograma, reparacionDcs, abrirUpdater, lanzarDesinstalacion,
  compararVersiones, versionDcsLocal, ultimaVersionDcs, CHANGELOG_DCS,
} = require('./core/lanzador');
const { registrarCuenta } = require('./cuenta-ipc');
const { registrarHangar } = require('./hangar-ipc');
const { registrarDocs } = require('./docs-ipc');
const { registrarMisMods } = require('./mis-mods-ipc');

const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf8'));
if (!app.isPackaged && process.env.LAUNCHER_URL_BASE) config.urlBase = process.env.LAUNCHER_URL_BASE;
const dirDatos = app.getPath('userData');
const archivoAjustes = path.join(dirDatos, 'ajustes.json');
const archivoCacheNoticias = path.join(dirDatos, 'noticias-cache.json');

let ventana;
let ajustes = {};
const MODOS_VR = ['vr', 'monitor'];
let manifest = { mods: [], errores: [], bloqueado: true, listo: false };
let cuenta = null; // sesión con la cuenta del escuadrón (cuenta-ipc.js)
let docs = null; // la vista «Docs» y el piernógrafo (docs-ipc.js)
let versionesPc = {}; // dependencias instaladas en Windows (SRS, Tacview…)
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
// Las fotos del carrusel y sus autores: la web, su almacenamiento y los avatares de Discord.
const recursos = new Recursos({ dirDatos, hostsPermitidos: [hostWeb, 'discordapp.com'] });
if (!app.isPackaged && process.env.LAUNCHER_URL_BASE) recursos.permitido = () => true;
// Los datos del piloto para el Panel BANDITS de DCS. Las imágenes las convierte la interfaz (perfil.js):
// los avatares vienen en WebP y Electron solo los sabe leer en una página.
const paraElPanel = {
  conectado: () => Boolean(cuenta?.estado().conectado),
  leerImagen: (url) => recursos.obtener(url),
  aPng: async (datos, modo, lado = 256) => Buffer.from(await ventana.webContents.executeJavaScript(
    `aPngCuadrado(${JSON.stringify(datos.toString('base64'))}, ${JSON.stringify(modo)}, ${Number(lado)})`), 'base64'),
  log: (m) => console.log('[panel]', m),
};
const perfilPanel = new PerfilPanel(paraElPanel);
// Y las fotos de los que vuelan con él, mientras DCS está abierto.
const fotosPanel = new FotosPanel({ ...paraElPanel, leerServidor: () => cuenta.servidor() });
const CADA_FOTOS = 45 * 1000;
let relojFotos = null;
function vigilarFotos(si) {
  clearInterval(relojFotos);
  relojFotos = null;
  if (!si) return fotosPanel.quitar(ajustes.savedGames);
  relojFotos = setInterval(() => fotosPanel.actualizar(ajustes.savedGames), CADA_FOTOS);
  return fotosPanel.actualizar(ajustes.savedGames);
}
const gestor = new GestorMods({
  dirDatos,
  log: (m) => console.log('[mods]', m),
  borrarConPermisos,
  alCambiarPanel: (savedGames) => { if (cuenta) perfilPanel.sincronizar(savedGames); },
  dejarSitio: async (rutas) => { apartadosMios.push(...await misMods.cederSitio(rutas)); },
  esDeMisMods: (ruta) => misMods.esMio(ruta),
});

// Los piernógrafos de la Multimission en la tableta del F-16, si la tiene y los quiere.
const hojasTableta = new HojasTableta({
  savedGames: () => ajustes.savedGames,
  origenes: () => [ajustes.savedGames, ...Object.entries(gestor.estado.mods)
    .filter(([, e]) => e.tipo === 'mod' && e.version).map(([id, e]) => gestor.carpetaAlmacen(id, e.version))],
  log: (m) => console.log('[tableta]', m),
});
const esTableta = (mod) => mod?.origen?.repo?.toLowerCase() === REPO_TABLETA.toLowerCase();
let tableta = { puestas: false, sePuede: false };
const mirarTableta = async () => { tableta = await hojasTableta.estado(); };

let cola = Promise.resolve();
const enCola = (fn) => (cola = cola.then(fn, fn));

// Los mods que se baja el piloto por su cuenta (Mods › Mis mods). Donde va uno del escuadrón, se quita
// antes el suyo, y se le cuenta.
let apartadosMios = [];
const misMods = registrarMisMods({
  dirDatos,
  ajustes: () => ajustes,
  delEscuadron: () => gestor.puestosEnDcs(manifest.mods, ajustes.savedGames),
  ventana: () => ventana,
  enCola,
  dcsAbierto: async () => dcsAbierto || dcsEnEjecucion(),
});

const enviar = (canal, datos) => ventana?.webContents.send(canal, datos);

async function guardarAjustes() {
  await fsp.writeFile(archivoAjustes, JSON.stringify(ajustes, null, 2));
}

async function cargarAjustes() {
  try { ajustes = JSON.parse(await fsp.readFile(archivoAjustes, 'utf8')); } catch { ajustes = {}; }
  ajustes.savedGames ||= await detectarSavedGames();
  if (!ajustes.dcsExe || !fs.existsSync(ajustes.dcsExe)) ajustes.dcsExe = (await detectarDcsExe()) || ajustes.dcsExe || '';
  ajustes.argumentos ??= '';
  // Desde la 1.9.1 las skins y los mods se quedan instalados en las carpetas de DCS, para
  // volar aunque se abra DCS sin el launcher. Antes venía activado «solo al jugar desde el
  // launcher» (se quitaban al cerrar DCS): se apaga una vez para todos; quien lo quiera,
  // lo vuelve a activar en Ajustes.
  if (!ajustes.instalacionFija) {
    ajustes.modoSesion = false;
    ajustes.instalacionFija = true;
  }
  ajustes.modoSesion ??= false;
  ajustes.autoActualizar ??= true;
  ajustes.saltarLauncherDcs ??= true;
  // Sin elegir aún Monitor o VR al lanzar: lo que tenga DCS en sus opciones (no se guarda hasta lanzar).
  if (!MODOS_VR.includes(ajustes.modoVr)) {
    const { valores } = await opcionesDcs.leer(ajustes.savedGames).catch(() => ({ valores: {} }));
    ajustes.modoVr = valores.vrEnable ? 'vr' : 'monitor';
  }
  ajustes.discord ??= true;
  ajustes.guardarCopias ??= true; // al cambiar la versión del piloto por la del escuadrón, guardar la suya
  ajustes.headTracking ??= false; // abrir AITrack, OpenTrack y TrackIR al lanzar DCS
  ajustes.aitrackExe ??= '';
  ajustes.opentrackExe ??= '';
  ajustes.trackirExe ??= '';
  ajustes.metaLink ??= false; // abrir el programa de las Meta Quest al lanzar DCS en VR
  ajustes.metaLinkExe ||= buscarMetaLink();
  // id de la dependencia -> su .exe, cuando el launcher no la encuentra sola (SRS, Tacview…).
  if (!ajustes.rutasDependencias || typeof ajustes.rutasDependencias !== 'object') ajustes.rutasDependencias = {};
  await guardarAjustes();
}

// SRS, Tacview… instalados en Windows y la versión de DCS. Se vuelve a mirar al volver a la
// ventana, para que se note lo que acaba de hacer su instalador o el de DCS.
let versionDcs = { local: null, ultima: null };
async function comprobarProgramas() {
  versionesPc = await versionesInstaladas(manifest.mods, ajustes.rutasDependencias);
  versionDcs.local = versionDcsLocal(ajustes.dcsExe);
  // Ya instalado y al día: su instalador descargado sobra (el de Tacview pesa más de 1 GB).
  for (const m of manifest.mods) {
    const pc = versionesPc[m.id];
    if (m.categoria === 'dependencia' && gestor.entrada(m.id)?.version && pc?.version && [0, 1].includes(compararVersiones(pc.version, m.version))) {
      await gestor.borrarDescarga(m.id);
    }
  }
}

async function refrescarRepositorio() {
  // Skins, mods y dependencias: de la web y solo con sesión (core/hangar.js).
  ({ manifest, sinConexion } = await leerHangar(cuenta, validarManifest));
  await comprobarProgramas();
  await mirarTableta();
  // La última versión de DCS, sin esperar: la web de ED puede tardar.
  ultimaVersionDcs().then((v) => {
    if (v && v !== versionDcs.ultima) { versionDcs.ultima = v; enviar('estado', estadoParaInterfaz()); }
  });
  // Si GitHub no responde (sin conexión o límite de peticiones), se quedan las últimas noticias que se vieron.
  const nuevas = await obtenerNoticias(config);
  if (!nuevas.fallo) {
    noticias = nuevas;
    await fsp.writeFile(archivoCacheNoticias, JSON.stringify(nuevas)).catch(() => {});
  } else if (!(noticias.launcher.length || noticias.escuadron.length)) {
    try { noticias = JSON.parse(await fsp.readFile(archivoCacheNoticias, 'utf8')); } catch { noticias = nuevas; }
  }
  const media = await obtenerMedia(config);
  if (media?.fondos.length) fondos = media.fondos.filter((f) => recursos.permitido(f.url)).slice(0, 20);
  if (media?.enlaces.length) enlaces = media.enlaces;
  // El carrusel: las últimas fotos de la galería de la web (si no responde, las de media.json).
  const galeria = cuenta ? await fotosGaleria(cuenta, (u) => recursos.permitido(u)) : [];
  if (galeria.length) fondos = galeria;
  podarRecursos(recursos.dir, urlsDeRecursos()).catch(() => {});
  // Los piernógrafos del escuadrón que tiene añadidos el piloto, al día (sin esperar: descarga).
  docs?.sincronizarPiernografo().catch((e) => console.warn('[piernografo]', e.message));
}

function urlsDeRecursos() {
  const r = config.recursos || {};
  return new Set([...Object.values(r.fuentes || {}), ...fondos.flatMap((f) => [f.url, f.avatar])].filter(Boolean));
}

function estadoParaInterfaz(extra = {}) {
  if (detectados.length) {
    extra = { ...extra, detectados };
    detectados = [];
  }
  if (apartadosMios.length) {
    extra = { ...extra, apartadosMios: [...new Set(apartadosMios)] };
    apartadosMios = [];
  }
  const mods = manifest.mods.map((m) => {
    const e = gestor.entrada(m.id) || {};
    const decidido = gestor.decidido(m.id);
    return {
      ...m,
      pendiente: !decidido,
      seleccionado: decidido && e.seleccionado !== false,
      activo: Boolean(e.activo),
      // En la carpeta de DCS: igual que las propias, comparada con la del escuadrón.
      externo: Array.isArray(e.externo) ? { igual: Boolean(e.externoInfo?.igual), nuestra: Boolean(e.externoInfo?.nuestra) } : null,
      // «Igual»: era la del escuadrón cuando se comparó. Si después se publica otra, alDia lo dice.
      propio: e.propio ? { igual: Boolean(e.propio.igual), nuestra: Boolean(e.propio.nuestra) } : null,
      versionLocal: e.version || null,
      alDia: gestor.alDia(m.id, m),
      novedad: gestor.novedad(m.id, m), // de un mod que se actualiza desde su propio instalador
      versionPc: versionesPc[m.id] || null,
      tableta: esTableta(m) ? tableta : null,
    };
  });
  return {
    nombreEscuadron: config.nombreEscuadron,
    lema: config.lema || '',
    web: config.web,
    enlaces: enlaces.map((e) => ({ texto: e.texto, url: e.url })),
    redes: config.redes || [],
    recursos: { emblema: config.recursos?.emblema, fuentes: config.recursos?.fuentes || {}, fondos },
    version: app.getVersion(),
    actualizacion,
    ajustes,
    mods,
    noticias,
    avisosManifest: manifest.errores,
    sinConexion,
    dcsAbierto,
    dcsLocal: versionDcs.local,
    dcsNueva: versionDcs.local && versionDcs.ultima && compararVersiones(versionDcs.ultima, versionDcs.local) === 1 ? versionDcs.ultima : null,
    sesion: cuenta ? cuenta.estado() : { conectado: false },
    hangarBloqueado: Boolean(manifest.bloqueado),
    hangarListo: Boolean(manifest.listo),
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
  // Sin catálogo de verdad (sin sesión o sin conexión) no se toca nada: con una lista
  // vacía el gestor retiraría del PC todo lo instalado. Lo descargado se pone igual al lanzar.
  if (!manifest.listo) {
    if (!ajustes.modoSesion) await gestor.aplicarSeleccion(ajustes.savedGames);
    return { errores: [], cancelado: false };
  }
  const r = await gestor.sincronizar(manifest.mods, {
    savedGames: ajustes.savedGames,
    sitiosDcs: sitiosDcs(ajustes.dcsExe),
    obtenerLista: listaDe,
    guardarCopias: ajustes.guardarCopias !== false, // al cambiar una versión suya por la nuestra
    // Un archivo que ya no es el del catálogo: se vuelve a pedir a la web, por si ya tiene el nuevo.
    releer: async (id) => {
      const r = await leerHangar(cuenta, validarManifest);
      if (r.manifest.listo && !r.sinConexion) manifest = r.manifest;
      return manifest.mods.find((m) => m.id === id);
    },
    onProgreso: (p) => enviar('progreso', p),
  });
  detectados.push(...r.detectados);
  if (!ajustes.modoSesion) await gestor.aplicarSeleccion(ajustes.savedGames);
  await hojasTableta.alDia().catch((e) => console.warn('[tableta]', e.message));
  await mirarTableta();
  return { errores: r.errores, cancelado: r.cancelado, apartados: r.apartados };
}

// Lo que actualiza el propio piloto con un botón ya lo sabe: no se le vuelve a contar al abrir el launcher.
async function darPorSabidas(ids = null) {
  const hechas = avisosDeMods(manifest.mods, gestor).filter((a) => a.estado === 'hecha' && (!ids || ids.includes(a.id)));
  await marcarVistos(gestor, hechas);
}

// El perfil que enseña el Panel BANDITS, al día mientras el launcher está abierto.
async function refrescarPerfilPanel() {
  if (!cuenta?.estado().conectado || !fs.existsSync(path.join(ajustes.savedGames || '', GANCHO))) return;
  await perfilPanel.poner(ajustes.savedGames, await cuenta.perfil());
}

// Skins y mods que el piloto ya tiene puestos por su cuenta: se dan por instalados y no se descargan.
async function detectarEnPc() {
  if (dcsAbierto || !ajustes.savedGames || !manifest.listo) return;
  const encontrados = await gestor.detectar(manifest.mods, {
    savedGames: ajustes.savedGames,
    sitiosDcs: sitiosDcs(ajustes.dcsExe),
    obtenerLista: listaDe,
    onProgreso: (p) => enviar('progreso', p),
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
    vigilarFotos(false);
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
    vigilarFotos(true);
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
    // La descarga diferencial (solo los trozos que cambian) se quedaba colgada con GitHub: siempre completa.
    autoUpdater.disableDifferentialDownload = true;
    autoUpdater.on('update-available', (info) => {
      if (['nada', 'error', 'disponible'].includes(actualizacion.estado)) cambiarActualizacion({ estado: 'disponible', version: info.version });
    });
    autoUpdater.on('download-progress', (p) => {
      ultimoProgreso = Date.now();
      cambiarActualizacion({ ...actualizacion, estado: 'descargando', porcentaje: Math.round(p.percent) });
    });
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

// Si la descarga se queda parada más de un minuto se corta, y el botón pasa a «Falló la actualización ·
// reintentar» en vez de quedarse colgado para siempre.
const PARADA_MAXIMA_MS = 60 * 1000;
let ultimoProgreso = 0;
// Si se ha parado, se reintenta sola hasta 3 veces (las descargas de GitHub a veces se quedan colgadas).
function descargarActualizacion(intento = 1) {
  const { CancellationToken } = require('builder-util-runtime');
  const token = new CancellationToken();
  let parada = false;
  ultimoProgreso = Date.now();
  cambiarActualizacion({ ...actualizacion, estado: 'descargando', porcentaje: 0 });
  const vigilante = setInterval(() => {
    if (Date.now() - ultimoProgreso > PARADA_MAXIMA_MS) { parada = true; token.cancel(); }
  }, 5000);
  actualizador.downloadUpdate(token)
    .catch((err) => {
      console.warn(`Descarga de actualización (intento ${intento}):`, err?.message);
      if (parada && intento < 3) descargarActualizacion(intento + 1);
      else cambiarActualizacion({ ...actualizacion, estado: 'error' });
    })
    .finally(() => clearInterval(vigilante));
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
      descargarActualizacion();
    }
    return actualizacion;
  });

  ipcMain.handle('estado', () => estadoParaInterfaz());

  // Botón «Actualizar»: busca versión nueva del launcher (sin reiniciar) y refresca skins, mods y noticias.
  ipcMain.handle('buscar-actualizacion', () => enCola(async () => {
    await refrescarRepositorio();
    await detectarEnPc();
    let comprobacion = 'sin-actualizador'; // en desarrollo no hay actualizador
    if (actualizador && ['descargando', 'lista'].includes(actualizacion.estado)) comprobacion = 'en-curso';
    else if (actualizador) {
      ultimaComprobacion = Date.now();
      comprobacion = (await actualizador.checkForUpdates().then(() => 'ok', () => 'error'));
    }
    return estadoParaInterfaz({ comprobacion });
  }));

  const dcsCerrado = async () => {
    if (dcsAbierto || (await dcsEnEjecucion())) throw new Error('Cierra DCS antes de cambiar los gráficos.');
  };
  ipcMain.handle('graficos-leer', async () => {
    const { monitores, ...leido } = await opcionesDcs.leer(ajustes.savedGames, ajustes.dcsExe);
    const campos = { ...opcionesDcs.CAMPOS };
    if (monitores.length) campos.multiMonitorSetup = { ...campos.multiMonitorSetup, opciones: monitores };
    return {
      ...leido,
      campos,
      presets: opcionesDcs.PRESETS,
      perfiles: ajustes.perfilesGraficos || {},
      copias: (await opcionesDcs.copias(ajustes.savedGames)).length,
    };
  });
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

  ipcMain.handle('refrescar', () => enCola(async () => {
    comprobarActualizacion(true);
    await refrescarRepositorio();
    await detectarEnPc();
    return estadoParaInterfaz();
  }));

  ipcMain.handle('sincronizar', (_e, alAbrir = false) => enCola(async () => {
    if (dcsAbierto || (await dcsEnEjecucion())) return estadoParaInterfaz({ errores: ['Cierra DCS antes de actualizar las skins y los mods.'] });
    const r = await sincronizar();
    if (alAbrir !== true) await darPorSabidas();
    return estadoParaInterfaz(r);
  }));

  // El cuadro de skins y mods actualizados (interfaz/avisos-mods.js).
  ipcMain.handle('avisos-mods', () => enCola(async () => ({
    avisos: avisosDeMods(manifest.mods, gestor),
    dcsAbierto: dcsAbierto || (await dcsEnEjecucion()),
  })));
  ipcMain.handle('avisos-mods-vistos', (_e, ids) => enCola(async () => {
    const vistos = avisosDeMods(manifest.mods, gestor).filter((a) => [].concat(ids).includes(a.id));
    await marcarVistos(gestor, vistos, { dcsAbierto: dcsAbierto || (await dcsEnEjecucion()) });
  }));

  // Fuera de la cola: tiene que poder cortar la descarga que la ocupa.
  ipcMain.handle('cancelar', () => gestor.cancelar());

  ipcMain.handle('seleccionar', (_e, id, valor) => enCola(async () => {
    const mod = manifest.mods.find((m) => m.id === id);
    if (!mod) return estadoParaInterfaz();
    const antes = { ...(gestor.entrada(id) || {}) };
    await gestor.seleccionar(id, valor);
    const r = valor ? await sincronizar() : { errores: [] };
    await darPorSabidas([id]);
    if (r.cancelado && !gestor.entrada(id).version) {
      // Instalación cancelada: queda como estaba (si era nueva, vuelve a salir como nueva).
      Object.assign(gestor.entrada(id), { seleccionado: Boolean(antes.seleccionado), decidido: Boolean(antes.decidido) });
      await gestor.guardar();
    }
    const e = gestor.entrada(id);
    // Las propias del piloto se activan o desactivan al momento, en cualquier modo.
    if (e?.propio && !dcsAbierto) await gestor.moverPropio(id, ajustes.savedGames);
    if (!ajustes.modoSesion && !dcsAbierto) await gestor.aplicarSeleccion(ajustes.savedGames);
    // Recién descargado: dónde va (la carpeta de Saved Games\DCS que verá DCS; los instaladores, el almacén).
    const instalados = [];
    if (valor && !r.cancelado && !antes.version && e?.version === mod.version && mod.categoria !== 'dependencia') {
      const pieza = mod.tipo === 'instalador' ? null : (await gestor.piezas(mod))[0];
      const donde = pieza ? path.join(ajustes.savedGames, pieza) : await gestor.ubicacion(mod, ajustes.savedGames);
      if (donde) instalados.push({ nombre: mod.nombre, donde, alLanzar: Boolean(pieza && ajustes.modoSesion), tableta: esTableta(mod) });
    }
    return estadoParaInterfaz({ ...r, instalados });
  }));

  // Los piernógrafos de la Multimission, en la tableta del F-16: ponerlos o quitarlos.
  ipcMain.handle('tableta-hojas', (_e, poner) => enCola(async () => {
    if (dcsAbierto || (await dcsEnEjecucion())) throw new Error('Cierra DCS antes de cambiar las hojas de la tableta.');
    const hojasPuestas = poner === true ? await hojasTableta.poner() : await hojasTableta.quitar();
    await mirarTableta();
    return estadoParaInterfaz({ hojasPuestas });
  }));

  // El paquete entero de un mod con su propio instalador, aunque ya tenga uno (gestor.pedirEntero).
  ipcMain.handle('descargar-entero', (_e, id) => enCola(async () => {
    if (!gestor.entrada(id)?.version) return estadoParaInterfaz();
    await gestor.pedirEntero(id);
    const r = await sincronizar();
    await darPorSabidas([id]);
    return estadoParaInterfaz(r);
  }));

  ipcMain.handle('abrir-ubicacion', async (_e, id) => {
    const mod = manifest.mods.find((m) => m.id === id);
    const donde = mod && (await gestor.ubicacion(mod, ajustes.savedGames));
    if (!donde) throw new Error('No está en el PC.');
    if (fs.existsSync(donde) && fs.statSync(donde).isFile()) return shell.showItemInFolder(donde);
    const error = await shell.openPath(donde);
    if (error) throw new Error(error);
  });

  // conLauncherDcs: abre la pantalla de inicio de DCS (con su gestor de módulos) aunque el piloto
  // tenga «Entrar directo al juego». Los mods se aplican igual por si luego entra a volar desde ahí.
  // modoVr ('vr' | 'monitor'): se entra así forzándolo con los argumentos de DCS, sin tocar
  // options.lua, y se recuerda para la próxima vez.
  ipcMain.handle('lanzar', (_e, conLauncherDcs = false, modoVr = null) => enCola(async () => {
    if (dcsAbierto) return estadoParaInterfaz({ errores: ['DCS ya está abierto.'] });
    if (!ajustes.dcsExe || !fs.existsSync(ajustes.dcsExe)) {
      return estadoParaInterfaz({ errores: ['No encuentro DCS.exe. Elígelo en Ajustes.'], abrirAjustes: true });
    }
    const { errores, cancelado } = await sincronizar();
    if (cancelado) return estadoParaInterfaz({ errores, cancelado });
    await gestor.aplicarSeleccion(ajustes.savedGames);
    await perfilPanel.listo();
    if (ajustes.modoSesion) {
      gestor.estado.sesionActiva = true;
      await gestor.guardar();
    }
    dcsAbierto = true;
    presenciaVolando();
    if (MODOS_VR.includes(modoVr) && modoVr !== ajustes.modoVr) {
      ajustes.modoVr = modoVr;
      await guardarAjustes();
    }
    const argumentos = argumentosDcs({
      propios: ajustes.argumentos,
      conLauncherDcs: conLauncherDcs === true,
      saltarLauncherDcs: ajustes.saltarLauncherDcs,
      modoVr: ajustes.modoVr,
    });
    if (ajustes.headTracking) {
      // Solo los elegidos en Ajustes: quien tiene TrackIR no usa AITrack ni OpenTrack.
      const programas = [[ajustes.aitrackExe, 'AITrack'], [ajustes.opentrackExe, 'OpenTrack'], [ajustes.trackirExe, 'TrackIR']].filter(([exe]) => exe);
      if (!programas.length) errores.push('Elige en Ajustes AITrack, OpenTrack o TrackIR.');
      for (const [exe, nombre] of programas) {
        if (fs.existsSync(exe)) await abrirPrograma(exe);
        else errores.push(`No encuentro ${nombre}. Elígelo en Ajustes.`);
      }
    }
    if (ajustes.metaLink && ajustes.modoVr === 'vr') {
      if (ajustes.metaLinkExe && fs.existsSync(ajustes.metaLinkExe)) await abrirPrograma(ajustes.metaLinkExe);
      else errores.push('No encuentro el programa de las Meta Quest. Elígelo en Ajustes.');
    }
    lanzarDcs({ exe: ajustes.dcsExe, argumentos }, alCerrarDcs);
    vigilarFotos(true);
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
      guardarCopias: Boolean(nuevos.guardarCopias),
      headTracking: Boolean(nuevos.headTracking),
      aitrackExe: String(nuevos.aitrackExe ?? ajustes.aitrackExe),
      opentrackExe: String(nuevos.opentrackExe ?? ajustes.opentrackExe),
      trackirExe: String(nuevos.trackirExe ?? ajustes.trackirExe),
      metaLink: Boolean(nuevos.metaLink),
      metaLinkExe: String(nuevos.metaLinkExe ?? ajustes.metaLinkExe),
    };
    await guardarAjustes();
    // Los mods del piloto, de las carpetas de antes a las de ahora.
    const errores = await misMods.mudar(antes.savedGames).then((m) => m.saltados, (err) => [err.message]);
    discord.activar(ajustes.discord);
    if (antes.savedGames !== ajustes.savedGames || ajustes.modoSesion) await gestor.desactivarTodos();
    if (antes.savedGames !== ajustes.savedGames) await perfilPanel.quitar(antes.savedGames);
    if (!ajustes.modoSesion) await gestor.aplicarSeleccion(ajustes.savedGames);
    return estadoParaInterfaz({ errores });
  }));

  ipcMain.handle('borrar', (_e, ids) => enCola(async () => {
    if (dcsAbierto) return estadoParaInterfaz({ errores: ['Cierra DCS antes de borrar.'] });
    for (const id of [].concat(ids)) {
      await gestor.borrarDescarga(id);
    }
    return estadoParaInterfaz();
  }));

  // El icono de borrar de una ficha: también lo que el piloto puso a mano o está en la carpeta de DCS.
  ipcMain.handle('borrar-del-pc', (_e, id) => enCola(async () => {
    if (dcsAbierto) return estadoParaInterfaz({ errores: ['Cierra DCS antes de borrar.'] });
    try {
      await gestor.borrarDelPc(id, ajustes.savedGames);
      if (esTableta(manifest.mods.find((m) => m.id === id))) { await hojasTableta.quitar(); await mirarTableta(); }
    } catch (err) {
      return estadoParaInterfaz({ errores: [err.message] });
    }
    return estadoParaInterfaz();
  }));

  // Ajustes › «Borrar mis skins puestas a mano»: qué skins tiene el piloto puestas por su cuenta
  // (Saved Games o carpeta de DCS) y dónde. Las rutas las vuelve a calcular el proceso principal al
  // borrar y al abrir: la interfaz solo elige.
  const copiasDeSkins = () => gestor.copiasDelPiloto(manifest.mods.filter((m) => m.categoria === 'skin'), {
    savedGames: ajustes.savedGames,
    sitiosDcs: sitiosDcs(ajustes.dcsExe),
    obtenerLista: listaDe,
  });
  ipcMain.handle('listar-copias', () => enCola(async () => {
    if (!manifest.listo) return [];
    return (await copiasDeSkins()).map((c) => {
      const mod = manifest.mods.find((m) => m.id === c.id);
      return { id: c.id, nombre: mod.nombre, avion: mod.avion || '', rutas: c.rutas };
    });
  }));
  ipcMain.handle('mostrar-copia', async (_e, ruta) => {
    const todas = (await copiasDeSkins()).flatMap((c) => c.rutas);
    if (!todas.includes(ruta)) throw new Error('Esa carpeta ya no está.');
    shell.showItemInFolder(ruta);
  });
  // Las borra y pone la versión del escuadrón de cada una (siempre la última).
  ipcMain.handle('borrar-copias', () => enCola(async () => {
    if (dcsAbierto) return estadoParaInterfaz({ errores: ['Cierra DCS antes de borrar.'] });
    if (!manifest.listo) return estadoParaInterfaz({ errores: ['Sin el catálogo del escuadrón no se puede comprobar nada. Inicia sesión.'] });
    const copias = await copiasDeSkins();
    const quedan = await gestor.borrarCopias(copias, ajustes.savedGames);
    const errores = quedan.length ? [`No se han podido borrar (hay que aceptar el aviso de permisos de Windows). Bórralas a mano: ${quedan.join(', ')}`] : [];
    for (const { id } of copias) {
      const e = gestor.entrada(id);
      if (e && !e.version && !e.propio && !e.externo) await gestor.seleccionar(id, true);
    }
    const r = await sincronizar();
    await darPorSabidas(copias.map((c) => c.id));
    const fallidas = copias.filter((c) => c.rutas.some((x) => quedan.includes(x))).length;
    return estadoParaInterfaz({ ...r, errores: [...errores, ...(r.errores || [])], copiasBorradas: copias.length - fallidas });
  }));

  ipcMain.handle('desactivar-todo', () => enCola(async () => {
    if (!dcsAbierto) {
      await gestor.desactivarTodos();
      await misMods.desactivarTodos();
    }
    return estadoParaInterfaz();
  }));

  ipcMain.handle('elegir-exe', async (_e, titulo) => {
    const r = await dialog.showOpenDialog(ventana, {
      title: typeof titulo === 'string' ? titulo : 'Elige DCS.exe (carpeta bin de DCS World)',
      filters: [{ name: 'Programa', extensions: ['exe'] }],
      properties: ['openFile'],
    });
    return r.canceled ? null : r.filePaths[0];
  });

  // Ajustes: encontrar las rutas solas (lo mismo que al instalar) y decir si una ruta existe.
  ipcMain.handle('detectar-rutas', async () => ({ savedGames: await detectarSavedGames(), dcsExe: await detectarDcsExe(), metaLinkExe: buscarMetaLink() }));
  // Para encenderlo antes de lanzar: el visor tiene que estar unido al PC cuando arranca DCS.
  ipcMain.handle('abrir-meta-link', async (_e, exe) => {
    if (!/\.exe$/i.test(String(exe)) || !fs.existsSync(String(exe))) throw new Error('No encuentro el programa de las Meta Quest. Elígelo con el botón de al lado.');
    await abrirPrograma(String(exe));
  });
  ipcMain.handle('comprobar-ruta', (_e, ruta, tipo) => {
    try {
      const st = fs.statSync(String(ruta));
      return tipo === 'exe' ? st.isFile() && /\.exe$/i.test(ruta) : st.isDirectory();
    } catch {
      return false;
    }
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
    if (url === config.web || [...enlaces, ...(config.redes || [])].some((e) => e.url === url)) return shell.openExternal(url);
  });

  ipcMain.handle('abrir-instalador', async (_e, id) => {
    if (dcsAbierto || (await dcsEnEjecucion())) throw new Error('Cierra DCS antes de abrir el instalador.');
    const mod = manifest.mods.find((m) => m.id === id && m.tipo === 'instalador');
    const e = gestor.entrada(id);
    if (!mod || !mod.ejecutable || !e?.version) throw new Error('Primero descárgalo.');
    const exe = path.join(gestor.carpetaAlmacen(id, e.version), ...mod.ejecutable.split('/'));
    if (!fs.existsSync(exe)) throw new Error('No se encuentra el instalador. Prueba a descargarlo de nuevo.');
    // El de PoBit, siempre como administrador. Los de SRS y Tacview ya piden ellos los permisos.
    if (seActualizaSolo(mod)) await abrirComoAdmin(exe, { ventana: ventana.getNativeWindowHandle().readBigUInt64LE() });
    else {
      const error = await shell.openPath(exe);
      if (error) throw new Error(error);
    }
    await gestor.abiertoInstalador(id, mod);
    return estadoParaInterfaz();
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
    if (r.tipo !== 'steam' && !fs.existsSync(r.exe)) throw new Error(`No se encuentra DCS_updater.exe en ${path.join(r.raiz, 'bin')}.`);
    // Los mods del piloto que cambian archivos de DCS se quitan antes: si no, la reparación los pisaría.
    const retirados = await misMods.retirarDeDcs();
    if (r.tipo === 'steam') await shell.openExternal(r.url);
    else await abrirUpdater(r.exe);
    return { tipo: r.tipo, retirados };
  }));

  // Versión de DCS (la línea bajo «Lanzar DCS»): su actualizador oficial y sus novedades.
  ipcMain.handle('actualizar-dcs', () => enCola(async () => {
    if (dcsAbierto || await dcsEnEjecucion()) throw new Error('Cierra DCS antes de actualizarlo.');
    const r = ajustes.dcsExe && reparacionDcs(ajustes.dcsExe);
    if (!r || r.tipo !== 'updater' || !fs.existsSync(r.exe)) throw new Error('No se encuentra DCS_updater.exe. Indica en Ajustes dónde está DCS.exe.');
    const retirados = await misMods.retirarDeDcs(); // igual que al repararlo
    await abrirUpdater(r.exe, 'update');
    return { retirados };
  }));
  ipcMain.handle('novedades-dcs', () => shell.openExternal(versionDcs.ultima ? `${CHANGELOG_DCS}${versionDcs.ultima}/` : CHANGELOG_DCS));

  ipcMain.handle('desinstalar', () => enCola(async () => {
    if (!app.isPackaged) throw new Error('Desinstalar solo funciona en el launcher instalado.');
    if (dcsAbierto || (await dcsEnEjecucion())) throw new Error('Cierra DCS antes de desinstalar el launcher.');
    const desinstalador = path.join(path.dirname(process.execPath), `Uninstall ${app.getName()}.exe`);
    if (!fs.existsSync(desinstalador)) throw new Error('No se encuentra el desinstalador del launcher.');
    // Solo se borra la carpeta de datos del propio launcher, nunca otra.
    if (path.dirname(dirDatos) !== app.getPath('appData') || !/bandits/i.test(path.basename(dirDatos))) throw new Error('Carpeta de datos inesperada; no se borra nada.');
    await misMods.desactivarTodos(); // lo primero: si no se puede, no se desinstala
    await gestor.desactivarTodos();
    await gestor.restaurarPropios(ajustes.savedGames); // las del piloto que estaban desactivadas, a su sitio
    await perfilPanel.quitar(ajustes.savedGames);
    await fotosPanel.quitar(ajustes.savedGames);
    if (ajustes.savedGames) await hojasTableta.quitar();
    discord.activar(false);
    lanzarDesinstalacion({ pid: process.pid, datos: dirDatos, desinstalador });
    setTimeout(() => app.exit(0), 500);
  }));

  ipcMain.handle('abrir-carpeta', async (_e, cual) => {
    const sub = { liveries: 'Liveries', mods: 'Mods', anteriores: CARPETA_ANTERIORES }[cual];
    const destino = cual === 'almacen' ? gestor.almacen : path.join(ajustes.savedGames, sub || '');
    if (cual === 'anteriores' && !fs.existsSync(destino)) return 'sin-copias';
    if (sub) await fsp.mkdir(destino, { recursive: true });
    return shell.openPath(destino);
  });
}

function crearVentana() {
  // Nunca más grande que la pantalla: con el escalado de Windows, un portátil puede tener menos de 740 px de alto.
  const { width: anchoPantalla, height: altoPantalla } = screen.getPrimaryDisplay().workAreaSize;
  ventana = new BrowserWindow({
    width: Math.min(1180, anchoPantalla),
    height: Math.min(740, altoPantalla),
    minWidth: Math.min(900, anchoPantalla),
    minHeight: Math.min(480, altoPantalla),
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
    await misMods.cargar();
    presenciaHangar();
    discord.activar(ajustes.discord);
    await recuperarSesion();
    // Lo ya descargado, puesto en Saved Games\DCS desde el arranque (sin esperar a la sesión).
    if (!ajustes.modoSesion && !dcsAbierto) {
      await gestor.aplicarSeleccion(ajustes.savedGames).catch((e) => console.log('[mods]', e.message));
    }
    // Cuenta del escuadrón (Perfil, hangar, servidor). En desarrollo, LAUNCHER_WEB apunta a una web local.
    // Al entrar o salir se vuelve a leer el hangar: sin sesión queda bloqueado.
    cuenta = await registrarCuenta({
      dirDatos,
      web: (!app.isPackaged && process.env.LAUNCHER_WEB) || config.web || 'https://banditsesp.com',
      alPerfil: (perfil) => perfilPanel.poner(ajustes.savedGames, perfil),
      alCambiar: () => enCola(async () => {
        perfilPanel.sincronizar(ajustes.savedGames); // al salir se borra
        if (!cuenta.estado().conectado) fotosPanel.quitar(ajustes.savedGames);
        await refrescarRepositorio();
        await detectarEnPc();
        enviar('estado', estadoParaInterfaz());
      }),
    });
    perfilPanel.sincronizar(ajustes.savedGames); // sin sesión no queda nada de la última vez
    registrarHangar({ cuenta, mods: () => manifest.mods });
    docs = registrarDocs({ cuenta, dirDatos, ajustes: () => ajustes, guardar: guardarAjustes, ventana: () => ventana });
    await refrescarRepositorio();
    registrarIpc();
    crearVentana();
    let ultimaMirada = Date.now();
    ventana.on('focus', () => {
      if (dcsAbierto || Date.now() - ultimaMirada < 20000) return;
      ultimaMirada = Date.now();
      enCola(async () => {
        const antes = JSON.stringify([versionesPc, versionDcs]);
        await comprobarProgramas();
        if (JSON.stringify([versionesPc, versionDcs]) !== antes) enviar('estado', estadoParaInterfaz());
      }).catch((e) => console.log('[programas]', e.message));
    });
    ventana.webContents.once('did-finish-load', () => setTimeout(() => enCola(detectarEnPc), 1500));
    setInterval(() => enCola(async () => {
      await refrescarRepositorio();
      await detectarEnPc();
      enviar('estado', estadoParaInterfaz());
      refrescarPerfilPanel().catch((e) => console.log('[panel]', e.message));
    }), 15 * 60 * 1000);

    configurarActualizador();
  });

  app.on('window-all-closed', () => app.quit());
}
