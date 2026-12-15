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
const ARCHIVO_CONFIG = path.join(RAIZ, 'skins.json');
const ARCHIVO_FUENTES = path.join(RAIZ, 'fuentes.json');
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

function adivinarAvion(descriptionLua) {
  for (const [re, avion] of PISTAS) if (re.test(descriptionLua)) return avion;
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
    if (!/^(Mods|Liveries|Scripts|Kneeboard|Missions|Sounds|Tracks)\/[^.]/.test(config.destino) || config.destino.includes('..')) throw new Error('destino no válido en skins.json');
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

  const skins = archivos.filter((a) => a.split('/').pop().toLowerCase() === 'description.lua').map((a) => a.split('/').slice(0, -1));
  if (!skins.length) {
    throw new Error('no contiene ninguna skin ni carpetas de Saved Games\\DCS');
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
    if (!avion) throw new Error('no se reconoce el avión (ponlo en skins.json o mete la skin en una carpeta con el nombre del avión)');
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
    .split('\n').filter((l) => l.startsWith('Path = ')).map((l) => l.slice(7).replace(/\\/g, '/'));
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

// Las fuentes externas solo se publican en la versión aprobada en fuentes.json ("version").
// Si el autor saca otra, se avisa en una Issue y no cambia nada hasta que se apruebe.
const porAprobar = [];

async function obtenerFuente(f, tmp, previo, launcher, id) {
  const nombreF = f.nombre || f.github || f.drive;
  if (f.github) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(f.github)) throw new Error('"github" debe ser usuario/repositorio');
    const ultima = await api(`/repos/${f.github}/releases/latest`);
    if (!ultima) throw new Error(`no hay releases en ${f.github}`);
    if (!f.version) {
      porAprobar.push(`- **${nombreF}**: para publicarlo pon \`"version": "${ultima.tag_name}"\` en fuentes.json.`);
      throw new Error('sin aprobar');
    }
    if (ultima.tag_name !== f.version) {
      porAprobar.push(`- **${nombreF}**: hay versión nueva \`${ultima.tag_name}\` (publicada: \`${f.version}\`). Revísala en https://github.com/${f.github}/releases y, si está bien, cambia \`"version"\` en fuentes.json.`);
    }
    const rel = ultima.tag_name === f.version ? ultima : await api(`/repos/${f.github}/releases/tags/${encodeURIComponent(f.version)}`);
    if (!rel) throw new Error(`no existe la versión ${f.version} en ${f.github}`);
    const asset = rel.assets.find((a) => (f.archivo ? coincide(a.name, f.archivo) : EXTENSIONES.test(a.name)));
    if (!asset) throw new Error(`no hay ningún ${f.archivo || 'zip'} en la última release de ${f.github}`);
    const info = { nombre: asset.name, version: rel.tag_name, actualizado: rel.published_at || asset.updated_at, origen: `${f.github}/${asset.name}`, urlDirecta: asset.browser_download_url };
    if (previo && previo.version === info.version && previo.origen === info.origen && previo.sha256
      && (previo.url === info.urlDirecta || launcher.assets.some((a) => a.name === `${id}.zip`))) return { ...info, reutilizar: true };
    anota(`Descargando ${info.origen} (${(asset.size / 1048576).toFixed(0)} MB)…`);
    const archivo = path.join(tmp, asset.name);
    const res = await fetch(asset.browser_download_url);
    if (!res.ok) throw new Error(`no se pudo descargar (HTTP ${res.status})`);
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(archivo));
    return { ...info, archivo };
  }
  if (f.drive) {
    const idD = idDrive(f.drive);
    if (!idD) throw new Error('enlace de Drive no válido');
    const prueba = await pedirDrive(idD, { headers: { Range: 'bytes=0-0' } });
    const total = Number(((prueba.headers.get('content-range') || '').split('/')[1]) || prueba.headers.get('content-length') || 0);
    const nombre = nombreDeCabecera(prueba.headers.get('content-disposition')) || `${idD}.zip`;
    const modificado = prueba.headers.get('last-modified') || '';
    await prueba.body?.cancel().catch(() => {});
    const version = `${total}${modificado ? `-${new Date(modificado).getTime()}` : ''}`;
    const info = { nombre, version, origen: `drive:${idD}/${nombre}`, urlDirecta: null };
    if (version !== f.version) {
      const aprobar = `cambia \`"version"\` en fuentes.json a \`"${version}"\``;
      porAprobar.push(f.version
        ? `- **${nombreF}**: el archivo de Drive ha cambiado (${nombre}, ${(total / 1048576).toFixed(0)} MB). Si es una actualización buena, ${aprobar}.`
        : `- **${nombreF}**: para publicarlo, ${aprobar}.`);
      const sigue = previo && previo.version === f.version && previo.sha256 && launcher.assets.some((a) => a.name === `${id}.zip`);
      if (sigue) return { ...info, version: previo.version, origen: previo.origen, actualizado: previo.actualizado, reutilizar: true };
      throw new Error('sin aprobar');
    }
    if (previo && previo.version === version && previo.origen === info.origen && previo.sha256 && launcher.assets.some((a) => a.name === `${id}.zip`)) {
      return { ...info, actualizado: previo.actualizado, reutilizar: true };
    }
    anota(`Descargando de Drive ${nombre} (${(total / 1048576).toFixed(0)} MB)…`);
    const res = await pedirDrive(idD);
    const archivo = path.join(tmp, nombre.replace(/[\\/:*?"<>|]/g, '_'));
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(archivo));
    return { ...info, actualizado: modificado ? new Date(modificado).toISOString() : new Date().toISOString(), archivo };
  }
  throw new Error('falta "github" o "drive"');
}

async function procesarExterno(f, launcher, id, previo) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'externo-'));
  try {
    const info = await obtenerFuente(f, tmp, previo, launcher, id);
    const base = { version: info.version, actualizado: info.actualizado, origen: info.origen };
    if (info.reutilizar) {
      return { ...base, tipo: previo.tipo, aviones: previo.avionCarpeta ? previo.avionCarpeta.split(', ') : [], url: previo.url, sha256: previo.sha256, tamano: previo.tamano, destino: previo.destino, ejecutable: previo.ejecutable };
    }
    const archivo = info.archivo;
    const esZip = /\.zip$/i.test(info.nombre);
    const subir = async (ruta) => {
      const subido = await subirAsset(launcher, ruta, `${id}.zip`);
      return { url: subido.browser_download_url, sha256: sha256(ruta), tamano: fs.statSync(ruta).size };
    };
    const directo = () => ({ url: info.urlDirecta, sha256: sha256(archivo), tamano: fs.statSync(archivo).size });

    if (f.tipo === 'instalador') {
      const exe = String(f.ejecutable || '').replace(/\\/g, '/');
      if (!/\.exe$/i.test(exe) || exe.includes('..') || exe.startsWith('/')) throw new Error('falta "ejecutable" (ruta del .exe dentro del zip)');
      if (!esZip) throw new Error('los instaladores tienen que venir en .zip');
      if (!listarArchivo(archivo).includes(exe)) throw new Error(`no se encuentra ${exe} dentro del zip`);
      return { ...base, ...(info.urlDirecta ? directo() : await subir(archivo)), tipo: 'instalador', aviones: [], destino: '.', ejecutable: exe };
    }

    const extraido = path.join(tmp, 'x');
    execFileSync('7z', ['x', '-y', '-p-', `-o${extraido}`, archivo], { stdio: 'ignore' });
    const plan = planificar(extraido, info.nombre, f);
    const c = plan.copias[0];
    if (info.urlDirecta && esZip && plan.copias.length === 1) {
      if (c.origen === '' && c.destino === '') return { ...base, ...directo(), tipo: plan.tipo, aviones: plan.aviones, destino: '.' };
      if (c.origen && !c.origen.includes('/') && c.destino.endsWith(`/${c.origen}`) && listar(extraido).every((a) => a.startsWith(`${c.origen}/`))) {
        return { ...base, ...directo(), tipo: plan.tipo, aviones: plan.aviones, destino: c.destino.slice(0, -(c.origen.length + 1)) };
      }
    }
    const zip = path.join(tmp, `${id}.zip`);
    fabricarZip(extraido, plan, zip);
    return { ...base, ...(await subir(zip)), tipo: plan.tipo, aviones: plan.aviones, destino: '.' };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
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
      throw new Error('no se pudo abrir el archivo');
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
    'Skins y mods del launcher (.zip, .rar o .7z).');
  const launcher = await obtenerRelease(TAG_LAUNCHER, 'Archivos del launcher (automático, no tocar)',
    'Generado automáticamente.');
  await vaciarBandeja(origen);
  await rescatarAjenos(launcher, origen);

  for (const a of origen.assets.filter((x) => x.name === 'Bandits-Prueba-Launcher.zip' && x.size === 340)) {
    await api(`/repos/${REPO}/releases/assets/${a.id}`, { method: 'DELETE' });
    origen.assets = origen.assets.filter((x) => x.id !== a.id);
    anota('Borrada la skin de prueba Bandits-Prueba-Launcher.zip');
  }

  const config = fs.existsSync(ARCHIVO_CONFIG) ? JSON.parse(fs.readFileSync(ARCHIVO_CONFIG, 'utf8')) : {};
  const anterior = fs.existsSync(ARCHIVO_MANIFEST) ? JSON.parse(fs.readFileSync(ARCHIVO_MANIFEST, 'utf8')) : { mods: [] };
  const previos = new Map([...(anterior.mods || []), ...(anterior.instaladores || [])].map((m) => [m.id, m]));
  const mods = [];
  const usados = new Set();

  for (const asset of origen.assets.filter((a) => EXTENSIONES.test(a.name))) {
    let id = slug(asset.name.replace(EXTENSIONES, ''));
    while (usados.has(id)) id += '-2';
    usados.add(id);
    const cfg = config[asset.name] || {};
    const previo = previos.get(id);
    // La versión solo cambia si se vuelve a subir el archivo («subido» es la fecha del asset que se procesó).
    // Así, copiar los archivos a otro repo no obliga a los pilotos a descargarlo todo otra vez.
    const version = previo && previo.origen === asset.name && previo.subido === asset.updated_at ? previo.version : versionDe(asset);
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
      actualizado: version === previo?.version ? previo.actualizado : asset.updated_at,
      subido: asset.updated_at,
      origen: asset.name,
      url: datos.url,
      sha256: datos.sha256,
      tamano: datos.tamano,
      descripcion: cfg.descripcion || '',
      obligatorio: Boolean(cfg.obligatorio),
    });
  }

  const fuentes = fs.existsSync(ARCHIVO_FUENTES) ? JSON.parse(fs.readFileSync(ARCHIVO_FUENTES, 'utf8')) : [];
  for (const f of fuentes) {
    let id = slug(f.nombre || f.github || idDrive(f.drive) || 'externo');
    while (usados.has(id)) id += '-2';
    usados.add(id);
    try {
      const d = await procesarExterno(f, launcher, id, previos.get(id));
      if (d.version !== previos.get(id)?.version) anota(`✔ ${f.nombre || f.github}: ${d.tipo}${d.aviones.length ? ` de ${d.aviones.join(', ')}` : ''}`);
      mods.push({
        id,
        nombre: f.nombre || f.github || d.origen.split('/').pop().replace(EXTENSIONES, ''),
        tipo: d.tipo,
        avion: d.aviones.map((a) => AVIONES[a] || a).join(', '),
        avionCarpeta: d.aviones.join(', '),
        destino: d.destino,
        version: d.version,
        actualizado: d.actualizado,
        origen: d.origen,
        url: d.url,
        sha256: d.sha256,
        tamano: d.tamano,
        descripcion: f.descripcion || '',
        obligatorio: Boolean(f.obligatorio),
        ...(d.ejecutable ? { ejecutable: d.ejecutable } : {}),
      });
    } catch (err) {
      anota(`✖ ${f.nombre || f.github || f.drive}: ${err.message}`);
      if (err.message === 'sin aprobar') continue;
      fallos.push(`- **${f.nombre || f.github || f.drive}**: ${err.message}.`);
      const previo = previos.get(id);
      if (previo) mods.push(previo);
    }
  }

  for (const a of launcher.assets) {
    if (!mods.some((m) => `${m.id}.zip` === a.name)) {
      await api(`/repos/${REPO}/releases/assets/${a.id}`, { method: 'DELETE' });
      anota(`Retirado: ${a.name}`);
    }
  }

  mods.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  await asegurarListas(mods);
  const instaladores = mods.filter((m) => m.tipo === 'instalador');
  const normales = mods.filter((m) => m.tipo !== 'instalador');
  fs.writeFileSync(ARCHIVO_MANIFEST, JSON.stringify({ mods: normales, instaladores }, null, 2) + '\n');
  anota(`manifest.json: ${normales.length} skin(s)/mod(s) y ${instaladores.length} instalador(es).`);
  await avisarFallos();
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
    const archivos = todosLosArchivos(dir).sort().map((rel) => {
      const abs = path.join(dir, rel);
      return [rel, fs.statSync(abs).size, sha256(abs).slice(0, 20)];
    });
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

