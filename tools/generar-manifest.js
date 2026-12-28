#!/usr/bin/env node
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const REPO = process.env.GITHUB_REPOSITORY;
const TOKEN = process.env.GITHUB_TOKEN;
const RAIZ = path.join(__dirname, '..');
const BANDEJA = path.join(RAIZ, 'subir-skins');
const ARCHIVO_MANIFEST = path.join(RAIZ, 'manifest.json');
const ARCHIVO_HUELLAS = path.join(RAIZ, 'hangar-huellas.json');
const ARCHIVO_APROBADOS = path.join(RAIZ, 'aprobados.json');
const ARCHIVO_PENDIENTES = path.join(RAIZ, 'pendientes.json');
const ARCHIVO_ORIGENES = path.join(RAIZ, 'origenes.json');
const DIR_LISTAS = path.join(RAIZ, 'listas');
const TAG_ORIGEN = 'skins';
const TAG_LAUNCHER = 'skins-launcher';
const EXTENSIONES = /\.(zip|rar|7z)$/i;
const CARPETAS_DCS = new Set(['Liveries', 'Mods', 'Scripts', 'Kneeboard', 'Missions', 'Sounds', 'Tracks']);

const AVIONES = {
  'FA-18C_hornet': 'F/A-18C Hornet',
  'F-16C_50': 'F-16C Viper',
  'C-130J-30': 'C-130J Super Hercules',
  'F-14B': 'F-14B Tomcat',
  'F-14BU': 'F-14B(U) Tomcat',
  'F-14A-135-GR': 'F-14A Tomcat',
  'F-15ESE': 'F-15E Strike Eagle',
  'A-10C_2': 'A-10C II',
  'AV8BNA': 'AV-8B Harrier',
  'AH-64D_BLK_II': 'AH-64D Apache',
  'UH-1H': 'UH-1H Huey',
  'Mi-8MT': 'Mi-8',
  'Ka-50_3': 'Ka-50',
  'M-2000C': 'Mirage 2000C',
  'F-5E-3': 'F-5E Tiger II',
  'OH58D': 'OH-58D Kiowa',
  'CH-47F': 'CH-47F Chinook',
  'AJS37': 'AJS-37 Viggen',
  'JF-17': 'JF-17 Thunder',
};

