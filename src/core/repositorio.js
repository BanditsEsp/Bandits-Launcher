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

const ZONA = 'Europe/Madrid';
const formatoZona = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONA, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
});

// Hora de España (peninsular) a instante real, con cambio de horario incluido.
function horaEspana(anio, mes, dia, hora, minuto) {
  const buscado = Date.UTC(anio, mes - 1, dia, hora, minuto);
  let t = buscado;
  for (let i = 0; i < 3; i++) {
    const p = Object.fromEntries(formatoZona.formatToParts(t).map((x) => [x.type, Number(x.value)]));
    const visto = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    if (visto === buscado) break;
    t += buscado - visto;
  }
  return t;
}

const RE_FECHA = /(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?(?:\D{1,12}?(\d{1,2})[:.h](\d{2}))?/;

function leerFecha(texto, ahora = Date.now()) {
  const m = RE_FECHA.exec(texto || '');
  if (!m) return null;
  const dia = Number(m[1]);
  const mes = Number(m[2]);
  const hora = m[4] != null ? Number(m[4]) : 0;
  const minuto = m[5] != null ? Number(m[5]) : 0;
  if (dia < 1 || dia > 31 || mes < 1 || mes > 12 || hora > 23 || minuto > 59) return null;
  let anio;
  if (m[3]) {
    anio = Number(m[3]);
    if (anio < 100) anio += 2000;
  } else {
    anio = new Date(ahora).getFullYear();
    if (horaEspana(anio, mes, dia, hora, minuto) < ahora - 60 * 86400000) anio++;
  }
  return { inicio: horaEspana(anio, mes, dia, hora, minuto), conHora: m[4] != null };
}

function convertirOperaciones(issues, ahora = Date.now()) {
  return (Array.isArray(issues) ? issues : [])
    .filter((i) => !i.pull_request && AUTORES_VALIDOS.has(i.author_association))
    .map((i) => {
      const cuerpo = limpiarMarkdown(i.body);
      const f = leerFecha(i.title, ahora) || leerFecha(cuerpo, ahora);
      if (!f) return null;
      const titulo = String(i.title || '').replace(RE_FECHA, '').replace(/[\s·|—–-]+$/, '').replace(/^[\s·|—–-]+/, '').trim();
      return { titulo: titulo || 'Operación', texto: cuerpo, inicio: f.inicio, conHora: f.conHora };
    })
    .filter(Boolean)
    .sort((a, b) => a.inicio - b.inicio);
}

async function obtenerNoticias(config) {
  const resultado = { launcher: [], escuadron: [], operaciones: [], fallo: false };
  try {
    const issues = await issuesAbiertas(config);
    resultado.launcher.push(...convertirIssues(conEtiqueta(issues, 'launcher')));
    resultado.escuadron.push(...convertirIssues(conEtiqueta(issues, 'noticia')));
    resultado.operaciones = convertirOperaciones(conEtiqueta(issues, 'operacion')).slice(0, 10);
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

async function obtenerMedia(config) {
  try {
    const datos = await leerJson(`${urlBase(config)}/media.json`);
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

module.exports = { convertirIssues, convertirOperaciones, leerFecha, horaEspana, obtenerManifest, obtenerNoticias, obtenerMedia, validarManifest, destinoValido, urlBase };
