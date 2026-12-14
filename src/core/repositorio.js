// Lee manifest.json y news.json del repositorio de skins en GitHub.
const RE_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function urlBase(config) {
  if (config.urlBase) return config.urlBase.replace(/\/$/, ''); // para pruebas o servidor propio
  return `https://raw.githubusercontent.com/${config.repoSkins}/${config.rama || 'main'}`;
}

async function leerJson(url) {
  const res = await fetch(`${url}?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`No se pudo leer ${url} (HTTP ${res.status})`);
  return res.json();
}

// Lee un archivo del repositorio sin pasar por la caché de GitHub (que tarda hasta 5 minutos en
// renovarse). Primero por la API de GitHub; si falla (p. ej. límite de peticiones), por la vía normal.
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

// destino es relativo a Saved Games\DCS. Nunca puede salir de ahí.
function destinoValido(destino) {
  if (destino === '.') return true; // el zip ya trae la estructura de Saved Games\DCS (Liveries/…, Mods/…)
  if (typeof destino !== 'string' || !destino.trim()) return false;
  const partes = destino.split(/[\\/]+/);
  if (/^[a-zA-Z]:/.test(destino) || destino.startsWith('/') || destino.startsWith('\\')) return false;
  return !partes.some((p) => p === '..' || p === '.');
}

function validarManifest(datos) {
  const errores = [];
  const mods = Array.isArray(datos?.mods) ? datos.mods : [];
  const vistos = new Set();
  const validos = [];
  for (const m of mods) {
    const nombre = m?.nombre || m?.id || '(sin nombre)';
    if (!m || !RE_ID.test(m.id || '')) { errores.push(`${nombre}: id inválido (usa minúsculas, números y guiones)`); continue; }
    if (vistos.has(m.id)) { errores.push(`${m.id}: id repetido`); continue; }
    if (!destinoValido(m.destino)) { errores.push(`${m.id}: destino inválido`); continue; }
    if (typeof m.url !== 'string' || !/^https?:\/\//.test(m.url)) { errores.push(`${m.id}: url inválida`); continue; }
    if (!m.version) { errores.push(`${m.id}: falta version`); continue; }
    vistos.add(m.id);
    validos.push({
      id: m.id,
      nombre: String(m.nombre || m.id),
      tipo: m.tipo === 'mod' ? 'mod' : 'livery',
      avion: String(m.avion || ''),
      destino: m.destino.replace(/\\/g, '/'),
      version: String(m.version),
      url: m.url,
      sha256: typeof m.sha256 === 'string' ? m.sha256.toLowerCase() : null,
      tamano: Number(m.tamano) || 0,
      descripcion: String(m.descripcion || ''),
      obligatorio: Boolean(m.obligatorio),
      actualizado: typeof m.actualizado === 'string' ? m.actualizado : '',
    });
  }
  return { mods: validos, errores };
}

async function obtenerManifest(config) {
  return validarManifest(await leerArchivo(config, 'manifest.json'));
}

// news.json: { "launcher": [...novedades del launcher], "noticias": [...noticias de Bandits] }
function limpiarNoticias(lista) {
  return (Array.isArray(lista) ? lista : []).slice(0, 30).map((n) => ({
    titulo: String(n?.titulo || ''),
    fecha: String(n?.fecha || ''),
    texto: String(n?.texto || ''),
  }));
}

// Noticias escritas como "Issues" en GitHub (se pueden escribir desde el móvil, sin tocar archivos).
// Etiqueta "noticia" → noticias de Bandits; etiqueta "launcher" → novedades del launcher.
// Solo cuentan las de los administradores del repositorio; cerrar la issue la quita del launcher.
const AUTORES_VALIDOS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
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

// Una sola consulta para todas las issues abiertas; luego se reparten por etiqueta.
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

// Devuelve { launcher, escuadron, fallo }. Si GitHub no responde (p. ej. límite de consultas),
// fallo = true para que el launcher conserve las noticias que ya tenía.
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
  resultado.launcher = resultado.launcher.slice(0, 30);
  resultado.escuadron = resultado.escuadron.slice(0, 30);
  return resultado;
}

// media.json (opcional): permite cambiar las fotos de fondo sin sacar otra versión del launcher.
async function obtenerMedia(config) {
  try {
    const datos = await leerJson(`${urlBase(config)}/media.json`);
    const fondos = (Array.isArray(datos?.fondos) ? datos.fondos : [])
      .filter((f) => typeof f?.url === 'string')
      .slice(0, 100)
      .map((f) => ({ url: f.url, autor: String(f.autor || '') }));
    // Enlaces de arriba a la derecha (Operaciones, SOP…): solo https y como mucho 6.
    const enlaces = (Array.isArray(datos?.enlaces) ? datos.enlaces : [])
      .filter((e) => typeof e?.texto === 'string' && typeof e?.url === 'string' && /^https:\/\//.test(e.url))
      .slice(0, 6)
      .map((e) => ({ texto: e.texto.slice(0, 20), url: e.url }));
    return { fondos, enlaces };
  } catch {
    return null;
  }
}

module.exports = { convertirIssues, obtenerManifest, obtenerNoticias, obtenerMedia, validarManifest, destinoValido, urlBase };
