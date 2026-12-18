// El hangar (skins, mods y dependencias) sale de la web del escuadrón, de Admin ›
// Hangar, y solo con la sesión iniciada. Los archivos los sigue sirviendo GitHub
// (la release «skins-launcher»): la web solo dice qué hay y dónde está.
//
// Sin sesión el hangar queda BLOQUEADO: no se enseña nada y no se descarga ni se
// borra nada. Lo que el piloto ya tiene descargado se sigue poniendo al lanzar.

const { execFile } = require('child_process');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const urlHttps = (u) => (typeof u === 'string' && /^https:\/\//.test(u) && u.length < 600 ? u : null);
const texto = (t, max = 200) => (typeof t === 'string' && t.trim() ? t.trim().slice(0, max) : null);

// País y fuerza del escuadrón (web 3.219.0), para agrupar las skins como la página de Escuadrones.
function fuerzaDe(f) {
  if (!f || typeof f !== 'object' || !texto(f.nombre, 80)) return null;
  return {
    clave: texto(f.clave, 40),
    nombre: texto(f.nombre, 80),
    subtitulo: texto(f.subtitulo, 140),
    logo: urlHttps(f.logo),
    orden: Number.isFinite(f.orden) ? f.orden : 99,
    pais: texto(f.pais, 60),
    paisCodigo: /^[A-Z]{2}$/.test(f.paisCodigo || '') ? f.paisCodigo : null,
  };
}

/**
 * Lo que la web añade a cada skin o mod además de lo del manifest de siempre
 * (repositorio.js valida lo de siempre y mezcla esto). Con el manifest viejo de
 * GitHub estos campos no vienen y se deducen.
 */
function extrasHangar(m) {
  const categoria = ['skin', 'mod', 'dependencia'].includes(m?.categoria) ? m.categoria : (m?.tipo === 'livery' ? 'skin' : 'mod');
  const origen = m?.origen && typeof m.origen === 'object' ? m.origen : {};
  const repo = /^[\w.-]+\/[\w.-]+$/.test(origen.repo || '') ? origen.repo : null;
  return {
    categoria,
    escuadron: texto(m?.escuadron, 40),
    escuadronNombre: texto(m?.escuadronNombre, 80),
    parche: urlHttps(m?.parche),
    fuerza: fuerzaDe(m?.fuerza),
    // Posición del escuadrón que elige el mando en Admin › Hangar › Skins (web 3.218.0).
    escuadronOrden: Number.isFinite(m?.escuadronOrden) ? m.escuadronOrden : null,
    iconoAvion: urlHttps(m?.iconoAvion),
    imagenes: (Array.isArray(m?.imagenes) ? m.imagenes : []).map(urlHttps).filter(Boolean).slice(0, 12),
    ultimaVersion: texto(m?.ultimaVersion, 80),
    origen: {
      tipo: ['github', 'drive', 'web', 'escuadron'].includes(origen.tipo) ? origen.tipo : 'escuadron',
      repo,
      url: repo ? `https://github.com/${repo}/releases` : null,
    },
    detectar: texto(m?.detectar?.programa, 80) ? { programa: texto(m.detectar.programa, 80) } : null,
  };
}

const BLOQUEADO = { mods: [], errores: [], bloqueado: true, listo: false };

/**
 * El catálogo para main.js. `listo` dice si se puede sincronizar con él: SOLO con
 * datos de verdad (de la web o de su caché). Un catálogo vacío por no tener sesión
 * o conexión borraría del PC todo lo instalado (GestorMods.sincronizar retira lo
 * que no está en la lista).
 */
async function leerHangar(cuenta, validarManifest) {
  if (!cuenta?.token) return { manifest: BLOQUEADO, sinConexion: false };
  try {
    const datos = await cuenta.hangar();
    const manifest = validarManifest({ mods: Array.isArray(datos?.mods) ? datos.mods : [] });
    // `puedeAprobar` (web 3.225.0): el piloto es admin y ve «Aprobar» en las versiones nuevas del autor.
    return { manifest: { ...manifest, bloqueado: false, listo: true, puedeAprobar: datos?.puedeAprobar === true }, sinConexion: Boolean(datos.sinConexion) };
  } catch (err) {
    if (err?.codigo === 'sin-sesion') return { manifest: BLOQUEADO, sinConexion: false };
    return { manifest: { mods: [], errores: [], bloqueado: false, listo: false }, sinConexion: true };
  }
}

/** Fotos de la galería de la web para el carrusel de Inicio: las 20 más nuevas (la web las manda de nueva a vieja). */
async function fotosGaleria(cuenta, permitida, maximo = 20) {
  try {
    const datos = await cuenta.galeria();
    return (Array.isArray(datos?.fotos) ? datos.fotos : [])
      .filter((f) => urlHttps(f?.url) && permitida(f.url))
      .slice(0, maximo)
      .map((f) => ({
        url: f.url,
        autor: String(f.autor || '').slice(0, 60),
        // Desde la web 3.218.0: el avatar de quien la hizo (de la web si es piloto, si no de Discord).
        avatar: urlHttps(f.avatar) && permitida(f.avatar) ? f.avatar : null,
        piloto: Boolean(f.piloto),
      }));
  } catch {
    return [];
  }
}

/**
 * La caché de imágenes (Recursos) no se vacía nunca: con fotos nuevas cada semana
 * crecería sin parar. Se borra lo que ya no se usa y lleva más de 14 días.
 */
async function podarRecursos(dir, urlsVivas, dias = 14) {
  const vivas = new Set([...urlsVivas].map((u) => crypto.createHash('sha1').update(u).digest('hex')));
  const limite = Date.now() - dias * 24 * 3600 * 1000;
  let nombres = [];
  try { nombres = await fsp.readdir(dir); } catch { return; }
  for (const n of nombres) {
    if (!/^[0-9a-f]{40}$/.test(n) || vivas.has(n)) continue;
    try {
      const st = await fsp.stat(path.join(dir, n));
      if (st.mtimeMs < limite) await fsp.rm(path.join(dir, n), { force: true });
    } catch { /* da igual */ }
  }
}

// ── Dependencias (SRS, Tacview…): qué versión tiene instalada el piloto ──────────
// Se mira en «Programas instalados» de Windows (las claves Uninstall del registro),
// buscando el nombre que puso el mando en la web (p. ej. «SimpleRadio»).

const CLAVES_DESINSTALAR = [
  'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
];

function reg(args) {
  return new Promise((ok) => {
    execFile('reg', args, { windowsHide: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => ok(err ? '' : String(stdout)));
  });
}

// Salida de «reg query»: una línea con la clave y debajo sus valores
// («    DisplayName    REG_SZ    DCS-SimpleRadio Standalone»).
function leerValores(salida) {
  const claves = [];
  let actual = null;
  for (const linea of salida.split(/\r?\n/)) {
    if (/^HKEY_/.test(linea)) { actual = { clave: linea.trim(), valores: {} }; claves.push(actual); continue; }
    const m = linea.match(/^\s+(\S+)\s+REG_\w+\s+(.*)$/);
    if (m && actual) actual.valores[m[1]] = m[2].trim();
  }
  return claves;
}

async function versionInstalada(programa) {
  const buscado = programa.toLowerCase();
  for (const raiz of CLAVES_DESINSTALAR) {
    // /f busca el texto, /d solo en los datos (el nombre visible), /s en todas las subclaves.
    const encontradas = leerValores(await reg(['query', raiz, '/s', '/f', programa, '/d']))
      .filter((c) => (c.valores.DisplayName || '').toLowerCase().includes(buscado));
    for (const c of encontradas) {
      const datos = leerValores(await reg(['query', c.clave]))[0];
      if (datos) return { nombre: datos.valores.DisplayName || programa, version: datos.valores.DisplayVersion || null };
    }
  }
  return null;
}

// Si el programa no está en el registro (instalado a mano, portable, copiado de otro PC…),
// el piloto puede indicar dónde está su .exe: la versión sale del propio archivo.
function versionDeExe(ruta) {
  return new Promise((ok) => {
    execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', '(Get-Item -LiteralPath $env:BL_RUTA).VersionInfo.ProductVersion'],
      { windowsHide: true, timeout: 15000, env: { ...process.env, BL_RUTA: ruta } },
      (err, stdout) => ok(err ? null : texto(String(stdout).replace(/,\s*/g, '.'), 40)));
  });
}

/**
 * id -> { nombre, version, manual?, ruta? } de las dependencias que el piloto tiene instaladas
 * (o null). rutasManuales: id -> .exe que indicó él; solo cuenta si el registro no lo encuentra.
 */
async function versionesInstaladas(mods, rutasManuales = {}, leerVersion = versionDeExe) {
  if (process.platform !== 'win32') return {};
  const resultado = {};
  for (const m of mods) {
    if (m.categoria !== 'dependencia') continue;
    const delRegistro = m.detectar?.programa ? await versionInstalada(m.detectar.programa) : null;
    const ruta = rutasManuales[m.id];
    if (delRegistro || !ruta) resultado[m.id] = delRegistro;
    else resultado[m.id] = fs.existsSync(ruta) ? { nombre: m.nombre, version: await leerVersion(ruta), manual: true, ruta } : null;
  }
  return resultado;
}

module.exports = { extrasHangar, leerHangar, fotosGaleria, podarRecursos, versionesInstaladas, versionDeExe, leerValores, BLOQUEADO };
