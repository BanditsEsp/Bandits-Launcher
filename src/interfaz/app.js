const $ = (id) => document.getElementById(id);
const $$ = (sel) => [...document.querySelectorAll(sel)];
let estado = null;
let ocupado = false;
let vistaActual = 'inicio';
let indiceNovedad = 0;
const progresoPorMod = {};

function el(tag, clase, texto) {
  const n = document.createElement(tag);
  if (clase) n.className = clase;
  if (texto != null) n.textContent = texto;
  return n;
}

function tamano(bytes) {
  if (!bytes) return '';
  if (bytes < 1048576) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / 1048576;
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
}

const limpiarError = (err) => String(err?.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

function avisar(texto, tipo = 'error') {
  const a = el('div', `aviso ${tipo}`, texto);
  $('avisos').appendChild(a);
  setTimeout(() => a.remove(), tipo === 'error' ? 9000 : 4000);
}

// Diálogo con el estilo del launcher (en lugar del cuadro de Windows). botones: [valor, texto, clase],
// de izquierda a derecha. contenido: un nodo opcional bajo el texto (una lista, por ejemplo).
// Devuelve el valor del botón pulsado ('' si se cierra sin elegir).
function elegir({ titulo, texto = '', botones, foco = botones.length - 1, kicker = 'Bandits Launcher', contenido = null }) {
  const d = $('dialogo-confirmar');
  $('cf-kicker').textContent = kicker;
  $('cf-titulo').textContent = titulo;
  $('cf-texto').textContent = texto;
  $('cf-extra').replaceChildren(...(contenido ? [contenido] : []));
  const bs = botones.map(([valor, t, clase]) => Object.assign(el('button', clase, t), { value: valor }));
  $('cf-botones').replaceChildren(el('span', 'espaciador'), ...bs);
  d.classList.toggle('en-columna', bs.length > 2); // tres opciones no caben en una fila
  d.returnValue = '';
  d.showModal();
  bs[foco]?.focus();
  return new Promise((resolve) => d.addEventListener('close', () => resolve(d.returnValue), { once: true }));
}

// Devuelve true si acepta.
async function confirmar({ titulo, texto, aceptar = 'Aceptar', peligro = false, kicker }) {
  const botones = [['no', 'Cancelar', 'btn-contorno'], ['si', aceptar, peligro ? 'btn-peligro' : 'btn-primario']];
  return (await elegir({ titulo, texto, kicker, botones, foco: peligro ? 0 : 1 })) === 'si';
}
$('dialogo-confirmar').addEventListener('click', (e) => { if (e.target.id === 'dialogo-confirmar') e.target.close(); });

// Tras cambiar una skin o mod que el piloto puso a mano por la del escuadrón: qué ha pasado con
// la suya. No se cierra solo.
function avisarApartado({ nombre, donde, borrada }) {
  const a = el('div', 'aviso info fijo');
  const texto = borrada ? `${nombre}: ya tienes la del escuadrón. La vieja se ha borrado.`
    : `${nombre}: ya tienes la del escuadrón. La tuya está guardada en ${donde || 'Bandits Launcher - versiones anteriores'}.`;
  a.append(el('span', null, texto));
  if (!borrada) {
    const abrir = el('button', 'btn-texto', 'Abrir carpeta');
    abrir.addEventListener('click', () => launcher.abrirCarpeta('anteriores'));
    a.append(abrir);
  }
  const cerrar = el('button', 'btn-texto', 'Cerrar');
  cerrar.addEventListener('click', () => a.remove());
  a.append(cerrar);
  $('avisos').appendChild(a);
}

function avisarDetectados(r) {
  if (r?.apartadosMios) avisar(`Desactivado en «Mis mods»: ${r.apartadosMios.join(', ')}. Ocupaba el sitio de algo del escuadrón.`, 'info');
  const n = r?.detectados || [];
  if (!n.length) return;
  avisar(n.length === 1
    ? `${n[0]} ya estaba en tu PC: no hace falta descargarla.`
    : `${n.length} skins y mods ya estaban en tu PC: no hace falta descargarlos.`, 'info');
}

function mostrarEstado(visible) {
  $('texto-progreso').classList.toggle('oculto', !visible);
  document.querySelector('.barra').classList.toggle('oculto', !visible);
}

// La misma barra en Inicio y en Mods (en Mods solo se ve mientras hay una descarga o acción en curso).
function ponerProgreso(texto, fraccion = null) {
  mostrarEstado(true);
  for (const t of $$('.texto-progreso')) t.textContent = texto;
  for (const b of $$('.barra')) b.classList.toggle('indeterminada', fraccion == null && ocupado);
  for (const r of $$('.barra-relleno')) r.style.width = fraccion == null ? '0' : `${Math.round(fraccion * 100)}%`;
}

function irA(vista) {
  vistaActual = vista;
  for (const b of $$('.rail-btn[data-vista]')) b.classList.toggle('activo', b.dataset.vista === vista);
  for (const v of $$('.vista')) {
    const toca = v.id === `vista-${vista}`;
    v.classList.toggle('visible', toca);
    if (toca) {
      animar(v, 'entrando');
      clearTimeout(v._fin);
      v._fin = setTimeout(() => v.classList.remove('entrando'), 900);
    }
  }
  $('velo').classList.toggle('denso', vista !== 'inicio');
  if (vista === 'ajustes') rellenarAjustes();
  if (vista === 'graficos') cargarGraficos();
  document.dispatchEvent(new CustomEvent('vista', { detail: vista })); // hangar-web.js (Servidor)
}
// Volver a pulsar la vista en la que ya estás no hace nada (antes repetía la animación de entrada).
for (const b of $$('.rail-btn[data-vista]')) b.addEventListener('click', () => { if (b.dataset.vista !== vistaActual) irA(b.dataset.vista); });
$('rail-recargar').addEventListener('click', () => {
  if (ocupado) return avisar('Espera a que termine la descarga', 'info');
  accion(async () => {
    const r = await launcher.buscarActualizacion();
    const a = r.actualizacion || {};
    if (a.estado === 'disponible') {
      avisar(`Hay una versión nueva: v${versionCorta(a.version)}. Pulsa «Actualización disponible».`, 'info');
      irA('inicio');
    } else if (r.comprobacion === 'error') avisar('No se pudo comprobar si hay versión nueva. Inténtalo en unos minutos.');
    else if (r.comprobacion === 'ok') avisar(`Tienes la última versión (v${versionCorta(r.version)}). Skins, mods y noticias al día.`, 'info');
    else avisar('Skins, mods y noticias al día.', 'info');
    return r;
  }, 'Buscando actualizaciones…');
});
$('rail-web').addEventListener('click', async () => {
  if (!estado?.web) return;
  if (await confirmar({ titulo: '¿Abrir la web del escuadrón?', texto: `Se abrirá ${estado.web} en tu navegador.`, aceptar: 'Abrir web' })) launcher.abrirEnlace(estado.web);
});

$('v-min').addEventListener('click', () => launcher.ventana('minimizar'));
$('v-max').addEventListener('click', () => launcher.ventana('maximizar'));
$('v-cerrar').addEventListener('click', () => launcher.ventana('cerrar'));
launcher.alMaximizar((max) => {
  document.body.classList.toggle('maximizada', max);
  $('v-max').title = max ? 'Restaurar' : 'Maximizar';
  $('v-max').innerHTML = max
    ? '<svg viewBox="0 0 12 12"><rect x="2" y="3.5" width="6.5" height="6.5" rx="1"/><path d="M4 3.5V2.5a.5.5 0 0 1 .5-.5h5a.5.5 0 0 1 .5.5v5a.5.5 0 0 1-.5.5H8.5"/></svg>'
    : '<svg viewBox="0 0 12 12"><rect x="2" y="2" width="8" height="8" rx="1"/></svg>';
});

function animar(nodo, clase) {
  nodo.classList.remove(clase);
  void nodo.offsetWidth;
  nodo.classList.add(clase);
}

function pintarNovedad() {
  const lista = estado.noticias.launcher;
  const hay = lista.length > 0;
  $('novedad-siguiente').style.visibility = lista.length > 1 ? 'visible' : 'hidden';
  $('novedad-todas').style.visibility = hay ? 'visible' : 'hidden';
  if (!hay) {
    $('novedad-titulo').textContent = estado.nombreEscuadron;
    $('novedad-cuerpo').textContent = '';
    return;
  }
  const n = lista[indiceNovedad % lista.length];
  $('novedad-titulo').textContent = n.titulo;
  $('novedad-cuerpo').textContent = n.texto;
}
$('novedad-siguiente').addEventListener('click', () => {
  indiceNovedad++;
  pintarNovedad();
  animar(document.querySelector('.novedad-texto'), 'cambia');
});
$('novedad-todas').addEventListener('click', () => abrirNoticias('Novedades del launcher', 'Todas las novedades', estado.noticias.launcher));

$('lista-operaciones').addEventListener('wheel', (e) => {
  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.currentTarget.scrollLeft += e.deltaY; e.preventDefault(); }
}, { passive: false });

