const { extrasHangar } = require('./hangar');

const RE_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function urlBase(config) {
  if (config.urlBase) return config.urlBase.replace(/\/$/, '');
  return `https://raw.githubusercontent.com/${config.repoSkins}/${config.rama || 'main'}`;
}

async function leerJson(url) {
  const res = await fetch(`${url}?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`No se pudo leer ${url} (HTTP ${res.status})`);
  return res.json();
}

async function leerArchivo(config, nombre) {
  if (!config.urlBase && config.repoSkins) {
    try {
      const api = config.apiGithub || 'https://api.github.com';
      const res = await fetch(`${api}/repos/${config.repoSkins}/contents/${nombre}?ref=${config.rama || 'main'}`, {
        headers: { Accept: 'application/vnd.github.raw+json' },
        cache: 'no-store',
      });
      if (res.ok) return await res.json();
      if (res.status === 404) throw new Error(`No existe ${nombre}`);
    } catch (err) {
      if (/No existe/.test(err.message)) throw err;
    }
  }
  return leerJson(`${urlBase(config)}/${nombre}`);
}

function destinoValido(destino) {
  if (destino === '.') return true;
  if (typeof destino !== 'string' || !destino.trim()) return false;
  const partes = destino.split(/[\\/]+/);
  if (/^[a-zA-Z]:/.test(destino) || destino.startsWith('/') || destino.startsWith('\\')) return false;
  return !partes.some((p) => p === '..' || p === '.');
}

function rutaSegura(rel) {
  return typeof rel === 'string' && rel.length > 0 && rel.length < 400
    && !/^[\\/]|^[a-z]:|\0/i.test(rel) && !rel.split(/[\\/]/).includes('..');
}

// Lista de archivos de una skin o mod: [ruta, tamaño, inicio del sha256].
async function obtenerLista(config, mod) {
  const datos = await leerJson(`${urlBase(config)}/listas/${mod.id}.json`);
  if (!datos || datos.version !== mod.version || !Array.isArray(datos.archivos)) return null;
  const archivos = [];
  for (const a of datos.archivos) {
    if (!Array.isArray(a) || !rutaSegura(a[0]) || !(Number(a[1]) >= 0) || !/^[0-9a-f]{16,64}$/.test(a[2] || '')) return null;
    archivos.push([a[0], Number(a[1]), a[2]]);
  }
  return { version: datos.version, archivos };
}

function validarManifest(datos) {
  const errores = [];
  const mods = [...(Array.isArray(datos?.mods) ? datos.mods : []), ...(Array.isArray(datos?.instaladores) ? datos.instaladores : [])];
  const vistos = new Set();
  const validos = [];
  for (const m of mods) {
    const nombre = m?.nombre || m?.id || '(sin nombre)';
    if (!m || !RE_ID.test(m.id || '')) { errores.push(`${nombre}: id inválido (usa minúsculas, números y guiones)`); continue; }
    if (vistos.has(m.id)) { errores.push(`${m.id}: id repetido`); continue; }
    if (!destinoValido(m.destino)) { errores.push(`${m.id}: destino inválido`); continue; }
    if (typeof m.url !== 'string' || !/^https?:\/\//.test(m.url)) { errores.push(`${m.id}: url inválida`); continue; }
    if (!m.version) { errores.push(`${m.id}: falta version`); continue; }
    if (m.tipo === 'instalador' && !(typeof m.ejecutable === 'string' && /\.exe$/i.test(m.ejecutable) && !m.ejecutable.includes('..'))) { errores.push(`${m.id}: ejecutable no válido`); continue; }
    vistos.add(m.id);
    validos.push({
      id: m.id,
      nombre: String(m.nombre || m.id),
      tipo: ['mod', 'instalador'].includes(m.tipo) ? m.tipo : 'livery',
      ejecutable: m.tipo === 'instalador' && typeof m.ejecutable === 'string' && /\.exe$/i.test(m.ejecutable) && !m.ejecutable.includes('..') ? m.ejecutable.replace(/\\/g, '/') : null,
      avion: String(m.avion || ''),
      destino: m.destino.replace(/\\/g, '/'),
      version: String(m.version),
      url: m.url,
      sha256: typeof m.sha256 === 'string' ? m.sha256.toLowerCase() : null,
      tamano: Number(m.tamano) || 0,
      descripcion: String(m.descripcion || ''),
      obligatorio: Boolean(m.obligatorio),
      actualizado: typeof m.actualizado === 'string' ? m.actualizado : '',
      muestra: m.tipo !== 'instalador' && rutaSegura(m.muestra?.ruta) && Number(m.muestra?.tamano) > 0
        ? { ruta: m.muestra.ruta, tamano: Number(m.muestra.tamano) } : null,
      ...extrasHangar(m), // fotos, escuadrón, etiqueta, versión del autor… (los pone la web)
    });
  }
  return { mods: validos, errores };
}

async function obtenerManifest(config) {
  return validarManifest(await leerArchivo(config, 'manifest.json'));
}

function limpiarNoticias(lista) {
  return (Array.isArray(lista) ? lista : []).slice(0, 30).map((n) => ({
    titulo: String(n?.titulo || ''),
    fecha: String(n?.fecha || ''),
    texto: String(n?.texto || ''),
  }));
}

// CONTRIBUTOR: así ve GitHub, sin sesión, a los miembros de la organización que no la hacen pública
// (solo quien ya tiene commits aceptados en el repo). Los desconocidos son NONE y no salen.
const AUTORES_VALIDOS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR', 'CONTRIBUTOR']);
const fechaCorta = (iso) => new Date(iso).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });

function limpiarMarkdown(texto) {
  return String(texto || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/<img[^>]*>/gi, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#+\s*/gm, '')
    .replace(/\*\*|__/g, '')
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, 2000);
}

async function issuesAbiertas(config) {
  if (config.urlBase || !config.repoSkins) return [];
  const api = config.apiGithub || 'https://api.github.com';
  const res = await fetch(`${api}/repos/${config.repoSkins}/issues?state=open&sort=created&direction=desc&per_page=60`, {
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (!res.ok) throw new Error(`GitHub HTTP ${res.status}`);
  return res.json();
}

const conEtiqueta = (issues, etiqueta) => issues.filter((i) => (i.labels || []).some((l) => (l.name || l) === etiqueta));

function convertirIssues(issues) {
  return (Array.isArray(issues) ? issues : [])
    .filter((i) => !i.pull_request && AUTORES_VALIDOS.has(i.author_association))
    .map((i) => ({ titulo: String(i.title || ''), fecha: fechaCorta(i.created_at), texto: limpiarMarkdown(i.body) }));
}

async function obtenerNoticias(config) {
  const resultado = { launcher: [], escuadron: [], fallo: false };
  try {
    const issues = await issuesAbiertas(config);
    resultado.launcher.push(...convertirIssues(conEtiqueta(issues, 'launcher')));
    resultado.escuadron.push(...convertirIssues(conEtiqueta(issues, 'noticia')));
  } catch {
    resultado.fallo = true;
  }
  try {
    const datos = await leerJson(`${urlBase(config)}/news.json`);
    resultado.launcher.push(...limpiarNoticias(datos?.launcher));
    resultado.escuadron.push(...limpiarNoticias(datos?.noticias));
  } catch { /* no hay news.json */ }
  resultado.launcher = resultado.launcher.slice(0, 3); // solo las 3 últimas: las viejas desaparecen solas
  resultado.escuadron = resultado.escuadron.slice(0, 30);
  return resultado;
}

async function obtenerMedia(config) {
  try {
    const datos = await leerArchivo(config, 'media.json');
    const fondos = (Array.isArray(datos?.fondos) ? datos.fondos : [])
      .filter((f) => typeof f?.url === 'string')
      .slice(0, 100)
      .map((f) => ({ url: f.url, autor: String(f.autor || '') }));
    const enlaces = (Array.isArray(datos?.enlaces) ? datos.enlaces : [])
      .filter((e) => typeof e?.texto === 'string' && typeof e?.url === 'string' && /^https:\/\//.test(e.url))
      .slice(0, 6)
      .map((e) => ({ texto: e.texto.slice(0, 20), url: e.url }));
    return { fondos, enlaces };
  } catch {
    return null;
  }
}

module.exports = { convertirIssues, obtenerManifest, obtenerNoticias, obtenerMedia, validarManifest, destinoValido, urlBase, obtenerLista, rutaSegura };
