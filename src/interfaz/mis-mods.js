// Mods › Mis mods: los mods que el piloto se baja por su cuenta (mis-mods-ipc.js). Funciona sin sesión.
//
// Todo lo que se pinta sale de resumenMios, la lista que devuelve el proceso principal después de cada
// cambio. Los cambios pasan por accion() (app.js), que enseña la barra y bloquea lo demás mientras tanto.

const SG = 'Saved Games\\DCS';
const CARPETA_DCS = 'la carpeta de DCS';
const ICONO_CARPETA = 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z';
const ICONO_PAPELERA = 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3';
// Lo que no se puede activar: hay que abrirlo o descomprimirlo a mano.
const SIN_ARREGLO = ['instalador', 'mision', 'comprimidos', 'vacio'];

let resumenMios = null;
let filtroMios = '';
let recienAñadidos = new Set();
let firmaMios = '';
let avionesDcs = null;

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
const enMios = () => $('vista-mods').classList.contains('en-mios');

function verPestañaMods(mios) {
  $('vista-mods').classList.toggle('en-mios', mios);
  for (const b of $$('#mm-pestanas .dc-pestana')) {
    b.classList.toggle('activa', (b.dataset.mods === 'mios') === mios);
    b.setAttribute('aria-selected', String((b.dataset.mods === 'mios') === mios));
  }
  if (mios) releerMios();
}

async function releerMios() {
  if (ocupado) return;
  try { resumenMios = await launcher.misMods.ver(); } catch (err) { avisar(limpiarError(err)); }
  pintarMios();
}

// Un cambio en los mods. Devuelve la lista nueva (con lo que haya que preguntar), o undefined si ha fallado.
async function cambiarMios(fn, texto) {
  let r;
  await accion(async () => { r = await fn(); }, texto);
  if (r) resumenMios = r;
  else if (!ocupado) resumenMios = await launcher.misMods.ver().catch(() => resumenMios);
  for (const e of [...(r?.errores || []), ...(r?.saltados || [])]) avisar(e);
  for (const nombre of r?.avisos || []) avisar(`${nombre}: su carpeta ya no está y no se ha podido volver a poner.`);
  pintarMios();
  return r;
}

launcher.misMods.alProgreso((p) => {
  if (!ocupado) return;
  if (p.fase === 'permiso') ponerProgreso('Acepta el aviso de Windows para cambiar la carpeta de DCS', null);
  else if (p.fase === 'descomprimiendo') ponerProgreso(`Descomprimiendo ${p.nombre}…`, null);
  else if (p.total) ponerProgreso(`Archivo ${p.hechos} de ${p.total}`, p.hechos / p.total);
  else ponerProgreso(`Copiando ${p.nombre}…`, null);
});

// ── Lo que hay que preguntar ────────────────────────────────────────────────

const listaDe = (textos) => {
  const ul = el('ul', 'mm-lista');
  ul.append(...textos.map((t) => el('li', null, t)));
  return ul;
};

// Un mod que trae varias versiones: cuáles quiere.
async function preguntarPartes(m) {
  const caja = el('div', 'mm-partes');
  for (const o of m.opciones) {
    const fila = el('label', 'check');
    const c = el('input');
    c.type = 'checkbox';
    c.value = o.prefijo;
    c.checked = Boolean(m.eleccion?.partes?.includes(o.prefijo));
    const texto = el('span');
    texto.append(el('strong', null, o.prefijo.split('/').pop()), el('small', null, plural(o.archivos, 'archivo', 'archivos')));
    fila.append(c, texto);
    caja.append(fila);
  }
  const r = await elegir({
    kicker: m.nombre,
    titulo: '¿Qué versión quieres?',
    texto: 'Este mod trae varias que cambian los mismos archivos. Si marcas más de una, manda la última.',
    contenido: caja,
    botones: [['no', 'Cancelar', 'btn-contorno'], ['si', 'Elegir', 'btn-primario']],
  });
  const partes = [...caja.querySelectorAll('input:checked')].map((c) => c.value);
  return r === 'si' && partes.length ? { partes } : null;
}

// Una skin suelta que no dice de qué avión es.
async function preguntarAvion(m) {
  avionesDcs ||= await launcher.misMods.aviones();
  const lista = el('select', 'selector');
  for (const [carpeta, nombre] of Object.entries(avionesDcs)) lista.append(Object.assign(el('option', null, nombre), { value: carpeta }));
  const r = await elegir({
    kicker: m.nombre, titulo: '¿De qué avión es?', texto: 'Es una skin, pero dentro no pone su avión.', contenido: lista,
    botones: [['no', 'Cancelar', 'btn-contorno'], ['si', 'Elegir', 'btn-primario']],
  });
  return r === 'si' ? { avion: lista.value } : null;
}

