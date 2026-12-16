// La biblioteca «Docs» (launcher 1.10.0, web 3.222.0): manuales, guías,
// piernógrafos, briefings y los documentos de las cualificaciones alcanzadas.
//
// Aquí se valida lo que manda la web (nada de enlaces raros ni carpetas que se
// salgan de Kneeboard) y se guardan los archivos en caché por su sha256: así se
// leen sin conexión y solo se descargan cuando cambian.

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const texto = (t, max = 300) => (typeof t === 'string' && t.trim() ? t.trim().slice(0, max) : null);
const SHA = /^[a-f0-9]{64}$/;
// Una carpeta de Saved Games\DCS\Kneeboard: el tipo de un módulo (F-16C_50, Ka-50_3...).
const CARPETA = /^[\w.() -]{1,60}$/;
const carpetaValida = (c) => typeof c === 'string' && CARPETA.test(c) && !c.includes('..');

/** Una URL https, o de la web del escuadrón (en pruebas es http://127.0.0.1). */
function urlValida(u, origenWeb) {
  try {
    const url = new URL(u);
    return url.protocol === 'https:' || url.origin === origenWeb ? url.href : null;
  } catch {
    return null;
  }
}
// Los archivos (con el token) solo pueden venir de la propia web.
function urlDeLaWeb(u, origenWeb) {
  try { return new URL(u).origin === origenWeb ? new URL(u).href : null; } catch { return null; }
}

// Bloqueado desde la web (Admin › Documentación): se ve en la lista, pero se queda sin
// archivos ni enlace, así que no hay nada que abrir, descargar ni añadir al piernógrafo.
function documento(d, origenWeb) {
  if (!d || !Number.isInteger(d.id) || !texto(d.titulo, 150)) return null;
  const bloqueado = Boolean(d.bloqueado);
  return {
    id: d.id,
    titulo: texto(d.titulo, 150),
    descripcion: texto(d.descripcion, 2000) || '',
    avion: texto(d.avion, 60),
    icono: d.icono ? urlValida(d.icono, origenWeb) : null,
    carpetasDcs: (Array.isArray(d.carpetasDcs) ? d.carpetasDcs : []).filter(carpetaValida),
    portada: d.portada ? urlDeLaWeb(d.portada, origenWeb) : null,
    enlace: d.enlace && !bloqueado ? urlValida(d.enlace, origenWeb) : null,
    actualizado: texto(d.actualizado, 40),
    bloqueado,
    motivo: bloqueado ? texto(d.motivo, 200) : null,
    archivos: (Array.isArray(d.archivos) && !bloqueado ? d.archivos : []).map((a) => ({
      id: Number.isInteger(a?.id) ? a.id : null,
      nombre: texto(a?.nombre, 150) || 'archivo',
      tipo: texto(a?.tipo, 100) || 'application/octet-stream',
      tamano: Number.isFinite(a?.tamano) ? a.tamano : 0,
      sha256: SHA.test(a?.sha256 || '') ? a.sha256 : null,
      url: urlDeLaWeb(a?.url, origenWeb),
    })).filter((a) => a.id !== null && a.url),
  };
}

