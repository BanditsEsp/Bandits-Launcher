#!/usr/bin/env node
// Lo ejecuta GitHub Actions (workflow "Skins y mods"). Nadie tiene que tocarlo a mano.
//
// Los administradores suben sus archivos (.zip, .rar o .7z, como vengan) a la release
// «Skins y mods» (tag "skins"). Este script:
//   1. Abre cada archivo y averigua qué es:
//      - una o varias skins (carpetas con description.lua), y de qué avión;
//      - o un mod que ya trae las carpetas de Saved Games\DCS (Mods/, Kneeboard/, Scripts/…).
//   2. Fabrica un .zip ordenado (Liveries/<avión>/<skin>/…) y lo guarda en la release
//      interna «skins-launcher», que es lo que descargan los launchers.
//   3. Escribe manifest.json con la lista y la huella sha256 de cada zip.
//
// Si no consigue saber el avión de una skin, se lo puedes decir en skins.json:
//   { "Mi.skin.rar": { "avion": "C-130J-30", "nombre": "…", "descripcion": "…", "obligatorio": true } }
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
const ARCHIVO_CONFIG = path.join(RAIZ, 'skins.json');
const TAG_ORIGEN = 'skins';
const TAG_LAUNCHER = 'skins-launcher';
const EXTENSIONES = /\.(zip|rar|7z)$/i;
// Carpetas de Saved Games\DCS que se pueden instalar. Config/ y MissionEditor/ no, a propósito.
const CARPETAS_DCS = new Set(['Liveries', 'Mods', 'Scripts', 'Kneeboard', 'Missions', 'Sounds', 'Tracks']);