// A dónde va, cuando no se reconoce o el piloto lo quiere cambiar.
async function preguntarDestino(m) {
  const reconocido = !m.problema && !m.eleccion?.forzar;
  const r = await elegir({
    kicker: m.nombre,
    titulo: '¿Dónde va este mod?',
    texto: m.problema
      ? `No reconozco sus carpetas. Mira en su página dónde se copia: el launcher lo pondrá tal cual está («${m.ejemplo}»).`
      : 'El launcher mira sus carpetas y decide. Cámbialo solo si en la página del mod dice otra cosa.',
    botones: [
      ['', 'Cancelar', 'btn-contorno'],
      ...(reconocido || m.problema ? [] : [['auto', 'Que decida el launcher', 'btn-contorno']]),
      ['dcs', 'En la carpeta de DCS World', 'btn-contorno'],
      ['sg', `En ${SG}`, 'btn-contorno'],
    ],
  });
  return r === 'auto' ? {} : r ? { forzar: r } : null;
}

async function activarMio(id, seguro = false) {
  const nombre = resumenMios.mods.find((m) => m.id === id)?.nombre || '';
  const r = await cambiarMios(() => launcher.misMods.activar(id, seguro), `Activando ${nombre}…`);
  if (!r) return;
  recienAñadidos.delete(id);
  const m = r.mods.find((x) => x.id === id);
  if (!r.pregunta || !m) return pintarMios();
  if (r.pregunta === 'comparte') {
    const texto = r.con.map((c) => `«${c.nombre}» (${plural(c.n, 'archivo', 'archivos')})`).join(' y ');
    if (await confirmar({
      kicker: nombre, titulo: 'Cambia archivos de otro mod',
      texto: `También los cambia ${texto}. Si sigues, se verá este. Al desactivarlo vuelve el otro.`, aceptar: 'Activar',
    })) return activarMio(id, true);
  } else if (r.pregunta === 'ya-puesto') {
    if (await confirmar({
      kicker: nombre, titulo: 'Este mod ya está en DCS',
      texto: `Está en ${SG}, copiado a mano o con OVGME. Si sigues, lo llevará el launcher: al desactivarlo se quitará de ahí.`, aceptar: 'Que lo lleve el launcher',
    })) return activarMio(id, true);
  } else {
    const eleccion = await { opciones: preguntarPartes, avion: preguntarAvion, desconocido: preguntarDestino }[r.pregunta](m);
    if (eleccion && await cambiarMios(() => launcher.misMods.elegir(id, eleccion))) return activarMio(id, seguro);
  }
  return undefined;
}

