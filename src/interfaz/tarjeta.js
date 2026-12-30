// Qué botones lleva la tarjeta de una skin o un mod según cómo esté en el PC. Los pinta app.js.

// ¿Se está descargando o descomprimiendo ahora mismo? Tras un error ya no: la tarjeta tiene que dejar
// reintentar, abrir la carpeta y borrar.
const enMarcha = (progreso) => Boolean(progreso) && progreso.fase !== 'error';

function accionesTarjeta(m, progreso = null) {
  if (enMarcha(progreso)) return [];
  const enPc = Boolean(m.versionLocal || m.propio || m.externo);
  const acciones = [];
  if (m.tipo === 'instalador') {
    // PoBit: se actualiza desde su propio instalador, así que el que ya tiene se abre, no se vuelve a bajar.
    if (!m.versionLocal) acciones.push('descargar');
    else if (m.novedad) acciones.push('actualizar-instalador', 'entero');
    else acciones.push('abrir-instalador');
  } else {
    if (!m.seleccionado) acciones.push(enPc ? 'activar' : 'instalar');
    else if (!enPc) acciones.push('instalar');
    else if (!m.alDia) acciones.push('actualizar');
    // Quitarla de DCS sin borrarla (la de la carpeta de DCS no se puede: solo borrar).
    if (m.seleccionado && (m.versionLocal || m.propio) && !m.externo) acciones.push('desactivar');
  }
  // La tableta del F-16: con los piernógrafos de la Multimission dentro, o sin ellos.
  if (m.tableta && enPc && m.seleccionado) acciones.push(m.tableta.puestas ? 'quitar-hojas' : 'poner-hojas');
  if (enPc) acciones.push('borrar', 'carpeta');
  return acciones;
}

if (typeof module !== 'undefined') module.exports = { accionesTarjeta, enMarcha };
