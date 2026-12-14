#!/usr/bin/env node
// Lo ejecuta GitHub Actions (workflow "Skins y mods"). Nadie tiene que tocarlo a mano.
//
// 1. Si hay zips en la carpeta subir-skins/ del repositorio, los sube a la release "skins".
// 2. Mira todos los .zip de la release "skins" y escribe manifest.json:
//    - huella sha256 de cada zip (para que los launchers comprueben la descarga)
//    - adónde va cada zip dentro de Saved Games\DCS, deducido de las carpetas del zip
// 3. Respeta lo que alguien haya editado a mano en manifest.json (nombre, descripción, obligatorio).
//
// Cómo tiene que ir el zip (cualquiera de estas dos formas):
//   a) Skin: comprime la CARPETA DEL AVIÓN, con la skin dentro:
//        F-16C_50/Bandits 2026/description.lua …        → va a Liveries/
//   b) Cualquier cosa: el zip trae las carpetas de Saved Games\DCS:
//        Liveries/FA-18C_hornet/Bandits/…   Mods/aircraft/…   Kneeboard/…   Scripts/…
const fs = require('fs');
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
const TAG = 'skins';
// Carpetas de Saved Games\DCS que se pueden instalar. Config/ y MissionEditor/ no, a propósito.
const CARPETAS_DCS = new Set(['Liveries', 'Mods', 'Scripts', 'Kneeboard', 'Missions', 'Sounds', 'Tracks']);

const resumen = [];
const anota = (t) => { console.log(t); resumen.push(t); };

async function api(ruta, opciones = {}) {
  const url = ruta.startsWith('http') ? ruta : `https://api.github.com${ruta}`;
  const res = await fetch(url, {
    ...opciones,
    headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/vnd.github+json', ...(opciones.headers || {}) },
  });
  if (res.status === 404 && !opciones.lanzar404) return null;
  if (!res.ok) throw new Error(`${opciones.method || 'GET'} ${url} → HTTP ${res.status}: ${await res.text()}`);
  return res.status === 204 ? true : res.json();
}

async function releaseSkins() {
  let r = await api(`/repos/${REPO}/releases/tags/${TAG}`);
  if (!r) {
    anota('Creando la release "skins"…');
    r = await api(`/repos/${REPO}/releases`, {
      method: 'POST',
      body: JSON.stringify({
        tag_name: TAG,
        name: 'Skins y mods',
        prerelease: true, // así no se confunde con las versiones del launcher
        body: 'Aquí van los .zip de skins y mods que descarga el launcher.\n\nPara añadir uno: **Edit** (lápiz) → arrastra el .zip → **Update release**. La lista se actualiza sola en un par de minutos.\n\nNo borres esta release.',
      }),
    });
  }
  return r;
}