/** Lo que manda la web, limpio. Lo que no cuadra se descarta, no rompe la vista. */
function validarDocumentacion(datos, origenWeb) {
  const lista = (l, fn) => (Array.isArray(l) ? l.map(fn).filter(Boolean) : []);
  return {
    sinConexion: Boolean(datos?.sinConexion),
    manuales: lista(datos?.manuales, (d) => documento(d, origenWeb)),
    guias: lista(datos?.guias, (d) => documento(d, origenWeb)),
    piernografos: lista(datos?.piernografos, (d) => documento(d, origenWeb)),
    briefings: lista(datos?.briefings, (b) => (Number.isInteger(b?.id) && texto(b.titulo, 200) ? {
      id: b.id,
      titulo: texto(b.titulo, 200),
      tipo: texto(b.tipo, 40),
      inicio: texto(b.inicio, 40),
      pasada: Boolean(b.pasada),
      apuntado: Boolean(b.apuntado),
      briefing: texto(b.briefing, 20000),
      url: b.url ? urlValida(b.url, origenWeb) : null,
      documentos: lista(b.documentos, (d) => {
        const url = d?.url && /^https:\/\//i.test(d.url) ? urlValida(d.url, origenWeb) : null;
        return url ? { titulo: texto(d.titulo, 150) || 'Documento', url, tipo: texto(d.tipo, 20) || 'file' } : null;
      }),
    } : null)),
    cualificaciones: lista(datos?.cualificaciones, (c) => ({
      plan: texto(c?.plan, 120),
      avion: texto(c?.avion, 60),
      icono: c?.icono ? urlValida(c.icono, origenWeb) : null,
      programas: lista(c?.programas, (p) => ({
        nombre: texto(p?.nombre, 120) || '',
        codigo: texto(p?.codigo, 40),
        bloqueadas: Number.isInteger(p?.bloqueadas) && p.bloqueadas > 0 ? p.bloqueadas : 0,
        // La de una cualificación que aún no le toca («bloqueada»): se ve, sin enlace.
        documentos: lista(p?.documentos, (d) => {
          const bloqueado = d?.estado === 'bloqueada' || Boolean(d?.bloqueado);
          const url = bloqueado ? null : d?.privado ? urlDeLaWeb(d.url, origenWeb) : urlValida(d?.url, origenWeb);
          return Number.isInteger(d?.cualificacion) && (url || bloqueado) ? {
            cualificacion: d.cualificacion,
            nombre: texto(d.nombre, 150) || '',
            checkride: Boolean(d.checkride),
            estado: texto(d.estado, 20) || 'apto',
            titulo: texto(d.titulo, 150) || texto(d.nombre, 150) || 'Documento',
            url,
            privado: Boolean(d.privado),
            bloqueado,
            motivo: bloqueado ? texto(d.motivo, 200) : null,
          } : null;
        }),
      })),
    })),
  };
}

const extension = (archivo) => {
  const ext = path.extname(archivo.nombre || '').toLowerCase().replace(/[^.a-z0-9]/g, '');
  return ext && ext.length <= 6 ? ext : '.bin';
};

/** Caché de archivos en userData/documentos, con el sha256 (o el id) como nombre. */
class CacheDocumentos {
  constructor({ dir }) {
    this.dir = dir;
  }

  ruta(archivo) {
    return path.join(this.dir, `${archivo.sha256 || `archivo-${archivo.id}`}${extension(archivo)}`);
  }

  /** La ruta local del archivo; lo descarga si no está (o si su sha no cuadra). */
  async obtener(archivo, descargar) {
    const ruta = this.ruta(archivo);
    if (archivo.sha256 && fs.existsSync(ruta) && sha(await fsp.readFile(ruta)) === archivo.sha256) return ruta;
    const datos = await descargar(archivo.url);
    if (archivo.sha256 && sha(datos) !== archivo.sha256) throw new Error(`«${archivo.nombre}» ha llegado mal (el sha256 no coincide). Inténtalo otra vez.`);
    await fsp.mkdir(this.dir, { recursive: true });
    const tmp = `${ruta}.parcial`;
    await fsp.writeFile(tmp, datos);
    await fsp.rename(tmp, ruta);
    return ruta;
  }

  /** Borra de la caché lo que ya no está en la lista de la web. */
  async podar(archivosVigentes) {
    const quedan = new Set(archivosVigentes.map((a) => path.basename(this.ruta(a))));
    let nombres = [];
    try { nombres = await fsp.readdir(this.dir); } catch { return; }
    for (const n of nombres) if (!quedan.has(n)) await fsp.rm(path.join(this.dir, n), { force: true });
  }
}

function sha(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

module.exports = { validarDocumentacion, CacheDocumentos, carpetaValida };