function abrirNoticias(kicker, titulo, lista, sola = false) {
  $('dialogo-kicker').textContent = kicker;
  $('dialogo-titulo').textContent = titulo;
  const cont = $('dialogo-contenido');
  cont.replaceChildren();
  for (const n of lista) {
    const a = el('article');
    a.appendChild(el('time', null, n.fecha));
    if (!sola) a.appendChild(el('h3', null, n.titulo));
    a.appendChild(el('p', null, n.texto));
    cont.appendChild(a);
  }
  $('dialogo-noticias').showModal();
}
$('dialogo-cerrar').addEventListener('click', () => $('dialogo-noticias').close());
$('dialogo-noticias').addEventListener('click', (e) => { if (e.target.id === 'dialogo-noticias') e.target.close(); });

function etiquetaMod(m) {
  const p = progresoPorMod[m.id];
  if (p?.fase === 'error') return ['Error', 'error'];
  if (p && p.fase === 'comprobando') return ['Comprobando…', 'pendiente'];
  if (p && p.fase !== 'listo' && p.fase !== 'detectado') return [p.fase === 'descomprimiendo' ? 'Descomprimiendo…' : 'Descargando…', 'pendiente'];
  if (((m.propio && m.seleccionado) || m.externo) && !m.alDia) return ['Actualización', 'pendiente'];
  if (m.externo) return ['En la carpeta de DCS', 'activo'];
  if (m.propio) return m.seleccionado ? [m.propio.igual ? 'Tuya · activa' : 'Tuya · otra versión', 'activo'] : ['Tuya · desactivada', ''];
  if (!m.seleccionado) return m.versionLocal ? ['Desactivada', ''] : ['No instalada', ''];
  if (m.tipo === 'instalador') return m.versionLocal ? (m.novedad ? ['Actualización', 'pendiente'] : ['Descargado', 'listo']) : ['Sin descargar', 'pendiente'];
  if (!m.versionLocal) return ['Sin descargar', 'pendiente'];
  if (!m.alDia) return ['Actualización', 'pendiente'];
  if (m.activo) return ['Activo en DCS', 'activo'];
  return [estado.ajustes.modoSesion ? 'Listo (al lanzar)' : 'Listo', 'listo'];
}

function detalleMod(m) {
  const fecha = m.actualizado ? new Date(m.actualizado) : null;
  const cuando = fecha && !isNaN(fecha) ? `actualizada el ${fecha.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}`
    : typeof textoVersion === 'function' ? textoVersion(m.version) : `v${m.version}`;
  return [cuando, tamano(m.tamano)].filter(Boolean).join(' · '); // «Obligatorio» va en su etiqueta (hangar-web.js)
}

function iconoAvion(avion) {
  const ruta = iconoModulo(avion);
  if (!ruta) return null;
  const img = el('img', 'icono-modulo');
  img.src = ruta;
  img.alt = '';
  img.title = avion;
  return img;
}

// Avión con el icono de su módulo delante: «[icono] F/A-18C Hornet».
function etiquetaAvion(avion) {
  const s = el('span', 'avion');
  const icono = iconoAvion(avion);
  if (icono) s.appendChild(icono);
  s.appendChild(el('span', null, avion));
  return s;
}