// Carpeta de Liveries de cada avión → nombre bonito para el launcher.
const AVIONES = {
  'FA-18C_hornet': 'F/A-18C Hornet',
  'F-16C_50': 'F-16C Viper',
  'C-130J-30': 'C-130J Super Hercules',
  'F-14B': 'F-14B Tomcat',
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

// Pistas en el description.lua (nombres de piezas del modelo) → carpeta del avión.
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
const fallos = [];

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

function adivinarAvion(descriptionLua) {
  for (const [re, avion] of PISTAS) if (re.test(descriptionLua)) return avion;
  return null;
}

// Decide cómo se instala el contenido extraído. Devuelve un plan de copia:
// { tipo, aviones, copias: [{ origen: carpeta dentro del archivo ('' = raíz), destino: carpeta en Saved Games\DCS ('' = raíz) }] }
function planificar(dir, nombreArchivo, config = {}) {
  const archivos = listar(dir);
  if (!archivos.length) throw new Error('está vacío');
  const primeras = new Set(archivos.map((a) => a.split('/')[0]));

  // a) Ya trae la estructura de Saved Games\DCS
  if ([...primeras].every((p) => CARPETAS_DCS.has(p))) {
    const soloSkins = primeras.size === 1 && primeras.has('Liveries');
    const aviones = [...new Set(archivos.filter((a) => a.startsWith('Liveries/')).map((a) => a.split('/')[1]))];
    return { tipo: soloSkins ? 'livery' : 'mod', aviones, copias: [{ origen: '', destino: '' }] };
  }
  if (primeras.has('Config') || primeras.has('MissionEditor')) throw new Error('trae la carpeta Config o MissionEditor, que no se permiten');

  // b) Skins: cada carpeta con description.lua es una skin
  const skins = archivos.filter((a) => a.split('/').pop().toLowerCase() === 'description.lua').map((a) => a.split('/').slice(0, -1));
  if (!skins.length) {
    throw new Error(`no encuentro ninguna skin (description.lua) ni carpetas de Saved Games\\DCS (${[...CARPETAS_DCS].join(', ')})`);
  }
  const copias = [];
  const aviones = new Set();
  for (const partes of skins) {
    const lua = fs.readFileSync(path.join(dir, ...partes, 'description.lua'), 'latin1');
    const padre = partes.length >= 2 ? partes[partes.length - 2] : null;
    const iLiveries = partes.indexOf('Liveries');
    const avion = config.avion
      || (iLiveries >= 0 && iLiveries < partes.length - 2 ? partes[iLiveries + 1] : null)
      || (padre && AVIONES[padre] ? padre : null)
      || adivinarAvion(lua)
      || padre;
    if (!avion) throw new Error('no sé de qué avión es la skin. Mete la skin dentro de una carpeta con el nombre del avión (p. ej. F-16C_50), o dilo en skins.json');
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

async function procesar(asset, config, releaseLauncher, id) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'skin-'));
  try {
    const original = path.join(tmp, asset.name);
    await descargar(asset, original);
    const extraido = path.join(tmp, 'x');
    try {
      execFileSync('7z', ['x', '-y', '-p-', `-o${extraido}`, original], { stdio: 'ignore' });
    } catch {
      throw new Error('no se pudo abrir el archivo (¿está dañado o tiene contraseña?)');
    }
    const plan = planificar(extraido, asset.name, config);
    const zip = path.join(tmp, `${id}.zip`);
    fabricarZip(extraido, plan, zip);
    const subido = await subirAsset(releaseLauncher, zip, `${id}.zip`);
    return { ...plan, sha256: sha256(zip), url: subido.browser_download_url, tamano: fs.statSync(zip).size };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function versionDe(asset) {
  const d = new Date(asset.updated_at);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}.${p(d.getUTCMonth() + 1)}.${p(d.getUTCDate())}.${p(d.getUTCHours())}${p(d.getUTCMinutes())}`;
}

async function main() {
  const origen = await obtenerRelease(TAG_ORIGEN, 'Skins y mods',
    'Aquí van las skins y mods que descarga el launcher (.zip, .rar o .7z).\n\nPara añadir uno: **Edit** (lápiz) → arrastra el archivo → espera a que suba → **Update release**. La lista se actualiza sola en un par de minutos.\n\nNo borres esta release.');
  const launcher = await obtenerRelease(TAG_LAUNCHER, 'Archivos del launcher (automático, no tocar)',
    'GitHub prepara aquí los archivos que descargan los launchers a partir de la release «Skins y mods». No hace falta tocar nada.');
  await vaciarBandeja(origen);

  // Limpieza única: la skin de prueba del 14/12/2026 (340 bytes) que se colaba una y otra vez.
  for (const a of origen.assets.filter((x) => x.name === 'Bandits-Prueba-Launcher.zip' && x.size === 340)) {
    await api(`/repos/${REPO}/releases/assets/${a.id}`, { method: 'DELETE' });
    origen.assets = origen.assets.filter((x) => x.id !== a.id);
    anota('Borrada la skin de prueba Bandits-Prueba-Launcher.zip');
  }

  const config = fs.existsSync(ARCHIVO_CONFIG) ? JSON.parse(fs.readFileSync(ARCHIVO_CONFIG, 'utf8')) : {};
  const anterior = fs.existsSync(ARCHIVO_MANIFEST) ? JSON.parse(fs.readFileSync(ARCHIVO_MANIFEST, 'utf8')) : { mods: [] };
  const previos = new Map((anterior.mods || []).map((m) => [m.id, m]));
  const mods = [];
  const usados = new Set();

  for (const asset of origen.assets.filter((a) => EXTENSIONES.test(a.name))) {
    let id = slug(asset.name.replace(EXTENSIONES, ''));
    while (usados.has(id)) id += '-2';
    usados.add(id);
    const cfg = config[asset.name] || {};
    const version = versionDe(asset);
    const previo = previos.get(id);
    const preparado = launcher.assets.find((a) => a.name === `${id}.zip`);
    const huellaCfg = JSON.stringify(cfg.avion || null);

    let datos;
    if (previo && previo.version === version && previo.origen === asset.name && previo.cfgAvion === huellaCfg && preparado && previo.sha256) {
      datos = { tipo: previo.tipo, aviones: previo.avionCarpeta ? previo.avionCarpeta.split(', ') : [], sha256: previo.sha256, url: previo.url, tamano: previo.tamano };
    } else {
      try {
        anota(`Procesando ${asset.name} (${(asset.size / 1048576).toFixed(0)} MB)…`);
        datos = await procesar(asset, cfg, launcher, id);
        anota(`✔ ${asset.name}: ${datos.tipo === 'mod' ? 'mod' : `skin de ${datos.aviones.join(', ')}`}`);
      } catch (err) {
        anota(`✖ ${asset.name}: ${err.message}. No se publica.`);
        fallos.push(`- **${asset.name}**: ${err.message}.`);
        continue;
      }
    }
    mods.push({
      id,
      nombre: cfg.nombre || nombreBonito(asset.name),
      tipo: datos.tipo,
      avion: datos.aviones.map((a) => AVIONES[a] || a).join(', '),
      avionCarpeta: datos.aviones.join(', '),
      cfgAvion: huellaCfg,
      destino: '.',
      version,
      actualizado: asset.updated_at,
      origen: asset.name,
      url: datos.url,
      sha256: datos.sha256,
      tamano: datos.tamano,
      descripcion: cfg.descripcion || '',
      obligatorio: Boolean(cfg.obligatorio),
    });
  }

  // Quitar los zips preparados de cosas que ya no están en «Skins y mods»
  for (const a of launcher.assets) {
    if (!mods.some((m) => `${m.id}.zip` === a.name)) {
      await api(`/repos/${REPO}/releases/assets/${a.id}`, { method: 'DELETE' });
      anota(`Retirado: ${a.name}`);
    }
  }

  mods.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  fs.writeFileSync(ARCHIVO_MANIFEST, JSON.stringify({ mods }, null, 2) + '\n');
  anota(`manifest.json: ${mods.length} skin(s)/mod(s) publicados.`);
  await avisarFallos();
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Skins y mods\n\n${resumen.map((l) => `- ${l}`).join('\n')}\n`);
  }
}