const PISTAS = [
  [/["']f18c[12]["']/i, 'FA-18C_hornet'],
  [/["']f16_bl50/i, 'F-16C_50'],
  [/["']c-130j_ext/i, 'C-130J-30'],
  [/["']hb_f14_ext/i, 'F-14B'],
  [/["']av8bna/i, 'AV8BNA'],
  [/["']AH-64D_/i, 'AH-64D_BLK_II'],
  [/["'](uh1_main|uh1_tail|UH1-cpt)/i, 'UH-1H'],
  [/["']ch-47f_tex/i, 'CH-47F'],
];

const resumen = [];
const anota = (t) => { console.log(t); resumen.push(t); };

async function api(ruta, opciones = {}) {
  const url = ruta.startsWith('http') ? ruta : `https://api.github.com${ruta}`;
  const res = await fetch(url, {
    ...opciones,
    headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/vnd.github+json', ...(opciones.headers || {}) },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${opciones.method || 'GET'} ${url} → HTTP ${res.status}: ${await res.text()}`);
  return res.status === 204 ? true : res.json();
}

async function obtenerRelease(tag, nombre, texto) {
  let r = await api(`/repos/${REPO}/releases/tags/${tag}`);
  if (!r) {
    anota(`Creando la release «${nombre}»…`);
    r = await api(`/repos/${REPO}/releases`, {
      method: 'POST',
      body: JSON.stringify({ tag_name: tag, name: nombre, prerelease: true, body: texto }),
    });
  }
  return r;
}

async function subirAsset(release, archivo, nombreAsset) {
  const previo = release.assets.find((a) => a.name === nombreAsset);
  if (previo) await api(`/repos/${REPO}/releases/assets/${previo.id}`, { method: 'DELETE' });
  const res = await api(`https://uploads.github.com/repos/${REPO}/releases/${release.id}/assets?name=${encodeURIComponent(nombreAsset)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: fs.readFileSync(archivo),
  });
  release.assets = release.assets.filter((a) => a.name !== nombreAsset).concat(res);
  return res;
}

async function vaciarBandeja(release) {
  if (!fs.existsSync(BANDEJA)) return;
  for (const nombre of fs.readdirSync(BANDEJA).filter((f) => EXTENSIONES.test(f))) {
    await subirAsset(release, path.join(BANDEJA, nombre), nombre.replace(/[^\w.-]+/g, '.'));
    fs.rmSync(path.join(BANDEJA, nombre));
    anota(`Subido a «Skins y mods»: ${nombre}`);
  }
}

async function rescatarAjenos(launcher, origen) {
  for (const a of [...launcher.assets]) {
    if (/^[a-z0-9-]+\.zip$/.test(a.name) || !EXTENSIONES.test(a.name)) continue;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mover-'));
    try {
      const archivo = path.join(tmp, a.name);
      await descargar(a, archivo);
      await subirAsset(origen, archivo, a.name);
      await api(`/repos/${REPO}/releases/assets/${a.id}`, { method: 'DELETE' });
      launcher.assets = launcher.assets.filter((x) => x.id !== a.id);
      anota(`Movido a «Skins y mods»: ${a.name}`);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
}

async function descargar(asset, destino) {
  const res = await fetch(asset.url, { headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/octet-stream' } });
  if (!res.ok) throw new Error(`no se pudo descargar (HTTP ${res.status})`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(destino));
}

function sha256(archivo) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(archivo, 'r');
  const buf = Buffer.alloc(8 * 1024 * 1024);
  let n;
  while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
  fs.closeSync(fd);
  return h.digest('hex');
}

function listar(dir, base = dir) {
  const salida = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '__MACOSX' || e.name === '.DS_Store' || e.name.toLowerCase() === 'thumbs.db') continue;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) salida.push(...listar(abs, base));
    else if (e.isFile()) salida.push(path.relative(base, abs).split(path.sep).join('/'));
  }
  return salida;
}

function slug(texto) {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'mod';
}

const nombreBonito = (archivo) => archivo.replace(EXTENSIONES, '').replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();

// El F-14B(U) usa las mismas texturas que el F-14B, pero para DCS es otro avión, con su propia carpeta
// de skins (F-14BU). Solo los distingue el nombre: «F-14B(U)», «F-14BU» o «F-14B.U», como lo deja GitHub.
const ES_F14BU = /F-?14B[\s._-]*\(?U(?![a-z])/i;

function adivinarAvion(descriptionLua, nombre = '') {
  for (const [re, avion] of PISTAS) if (re.test(descriptionLua)) return avion === 'F-14B' && ES_F14BU.test(nombre) ? 'F-14BU' : avion;
  return null;
}

function planificar(dir, nombreArchivo, config = {}) {
  const archivos = listar(dir);
  if (!archivos.length) throw new Error('está vacío');
  const primeras = new Set(archivos.map((a) => a.split('/')[0]));

  if ([...primeras].every((p) => CARPETAS_DCS.has(p))) {
    const soloSkins = primeras.size === 1 && primeras.has('Liveries');
    const aviones = [...new Set(archivos.filter((a) => a.startsWith('Liveries/')).map((a) => a.split('/')[1]))];
    return { tipo: soloSkins ? 'livery' : 'mod', aviones, copias: [{ origen: '', destino: '' }] };
  }
  if (primeras.has('Config') || primeras.has('MissionEditor')) throw new Error('contiene Config o MissionEditor (no permitido)');

  if (config.destino) {
    if (!/^(Mods|Liveries|Scripts|Kneeboard|Missions|Sounds|Tracks)\/[^.]/.test(config.destino) || config.destino.includes('..')) throw new Error('destino no válido');
    return { tipo: config.destino.startsWith('Liveries/') ? 'livery' : 'mod', aviones: config.avion ? [config.avion] : [], copias: [{ origen: '', destino: config.destino }] };
  }

  const entry = archivos.filter((a) => a.split('/').pop().toLowerCase() === 'entry.lua').sort((a, b) => a.split('/').length - b.split('/').length)[0];
  if (entry && entry.split('/').length <= 2) {
    const raizMod = entry.split('/').slice(0, -1).join('/');
    const lua = fs.readFileSync(path.join(dir, ...entry.split('/')), 'latin1');
    const categoria = /add_aircraft\s*\(|make_flyable\s*\(/.test(lua) ? 'aircraft' : 'tech';
    const corto = (lua.match(/shortName\s*=\s*["']([^"']+)["']/) || [])[1];
    const nombreMod = (raizMod || corto || nombreBonito(nombreArchivo)).replace(/[\\/:*?"<>|]/g, '').trim();
    return { tipo: 'mod', aviones: [], copias: [{ origen: raizMod, destino: `Mods/${categoria}/${nombreMod}` }] };
  }

  // Se lee con su nombre real: en la Action (Linux) «Description.lua» no es «description.lua».
  const descripciones = archivos.filter((a) => a.split('/').pop().toLowerCase() === 'description.lua');
  if (!descripciones.length) {
    throw new Error('no contiene ninguna skin ni carpetas de Saved Games\\DCS');
  }
  const copias = [];
  const aviones = new Set();
  for (const descripcion of descripciones) {
    const partes = descripcion.split('/').slice(0, -1);
    const lua = fs.readFileSync(path.join(dir, ...descripcion.split('/')), 'latin1');
    const padre = partes.length >= 2 ? partes[partes.length - 2] : null;
    const iLiveries = partes.indexOf('Liveries');
    const avion = config.avion
      || (iLiveries >= 0 && iLiveries < partes.length - 2 ? partes[iLiveries + 1] : null)
      || (padre && AVIONES[padre] ? padre : null)
      || adivinarAvion(lua, `${nombreArchivo} ${partes.join(' ')}`)
      || padre;
    if (!avion) throw new Error('no se reconoce el avión (elige su carpeta en el panel o mete la skin en una carpeta con el nombre del avión)');
    const nombreSkin = partes.length ? partes[partes.length - 1] : nombreBonito(nombreArchivo);
    aviones.add(avion);
    copias.push({ origen: partes.join('/'), destino: `Liveries/${avion}/${nombreSkin}` });
  }
  return { tipo: 'livery', aviones: [...aviones], copias };
}

function fabricarZip(dirExtraido, plan, zipSalida) {
  const montaje = fs.mkdtempSync(path.join(os.tmpdir(), 'montaje-'));
  for (const c of plan.copias) {
    const desde = path.join(dirExtraido, ...c.origen.split('/').filter(Boolean));
    const hasta = path.join(montaje, ...c.destino.split('/').filter(Boolean));
    fs.mkdirSync(hasta, { recursive: true });
    fs.cpSync(desde, hasta, { recursive: true, filter: (f) => !/__MACOSX|\.DS_Store$|Thumbs\.db$/i.test(f) });
  }
  fs.rmSync(zipSalida, { force: true });
  execFileSync('7z', ['a', '-tzip', '-mx=5', zipSalida, '.'], { cwd: montaje, stdio: 'ignore' });
  fs.rmSync(montaje, { recursive: true, force: true });
}

function coincide(nombre, patron) {
  const re = new RegExp(`^${patron.split('*').map((t) => t.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i');
  return re.test(nombre);
}

function listarArchivo(archivo) {
  return execFileSync('7z', ['l', '-ba', '-slt', archivo], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
    .split(/\r?\n/).filter((l) => l.startsWith('Path = ')).map((l) => l.slice(7).replace(/\\/g, '/'));
}

function idDrive(valor) {
  const m = String(valor).match(/(?:\/d\/|[?&]id=)([\w-]{20,})/);
  return m ? m[1] : (/^[\w-]{20,}$/.test(valor) ? valor : null);
}

function nombreDeCabecera(cd) {
  if (!cd) return null;
  const utf = cd.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf) return decodeURIComponent(utf[1]);
  const m = cd.match(/filename="?([^";]+)"?/i);
  return m ? m[1] : null;
}

async function pedirDrive(id, opciones = {}) {
  let url = `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`;
  for (let intento = 0; intento < 2; intento++) {
    const res = await fetch(url, opciones);
    if (!res.ok && res.status !== 206) throw new Error(`Drive respondió HTTP ${res.status}`);
    if (!(res.headers.get('content-type') || '').includes('text/html')) return res;
    const html = await res.text();
    const campos = [...html.matchAll(/name="([^"]+)"\s+value="([^"]*)"/g)].map(([, k, v]) => `${k}=${encodeURIComponent(v)}`);
    const accion = (html.match(/action="([^"]+)"/) || [])[1];
    if (!accion || !campos.length) break;
    url = `${accion.replace(/&amp;/g, '&')}?${campos.join('&')}`;
  }
  throw new Error('Drive no deja descargarlo (tiene que estar compartido como «Cualquier persona con el enlace»)');
}

function versionDe(asset) {
  const d = new Date(asset.updated_at);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}.${p(d.getUTCMonth() + 1)}.${p(d.getUTCDate())}.${p(d.getUTCHours())}${p(d.getUTCMinutes())}`;
}

// ── Lo que se publica lo decide la web (Admin › Hangar) ─────────────────────────
//
//   1. GET  {HANGAR_API}            la lista: cada pieza, de dónde sale y su último build;
//   2. se descarga, se comprueba, se empaqueta y se sube a la release «skins-launcher»;
//   3. POST {HANGAR_API}/resultado  qué ha salido (o por qué no) de cada una.
//
// Los mods de GitHub o Drive NO se publican solos: llevan código (Lua, DLL, instaladores) que se ejecuta en el
// PC de los pilotos. Cada archivo nuevo de su autor queda en pendientes.json hasta que alguien del escuadrón
// pone su sha256 en aprobados.json. Mientras, se sigue repartiendo el que ya estaba publicado.

const API_HANGAR = (process.env.HANGAR_API || 'https://banditsesp.com/api/hangar/pipeline').replace(/\/$/, '');
const TOKEN_HANGAR = process.env.HANGAR_PIPELINE_TOKEN;

// La web puede contestar 429 (su límite de peticiones) o 502/503/504 un momento (p. ej. mientras
// se despliega). Se espera lo que pida Retry-After (o 10, 20, 40 s; nunca más de 60) y se
// reintenta. Tras el último intento se devuelve esa respuesta tal cual.
async function pedirConReintentos(url, opciones = {}, { intentos = 4, esperar = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  for (let i = 1; ; i++) {
    const res = await fetch(url, opciones);
    if (i >= intentos || ![429, 502, 503, 504].includes(res.status)) return res;
    const pide = Number(res.headers.get('retry-after'));
    const segundos = Math.min(60, pide > 0 ? pide : 10 * 2 ** (i - 1));
    console.log(`La web contesta HTTP ${res.status}: reintento en ${segundos} s (${i}/${intentos - 1})`);
    await res.text(); // se lee la respuesta para liberar la conexión
    await esperar(segundos * 1000);
  }
}

async function web(ruta = '', opciones = {}) {
  if (!TOKEN_HANGAR) throw new Error('Falta HANGAR_PIPELINE_TOKEN (secreto del repositorio)');
  const res = await pedirConReintentos(`${API_HANGAR}${ruta}`, {
    ...opciones,
    headers: { Authorization: `Bearer ${TOKEN_HANGAR}`, Accept: 'application/json', 'Content-Type': 'application/json', ...(opciones.headers || {}) },
  });
  if (!res.ok) throw new Error(`web ${opciones.method || 'GET'} ${ruta || '/'} → HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

// Un error que además lleva la última versión que ha sacado el autor.
function errorCon(mensaje, ultima) {
  const e = new Error(mensaje);
  e.ultima = ultima;
  return e;
}

async function bajar(url, destino, cabeceras = {}) {
  const res = await fetch(url, { headers: cabeceras });
  if (!res.ok) throw new Error(`no se pudo descargar (HTTP ${res.status})`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(destino));
  return res;
}

const limpiarNombre = (n) => String(n || 'archivo').replace(/[^\w.-]+/g, '.').replace(/^\.+/, '').slice(0, 150) || 'archivo';
const rutaExe = (exe) => String(exe || '').replace(/\\/g, '/');

// Instaladores (PoBit, SRS…): se reparten en un zip con el .exe dentro. Un .exe suelto
// se mete en un zip, en la ruta que dice la web.
async function empaquetarInstalador(archivo, nombre, it, launcher, tmp) {
  // Un .exe suelto sin ruta en el panel: se ejecuta él mismo.
  const exe = rutaExe(it.ejecutable || (/\.exe$/i.test(nombre) ? nombre : ''));
  if (!/\.exe$/i.test(exe) || exe.includes('..') || exe.startsWith('/')) throw new Error('falta la ruta del instalador (.exe) en el panel');
  let zip = archivo;
  if (/\.(exe|msi)$/i.test(nombre)) {
    const montaje = fs.mkdtempSync(path.join(tmp, 'exe-'));
    fs.mkdirSync(path.join(montaje, path.dirname(exe)), { recursive: true });
    fs.copyFileSync(archivo, path.join(montaje, ...exe.split('/')));
    zip = path.join(tmp, `${it.id}.zip`);
    fs.rmSync(zip, { force: true });
    execFileSync('7z', ['a', '-tzip', '-mx=5', zip, '.'], { cwd: montaje, stdio: 'ignore' });
  } else if (!/\.zip$/i.test(nombre)) {
    throw new Error('los instaladores tienen que venir en .zip o .exe');
  }
  if (!listarArchivo(zip).includes(exe)) throw new Error(`no se encuentra ${exe} dentro del zip`);
  const subido = await subirAsset(launcher, zip, `${it.id}.zip`);
  return { url: subido.browser_download_url, sha256: sha256(zip), tamano: fs.statSync(zip).size, tipo: 'instalador', aviones: [], destino: '.', ejecutable: exe };
}

// La versión que dice el propio mod en su version.json (el MOD BANDITS lo lleva), para enseñar «v1.2.1» y no una fecha.
// null si no lo lleva: esos se siguen versionando por la fecha en que se subieron.
function versionPropia(dir) {
  const archivo = listar(dir).find((a) => /^Mods\/tech\/[^/]+\/version\.json$/.test(a));
  if (!archivo) return null;
  try {
    const { version } = JSON.parse(fs.readFileSync(path.join(dir, ...archivo.split('/')), 'utf8').replace(/^\uFEFF/, ''));
    return /^\d+(\.\d+){1,3}$/.test(version) ? version : null;
  } catch {
    return null;
  }
}

// Skins y mods que se copian a Saved Games: se reordenan en un zip con la estructura de DCS.
async function empaquetarCopia(archivo, nombre, it, launcher, tmp) {
  const extraido = path.join(tmp, 'x');
  try {
    execFileSync('7z', ['x', '-y', '-p-', `-o${extraido}`, archivo], { stdio: 'ignore' });
  } catch {
    throw new Error('no se pudo abrir el archivo');
  }
  const plan = planificar(extraido, nombre, { avion: it.avion || undefined });
  const propia = plan.tipo === 'mod' ? versionPropia(extraido) : null;
  // Con el mismo número, los pilotos no lo descargarían. Se mira antes de subirlo.
  if (propia && propia === it.versionPublicada) throw new Error(`ya está publicada la ${propia}: sube el número en version.json`);
  const zip = path.join(tmp, `${it.id}.zip`);
  fabricarZip(extraido, plan, zip);
  const subido = await subirAsset(launcher, zip, `${it.id}.zip`);
  return { url: subido.browser_download_url, sha256: sha256(zip), tamano: fs.statSync(zip).size, tipo: plan.tipo, aviones: plan.aviones, destino: '.', ejecutable: null, versionPropia: propia };
}

const empaquetar = (archivo, nombre, it, launcher, tmp) => (it.instalador
  ? empaquetarInstalador(archivo, nombre, it, launcher, tmp)
  : empaquetarCopia(archivo, nombre, it, launcher, tmp));

function aBuild(d, extra) {
  return {
    version: String(d.version),
    url: d.url,
    sha256: d.sha256 || null,
    tamano: d.tamano || 0,
    tipo: d.tipo,
    avionCarpeta: (d.aviones || []).join(', '),
    destino: d.destino || '.',
    ejecutable: d.ejecutable || null,
    ...extra,
  };
}

// El mismo instalador o no, según lo que pide ahora la web.
const mismoModo = (previo, it) => (previo.tipo === 'instalador') === Boolean(it.instalador)
  && (!it.instalador || previo.ejecutable === rutaExe(it.ejecutable));

// Archivo subido a la release «skins» (desde el panel o a mano).
async function desdeArchivo(it, origen, launcher, previo) {
  const asset = origen.assets.find((a) => a.name === it.asset);
  if (!asset) throw new Error(`no está «${it.asset}» en la release «Skins y mods»`);
  const huellaCfg = JSON.stringify(it.avion || null);
  const preparado = launcher.assets.some((a) => a.name === `${it.id}.zip`);
  if (previo?.sha256 && preparado && previo.origen === asset.name && previo.subido === asset.updated_at
    && previo.cfgAvion === huellaCfg && mismoModo(previo, it)) return previo;

  anota(`Procesando ${asset.name} (${(asset.size / 1048576).toFixed(0)} MB)…`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'skin-'));
  try {
    const archivo = path.join(tmp, asset.name);
    await descargar(asset, archivo);
    // La versión solo cambia si se vuelve a subir el archivo: así no se descarga todo otra vez sin motivo.
    const elMismo = previo && previo.origen === asset.name && previo.subido === asset.updated_at;
    const d = await empaquetar(archivo, asset.name, { ...it, versionPublicada: elMismo ? null : previo?.version }, launcher, tmp);
    // Si cambia de carpeta sí: los pilotos tienen que quitarla del sitio de antes.
    const mudada = elMismo && previo.avionCarpeta !== d.aviones.join(', ');
    const ahora = new Date().toISOString();
    const version = mudada ? versionDe({ updated_at: ahora }) : elMismo ? previo.version : d.versionPropia || versionDe(asset);
    anota(`✔ ${it.nombre}: ${d.tipo === 'livery' ? `skin de ${d.aviones.join(', ')}` : d.tipo}`);
    return aBuild({ ...d, version }, { actualizado: mudada ? ahora : asset.updated_at, subido: asset.updated_at, origen: asset.name, cfgAvion: huellaCfg });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// ── Aprobación de los mods de GitHub y Drive ────────────────────────────────────
//
//   aprobados.json   { "<id>": "<sha256 del archivo del autor>" }. Lo edita una persona.
//   pendientes.json  lo que espera aprobación. Lo escribe la Action.
//   origenes.json    de los mods que se reparten desde nuestra copia, la huella del archivo del autor del que salió:
//                    { "<id>": { publicado: <sha256 de la copia>, origen: <sha256 del autor> } }. Lo escribe la Action.
//
// Se aprueba la huella y no el número de versión: un autor puede cambiar el archivo sin cambiar el número.

const CODIGO = /\.(lua|dlg|dll|exe|msi|com|scr|cpl|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|hta|lnk|reg|jar|py|cfg)$/i;
const MAX_CODIGO = 200;

function leerJson(archivo) {
  let texto;
  try { texto = fs.readFileSync(archivo, 'utf8'); } catch { return {}; }
  try {
    const datos = JSON.parse(texto.replace(/^\uFEFF/, ''));
    if (datos && typeof datos === 'object' && !Array.isArray(datos)) return datos;
  } catch { /* abajo */ }
  // Estropeado: como si estuviera vacío. No se aprueba nada por error.
  anota(`✖ ${path.basename(archivo)} no es un JSON válido: no se tiene en cuenta`);
  return {};
}

const estaAprobado = (aprobados, id, huellaArchivo) => /^[a-f0-9]{64}$/.test(huellaArchivo || '')
  && String(aprobados[id] || '').trim().toLowerCase() === huellaArchivo;

// ¿Es el mismo archivo que ya se miró y sigue sin aprobar? Entonces no hay que volver a descargarlo (PoBit pesa más de 1 GB).
function enEspera(pendientes, aprobados, id, { version, origen, digest = null }) {
  const p = pendientes[id];
  return Boolean(p) && p.version === version && p.origen === origen && (!digest || digest === `sha256:${p.sha256}`) && !estaAprobado(aprobados, id, p.sha256);
}

// Qué cambia en los archivos con código entre lo publicado y lo nuevo: es lo que hay que mirar antes de aprobar.
// Cuenta la ruta y no solo el contenido: el mismo archivo, movido a Scripts/Hooks, pasa a ejecutarse.
function cambiosDeCodigo(antes, ahora) {
  const clave = (rel) => rel.toLowerCase(); // Windows no distingue mayúsculas
  const huellaAntes = new Map(antes.map(([rel, , h]) => [clave(rel), h]));
  const rutasAhora = new Set(ahora.map(([rel]) => clave(rel)));
  const quitados = antes.filter(([rel]) => !rutasAhora.has(clave(rel)));
  const c = { nuevos: [], cambiados: [], movidos: [], borrados: [] };
  const movidos = new Set();
  for (const [rel, , h] of ahora) {
    if (!CODIGO.test(rel) || huellaAntes.get(clave(rel)) === h) continue;
    const de = quitados.find(([r, , hq]) => hq === h && !movidos.has(r));
    if (huellaAntes.has(clave(rel))) c.cambiados.push(rel);
    else if (de) { movidos.add(de[0]); c.movidos.push(`${de[0]} → ${rel}`); } else c.nuevos.push(rel);
  }
  c.borrados = quitados.map(([rel]) => rel).filter((rel) => CODIGO.test(rel) && !movidos.has(rel));
  return c;
}

// Los archivos de un mod, con la ruta que tendrán en Saved Games\DCS (la del autor suele ser otra).
function rutasEnDcs(dir, nombre, it) {
  const archivos = huellasDe(dir);
  if (it.instalador) return archivos;
  let copias;
  try { ({ copias } = planificar(dir, nombre, { avion: it.avion || undefined })); } catch { return archivos; }
  return copias.flatMap(({ origen, destino }) => archivos
    .filter(([rel]) => !origen || rel.startsWith(`${origen}/`))
    .map(([rel, t, h]) => [[destino, origen ? rel.slice(origen.length + 1) : rel].filter(Boolean).join('/'), t, h]));
}

function apuntarPendiente(it, info, huellaArchivo, tmp, pendientes, previo) {
  let ahora = [[info.nombre, 0, huellaArchivo.slice(0, 20)]];
  let nota = null;
  if (EXTENSIONES.test(info.nombre)) {
    const dir = path.join(tmp, 'revisar');
    try {
      execFileSync('7z', ['x', '-y', '-p-', `-o${dir}`, info.archivo], { stdio: 'ignore' });
      ahora = rutasEnDcs(dir, info.nombre, it);
    } catch {
      // Se apunta igual: así no se vuelve a descargar cada 10 minutos.
      ahora = [];
      nota = 'No se ha podido abrir el archivo: no se sabe qué lleva.';
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const lista = leerJson(path.join(DIR_LISTAS, `${it.id}.json`));
  const hayLista = Boolean(previo?.sha256) && lista.sha256 === previo.sha256 && Array.isArray(lista.archivos);
  const raiz = previo?.destino && previo.destino !== '.' ? `${previo.destino}/` : '';
  const antes = hayLista ? lista.archivos.map(([rel, t, h]) => [raiz + rel, t, h]) : [];
  if (!nota && !hayLista) nota = 'No hay una lista de lo publicado con la que comparar: sale todo como nuevo.';
  const codigo = nota && !ahora.length ? cambiosDeCodigo([], []) : cambiosDeCodigo(antes, ahora);
  pendientes[it.id] = {
    nombre: it.nombre,
    version: info.version,
    publicada: previo?.version || null,
    sha256: huellaArchivo,
    enlace: info.urlDirecta || it.url || null,
    origen: info.origen,
    ...(nota ? { nota } : {}),
    codigo: Object.fromEntries(Object.entries(codigo).map(([k, l]) => [k, l.length])),
    archivos: Object.fromEntries(Object.entries(codigo).map(([k, l]) => [k, l.slice(0, MAX_CODIGO)])),
  };
}

// El que ya estaba publicado, si se puede seguir repartiendo; si no, error (sale en el panel).
function seguirConElPublicado(it, previo, preparado, pendiente) {
  const c = pendiente.codigo;
  anota(`⏸ ${it.nombre}: la versión ${pendiente.version} espera aprobación (README, «Aprobar un mod»). Archivos con código: ${c.nuevos} nuevos, ${c.cambiados} cambiados, ${c.movidos} movidos, ${c.borrados} borrados. ${pendiente.nota || ''}`.trim());
  const disponible = previo?.sha256 && mismoModo(previo, it) && (preparado || !String(previo.url).includes(`/${REPO}/`));
  if (!disponible) throw errorCon(`la versión ${pendiente.version} espera aprobación en aprobados.json`, pendiente.version);
  return { build: previo, ultima: pendiente.version };
}

// Cómo está ahora el archivo de Drive: su versión es «tamaño-fecha de modificación en ms».
async function estadoDrive(idD) {
  const prueba = await pedirDrive(idD, { headers: { Range: 'bytes=0-0' } });
  const total = Number(((prueba.headers.get('content-range') || '').split('/')[1]) || prueba.headers.get('content-length') || 0);
  const nombre = nombreDeCabecera(prueba.headers.get('content-disposition')) || `${idD}.zip`;
  const modificado = prueba.headers.get('last-modified') || '';
  await prueba.body?.cancel().catch(() => {});
  return { total, nombre, modificado, version: `${total}${modificado ? `-${new Date(modificado).getTime()}` : ''}` };
}

// El archivo de la release del autor que se reparte.
const archivoDe = (release, it) => release.assets.find((a) => (it.archivo ? coincide(a.name, it.archivo) : /\.(zip|rar|7z|exe)$/i.test(a.name)));

// Un autor puede volver a subir su archivo sin cambiar el número de versión (PoBit v3.5.1, 25-dic): con la huella vieja, a
// los pilotos les sale «descarga dañada». GitHub da la huella de cada archivo. Si se reparte nuestra copia, su huella es
// otra: se compara con la del archivo del que salió (origenes.json). Sin nada con que comparar, se da por igual.
function sigueIgual(build, asset, origen = null) {
  if (!asset.digest) return true;
  const huellaDelAutor = build.url === asset.browser_download_url ? build.sha256 : origen?.publicado === build.sha256 ? origen.origen : null;
  return !huellaDelAutor || asset.digest === `sha256:${huellaDelAutor}`;
}

// ¿Ha sacado el autor otra versión, o ha cambiado el archivo de la que hay? (GitHub o Drive)
// La que ya está en pendientes.json no cuenta hasta que se aprueba.
async function hayNueva(it, { pendientes = {}, aprobados = {}, origenes = {} } = {}) {
  if (it.origen === 'github') {
    const release = await api(`/repos/${it.github}/releases/latest`);
    if (!release) return false;
    const asset = archivoDe(release, it);
    if (asset && enEspera(pendientes, aprobados, it.id, { version: release.tag_name, origen: `${it.github}/${asset.name}`, digest: asset.digest })) return false;
    return release.tag_name !== it.build?.version || Boolean(asset && it.build?.sha256 && !sigueIgual(it.build, asset, origenes[it.id]));
  }
  const idD = idDrive(it.url || '');
  if (!idD) return false;
  const { version, nombre } = await estadoDrive(idD);
  return version !== it.build?.version && !enEspera(pendientes, aprobados, it.id, { version, origen: `drive:${idD}/${nombre}` });
}

// Releases de GitHub o un archivo de Google Drive: la última versión del autor, si está aprobada.
async function desdeExterno(it, launcher, previo, { aprobados, pendientes, origenes }) {
  const preparado = launcher.assets.some((a) => a.name === `${it.id}.zip`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'externo-'));
  let info = null;
  try {
    if (it.origen === 'github') {
      if (!/^[\w.-]+\/[\w.-]+$/.test(it.github || '')) throw new Error('el repositorio de GitHub tiene que ser usuario/repositorio');
      const ultima = await api(`/repos/${it.github}/releases/latest`);
      if (!ultima) throw new Error(`no hay releases en ${it.github}`);
      const rel = ultima;
      const asset = archivoDe(rel, it);
      if (!asset) throw errorCon(`no hay ningún ${it.archivo || 'zip'} en la versión ${rel.tag_name} de ${it.github}`, ultima.tag_name);
      info = { ultima: ultima.tag_name, nombre: asset.name, version: rel.tag_name, actualizado: rel.published_at || asset.updated_at, origen: `${it.github}/${asset.name}`, urlDirecta: asset.browser_download_url, tamano: asset.size };
      if (previo?.sha256 && previo.version === info.version && previo.origen === info.origen && mismoModo(previo, it)
        && (previo.url === info.urlDirecta || preparado) && sigueIgual(previo, asset, origenes[it.id])) {
        delete pendientes[it.id];
        // Copia publicada antes de que existiera origenes.json: se apunta cómo es ahora el archivo del autor.
        if (asset.digest && previo.url !== info.urlDirecta && origenes[it.id]?.publicado !== previo.sha256) origenes[it.id] = { publicado: previo.sha256, origen: asset.digest.replace('sha256:', '') };
        return { build: previo, ultima: info.ultima };
      }
      if (enEspera(pendientes, aprobados, it.id, { version: info.version, origen: info.origen, digest: asset.digest })) return seguirConElPublicado(it, previo, preparado, pendientes[it.id]);
      anota(`Descargando ${info.origen} (${(asset.size / 1048576).toFixed(0)} MB)…`);
      info.archivo = path.join(tmp, limpiarNombre(asset.name));
      await bajar(asset.browser_download_url, info.archivo);
      if (asset.digest && asset.digest !== `sha256:${sha256(info.archivo)}`) throw errorCon('la descarga de GitHub no ha llegado bien', info.ultima);
    } else {
      const idD = idDrive(it.url || '');
      if (!idD) throw new Error('enlace de Google Drive no válido');
      const { total, nombre, modificado, version } = await estadoDrive(idD);
      const origenD = `drive:${idD}/${nombre}`;
      if (previo?.sha256 && preparado && previo.version === version && previo.origen === origenD && mismoModo(previo, it)) {
        delete pendientes[it.id];
        return { build: previo, ultima: version };
      }
      if (enEspera(pendientes, aprobados, it.id, { version, origen: origenD })) return seguirConElPublicado(it, previo, preparado, pendientes[it.id]);
      anota(`Descargando de Drive ${nombre} (${(total / 1048576).toFixed(0)} MB)…`);
      const res = await pedirDrive(idD);
      info = { ultima: version, nombre, version, actualizado: modificado ? new Date(modificado).toISOString() : new Date().toISOString(), origen: origenD, urlDirecta: null };
      info.archivo = path.join(tmp, limpiarNombre(nombre));
      await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(info.archivo));
    }

    // Se comprueba lo que se acaba de descargar, que es exactamente lo que se va a publicar.
    const huellaArchivo = sha256(info.archivo);
    if (!estaAprobado(aprobados, it.id, huellaArchivo)) {
      apuntarPendiente(it, info, huellaArchivo, tmp, pendientes, previo);
      return seguirConElPublicado(it, previo, preparado, pendientes[it.id]);
    }
    delete pendientes[it.id];
    delete origenes[it.id];

    const extra = { actualizado: info.actualizado, origen: info.origen };
    const esZip = /\.zip$/i.test(info.nombre);
    // Un zip de GitHub que ya viene bien (con la estructura de DCS o con el instalador dentro)
    // se reparte tal cual desde el repositorio del autor, sin copiarlo a nuestra release.
    const directo = () => ({ url: info.urlDirecta, sha256: sha256(info.archivo), tamano: fs.statSync(info.archivo).size });
    if (info.urlDirecta && esZip && it.instalador) {
      const exe = rutaExe(it.ejecutable);
      if (!listarArchivo(info.archivo).includes(exe)) throw errorCon(`no se encuentra ${exe} dentro del zip`, info.ultima);
      return { build: aBuild({ ...directo(), version: info.version, tipo: 'instalador', aviones: [], destino: '.', ejecutable: exe }, extra), ultima: info.ultima };
    }
    if (info.urlDirecta && esZip && !it.instalador) {
      const extraido = path.join(tmp, 'x');
      execFileSync('7z', ['x', '-y', '-p-', `-o${extraido}`, info.archivo], { stdio: 'ignore' });
      const plan = planificar(extraido, info.nombre, { avion: it.avion || undefined });
      const c = plan.copias[0];
      if (plan.copias.length === 1 && c.origen === '' && c.destino === '') {
        return { build: aBuild({ ...directo(), version: info.version, tipo: plan.tipo, aviones: plan.aviones, destino: '.' }, extra), ultima: info.ultima };
      }
      if (plan.copias.length === 1 && c.origen && !c.origen.includes('/') && c.destino.endsWith(`/${c.origen}`) && listar(extraido).every((a) => a.startsWith(`${c.origen}/`))) {
        return { build: aBuild({ ...directo(), version: info.version, tipo: plan.tipo, aviones: plan.aviones, destino: c.destino.slice(0, -(c.origen.length + 1)) }, extra), ultima: info.ultima };
      }
      fs.rmSync(extraido, { recursive: true, force: true });
    }
    const d = await empaquetar(info.archivo, info.nombre, it, launcher, tmp);
    if (d.sha256) origenes[it.id] = { publicado: d.sha256, origen: huellaArchivo };
    anota(`✔ ${it.nombre}: ${d.tipo} ${info.version}`);
    return { build: aBuild({ ...d, version: info.version }, extra), ultima: info.ultima };
  } catch (err) {
    if (err.ultima === undefined && info?.ultima) err.ultima = info.ultima;
    throw err;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// Descarga directa (el instalador oficial de Tacview, por ejemplo), con la versión que pone el mando.
async function desdeUrl(it, launcher, previo) {
  if (!/^https:\/\//.test(it.url || '')) throw new Error('falta la dirección de descarga (https)');
  if (!it.version) throw new Error('pon en el panel qué versión es');
  const preparado = launcher.assets.some((a) => a.name === `${it.id}.zip`);
  if (previo?.sha256 && preparado && previo.version === it.version && previo.origen === it.url && mismoModo(previo, it)) return previo;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'url-'));
  try {
    anota(`Descargando ${it.url}…`);
    const res = await fetch(it.url, { redirect: 'follow' });
    if (!res.ok) throw new Error(`no se pudo descargar (HTTP ${res.status})`);
    const nombre = limpiarNombre(nombreDeCabecera(res.headers.get('content-disposition')) || decodeURIComponent(new URL(res.url).pathname.split('/').pop() || 'archivo.zip'));
    const archivo = path.join(tmp, nombre);
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(archivo));
    const d = await empaquetar(archivo, nombre, it, launcher, tmp);
    anota(`✔ ${it.nombre}: ${d.tipo} ${it.version}`);
    return aBuild({ ...d, version: it.version }, { actualizado: new Date().toISOString(), origen: it.url });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// Un archivo subido desde el panel (está en MinIO): pasa a la release «skins» como uno más.
async function recogerSubida(it, origen) {
  if (!/^https:\/\//.test(it.subida.url || '')) throw new Error('la subida no tiene una dirección válida');
  const nombre = limpiarNombre(it.subida.nombre);
  // Si otra pieza ya tiene un archivo con ese nombre, este lleva delante su id.
  const ajeno = origen.assets.some((a) => a.name === nombre && a.name !== it.asset);
  const nombreAsset = ajeno ? `${it.id}--${nombre}` : nombre;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'subida-'));
  try {
    anota(`Recogiendo la subida del panel: ${it.subida.nombre}…`);
    const archivo = path.join(tmp, nombreAsset);
    await bajar(it.subida.url, archivo);
    if (it.subida.tamano && fs.statSync(archivo).size !== Number(it.subida.tamano)) throw new Error('la subida está incompleta');
    return await subirAsset(origen, archivo, nombreAsset);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function borrarAsset(release, nombre) {
  const a = release.assets.find((x) => x.name === nombre);
  if (!a) return;
  await api(`/repos/${REPO}/releases/assets/${a.id}`, { method: 'DELETE' });
  release.assets = release.assets.filter((x) => x.id !== a.id);
}

async function procesarItem(it, origen, launcher, usadosEnOrigen, aprobacion) {
  const r = { id: it.id, ok: false };
  const previo = it.build || null;
  let nuevoAsset = null;
  try {
    if (it.subida) {
      nuevoAsset = await recogerSubida(it, origen);
      r.subida = it.subida.url;
      r.asset = nuevoAsset.name;
      it = { ...it, origen: 'archivo', asset: nuevoAsset.name };
    }
    if (it.origen === 'archivo') {
      r.build = await desdeArchivo(it, origen, launcher, previo);
    } else if (it.origen === 'github' || it.origen === 'drive') {
      const d = await desdeExterno(it, launcher, previo, aprobacion);
      r.build = d.build;
      r.ultimaVersion = d.ultima ?? null;
    } else if (it.origen === 'url') {
      r.build = await desdeUrl(it, launcher, previo);
    } else {
      throw new Error(`no se sabe de dónde sale (${it.origen})`);
    }
    r.ok = true;
    // El archivo que había antes en «skins» sobra si ya no lo usa nadie.
    if (nuevoAsset && it.assetAnterior && it.assetAnterior !== nuevoAsset.name && !usadosEnOrigen.has(it.assetAnterior)) {
      await borrarAsset(origen, it.assetAnterior);
      anota(`Retirado de «Skins y mods» el archivo anterior: ${it.assetAnterior}`);
    }
  } catch (err) {
    r.error = String(err.message || err).slice(0, 1900);
    if (err.ultima) r.ultimaVersion = err.ultima;
    anota(`✖ ${it.nombre}: ${r.error}`);
    // Una subida que no vale no se queda en la release: el mando sube otra.
    if (nuevoAsset && nuevoAsset.name !== it.assetAnterior) await borrarAsset(origen, nuevoAsset.name).catch(() => {});
  }
  return r;
}

// Los launcher antiguos (hasta 1.7.2) leen manifest.json del repositorio: se sigue
// escribiendo, con lo publicado, igual que antes.
function entradaManifest(it, b) {
  const aviones = (b.avionCarpeta || '').split(', ').filter(Boolean);
  return {
    id: it.id,
    nombre: it.nombre,
    tipo: b.tipo,
    avion: it.aeronave || aviones.map((a) => AVIONES[a] || a).join(', '),
    avionCarpeta: b.avionCarpeta || '',
    destino: b.destino || '.',
    version: b.version,
    actualizado: b.actualizado || '',
    origen: b.origen || '',
    url: b.url,
    sha256: b.sha256,
    tamano: b.tamano,
    descripcion: it.descripcion || '',
    obligatorio: Boolean(it.obligatorio),
    ...(b.ejecutable ? { ejecutable: b.ejecutable } : {}),
  };
}

// Con el cron de cada 10 minutos: ¿hay algo que hacer? Se compara lo que pide la web
// con lo que pedía en el último intento (hangar-huellas.json). Sin cambios no se instala
// 7-Zip ni se repasa GitHub: eso queda para la pasada completa de cada 6 horas, que
// también reintenta lo que falló.
const huella = (it) => JSON.stringify([it.origen, it.asset, it.version, it.url, it.github, it.archivo, it.instalador, it.ejecutable, it.avion, it.subida?.url || null]);

function leerHuellas() {
  try { return JSON.parse(fs.readFileSync(ARCHIVO_HUELLAS, 'utf8')); } catch { return {}; }
}

function hayTrabajo(items) {
  const antes = leerHuellas();
  return items.filter((it) => antes[it.id] !== huella(it) && (it.subida || it.asset || it.version || it.url || it.github));
}

// Mods de GitHub o Drive cuyo autor ha sacado otra versión que la publicada, o ha cambiado su archivo: también es
// trabajo: se apunta en pendientes.json o, si ya está aprobada, se publica.
async function versionesNuevas(items, aprobacion) {
  const nuevas = [];
  for (const it of items) {
    if (it.origen !== 'github' && it.origen !== 'drive') continue;
    try {
      if (await hayNueva(it, aprobacion)) nuevas.push(it);
    } catch (err) {
      console.log(`No se pudo mirar la versión de ${it.id}: ${err.message || err}`);
    }
  }
  return nuevas;
}

async function main() {
  const { items } = await web('');
  const pendientes = leerJson(ARCHIVO_PENDIENTES);
  const origenes = leerJson(ARCHIVO_ORIGENES);
  const aprobacion = { aprobados: leerJson(ARCHIVO_APROBADOS), pendientes, origenes };
  if (process.argv.includes('--comprobar')) {
    const trabajo = [...new Set([...hayTrabajo(items), ...(await versionesNuevas(items, aprobacion))])];
    console.log(trabajo.length ? `Pendientes: ${trabajo.map((i) => i.id).join(', ')}` : 'Nada nuevo en la web');
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `trabajo=${trabajo.length ? 'true' : 'false'}\n`);
    return;
  }

  const origen = await obtenerRelease(TAG_ORIGEN, 'Skins y mods', 'Skins y mods del launcher (.zip, .rar o .7z).');
  const launcher = await obtenerRelease(TAG_LAUNCHER, 'Archivos del launcher (automático, no tocar)', 'Generado automáticamente.');
  await vaciarBandeja(origen);
  await rescatarAjenos(launcher, origen);

  // Lo que usa cada pieza en «skins» antes de procesar (una subida puede sustituirlo).
  const usadosEnOrigen = new Set(items.filter((i) => i.origen === 'archivo' && i.asset && !i.subida).map((i) => i.asset));
  const resultados = [];
  for (const it of items) {
    if (it.origen === 'archivo' && !it.asset && !it.subida) continue; // ficha sin archivo todavía
    resultados.push(await procesarItem({ ...it, assetAnterior: it.origen === 'archivo' ? it.asset : null }, origen, launcher, usadosEnOrigen, aprobacion));
  }

  // Cada pieza con su build (el nuevo o, si ha fallado, el que ya tenía).
  const porId = new Map(items.map((i) => [i.id, i]));
  const conBuild = resultados.map((r) => ({ it: porId.get(r.id), r, b: r.build || porId.get(r.id).build })).filter((x) => x.b?.url);

  // Lista de archivos y «muestra» de cada una (para reconocer lo que el piloto ya tiene).
  const entradas = conBuild.map(({ it, b }) => entradaManifest(it, b));
  await asegurarListas(entradas);
  for (const [i, { r }] of conBuild.entries()) {
    if (r.ok && r.build) r.build = { ...r.build, ...(entradas[i].muestra ? { muestra: entradas[i].muestra } : {}) };
  }

  // Los zips de «skins-launcher» que ya no son de ninguna pieza.
  const vivos = new Set(conBuild.map(({ it }) => `${it.id}.zip`));
  for (const a of [...launcher.assets]) {
    if (!vivos.has(a.name)) {
      await borrarAsset(launcher, a.name);
      anota(`Retirado: ${a.name}`);
    }
  }

  // Archivos de «skins» sin ficha en la web: salen en el panel para hacérsela.
  const conFicha = new Set(resultados.map((r) => r.asset).concat(items.filter((i) => i.origen === 'archivo').map((i) => i.asset)).filter(Boolean));
  const huerfanos = origen.assets.map((a) => a.name).filter((n) => EXTENSIONES.test(n) && !conFicha.has(n));

  await web('/resultado', { method: 'POST', body: JSON.stringify({ resultados, huerfanos }) });

  const publicadas = conBuild.map(({ it }, i) => (it.publicado ? entradas[i] : null)).filter(Boolean)
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  const instaladores = publicadas.filter((m) => m.tipo === 'instalador');
  const normales = publicadas.filter((m) => m.tipo !== 'instalador');
  fs.writeFileSync(ARCHIVO_MANIFEST, JSON.stringify({ mods: normales, instaladores }, null, 2) + '\n');
  fs.writeFileSync(ARCHIVO_HUELLAS, JSON.stringify(Object.fromEntries(items.map((it) => [it.id, huella(it)])), null, 2) + '\n');
  // Lo que ya no viene de GitHub o Drive no espera nada.
  const externos = new Set(items.filter((i) => i.origen === 'github' || i.origen === 'drive').map((i) => i.id));
  for (const estado of [pendientes, origenes]) for (const id of Object.keys(estado)) if (!externos.has(id)) delete estado[id];
  fs.writeFileSync(ARCHIVO_PENDIENTES, JSON.stringify(pendientes, null, 2) + '\n');
  fs.writeFileSync(ARCHIVO_ORIGENES, JSON.stringify(origenes, null, 2) + '\n');
  anota(`manifest.json: ${normales.length} skin(s)/mod(s) y ${instaladores.length} instalador(es). ${huerfanos.length} archivo(s) sin ficha.`);
  await cerrarIssuesViejas();
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Skins y mods\n\n${resumen.map((l) => `- ${l}`).join('\n')}\n`);
  }
}

// Lista de archivos de cada skin o mod (ruta, tamaño y huella), para que el launcher
// reconozca lo que un piloto ya tiene en Saved Games y no lo vuelva a descargar.
function todosLosArchivos(dir, base = dir) {
  const salida = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) salida.push(...todosLosArchivos(abs, base));
    else if (e.isFile()) salida.push(path.relative(base, abs).split(path.sep).join('/'));
  }
  return salida;
}

// [ruta, tamaño, inicio del sha256] de cada archivo.
const huellasDe = (dir) => todosLosArchivos(dir).sort().map((rel) => {
  const abs = path.join(dir, rel);
  return [rel, fs.statSync(abs).size, sha256(abs).slice(0, 20)];
});

async function calcularLista(m) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lista-'));
  try {
    const zip = path.join(tmp, 'm.zip');
    const res = await fetch(m.url);
    if (!res.ok) throw new Error(`no se pudo descargar (HTTP ${res.status})`);
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(zip));
    if (m.sha256 && sha256(zip) !== m.sha256) throw new Error('el zip no coincide con el manifest');
    const dir = path.join(tmp, 'x');
    execFileSync('7z', ['x', '-y', '-p-', `-o${dir}`, zip], { stdio: 'ignore' });
    const archivos = huellasDe(dir);
    return { version: m.version, sha256: m.sha256, archivos };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function asegurarListas(mods) {
  fs.mkdirSync(DIR_LISTAS, { recursive: true });
  const vivas = new Set();
  for (const m of mods) {
    delete m.muestra;
    if (m.tipo === 'instalador') continue;
    const archivo = path.join(DIR_LISTAS, `${m.id}.json`);
    vivas.add(`${m.id}.json`);
    let lista = null;
    try { lista = JSON.parse(fs.readFileSync(archivo, 'utf8')); } catch { /* aún no existe */ }
    if (!lista || lista.version !== m.version || lista.sha256 !== m.sha256) {
      try {
        lista = await calcularLista(m);
        fs.writeFileSync(archivo, JSON.stringify(lista) + '\n');
        anota(`Lista de archivos: ${m.nombre} (${lista.archivos.length})`);
      } catch (err) {
        anota(`✖ Lista de archivos de ${m.nombre}: ${err.message}`);
        continue;
      }
    }
    if (!lista.archivos.length) continue;
    const grande = lista.archivos.reduce((a, b) => (b[1] > a[1] ? b : a));
    m.muestra = { ruta: grande[0], tamano: grande[1] };
  }
  for (const f of fs.readdirSync(DIR_LISTAS)) if (!vivas.has(f)) fs.rmSync(path.join(DIR_LISTAS, f));
}

// Antes los fallos y las versiones por aprobar se avisaban en Issues; ahora salen en
// Admin › Hangar. Las que quedaran abiertas se cierran.
async function cerrarIssuesViejas() {
  for (const etiqueta of ['aviso-skins', 'por-aprobar']) {
    const abiertas = (await api(`/repos/${REPO}/issues?labels=${etiqueta}&state=open`)) || [];
    for (const i of abiertas) {
      await api(`/repos/${REPO}/issues/${i.number}/comments`, { method: 'POST', body: JSON.stringify({ body: 'Esto ya se lleva desde la web: Admin › Hangar.' }) });
      await api(`/repos/${REPO}/issues/${i.number}`, { method: 'PATCH', body: JSON.stringify({ state: 'closed' }) });
    }
  }
}

if (require.main === module) {
  main().catch((err) => { console.error(err); process.exit(1); });
}

module.exports = { planificar, versionPropia, sigueIgual, estaAprobado, enEspera, cambiosDeCodigo, hayNueva, desdeExterno, pedirConReintentos, adivinarAvion, slug, nombreBonito, listar, listarArchivo, coincide, idDrive, nombreDeCabecera };