function crearTarjeta(m) {
  const fila = el('div', `mod${m.activo || m.externo || (m.propio && m.seleccionado) ? ' activo' : ''}${m.pendiente ? ' nuevo' : ''}`);
  fila.dataset.id = m.id;
  const info = el('div');
  const nombre = el('div', 'mod-nombre', m.nombre);
  if (m.pendiente) nombre.prepend(el('span', 'insignia-nuevo', 'Nueva'));
  info.appendChild(nombre);
  const detalle = el('div', 'mod-detalle', detalleMod(m));
  if (m.avion) detalle.prepend(etiquetaAvion(m.avion), ' · ');
  info.appendChild(detalle);
  if (m.descripcion) info.appendChild(el('div', 'mod-desc', m.descripcion));
  if (typeof decorarTarjeta === 'function') decorarTarjeta(m, fila, info);

  // Programas (SRS, Tacview): sin interruptor. Si no está en Windows, o está viejo, un botón que
  // descarga el instalador (si hace falta) y lo abre; al día, solo «Instalado».
  if (m.categoria === 'dependencia') {
    const acciones = el('div', 'mod-derecha');
    const viejo = m.versionPc?.version && typeof compararVersiones === 'function' && compararVersiones(m.versionPc.version, m.version) === -1;
    const [txt, clase] = progresoPorMod[m.id] ? etiquetaMod(m)
      : !m.versionPc ? ['No instalado', 'pendiente'] : viejo ? ['Actualización', 'pendiente'] : ['Instalado', 'activo'];
    acciones.append(el('span', `etiqueta ${clase}`, txt));
    if ((!m.versionPc || viejo) && !enMarcha(progresoPorMod[m.id])) {
      const instalar = el('button', 'btn-primario', viejo ? 'Actualizar' : 'Instalar');
      instalar.disabled = ocupado || estado.dcsAbierto;
      instalar.addEventListener('click', () => accion(async () => {
        const nuevo = await launcher.seleccionar(m.id, true);
        const listo = nuevo?.mods?.find((x) => x.id === m.id);
        if (!nuevo?.cancelado && listo?.versionLocal && listo.alDia) await launcher.abrirInstalador(m.id);
        return nuevo;
      }, `Descargando ${m.nombre}…`));
      acciones.append(instalar);
    }
    fila.classList.add('sin-interruptor');
    fila.append(info, acciones);
    return fila;
  }

  if (m.pendiente) {
    const acciones = el('div', 'mod-acciones');
    const si = el('button', 'btn-primario', 'Instalar');
    si.disabled = ocupado || estado.dcsAbierto;
    si.addEventListener('click', () => accion(() => launcher.seleccionar(m.id, true), `Instalando ${m.nombre}…`));
    acciones.append(si);
    fila.classList.add('sin-interruptor');
    fila.append(info, acciones);
    return fila;
  }

  // Botones claros para cada situación (sin interruptor): Instalar, Activar, Actualizar, Abrir
  // instalador y Desactivar; además, borrar del PC y abrir su carpeta, venga de donde venga.
  const [txt, clase] = etiquetaMod(m);
  const derecha = el('div', 'mod-derecha');
  derecha.append(el('span', `etiqueta ${clase}`, txt));
  const bloqueado = ocupado || estado.dcsAbierto;
  const boton = (texto, claseBoton, fn, progreso, titulo = '') => {
    const b = el('button', claseBoton, texto);
    b.disabled = bloqueado;
    if (titulo) b.title = titulo;
    b.addEventListener('click', () => accion(fn, progreso));
    derecha.append(b);
    return b;
  };
  const instalar = () => launcher.seleccionar(m.id, true);
  const icono = (clase, titulo, trazo) => {
    const b = el('button', clase);
    b.title = titulo;
    b.innerHTML = `<svg viewBox="0 0 24 24"><path d="${trazo}"/></svg>`;
    return b;
  };
  // Qué botones tocan lo decide tarjeta.js; aquí, qué hace cada uno.
  const botones = {
    descargar: () => boton('Descargar', 'btn-primario', instalar, `Descargando ${m.nombre}…`),
    'abrir-instalador': () => boton('Abrir instalador', 'btn-primario', () => launcher.abrirInstalador(m.id), null, 'Se abre como administrador: Windows te pide permiso'),
    'actualizar-instalador': () => boton('Actualizar', 'btn-primario', async () => {
      const nuevo = await launcher.abrirInstalador(m.id);
      avisar(`${m.nombre} se actualiza en su instalador, que se acaba de abrir: pulsa «Check for updates» y después «Download and install».`, 'info');
      return nuevo;
    }, null, 'Abre su instalador como administrador (Windows te pide permiso): se actualiza solo y conserva sus copias'),
    entero: () => {
      const b = icono('btn-borrar btn-entero', 'Descargar entero: solo si su instalador falla o no encuentra la versión nueva. Baja el paquete completo a otra carpeta y conserva el que tienes', 'M12 4v11M7 11l5 5 5-5M5 20h14');
      b.disabled = bloqueado;
      b.addEventListener('click', () => accion(() => launcher.descargarEntero(m.id), `Descargando ${m.nombre}…`));
      derecha.append(b);
    },
    activar: () => boton('Activar', 'btn-primario', instalar, `Activando ${m.nombre}…`, m.propio ? 'Vuelve a ponerla en Saved Games\\DCS' : ''),
    instalar: () => boton('Instalar', 'btn-primario', instalar, `Instalando ${m.nombre}…`),
    // Versión nueva: también si la puso el piloto a mano o está en la carpeta de DCS. La nueva
    // reemplaza a la vieja (la de la carpeta de DCS se borra de allí, con permisos si hace falta).
    actualizar: () => boton('Actualizar', 'btn-primario', instalar, `Actualizando ${m.nombre}…`,
      m.externo ? 'La vieja se borra de la carpeta de DCS y la nueva se pone en Saved Games\\DCS' : ''),
    desactivar: () => boton('Desactivar', 'btn-contorno', () => launcher.seleccionar(m.id, false), null,
      m.propio ? 'La pusiste tú: se guarda en Saved Games\\DCS\\Bandits Launcher - desactivados' : 'Se quita de DCS y se queda descargada'),
    'poner-hojas': () => boton('Poner hojas', 'btn-primario', () => launcher.hojasTableta(true), 'Poniendo los piernógrafos…',
      'Los piernógrafos de la Multimission y las cartas de Incirlik y Akrotiri, por carpetas, dentro de la tableta. Se ponen al día con el MOD BANDITS'),
    'quitar-hojas': () => boton('Quitar hojas', 'btn-contorno', () => launcher.hojasTableta(false), null,
      'Quita de la tableta los piernógrafos de la Multimission. Los que hayas puesto tú se quedan'),
    // Borrar del PC, venga de donde venga: lo descargado, lo que el piloto puso a mano o lo que está
    // en la carpeta de DCS. Luego la del escuadrón se instala con «Instalar».
    borrar: () => {
      const b = icono('btn-borrar', 'Borrar del PC', 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3');
      b.disabled = bloqueado;
      b.addEventListener('click', async () => {
        const texto = m.propio ? 'La pusiste tú a mano: se borra su carpeta de Saved Games\\DCS y no se puede recuperar. La del escuadrón se pone luego con «Instalar».'
          : m.externo ? 'Está en la carpeta de instalación de DCS: se borra de allí y no se puede recuperar (si Windows lo pide, acepta su aviso de permisos). La del escuadrón se pone luego con «Instalar».'
            : m.tipo === 'instalador' ? 'Se borra su instalador, con las copias que usa para quitar el mod de DCS o recuperarlo. Si lo tienes puesto en DCS, quítalo antes desde él («Uninstall»). Se puede volver a bajar con «Descargar».'
              : 'Se puede volver a poner con «Instalar».';
        if (!(await confirmar({ titulo: `¿Borrar «${m.nombre}» del PC?`, texto, aceptar: 'Borrar', peligro: true }))) return;
        accion(() => launcher.borrarDelPc(m.id));
      });
      derecha.append(b);
    },
    carpeta: () => {
      const b = icono('btn-borrar btn-ubicacion', 'Abrir ubicación', 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z');
      b.addEventListener('click', async () => {
        try { await launcher.abrirUbicacion(m.id); } catch (err) { avisar(limpiarError(err)); }
      });
      derecha.prepend(b);
    },
  };
  for (const a of accionesTarjeta(m, progresoPorMod[m.id])) botones[a]();
  fila.classList.add('con-botones');
  fila.append(info, derecha);
  return fila;
}

function tarjetaMod(m) {
  const t = crearTarjeta(m);
  if (typeof fichaMod === 'function') fichaMod(m, t);
  return t;
}

function tituloSeccion(titulo, nota, n) {
  const h = el('h2', 'titulo-seccion', titulo);
  h.append(el('span', 'titulo-seccion-n', String(n)), el('span', 'titulo-seccion-nota', nota));
  return h;
}

const ordenarNuevasPrimero =(mods) => [...mods.filter((m) => m.pendiente), ...mods.filter((m) => !m.pendiente)];

function pintarLista(contenedor, mods, vacio) {
  contenedor.replaceChildren();
  if (!mods.length) {
    contenedor.appendChild(el('div', 'lista-vacia', estado.sinConexion ? 'Sin conexión' : vacio));
    return;
  }
  ordenarNuevasPrimero(mods).forEach((m, i) => {
    const t = tarjetaMod(m);
    t.style.setProperty('--i', i);
    contenedor.appendChild(t);
  });
}

const plegados = new Set((() => {
  try { return JSON.parse(localStorage.getItem('grupos-plegados') || '[]'); } catch { return []; }
})());
function guardarPlegados() {
  try { localStorage.setItem('grupos-plegados', JSON.stringify([...plegados])); } catch { /* da igual */ }
}

// Banderas dibujadas aquí (la CSP no deja cargar imágenes de fuera y los emojis de
// bandera no se ven en Windows). Solo las de los países que tiene el escuadrón.
const BANDERAS = {
  ES: '<svg viewBox="0 0 3 2"><rect width="3" height="2" fill="#c60b1e"/><rect y=".5" width="3" height="1" fill="#ffc400"/></svg>',
  US: '<svg viewBox="0 0 19 13"><rect width="19" height="13" fill="#b22234"/><path d="M0 1.5h19M0 3.5h19M0 5.5h19M0 7.5h19M0 9.5h19M0 11.5h19" stroke="#fff" stroke-width="1"/><rect width="7.6" height="7" fill="#3c3b6e"/></svg>',
};

function banderaPais(codigo) {
  const b = el('span', 'skins-bandera');
  if (BANDERAS[codigo]) b.innerHTML = BANDERAS[codigo];
  else b.textContent = codigo || '·';
  return b;
}

// Skins agrupadas como la página de Escuadrones de la web: país › fuerza › escuadrón.
// Con un catálogo sin fuerzas (web antigua o caché), solo por escuadrón, como antes.
function pintarGrupos(contenedor, mods, vacio) {
  contenedor.replaceChildren();
  if (!mods.length) {
    contenedor.appendChild(el('div', 'lista-vacia', estado.sinConexion ? 'Sin conexión' : vacio));
    return;
  }
  const grupos = new Map();
  for (const m of mods) {
    const escuadron = nombreEscuadron(m);
    if (!grupos.has(escuadron)) grupos.set(escuadron, []);
    grupos.get(escuadron).push(m);
  }
  // El orden lo elige el mando en la web (Admin › Hangar › Skins › Orden); sin él, alfabético.
  const rango = (lista) => Math.min(...lista.map((m) => (Number.isFinite(m.escuadronOrden) ? m.escuadronOrden : 500)));
  const orden = [...grupos.entries()].sort(([a, la], [b, lb]) => {
    if (a === OTRAS || b === OTRAS) return a === OTRAS ? 1 : -1;
    return (rango(la) - rango(lb)) || a.localeCompare(b, 'es');
  });

  let i = 0;
  // Los escuadrones van en una rejilla (ver colocarGruposSkins): los de pocas skins, en la misma fila.
  const escuadrones = (lista) => {
    const caja = el('div', 'skins-escuadrones');
    for (const [escuadron, skins] of lista) caja.appendChild(grupoEscuadron(escuadron, skins, i++));
    return caja;
  };
  if (!orden.some(([, lista]) => lista.some((m) => m.fuerza))) {
    contenedor.appendChild(escuadrones(orden));
    colocarGruposSkins();
    return;
  }

  // País (por la primera de sus fuerzas) › fuerza (orden de la web) › escuadrones.
  const paises = new Map();
  for (const [escuadron, lista] of orden) {
    const f = lista.find((m) => m.fuerza)?.fuerza || null;
    const claveP = f ? (f.paisCodigo || f.pais || '?') : '~';
    if (!paises.has(claveP)) paises.set(claveP, { nombre: f ? (f.pais || 'Otros países') : 'Otras skins', codigo: f?.paisCodigo, orden: 999, fuerzas: new Map() });
    const pais = paises.get(claveP);
    pais.orden = Math.min(pais.orden, f ? f.orden : 999);
    const claveF = f ? (f.clave || f.nombre) : '~';
    if (!pais.fuerzas.has(claveF)) pais.fuerzas.set(claveF, { fuerza: f, grupos: [] });
    pais.fuerzas.get(claveF).grupos.push([escuadron, lista]);
  }
  for (const pais of [...paises.values()].sort((a, b) => a.orden - b.orden)) {
    const seccion = el('section', 'skins-pais');
    const cab = el('header', 'skins-pais-cab');
    const total = [...pais.fuerzas.values()].reduce((n, x) => n + x.grupos.reduce((k, [, l]) => k + l.length, 0), 0);
    cab.append(pais.codigo || pais.nombre !== 'Otras skins' ? banderaPais(pais.codigo) : '', el('h2', null, pais.nombre), el('span', 'skins-pais-n', `${total} ${total === 1 ? 'skin' : 'skins'}`));
    seccion.appendChild(cab);
    for (const { fuerza, grupos: deFuerza } of [...pais.fuerzas.values()].sort((a, b) => (a.fuerza?.orden ?? 999) - (b.fuerza?.orden ?? 999))) {
      const bloque = el('div', 'skins-fuerza');
      if (fuerza) {
        const fc = el('div', 'skins-fuerza-cab');
        if (fuerza.logo && typeof imagenHangar === 'function') {
          const logo = el('img', 'skins-fuerza-logo');
          logo.alt = '';
          imagenHangar(logo, fuerza.logo);
          fc.appendChild(logo);
        }
        const t = el('div', 'skins-fuerza-texto');
        t.append(el('strong', null, fuerza.nombre));
        if (fuerza.subtitulo) t.append(el('span', null, fuerza.subtitulo));
        fc.appendChild(t);
        bloque.appendChild(fc);
      }
      bloque.appendChild(escuadrones(deFuerza));
      seccion.appendChild(bloque);
    }
    contenedor.appendChild(seccion);
  }
  colocarGruposSkins();
}

// Cada escuadrón ocupa tantas columnas como skins tiene (sin pasar del ancho): así un
// escuadrón de una sola skin no deja el resto de la fila vacía.
const ANCHO_FICHA = 460;
const HUECO_FICHA = 18;

function colocarGruposSkins() {
  for (const caja of document.querySelectorAll('#lista-skins .skins-escuadrones')) {
    const columnas = Math.max(1, Math.floor((caja.clientWidth + HUECO_FICHA) / (ANCHO_FICHA + HUECO_FICHA)));
    caja.style.setProperty('--columnas', columnas);
    for (const g of caja.children) {
      const n = Math.min(Number(g.dataset.n) || 1, columnas);
      g.style.gridColumn = `span ${n}`;
      g.style.setProperty('--n', n);
    }
  }
}
new ResizeObserver(() => colocarGruposSkins()).observe($('lista-skins'));

// Un escuadrón: cabecera plegable (parche, aviones, cuántas hay) y sus fichas.
function grupoEscuadron(escuadron, lista, i) {
  const instaladas = lista.filter((m) => m.seleccionado).length;
  const nuevas = lista.filter((m) => m.pendiente).length;
  const grupo = el('section', `grupo-avion${plegados.has(escuadron) && !nuevas ? ' plegado' : ''}`);
  grupo.style.setProperty('--i', i);
  grupo.dataset.n = lista.length; // columnas que ocupa (colocarGruposSkins)

  const cab = el('div', 'grupo-cabecera');
  const titulo = el('button', 'grupo-titulo');
  titulo.innerHTML = '<svg class="grupo-flecha" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>';
  const parche = el('img', 'grupo-parche');
  parche.src = parcheEscuadron(escuadron);
  parche.alt = '';
  titulo.append(parche, el('h2', null, escuadron));
  const aviones = [...new Set(lista.map((m) => m.avion).filter(Boolean))];
  const iconos = el('span', 'grupo-iconos');
  for (const avion of aviones) iconos.appendChild(iconoAvion(avion) || el('span', 'grupo-avion-texto', avion));
  titulo.appendChild(iconos);
  const resumen = `${lista.length} ${lista.length === 1 ? 'skin' : 'skins'} · ${instaladas} instalada${instaladas === 1 ? '' : 's'}`;
  titulo.appendChild(el('span', 'grupo-resumen', resumen));
  if (nuevas) titulo.appendChild(el('span', 'insignia-nuevo', nuevas === 1 ? '1 nueva' : `${nuevas} nuevas`));
  titulo.addEventListener('click', () => {
    grupo.classList.toggle('plegado');
    if (grupo.classList.contains('plegado')) plegados.add(escuadron); else plegados.delete(escuadron);
    guardarPlegados();
  });
  cab.appendChild(titulo);

  const sinActivar = lista.filter((m) => !m.seleccionado && !m.pendiente);
  cab.appendChild(el('div', 'grupo-separador'));
  if (sinActivar.length) {
    const todas = el('button', 'btn-texto', 'Instalar todas');
    todas.disabled = ocupado || estado.dcsAbierto;
    todas.addEventListener('click', () => accion(() => instalarVarias(sinActivar), `Instalando skins de ${escuadron}…`));
    cab.appendChild(todas);
  }
  grupo.appendChild(cab);

  const cuerpo = el('div', 'grupo-cuerpo');
  const rejilla = el('div', 'grupo-rejilla');
  ordenarNuevasPrimero(lista).forEach((m, j) => {
    const t = crearTarjeta(m);
    if (typeof fichaSkin === 'function') fichaSkin(m, t);
    t.style.setProperty('--i', i + j);
    rejilla.appendChild(t);
  });
  cuerpo.appendChild(rejilla);
  grupo.appendChild(cuerpo);
  return grupo;
}

const nuevosDe = (tipo) => estado.mods.filter((m) => m.pendiente && (tipo === 'mod' ? m.tipo !== 'livery' : m.tipo === 'livery'));

// Instala varias seguidas; para si se cancela y junta dónde ha ido cada una para avisar.
async function instalarVarias(mods) {
  let r = null;
  const instalados = [];
  for (const m of mods) {
    r = await launcher.seleccionar(m.id, true);
    instalados.push(...(r.instalados || []));
    if (r.cancelado) break;
  }
  return r && { ...r, instalados };
}

const instalarTodoNuevo = (tipo) => instalarVarias(nuevosDe(tipo));

// «Leído»: quita el aviso de nuevas de toda la vista sin instalar nada.
async function marcarLeidas(tipo) {
  for (const m of nuevosDe(tipo)) await launcher.seleccionar(m.id, false);
  return launcher.estado();
}

function pintarMods() {
  const skins = estado.mods.filter((m) => m.categoria === 'skin');
  const mods = estado.mods.filter((m) => m.categoria !== 'skin');
  pintarGrupos($('lista-skins'), skins, 'No hay skins');
  pintarLista($('lista-mods'), mods.filter((m) => m.categoria !== 'dependencia'), 'No hay mods');
  const deps = mods.filter((m) => m.categoria === 'dependencia');
  if (deps.length) {
    // Dependencias (SRS, Tacview…) arriba, con su título; los mods debajo con el suyo.
    const lista = $('lista-mods');
    lista.prepend(tituloSeccion('Programas', 'Se instalan en Windows', deps.length), ...deps.map(tarjetaMod), tituloSeccion('Mods', 'Van a Saved Games\\DCS', mods.length - deps.length));
  }

  const nSkins = skins.filter((m) => m.pendiente).length;
  const nMods = mods.filter((m) => m.pendiente).length;
  for (const [vista, n] of [['skins', nSkins], ['mods', nMods]]) {
    document.querySelector(`.rail-btn[data-vista="${vista}"]`).classList.toggle('con-aviso', n > 0);
    const b = document.querySelector(`#vista-${vista} .btn-instalar-nuevo`);
    b.classList.toggle('oculto-total', n < 2);
    b.textContent = `Instalar las ${n} nuevas`;
    b.disabled = ocupado || estado.dcsAbierto;
    const leido = document.querySelector(`#vista-${vista} .btn-leido`);
    leido.classList.toggle('oculto-total', n === 0);
    leido.disabled = ocupado || estado.dcsAbierto;
  }
  for (const [vista, lista] of [['skins', skins], ['mods', mods]]) {
    const noUsadas = lista.filter((m) => m.versionLocal && !m.seleccionado);
    const b = document.querySelector(`#vista-${vista} .btn-borrar-no-usadas`);
    b.classList.toggle('oculto-total', noUsadas.length === 0);
    b.textContent = `Borrar no usadas (${tamano(noUsadas.reduce((t, m) => t + (m.tamano || 0), 0)) || noUsadas.length})`;
    b.disabled = ocupado || estado.dcsAbierto;
    b.onclick = async () => {
      if (!(await confirmar({
        titulo: `¿Borrar del PC ${noUsadas.length === 1 ? '1 desactivada' : `las ${noUsadas.length} desactivadas`}?`,
        texto: 'Se pueden volver a poner con su botón «Instalar».', aceptar: 'Borrar', peligro: true,
      }))) return;
      accion(() => launcher.borrar(noUsadas.map((m) => m.id)));
    };
  }
  const total = nSkins + nMods;
  const aviso = $('aviso-hangar');
  aviso.classList.toggle('oculto-total', total === 0);
  $('aviso-hangar-texto').textContent = total === 1 ? '1 novedad en el hangar · Ver' : `${total} novedades en el hangar · Ver`;
  aviso.onclick = () => irA(nSkins ? 'skins' : 'mods');
}

const versionCorta = (v) => String(v || '').replace(/\.0$/, '');

function pintarActualizacion() {
  const a = estado?.actualizacion || { estado: 'nada' };
  const b = $('btn-actualizacion');
  const t = $('btn-actualizacion-texto');
  b.classList.toggle('oculto-total', a.estado === 'nada');
  b.disabled = a.estado === 'descargando' || a.estado === 'lista';
  if (a.estado === 'disponible') t.textContent = `Actualización disponible · v${versionCorta(a.version)}`;
  else if (a.estado === 'descargando') t.textContent = `Descargando actualización… ${a.porcentaje || 0}%`;
  else if (a.estado === 'lista') t.textContent = 'Reiniciando para actualizar…';
  else if (a.estado === 'error') t.textContent = 'Falló la actualización · reintentar';
}
$('btn-actualizacion').addEventListener('click', async () => {
  try { await launcher.actualizar(); } catch (err) { avisar(err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
});
launcher.alActualizacion((a) => { if (estado) { estado.actualizacion = a; pintarActualizacion(); } });

function pintar() {
  $('nombre-escuadron').textContent = estado.nombreEscuadron;
  $('lema').textContent = estado.lema;
  document.title = estado.nombreEscuadron;
  $('version-inicio').textContent = `Launcher v${versionCorta(estado.version)}`;
  const chip = $('chip-conexion');
  chip.textContent = 'Sin conexión';
  chip.className = `chip mal${estado.sinConexion ? '' : ' oculto'}`;
  $('btn-lanzar').disabled = ocupado || estado.dcsAbierto;
  $('btn-launcher-dcs').disabled = ocupado || estado.dcsAbierto;
  pintarModoVr();
  $('btn-lanzar-texto').textContent = estado.dcsAbierto ? 'DCS en marcha' : 'Lanzar DCS';
  const porBajar = estado.mods.filter((m) => m.seleccionado && !m.alDia).length;
  $('btn-lanzar-sub').textContent = estado.dcsAbierto ? 'En vuelo' : porBajar ? `${porBajar} por descargar antes` : 'Listo para despegar';
  $('btn-lanzar').classList.toggle('en-vuelo', Boolean(estado.dcsAbierto));
  $('progreso-mods').classList.toggle('oculto-total', !ocupado);
  // Siempre la versión instalada de DCS; si hay una más nueva, se marca y sale «Actualizar».
  $('aviso-dcs').classList.toggle('oculto', !estado.dcsLocal);
  $('aviso-dcs').classList.toggle('nueva', Boolean(estado.dcsNueva));
  $('aviso-dcs-texto').textContent = estado.dcsNueva ? `DCS ${estado.dcsNueva} disponible` : `DCS ${estado.dcsLocal || ''}`;
  $('btn-actualizar-dcs').classList.toggle('oculto-total', !estado.dcsNueva);
  $('btn-actualizar-dcs').disabled = ocupado || estado.dcsAbierto;
  pintarAvisoActualizaciones();
  for (const b of $$('.btn-actualizar')) b.disabled = ocupado || estado.dcsAbierto;
  for (const b of $$('.btn-refrescar')) b.disabled = ocupado;
  pintarActualizacion();
  pintarNovedad();
  pintarMods();
  if (typeof pintarMios === 'function') pintarMios(); // mis-mods.js
  if (typeof pintarHangarWeb === 'function') pintarHangarWeb(); // saludo, bloqueo sin sesión… (hangar-web.js)
  if (!ocupado) {
    const pendientes = estado.mods.filter((m) => m.seleccionado && !m.alDia).length;
    if (estado.dcsAbierto) ponerProgreso('DCS en marcha', null);
    else if (pendientes) ponerProgreso(`${pendientes} pendiente(s) de descargar`, 0);
    else mostrarEstado(false);
  }
}

// Skins y mods que el piloto ya tiene (descargados o puestos a mano) con versión nueva publicada.
// Las de la carpeta de DCS (externas) no se pueden tocar y no cuentan.
const porActualizar = () => estado.mods.filter((m) => m.seleccionado && !m.alDia
  && (m.versionLocal || m.propio || m.externo) && m.categoria !== 'dependencia');

// Inicio: «Actualización disponible: <skin>» (o «N skins por actualizar») con su botón.
function pintarAvisoActualizaciones() {
  const lista = porActualizar();
  $('aviso-skins').classList.toggle('oculto', !lista.length);
  if (!lista.length) return;
  const skins = lista.filter((m) => m.tipo === 'livery').length;
  const mods = lista.length - skins;
  const cuenta = (n, uno, varios) => (n ? `${n} ${n === 1 ? uno : varios}` : '');
  $('aviso-skins-texto').textContent = lista.length === 1
    ? `Actualización disponible: ${lista[0].nombre}`
    : `${[cuenta(skins, 'skin', 'skins'), cuenta(mods, 'mod', 'mods')].filter(Boolean).join(' y ')} por actualizar`;
  $('aviso-skins').title = lista.map((m) => m.nombre).join('\n');
  $('btn-actualizar-skins').disabled = ocupado || estado.dcsAbierto;
}
$('btn-actualizar-skins').addEventListener('click', () => accion(() => launcher.sincronizar(), 'Actualizando skins y mods…'));
$('btn-ver-skins').addEventListener('click', () => irA(porActualizar().some((m) => m.tipo === 'livery') ? 'skins' : 'mods'));

// Devuelve lo que devuelva `fn` (el estado nuevo), o undefined si no se ha podido.
async function accion(fn, textoInicio) {
  if (ocupado) return undefined;
  ocupado = true;
  for (const k of Object.keys(progresoPorMod)) delete progresoPorMod[k]; // los errores de la vez anterior
  if (textoInicio) ponerProgreso(textoInicio, 0);
  pintar();
  let hecho;
  try {
    const nuevo = await fn();
    hecho = nuevo;
    if (nuevo) estado = nuevo;
    for (const e of nuevo?.errores || []) avisar(e);
    if (nuevo?.cancelado) avisar('Descarga cancelada', 'info');
    for (const a of nuevo?.apartados || []) avisarApartado(a);
    if (nuevo?.hojasPuestas) avisar(`${nuevo.hojasPuestas} hojas puestas en la tableta: las verás en Kneeboard y en Charts la próxima vez que cargues una misión.`, 'info');
    for (const i of nuevo?.instalados || []) {
      avisar(`${i.nombre} instalada en ${i.donde}${i.alLanzar ? ' (se pone en DCS al lanzarlo desde el launcher)' : ''}`, 'info');
    }
    avisarDetectados(nuevo);
    if (nuevo?.abrirAjustes) irA('ajustes');
  } catch (err) {
    avisar(limpiarError(err));
  } finally {
    ocupado = false;
    mostrarCancelar(false);
    for (const k of Object.keys(progresoPorMod)) if (progresoPorMod[k].fase !== 'error') delete progresoPorMod[k];
    pintar();
  }
  if (hecho?.instalados?.some((i) => i.tableta)) ofrecerHojasTableta();
  return hecho;
}

// Recién instalada la tableta del F-16: ¿con los piernógrafos de la Multimission dentro?
async function ofrecerHojasTableta() {
  const { sePuede, puestas } = estado.mods.find((m) => m.tableta)?.tableta || {};
  if (!sePuede || puestas) return;
  if (await confirmar({
    titulo: '¿Pongo los piernógrafos en la tableta?',
    texto: 'Las hojas de la Multimission, en una carpeta por tema, y las cartas de Incirlik y Akrotiri. Se ponen al día con el MOD BANDITS y se quitan cuando quieras desde su ficha.',
    aceptar: 'Sí, ponerlos',
  })) accion(() => launcher.hojasTableta(true), 'Poniendo los piernógrafos…');
}

function mostrarCancelar(visible) {
  for (const b of $$('.btn-cancelar')) {
    if (visible && b.classList.contains('oculto-total')) b.disabled = false;
    b.classList.toggle('oculto-total', !visible);
  }
}
for (const b of $$('.btn-cancelar')) {
  b.addEventListener('click', () => {
    for (const x of $$('.btn-cancelar')) x.disabled = true;
    ponerProgreso('Cancelando…', null);
    launcher.cancelar();
  });
}
for (const b of $$('.btn-abrir-carpeta')) {
  const cual = b.closest('#vista-mods') ? 'mods' : 'liveries';
  b.title = `Abrir Saved Games\\DCS\\${cual === 'mods' ? 'Mods' : 'Liveries'}`;
  b.addEventListener('click', () => launcher.abrirCarpeta(cual));
}
for (const b of $$('.btn-leido')) {
  b.addEventListener('click', () => accion(() => marcarLeidas(b.closest('#vista-mods') ? 'mod' : 'livery')));
}

// Durante una descarga solo cambia la etiqueta de su tarjeta: repintar la lista entera
// cada 150 ms hacía que las tarjetas parpadearan y perdieran el hover.
function actualizarEtiqueta(id) {
  const m = estado?.mods.find((x) => x.id === id);
  const tarjeta = m && document.querySelector(`.mod[data-id="${CSS.escape(id)}"]`);
  if (!tarjeta) return;
  const [txt, clase] = etiquetaMod(m);
  const etiqueta = tarjeta.querySelector('.etiqueta');
  if (etiqueta) {
    etiqueta.textContent = txt;
    etiqueta.className = `etiqueta ${clase}`;
  } else {
    const instalar = tarjeta.querySelector('.mod-acciones .btn-primario');
    if (instalar) instalar.textContent = txt;
  }
}

function rellenarAjustes() {
  const a = estado.ajustes;
  $('aj-saved').value = a.savedGames || '';
  $('aj-exe').value = a.dcsExe || '';
  $('aj-aitrack').value = a.aitrackExe || '';
  $('aj-opentrack').value = a.opentrackExe || '';
  $('aj-trackir').value = a.trackirExe || '';
  $('aj-metalink-exe').value = a.metaLinkExe || '';
  $('aj-headtracking').checked = a.headTracking === true;
  $('aj-metalink').checked = a.metaLink === true;
  $('aj-copias').checked = a.guardarCopias !== false;
  for (const id of Object.keys(RUTAS)) validarRuta(id);
  $('aj-args').value = a.argumentos || '';
  $('aj-sesion').checked = a.modoSesion;
  $('aj-auto').checked = a.autoActualizar;
  $('aj-saltar').checked = a.saltarLauncherDcs !== false;
  $('aj-discord').checked = a.discord !== false;
  $('aj-version').textContent = `Launcher v${versionCorta(estado.version)}`;
}
// Rutas de Ajustes: el icono del campo se pone verde si la ruta existe y ámbar si no.
const RUTAS = { 'aj-saved': 'carpeta', 'aj-exe': 'exe', 'aj-aitrack': 'exe', 'aj-opentrack': 'exe', 'aj-trackir': 'exe', 'aj-metalink-exe': 'exe' };
async function validarRuta(id) {
  const valor = $(id).value.trim();
  const ok = Boolean(valor) && (await launcher.comprobarRuta(valor, RUTAS[id]));
  const campo = $(id).closest('.campo-ruta');
  campo.classList.toggle('ok', ok);
  campo.classList.toggle('mal', !ok);
  campo.title = ok ? 'Encontrada' : valor ? 'No existe esa ruta' : 'Sin elegir';
}
for (const id of Object.keys(RUTAS)) $(id).addEventListener('input', () => validarRuta(id));
$('aj-saved-elegir').addEventListener('click', async () => { const r = await launcher.elegirCarpeta(); if (r) { $('aj-saved').value = r; validarRuta('aj-saved'); } });
$('aj-exe-elegir').addEventListener('click', async () => { const r = await launcher.elegirExe(); if (r) { $('aj-exe').value = r; validarRuta('aj-exe'); } });
for (const [id, nombre, boton] of [['aj-aitrack', 'AITrack.exe'], ['aj-opentrack', 'opentrack.exe'], ['aj-trackir', 'TrackIR5.exe'], ['aj-metalink-exe', 'el programa de Oculus (OculusClient.exe o Client.exe)', 'aj-metalink']]) {
  $(`${boton || id}-elegir`).addEventListener('click', async () => { const r = await launcher.elegirExe(`Elige ${nombre}`); if (r) { $(id).value = r; validarRuta(id); } });
}
for (const [id, clave, nombre, boton] of [['aj-saved', 'savedGames', 'la carpeta Saved Games de DCS'], ['aj-exe', 'dcsExe', 'DCS.exe'], ['aj-metalink-exe', 'metaLinkExe', 'el programa de Oculus', 'aj-metalink']]) {
  $(`${boton || id}-detectar`).addEventListener('click', async (e) => {
    const b = e.currentTarget;
    b.classList.add('buscando');
    try {
      const r = await launcher.detectarRutas();
      if (r[clave]) { $(id).value = r[clave]; await validarRuta(id); }
      if (!r[clave] || !$(id).closest('.campo-ruta').classList.contains('ok')) avisar(`No encuentro ${nombre}. Elígela con el otro botón.`, 'info');
    } finally {
      setTimeout(() => b.classList.remove('buscando'), 500);
    }
  });
}
$('aj-abrir-metalink').addEventListener('click', () => accion(() => launcher.abrirMetaLink($('aj-metalink-exe').value.trim())));
$('aj-abrir-saved').addEventListener('click', () => launcher.abrirCarpeta('savedGames'));
$('aj-abrir-copias').addEventListener('click', async () => {
  if ((await launcher.abrirCarpeta('anteriores')) === 'sin-copias') avisar('Todavía no hay ninguna copia guardada.', 'info');
});
// Las skins que el piloto puso por su cuenta (antes del launcher): en Saved Games o en la carpeta de
// DCS (CoreMods, Bazar), también una copia vieja que quedó allí aunque el launcher ya lleve la suya.
// Antes de borrar enseña cuáles y dónde, con un botón para abrir cada carpeta y comprobarlo.
$('aj-borrar-copias').addEventListener('click', async () => {
  if (estado.dcsAbierto) return avisar('Cierra DCS antes de borrar.');
  if (!estado.hangarListo) return avisar('Inicia sesión para comparar tus skins con las del escuadrón.');
  let copias;
  try {
    copias = await launcher.listarCopias();
  } catch (err) {
    return avisar(limpiarError(err));
  }
  if (!copias.length) return avisar('No tienes ninguna skin puesta a mano: todas las lleva el launcher.', 'info');
  const lista = el('ul', 'lista-copias');
  for (const c of copias) {
    const li = el('li', 'copia');
    const cab = el('div', 'copia-cab');
    cab.append(el('strong', null, c.nombre));
    if (c.avion) cab.append(el('span', 'copia-avion', c.avion));
    li.append(cab);
    for (const ruta of c.rutas) {
      const fila = el('div', 'copia-ruta');
      const abrir = el('button', 'btn-texto', 'Abrir carpeta');
      abrir.type = 'button'; // dentro del formulario del diálogo: si no, lo cerraría
      abrir.addEventListener('click', async () => {
        try { await launcher.mostrarCopia(ruta); } catch (err) { avisar(limpiarError(err)); }
      });
      fila.append(el('code', null, ruta), abrir);
      li.append(fila);
    }
    lista.append(li);
  }
  const n = copias.length;
  const r = await elegir({
    titulo: n === 1 ? '¿Borrar tu skin puesta a mano?' : `¿Borrar tus ${n} skins puestas a mano?`,
    texto: 'Se borran del PC estas carpetas y no se pueden recuperar. Después se pone la versión del escuadrón de cada una. Si alguna está en Archivos de programa, Windows te pedirá permiso.',
    contenido: lista,
    botones: [['no', 'Cancelar', 'btn-contorno'], ['si', n === 1 ? 'Borrar y poner la del escuadrón' : `Borrar las ${n} y poner las del escuadrón`, 'btn-peligro']],
    foco: 0,
  });
  if (r !== 'si') return;
  accion(async () => {
    const nuevo = await launcher.borrarCopias();
    if (nuevo?.copiasBorradas) avisar(nuevo.copiasBorradas === 1 ? 'Borrada tu skin puesta a mano.' : `Borradas ${nuevo.copiasBorradas} skins puestas a mano.`, 'info');
    return nuevo;
  }, 'Borrando tus skins y poniendo las del escuadrón…');
});

// Los mods del piloto que se han quitado para que DCS se repare o se actualice.
function avisarRetirados({ retirados }) {
  if (retirados.length) avisar(`Se han quitado tus mods que cambian archivos de DCS (${retirados.join(', ')}). Cuando termine, vuelve a ponerlos en Mods › Mis mods.`, 'info');
}
$('aj-reparar').addEventListener('click', async () => {
  if (estado.dcsAbierto) return avisar('Cierra DCS antes de repararlo.');
  if (!(await confirmar({
    titulo: '¿Reparar DCS?',
    texto: 'Se abre la reparación oficial de DCS: revisa todos los archivos del juego y vuelve a descargar los que estén dañados o falten. Puede tardar bastante.\n\nLo que está en Saved Games (skins, mods del launcher y tus ajustes) no se toca. Los de «Mis mods» que cambian archivos de DCS se quitan antes.',
    aceptar: 'Reparar',
  }))) return;
  try {
    const r = await launcher.repararDcs();
    avisar(r.tipo === 'steam' ? 'Steam está verificando los archivos de DCS' : 'Reparación de DCS abierta. Sigue los pasos en su ventana.', 'info');
    avisarRetirados(r);
  } catch (err) {
    avisar(limpiarError(err));
  }
});
$('btn-novedades-dcs').addEventListener('click', () => launcher.novedadesDcs());
$('btn-actualizar-dcs').addEventListener('click', async () => {
  try {
    const r = await launcher.actualizarDcs();
    avisar('Actualizador de DCS abierto. Sigue los pasos en su ventana.', 'info');
    avisarRetirados(r);
  } catch (err) {
    avisar(limpiarError(err));
  }
});
$('aj-desinstalar').addEventListener('click', async () => {
  if (estado.dcsAbierto) return avisar('Cierra DCS antes de desinstalar el launcher.');
  if (!(await confirmar({
    titulo: '¿Desinstalar Bandits Launcher?',
    texto: 'Se borra el launcher, tus ajustes y todas las skins y mods que ha descargado. Antes se quitan de DCS y se recuperan los archivos que tenías. Los de «Mis mods» se desactivan, pero siguen en su carpeta.\n\nDCS y sus módulos no se tocan.',
    aceptar: 'Desinstalar', peligro: true,
  }))) return;
  try {
    await launcher.desinstalar();
    avisar('Desinstalando… el launcher se cerrará.', 'info');
  } catch (err) {
    avisar(limpiarError(err));
  }
});
$('aj-desactivar').addEventListener('click', () => accion(async () => {
  const r = await launcher.desactivarTodo();
  avisar('Mods desactivados', 'info');
  return r;
}));
$('form-ajustes').addEventListener('submit', (e) => {
  e.preventDefault();
  accion(async () => {
    const r = await launcher.guardarAjustes({
      savedGames: $('aj-saved').value.trim(),
      dcsExe: $('aj-exe').value.trim(),
      argumentos: $('aj-args').value.trim(),
      modoSesion: $('aj-sesion').checked,
      autoActualizar: $('aj-auto').checked,
      saltarLauncherDcs: $('aj-saltar').checked,
      discord: $('aj-discord').checked,
      guardarCopias: $('aj-copias').checked,
      headTracking: $('aj-headtracking').checked,
      aitrackExe: $('aj-aitrack').value.trim(),
      opentrackExe: $('aj-opentrack').value.trim(),
      trackirExe: $('aj-trackir').value.trim(),
      metaLink: $('aj-metalink').checked,
      metaLinkExe: $('aj-metalink-exe').value.trim(),
    });
    if (!r.errores?.length) avisar('Ajustes guardados', 'info');
    return r;
  });
});

for (const b of $$('.btn-refrescar')) {
  b.addEventListener('click', () => accion(async () => {
    const r = await launcher.refrescar();
    return r.mods.some((m) => m.seleccionado && !m.alDia) ? launcher.sincronizar() : r;
  }, 'Buscando novedades…'));
}
for (const b of $$('.btn-instalar-nuevo')) {
  b.addEventListener('click', () => accion(() => instalarTodoNuevo(b.closest('#vista-mods') ? 'mod' : 'livery'), 'Instalando novedades…'));
}
for (const b of $$('.btn-actualizar')) b.addEventListener('click', () => accion(() => launcher.sincronizar(), 'Actualizando…'));
// Monitor o VR: se elige aquí y se guarda al lanzar, así la próxima vez sale el último con el que se entró.
let modoVr = null;
function pintarModoVr() {
  const actual = modoVr || estado.ajustes?.modoVr || 'monitor';
  for (const b of $$('.modo-vr-opcion')) {
    b.classList.toggle('activo', b.dataset.modo === actual);
    b.setAttribute('aria-pressed', String(b.dataset.modo === actual));
    b.disabled = ocupado || Boolean(estado.dcsAbierto);
  }
}
for (const b of $$('.modo-vr-opcion')) {
  b.addEventListener('click', () => {
    modoVr = b.dataset.modo;
    pintarModoVr();
  });
}

// Sin sesión o sin lo obligatorio, primero un aviso (hangar-web.js, avisoAntesDeLanzar).
// Con `true`, DCS se abre en su propia pantalla de inicio (el botón gris «Launcher de DCS»).
async function lanzarDcs(conLauncherDcs = false) {
  if (typeof avisoAntesDeLanzar === 'function' && !(await avisoAntesDeLanzar())) return;
  const modo = modoVr || estado.ajustes?.modoVr || 'monitor';
  if (conLauncherDcs === true) accion(() => launcher.lanzar(true, modo), 'Abriendo el launcher de DCS…');
  else accion(() => launcher.lanzar(false, modo), 'Preparando mods…');
}
$('btn-lanzar').addEventListener('click', () => lanzarDcs());
$('btn-launcher-dcs').addEventListener('click', () => lanzarDcs(true));
$('rail-modulos').addEventListener('click', async () => {
  if (ocupado) return avisar('Espera a que termine la descarga', 'info');
  if (estado.dcsAbierto) return avisar('DCS ya está abierto: los módulos se gestionan desde su pantalla de inicio.', 'info');
  if (!(await confirmar({
    kicker: 'Módulos de DCS',
    titulo: '¿Abrir el launcher de DCS?',
    texto: 'Los módulos se instalan y desinstalan desde el gestor de módulos del launcher oficial de DCS. Se abrirá DCS en su pantalla de inicio.',
    aceptar: 'Abrir DCS',
  }))) return;
  accion(() => launcher.lanzar(true), 'Abriendo el launcher de DCS…');
});

launcher.alProgreso((p) => {
  if (p.fase === 'nada') {
    delete progresoPorMod[p.id];
    if (!ocupado) pintar();
    return;
  }
  progresoPorMod[p.id] = p;
  if (p.fase === 'detectado' && !ocupado) delete progresoPorMod[p.id];
  const mod = estado?.mods.find((m) => m.id === p.id);
  const nombre = mod?.nombre || p.id;
  if (p.fase === 'comprobando') ponerProgreso(`Comprobando ${nombre} en tu PC…`, null);
  else if (p.fase === 'detectado') ponerProgreso(`${nombre}: ya estaba en tu PC`, 1);
  else if (p.fase === 'descomprimiendo') ponerProgreso(`Descomprimiendo ${nombre}…`, 1);
  else if (p.fase === 'error') ponerProgreso(`Error con ${nombre}`, 0);
  else if (p.fase === 'listo') ponerProgreso(`${nombre} listo`, 1);
  else if (p.total) ponerProgreso(`Descargando ${nombre} · ${tamano(p.recibido)} de ${tamano(p.total)}`, p.recibido / p.total);
  else ponerProgreso(`Descargando ${nombre} · ${tamano(p.recibido)}`, null);
  if (ocupado && p.recibido != null) mostrarCancelar(true);
  if (ocupado) actualizarEtiqueta(p.id);
  else pintarMods();
});

launcher.alEstado((nuevo) => { estado = nuevo; avisarDetectados(nuevo); pintar(); });

async function cargarIdentidad() {
  const r = estado.recursos || {};
  const nav = $('enlaces');
  nav.replaceChildren();
  for (const e of estado.enlaces || []) {
    const b = el('button', null, e.texto);
    b.addEventListener('click', async () => {
      if (await confirmar({ titulo: `¿Abrir «${e.texto}» en la web?`, texto: `Se abrirá ${e.url} en tu navegador.`, aceptar: 'Abrir web' })) launcher.abrirEnlace(e.url);
    });
    nav.appendChild(b);
  }
  $('redes').replaceChildren(...(estado.redes || []).map((r) => {
    const b = el('button', 'red');
    b.title = r.texto;
    b.setAttribute('aria-label', r.texto);
    const img = el('img');
    img.src = `redes/${r.icono}.svg`;
    img.alt = '';
    b.appendChild(img);
    b.addEventListener('click', async () => {
      if (await confirmar({ titulo: `¿Abrir ${r.texto}?`, texto: `Se abrirá ${r.url} en tu navegador.`, aceptar: `Abrir ${r.texto}` })) launcher.abrirEnlace(r.url);
    });
    return b;
  }));

  await Promise.all(Object.entries(r.fuentes || {}).map(async ([nombre, url]) => {
    try {
      const datos = await launcher.recurso(url);
      const fuente = new FontFace(nombre, datos.buffer.slice(datos.byteOffset, datos.byteOffset + datos.byteLength));
      document.fonts.add(await fuente.load());
      document.body.classList.add(`fuente-${nombre.toLowerCase()}`);
    } catch { /* se queda con la fuente de respaldo */ }
  }));

  iniciarFondos(r.fondos || []);
}

function iniciarFondos(inicial) {
  if (!inicial.length) return;
  // Las fotos salen de la galería de la web y se renuevan al refrescar: siempre la lista actual.
  const lista = () => (estado?.recursos?.fondos?.length ? estado.recursos.fondos : inicial);
  const capas = [$('fondo-a'), $('fondo-b')];
  let actual = 0;
  let indice = Math.floor(Math.random() * inicial.length);
  // Las fotos que suben a la web mientras el launcher está abierto salen en cuanto llegan (cada 15 min se pide la lista).
  const conocidas = new Set(inicial.map((f) => f.url));
  const nuevas = [];
  const mostrar = async () => {
    const fondos = lista();
    for (const x of fondos) if (!conocidas.has(x.url)) { conocidas.add(x.url); nuevas.push(x); }
    const f = nuevas.shift() || fondos[indice++ % fondos.length];
    try {
      const url = URL.createObjectURL(new Blob([await launcher.recurso(f.url)]));
      const capa = capas[actual];
      const otra = capas[1 - actual];
      capa.onload = () => {
        capa.classList.remove('visible');
        void capa.offsetWidth;
        capa.classList.add('visible');
        otra.classList.remove('visible');
        const vieja = otra.src;
        setTimeout(() => { if (vieja.startsWith('blob:')) URL.revokeObjectURL(vieja); }, 2000);
        if (typeof pintarCreditoFoto === 'function') pintarCreditoFoto(f); // hangar-web.js
        else $('credito-foto').textContent = f.autor ? `Captura de ${f.autor}` : '';
        actual = 1 - actual;
      };
      capa.src = url;
    } catch { /* sin conexión y sin caché: se queda el fondo liso */ }
  };
  mostrar();
  setInterval(() => { if (lista().length > 1) mostrar(); }, 5000);
}

(async () => {
  estado = await launcher.estado();
  pintar();
  document.body.classList.add('arrancando');
  setTimeout(() => document.body.classList.remove('arrancando'), 1600);
  cargarIdentidad();
  for (const a of estado.avisosManifest || []) console.warn('manifest:', a);
  await ponerModsAlDia(); // avisos-mods.js
})();