// Abre (o actualiza) una issue «⚠ Skins sin publicar» para que los administradores se enteren.
// Lleva la etiqueta "aviso-skins", que el launcher no muestra a los pilotos. Se cierra sola cuando todo va bien.
async function avisarFallos() {
  const ETIQUETA = 'aviso-skins';
  if (!(await api(`/repos/${REPO}/labels/${ETIQUETA}`))) {
    await api(`/repos/${REPO}/labels`, { method: 'POST', body: JSON.stringify({ name: ETIQUETA, color: 'd29922', description: 'Skins o mods que no se han podido publicar (no sale en el launcher)' }) });
  }
  const abiertas = (await api(`/repos/${REPO}/issues?labels=${ETIQUETA}&state=open`)) || [];
  if (!fallos.length) {
    for (const i of abiertas) {
      await api(`/repos/${REPO}/issues/${i.number}/comments`, { method: 'POST', body: JSON.stringify({ body: '✔ Ya se han publicado todas. Cierro el aviso.' }) });
      await api(`/repos/${REPO}/issues/${i.number}`, { method: 'PATCH', body: JSON.stringify({ state: 'closed' }) });
    }
    return;
  }
  const cuerpo = `Estos archivos de la release «Skins y mods» **no se han publicado** en el launcher:\n\n${fallos.join('\n')}\n\n`
    + '**Cómo arreglarlo:** si es una skin y no se sabe de qué avión es, mete la carpeta de la skin dentro de otra con el nombre del avión (p. ej. `F-16C_50`, `FA-18C_hornet`, `AH-64D_BLK_II`, `UH-1H`, `CH-47F`) y vuelve a subir el zip con el mismo nombre. O añade el avión en `skins.json`.\n\n'
    + '_Este aviso lo actualiza GitHub solo y se cierra cuando todo se publica bien._';
  if (abiertas.length) {
    if (abiertas[0].body !== cuerpo) await api(`/repos/${REPO}/issues/${abiertas[0].number}`, { method: 'PATCH', body: JSON.stringify({ body: cuerpo }) });
  } else {
    await api(`/repos/${REPO}/issues`, { method: 'POST', body: JSON.stringify({ title: '⚠ Skins o mods sin publicar', body: cuerpo, labels: [ETIQUETA] }) });
  }
}

if (require.main === module) {
  main().catch((err) => { console.error(err); process.exit(1); });
}

module.exports = { planificar, adivinarAvion, slug, nombreBonito };