async function añadirMios(que) {
  const r = await cambiarMios(() => launcher.misMods.añadir(que), 'Añadiendo…');
  if (!r?.añadidos?.length) return;
  recienAñadidos = new Set(r.añadidos);
  filtroMios = '';
  pintarMios();
  $('mis-mods').querySelector('.mod.nuevo')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

// ── Perfiles y carpetas ─────────────────────────────────────────────────────

async function guardarPerfilMio() {
  const nombre = el('input', 'mm-texto');
  Object.assign(nombre, { type: 'text', maxLength: 40, placeholder: 'Por ejemplo: VR ligero' });
  const r = await elegir({
    titulo: 'Guardar perfil', texto: `Guarda los ${plural(resumenMios.mods.filter((m) => m.activo).length, 'mod que tienes activado', 'mods que tienes activados')}, para ponerlos todos de una vez.`,
    contenido: nombre, botones: [['no', 'Cancelar', 'btn-contorno'], ['si', 'Guardar', 'btn-primario']],
  });
  if (r === 'si') await cambiarMios(() => launcher.misMods.guardarPerfil(nombre.value));
}

async function abrirPerfilMio(p) {
  const r = await elegir({
    kicker: 'Perfil', titulo: p.nombre, texto: p.puesto ? 'Es lo que tienes puesto ahora.' : 'Al ponerlo se activan estos y se desactivan los demás:',
    contenido: listaDe(p.mods),
    botones: [['', 'Cerrar', 'btn-contorno'], ['borrar', 'Borrar el perfil', 'btn-contorno'], ...(p.puesto ? [] : [['poner', 'Poner este perfil', 'btn-primario']])],
  });
  if (r === 'poner') await cambiarMios(() => launcher.misMods.ponerPerfil(p.nombre), `Poniendo ${p.nombre}…`);
  if (r === 'borrar') await cambiarMios(() => launcher.misMods.borrarPerfil(p.nombre));
}

async function abrirCarpetasMias() {
  const caja = el('div', 'mm-carpetas');
  const pintarCarpetas = () => {
    caja.replaceChildren(...resumenMios.carpetas.map((c) => {
      const fila = el('div', 'mm-carpeta');
      const acciones = el('div', 'mm-carpeta-acciones');
      const enlace = (texto, fn) => {
        const b = el('button', 'btn-texto', texto);
        b.type = 'button'; // dentro de un <form>: sin esto cerraría el diálogo
        b.addEventListener('click', async () => {
          try { const r = await fn(); if (r?.mods) resumenMios = r; } catch (err) { avisar(limpiarError(err)); }
          pintarCarpetas();
          pintarMios();
        });
        acciones.append(b);
      };
      enlace('Abrir', () => launcher.misMods.abrirCarpeta(c.ruta));
      if (!c.nuevos) enlace('Guardar aquí los nuevos', () => launcher.misMods.nuevosEn(c.ruta));
      if (!c.propia) enlace('Dejar de usarla', () => launcher.misMods.desenlazar(c.ruta));
      fila.append(el('span', 'mm-ruta', c.ruta));
      if (c.nuevos) fila.append(el('small', null, 'Aquí se guardan los que añades'));
      fila.append(acciones);
      return fila;
    }));
  };
  pintarCarpetas();
  const r = await elegir({
    titulo: 'Carpetas de mods', texto: 'Cada carpeta o comprimido que haya dentro sale en la lista como un mod.', contenido: caja,
    botones: [['otra', 'Usar otra carpeta', 'btn-contorno'], ['', 'Cerrar', 'btn-primario']],
  });
  if (r !== 'otra') return;
  await cambiarMios(() => launcher.misMods.enlazar());
  abrirCarpetasMias();
}

// ── Pintar ──────────────────────────────────────────────────────────────────

function avisoMio(texto, ...botones) {
  const a = el('div', 'mm-aviso');
  a.append(el('p', null, texto));
  const caja = el('div', 'mm-aviso-botones');
  for (const [t, clase, fn] of botones) {
    const b = el('button', clase, t);
    b.disabled = ocupado || estado.dcsAbierto;
    b.addEventListener('click', fn);
    caja.append(b);
  }
  a.append(caja);
  return a;
}

function avisosMios() {
  const { aMedias, retirados, mods, ovgme } = resumenMios;
  if (aMedias) {
    return [avisoMio('El último cambio se quedó a medias: se cerró el launcher o se apagó el PC. «Arreglar» deja DCS como estaba antes.',
      ['Arreglar', 'btn-primario', () => cambiarMios(() => launcher.misMods.arreglar(), 'Arreglando…')])];
  }
  const avisos = [];
  if (retirados.length) {
    avisos.push(avisoMio(`Para reparar o actualizar DCS se han quitado: ${retirados.join(', ')}. Cuando DCS termine, vuelve a ponerlos.`,
      ['No ponerlos', 'btn-texto', () => cambiarMios(() => launcher.misMods.retirados(false))],
      ['Volver a ponerlos', 'btn-primario', () => cambiarMios(() => launcher.misMods.retirados(true), 'Poniendo tus mods…')]));
  }
  const tocados = mods.filter((m) => m.cambiados || m.faltan);
  if (tocados.length) {
    avisos.push(avisoMio(`DCS ha cambiado archivos de ${tocados.map((m) => m.nombre).join(', ')}. Pasa cuando se repara o se actualiza.`,
      ['Volver a ponerlos', 'btn-primario', () => cambiarMios(() => launcher.misMods.reponer(), 'Poniendo tus mods…')]));
  }
  for (const o of ovgme) {
    avisos.push(avisoMio(`Tienes mods de OVGME en ${o.ruta}. El launcher puede usar esa carpeta sin mover nada. Desactívalos antes en OVGME.`,
      ['No, gracias', 'btn-texto', () => cambiarMios(() => launcher.misMods.sinOvgme())],
      ['Usar esta carpeta', 'btn-primario', () => cambiarMios(() => launcher.misMods.enlazar(o.ruta))]));
  }
  return avisos;
}

function dondeVa({ pone }) {
  if (pone.sg && pone.dcs) return `${SG} y ${CARPETA_DCS}`;
  return pone.dcs ? CARPETA_DCS : pone.sg ? SG : '';
}

function notasMio(m) {
  const notas = [];
  if (m.perdido) notas.push('Su carpeta ya no está. Al desactivarlo, DCS queda como estaba.');
  if (m.comprimido) notas.push('Comprimido: se abre al activarlo.');
  if (m.opciones) notas.push(`Trae ${m.opciones.length} versiones: eliges al activarlo.`);
  if (m.problema) notas.push(m.texto);
  if (m.tapado.length) notas.push(`Comparte archivos con ${m.tapado.join(' y ')}, que está encima.`);
  if (m.cambiados || m.faltan) notas.push(`DCS ha cambiado ${plural(m.cambiados + m.faltan, 'archivo suyo', 'archivos suyos')}.`);
  if (m.pone.dcs && !resumenMios.hayDcs) notas.push('Indica en Ajustes dónde está DCS.exe para poder activarlo.');
  if (!m.problema && m.sinCopiar.length) {
    const [uno] = m.sinCopiar;
    notas.push(m.sinCopiar.length === 1 ? `No se copia ${uno.split('/').pop()}.` : `No se copian ${m.sinCopiar.length} archivos que no son de DCS (${uno.split('/').pop()}…).`);
  }
  return notas;
}

function tarjetaMia(m) {
  const bloqueado = ocupado || estado.dcsAbierto || resumenMios.aMedias;
  const fila = el('div', `mod con-botones ${m.activo ? 'activo' : ''} ${recienAñadidos.has(m.id) ? 'nuevo' : ''}`);
  const info = el('div');
  const nombre = el('div', 'mod-nombre', m.nombre);
  if (recienAñadidos.has(m.id)) nombre.prepend(el('span', 'insignia-nuevo', 'Nuevo'));
  const va = dondeVa(m);
  info.append(nombre, el('div', 'mod-detalle', [plural(m.archivos, 'archivo', 'archivos'), tamano(m.tamano), va && `${m.activo ? 'en' : 'va en'} ${va}`].filter(Boolean).join(' · ')));
  if (m.comprimido) info.lastChild.textContent = 'Sin abrir';
  const notas = notasMio(m);
  if (notas.length) {
    const d = el('div', 'mod-desc', notas.join(' '));
    if (m.sinCopiar.length) d.title = m.sinCopiar.join('\n');
    info.append(d);
  }

  const derecha = el('div', 'mod-derecha');
  const boton = (texto, clase, fn, apagado = false) => {
    const b = el('button', clase, texto);
    b.disabled = bloqueado || apagado;
    b.addEventListener('click', fn);
    derecha.append(b);
  };
  const icono = (titulo, trazo, clase, fn, apagado = false) => {
    const b = el('button', `btn-borrar ${clase}`);
    b.title = titulo;
    b.setAttribute('aria-label', `${titulo}: ${m.nombre}`);
    b.innerHTML = `<svg viewBox="0 0 24 24"><path d="${trazo}"/></svg>`;
    b.disabled = apagado;
    b.addEventListener('click', fn);
    derecha.append(b);
  };
  if (!m.perdido) icono('Abrir su carpeta', ICONO_CARPETA, 'btn-ubicacion', () => launcher.misMods.abrir(m.id).catch((err) => avisar(limpiarError(err))));
  if (m.activo) boton('Desactivar', 'btn-contorno', () => cambiarMios(() => launcher.misMods.desactivar(m.id), `Desactivando ${m.nombre}…`));
  else {
    // Lo que se eligió (versión, destino) se puede cambiar mientras está desactivado.
    if (!m.comprimido && !SIN_ARREGLO.includes(m.problema)) {
      boton(m.eleccion?.partes ? 'Versión' : 'Destino', 'btn-texto', async () => {
        const eleccion = m.eleccion?.partes ? {} : await preguntarDestino(m);
        if (eleccion) await cambiarMios(() => launcher.misMods.elegir(m.id, eleccion));
      });
    }
    boton('Activar', 'btn-primario', () => activarMio(m.id), SIN_ARREGLO.includes(m.problema));
  }
  if (!m.perdido) {
    icono('Borrar del PC', ICONO_PAPELERA, '', async () => {
      if (await confirmar({
        titulo: `¿Borrar «${m.nombre}»?`, texto: `${m.activo ? 'Se quita de DCS y va' : 'Va'} a la papelera de Windows.`, aceptar: 'Borrar', peligro: true,
      })) cambiarMios(() => launcher.misMods.borrar(m.id), `Borrando ${m.nombre}…`);
    }, bloqueado);
  }
  fila.append(info, derecha);
  return fila;
}

function pintarListaMia() {
  const busca = filtroMios.trim().toLowerCase();
  const todos = resumenMios.mods.filter((m) => m.nombre.toLowerCase().includes(busca));
  const mods = [...todos.filter((m) => recienAñadidos.has(m.id)), ...todos.filter((m) => !recienAñadidos.has(m.id))];
  $('mm-rejilla').replaceChildren(...(mods.length ? mods.map(tarjetaMia)
    : [el('div', 'lista-vacia', busca ? `Ningún mod se llama «${filtroMios.trim()}»` : 'Aún no tienes ninguno. Suelta arriba el que te hayas bajado: el launcher mira dónde va cada archivo y, al desactivarlo, DCS vuelve a como estaba.')]));
}

function pintarMios() {
  if (!resumenMios || !estado) return;
  const { mods, perfiles } = resumenMios;
  const activos = mods.filter((m) => m.activo).length;
  $('mm-n').textContent = activos;
  $('mm-n').classList.toggle('oculto-total', !activos);
  const hayAviso = resumenMios.aMedias || resumenMios.retirados.length || mods.some((m) => m.cambiados || m.faltan);
  $('mm-n').parentElement.classList.toggle('con-aviso', Boolean(hayAviso));
  const parado = ocupado || estado.dcsAbierto || resumenMios.aMedias;
  $('mm-desactivar-todos').classList.toggle('oculto-total', !activos);
  $('mm-desactivar-todos').disabled = parado;
  $('mm-carpetas').disabled = ocupado;

  // Se repinta solo si ha cambiado algo: si no, se perdería lo que se está escribiendo o el sitio de la lista.
  const firma = JSON.stringify([resumenMios, ocupado, estado.dcsAbierto, [...recienAñadidos]]);
  if (firma === firmaMios) return;
  firmaMios = firma;

  $('mm-avisos').replaceChildren(...(estado.dcsAbierto ? [avisoMio('DCS está abierto: ciérralo para activar o quitar mods.')] : []), ...avisosMios());
  for (const b of $$('#mm-soltar button')) b.disabled = ocupado;

  const chips = perfiles.map((p) => {
    const b = el('button', `dc-filtro ${p.puesto ? 'activo' : ''}`, p.nombre);
    b.disabled = parado;
    b.addEventListener('click', () => abrirPerfilMio(p));
    return b;
  });
  if (activos && !perfiles.some((p) => p.puesto)) {
    const nuevo = el('button', 'btn-texto', 'Guardar como perfil');
    nuevo.addEventListener('click', guardarPerfilMio);
    chips.push(nuevo);
  }
  $('mm-perfiles').replaceChildren(...(chips.length ? [el('span', 'mm-rotulo', 'Perfiles'), ...chips] : []));
  $('mm-filtro').classList.toggle('oculto-total', mods.length < 8);
  $('mm-filtro').value = filtroMios;
  pintarListaMia();
}

for (const b of $$('#mm-pestanas .dc-pestana')) b.addEventListener('click', () => verPestañaMods(b.dataset.mods === 'mios'));
$('mm-añadir-archivo').addEventListener('click', () => añadirMios('archivos'));
$('mm-añadir-carpeta').addEventListener('click', () => añadirMios('carpetas'));
$('mm-carpetas').addEventListener('click', abrirCarpetasMias);
$('mm-desactivar-todos').addEventListener('click', () => cambiarMios(() => launcher.misMods.desactivarTodos(), 'Desactivando tus mods…'));
$('mm-filtro').addEventListener('input', (e) => { filtroMios = e.target.value; pintarListaMia(); });

// Se puede soltar en cualquier parte de la pestaña, no solo en el recuadro.
$('mis-mods').addEventListener('dragover', (e) => { e.preventDefault(); $('mm-soltar').classList.add('encima'); });
$('mis-mods').addEventListener('dragleave', (e) => { if (!$('mis-mods').contains(e.relatedTarget)) $('mm-soltar').classList.remove('encima'); });
$('mis-mods').addEventListener('drop', (e) => {
  e.preventDefault();
  $('mm-soltar').classList.remove('encima');
  const rutas = [...e.dataTransfer.files].map((f) => launcher.docs.rutaDe(f)).filter(Boolean);
  if (rutas.length && !ocupado) añadirMios(rutas);
});

// Al entrar en Mods, y al volver a la ventana: el piloto puede haber copiado algo en su carpeta.
document.addEventListener('vista', (e) => { if (e.detail === 'mods') releerMios(); });
window.addEventListener('focus', () => { if (vistaActual === 'mods' && enMios()) releerMios(); });