async function vaciarBandeja(release) {
  if (!fs.existsSync(BANDEJA)) return false;
  const zips = fs.readdirSync(BANDEJA).filter((f) => f.toLowerCase().endsWith('.zip'));
  for (const nombre of zips) {
    const nombreAsset = nombre.replace(/[^\w.-]+/g, '.');
    const previo = release.assets.find((a) => a.name === nombreAsset);
    if (previo) await api(`/repos/${REPO}/releases/assets/${previo.id}`, { method: 'DELETE' });
    const datos = fs.readFileSync(path.join(BANDEJA, nombre));
    await api(`https://uploads.github.com/repos/${REPO}/releases/${release.id}/assets?name=${encodeURIComponent(nombreAsset)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/zip' },
      body: datos,
    });
    fs.rmSync(path.join(BANDEJA, nombre));
    anota(`Subido a la release: ${nombre}`);
  }
  return zips.length > 0;
}

function slug(texto) {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'mod';
}

function versionDe(asset) {
  // Cambia cada vez que se vuelve a subir un zip con el mismo nombre.
  const d = new Date(asset.updated_at);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}.${p(d.getUTCMonth() + 1)}.${p(d.getUTCDate())}.${p(d.getUTCHours())}${p(d.getUTCMinutes())}`;
}

// Decide adónde va el zip a partir de sus carpetas.
function deducirDestino(entradas) {
  const archivos = entradas
    .map((e) => e.replace(/\\/g, '/').replace(/^\.\//, ''))
    .filter((e) => e && !e.startsWith('__MACOSX/') && !e.endsWith('/'));
  if (!archivos.length) throw new Error('el zip está vacío');
  if (archivos.some((e) => e.split('/').includes('..') || e.startsWith('/'))) throw new Error('el zip tiene rutas no válidas');

  const primeras = new Set(archivos.map((e) => e.split('/')[0]));
  if ([...primeras].every((p) => CARPETAS_DCS.has(p))) {
    const soloSkins = primeras.size === 1 && primeras.has('Liveries');
    const aviones = [...new Set(archivos.filter((e) => e.startsWith('Liveries/')).map((e) => e.split('/')[1]))];
    return { destino: '.', tipo: soloSkins ? 'livery' : 'mod', avion: aviones.join(', ') };
  }

  const descripciones = archivos.filter((e) => e.split('/').pop().toLowerCase() === 'description.lua');
  if (descripciones.length && descripciones.every((e) => e.split('/').length === 3)) {
    const aviones = [...new Set(descripciones.map((e) => e.split('/')[0]))];
    return { destino: 'Liveries', tipo: 'livery', avion: aviones.join(', ') };
  }
  if (descripciones.length && descripciones.every((e) => e.split('/').length <= 2)) {
    throw new Error('es una skin sin la carpeta del avión. Mete la carpeta de la skin dentro de una carpeta con el nombre del avión (p. ej. F-16C_50) y comprime esa carpeta');
  }
  throw new Error(`no sé dónde instalarlo. Las carpetas de arriba del zip deben ser las de Saved Games\\DCS (${[...CARPETAS_DCS].join(', ')}) o la carpeta del avión con la skin dentro`);
}

async function analizar(asset) {
  const tmp = path.join(require('os').tmpdir(), `skin-${asset.id}.zip`);
  const res = await fetch(asset.url, { headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/octet-stream' } });
  if (!res.ok) throw new Error(`no se pudo descargar (HTTP ${res.status})`);
  const hash = crypto.createHash('sha256');
  await pipeline(Readable.fromWeb(res.body), async function* (fuente) {
    for await (const trozo of fuente) { hash.update(trozo); yield trozo; }
  }, fs.createWriteStream(tmp));
  const entradas = execFileSync('unzip', ['-Z1', tmp], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n');
  fs.rmSync(tmp, { force: true });
  return { sha256: hash.digest('hex'), ...deducirDestino(entradas) };
}

async function main() {
  const release = await releaseSkins();
  const subidos = await vaciarBandeja(release);
  const assets = subidos ? (await api(`/repos/${REPO}/releases/${release.id}`)).assets : release.assets;

  const anterior = fs.existsSync(ARCHIVO_MANIFEST) ? JSON.parse(fs.readFileSync(ARCHIVO_MANIFEST, 'utf8')) : { mods: [] };
  const previos = new Map((anterior.mods || []).map((m) => [m.id, m]));
  const mods = [];
  const usados = new Set();

  for (const asset of assets.filter((a) => a.name.toLowerCase().endsWith('.zip'))) {
    const base = asset.name.replace(/\.zip$/i, '');
    let id = slug(base);
    while (usados.has(id)) id += '-2';
    usados.add(id);
    const version = versionDe(asset);
    const previo = previos.get(id);
    const url = asset.browser_download_url;

    let datos;
    if (previo && previo.version === version && previo.url === url && previo.sha256 && previo.destino) {
      datos = { sha256: previo.sha256, destino: previo.destino, tipo: previo.tipo, avion: previo.avion };
    } else {
      try {
        datos = await analizar(asset);
        anota(`✔ ${asset.name}: ${datos.tipo === 'mod' ? 'mod' : 'skin'}${datos.avion ? ` de ${datos.avion}` : ''} → ${datos.destino === '.' ? 'Saved Games\\DCS' : datos.destino}`);
      } catch (err) {
        anota(`✖ ${asset.name}: ${err.message}. No se publica.`);
        continue;
      }
    }
    mods.push({
      id,
      nombre: previo?.nombre || base.replace(/[._]+/g, ' ').trim(),
      tipo: datos.tipo,
      avion: previo?.avion || datos.avion || '',
      destino: datos.destino,
      version,
      url,
      sha256: datos.sha256,
      tamano: asset.size,
      descripcion: previo?.descripcion || '',
      obligatorio: Boolean(previo?.obligatorio),
    });
  }

  for (const id of previos.keys()) if (!mods.some((m) => m.id === id)) anota(`Retirado: ${id} (ya no está en la release)`);
  mods.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  fs.writeFileSync(ARCHIVO_MANIFEST, JSON.stringify({ mods }, null, 2) + '\n');
  anota(`manifest.json: ${mods.length} skin(s)/mod(s) publicados.`);

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Skins y mods\n\n${resumen.map((l) => `- ${l}`).join('\n')}\n`);
  }
}

if (require.main === module) {
  main().catch((err) => { console.error(err); process.exit(1); });
}

module.exports = { deducirDestino, slug };