async function avisarFallos() {
  await avisar('aviso-skins', 'd29922', 'Skins o mods con errores', '⚠ Skins o mods sin publicar', 'No se han podido publicar:', fallos);
  await avisar('por-aprobar', '1d76db', 'Versiones nuevas de mods externos', '🔒 Mods externos por aprobar',
    'Estas versiones NO están en el launcher hasta que las apruebes en fuentes.json. Los pilotos siguen con la versión que ya estaba.', porAprobar);
}

async function avisar(ETIQUETA, color, descripcion, titulo, encabezado, lineas) {
  if (!(await api(`/repos/${REPO}/labels/${ETIQUETA}`))) {
    await api(`/repos/${REPO}/labels`, { method: 'POST', body: JSON.stringify({ name: ETIQUETA, color, description: descripcion }) });
  }
  const abiertas = (await api(`/repos/${REPO}/issues?labels=${ETIQUETA}&state=open`)) || [];
  if (!lineas.length) {
    for (const i of abiertas) {
      await api(`/repos/${REPO}/issues/${i.number}/comments`, { method: 'POST', body: JSON.stringify({ body: 'Resuelto.' }) });
      await api(`/repos/${REPO}/issues/${i.number}`, { method: 'PATCH', body: JSON.stringify({ state: 'closed' }) });
    }
    return;
  }
  const cuerpo = `${encabezado}\n\n${lineas.join('\n')}`;
  if (abiertas.length) {
    if (abiertas[0].body !== cuerpo) await api(`/repos/${REPO}/issues/${abiertas[0].number}`, { method: 'PATCH', body: JSON.stringify({ body: cuerpo }) });
  } else {
    await api(`/repos/${REPO}/issues`, { method: 'POST', body: JSON.stringify({ title: titulo, body: cuerpo, labels: [ETIQUETA] }) });
  }
}

if (require.main === module) {
  main().catch((err) => { console.error(err); process.exit(1); });
}

module.exports = { planificar, adivinarAvion, slug, nombreBonito, listar, listarArchivo, coincide, idDrive, nombreDeCabecera };
