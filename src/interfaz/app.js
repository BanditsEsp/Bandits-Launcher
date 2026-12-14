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

function mostrarEstado(visible) {
  $('texto-progreso').classList.toggle('oculto', !visible);
  document.querySelector('.barra').classList.toggle('oculto', !visible);
}

function ponerProgreso(texto, fraccion = null) {
  mostrarEstado(true);
  $('texto-progreso').textContent = texto;
  document.querySelector('.barra').classList.toggle('indeterminada', fraccion == null && ocupado);
  $('barra-relleno').style.width = fraccion == null ? '0' : `${Math.round(fraccion * 100)}%`;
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
}
for (const b of $$('.rail-btn[data-vista]')) b.addEventListener('click', () => irA(b.dataset.vista));
$('rail-recargar').addEventListener('click', () => {
  if (ocupado) return avisar('Espera a que termine la descarga', 'info');
  launcher.reiniciar();
});
$('rail-web').addEventListener('click', () => {
  if (estado?.web) launcher.abrirEnlace(estado.web);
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

$('lista-noticias').addEventListener('wheel', (e) => {
  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.currentTarget.scrollLeft += e.deltaY; e.preventDefault(); }
}, { passive: false });
function pintarNoticias() {
  const cont = $('lista-noticias');
  cont.replaceChildren();
  const lista = estado.noticias.escuadron;
  if (!lista.length) {
    cont.appendChild(el('div', 'tira-vacia', estado.sinConexion ? 'Sin conexión' : 'Sin noticias'));
    return;
  }
  lista.forEach((n, i) => {
    const t = el('button', 'tarjeta-noticia');
    t.style.setProperty('--i', i);
    t.append(el('time', null, n.fecha), el('h3', null, n.titulo), el('p', null, n.texto));
    t.addEventListener('click', () => abrirNoticias('Noticias de Bandits', n.titulo, [n], true));
    cont.appendChild(t);
  });
}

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
  if (p && p.fase !== 'listo') return [p.fase === 'descomprimiendo' ? 'Descomprimiendo…' : 'Descargando…', 'pendiente'];
  if (!m.seleccionado) return m.versionLocal ? ['Desactivada', ''] : ['No instalada', ''];
  if (m.tipo === 'instalador') return m.versionLocal ? (m.alDia ? ['Descargado', 'listo'] : ['Actualización', 'pendiente']) : ['Sin descargar', 'pendiente'];
  if (!m.versionLocal) return ['Sin descargar', 'pendiente'];
  if (!m.alDia) return ['Actualización', 'pendiente'];
  if (m.activo) return ['Activo en DCS', 'activo'];
  return [estado.ajustes.modoSesion ? 'Listo (al lanzar)' : 'Listo', 'listo'];
}

function detalleMod(m, conAvion = true) {
  const fecha = m.actualizado ? new Date(m.actualizado) : null;
  const cuando = fecha && !isNaN(fecha) ? `actualizada el ${fecha.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}` : `v${m.version}`;
  return [conAvion ? m.avion : '', cuando, tamano(m.tamano), m.obligatorio ? 'obligatorio' : ''].filter(Boolean).join(' · ');
}

function crearTarjeta(m, conAvion = true) {
  const fila = el('div', `mod${m.activo ? ' activo' : ''}${m.pendiente ? ' nuevo' : ''}`);
  const info = el('div');
  const nombre = el('div', 'mod-nombre', m.nombre);
  if (m.pendiente) nombre.prepend(el('span', 'insignia-nuevo', 'Nueva'));
  info.appendChild(nombre);
  info.appendChild(el('div', 'mod-detalle', detalleMod(m, conAvion)));
  if (m.descripcion) info.appendChild(el('div', 'mod-desc', m.descripcion));

  if (m.pendiente) {
    const acciones = el('div', 'mod-acciones');
    const si = el('button', 'btn-primario', 'Instalar');
    const no = el('button', 'btn-texto', 'No, gracias');
    si.disabled = no.disabled = ocupado || estado.dcsAbierto;
    si.addEventListener('click', () => accion(() => launcher.seleccionar(m.id, true), `Instalando ${m.nombre}…`));
    no.addEventListener('click', () => accion(() => launcher.seleccionar(m.id, false)));
    acciones.append(no, si);
    fila.classList.add('sin-interruptor');
    fila.append(info, acciones);
    return fila;
  }

  const inter = el('label', 'interruptor');
  const chk = document.createElement('input');
  chk.type = 'checkbox';
  chk.checked = m.seleccionado;
  chk.disabled = m.obligatorio || ocupado || estado.dcsAbierto;
  chk.title = m.obligatorio ? 'Obligatorio para el escuadrón' : '';
  chk.addEventListener('change', () => accion(() => launcher.seleccionar(m.id, chk.checked)));
  inter.append(chk, el('span'));
  const [txt, clase] = etiquetaMod(m);
  const derecha = el('div', 'mod-derecha');
  if (m.tipo === 'instalador' && m.seleccionado && m.versionLocal && m.alDia && !progresoPorMod[m.id]) {
    const abrir = el('button', 'btn-primario', 'Abrir instalador');
    abrir.disabled = ocupado || estado.dcsAbierto;
    abrir.addEventListener('click', async () => {
      try { await launcher.abrirInstalador(m.id); } catch (err) { avisar(limpiarError(err)); }
    });
    derecha.appendChild(abrir);
  } else {
    derecha.appendChild(el('span', `etiqueta ${clase}`, txt));
  }
  if (m.versionLocal && !m.obligatorio && !progresoPorMod[m.id]) {
    const borrar = el('button', 'btn-borrar');
    borrar.title = 'Borrar del PC';
    borrar.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';
    borrar.disabled = ocupado || estado.dcsAbierto;
    borrar.addEventListener('click', () => {
      if (!confirm(`¿Borrar «${m.nombre}» del PC?\n\nSe puede volver a instalar activando su interruptor.`)) return;
      accion(() => launcher.borrar(m.id));
    });
    derecha.appendChild(borrar);
  }
  fila.append(inter, info, derecha);
  return fila;
}

const ordenarNuevasPrimero = (mods) => [...mods.filter((m) => m.pendiente), ...mods.filter((m) => !m.pendiente)];

function pintarLista(contenedor, mods, vacio) {
  contenedor.replaceChildren();
  if (!mods.length) {
    contenedor.appendChild(el('div', 'lista-vacia', estado.sinConexion ? 'Sin conexión' : vacio));
    return;
  }
  ordenarNuevasPrimero(mods).forEach((m, i) => {
    const t = crearTarjeta(m);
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

function pintarGrupos(contenedor, mods, vacio) {
  contenedor.replaceChildren();
  if (!mods.length) {
    contenedor.appendChild(el('div', 'lista-vacia', estado.sinConexion ? 'Sin conexión' : vacio));
    return;
  }
  const grupos = new Map();
  for (const m of mods) {
    const avion = m.avion || 'Otras';
    if (!grupos.has(avion)) grupos.set(avion, []);
    grupos.get(avion).push(m);
  }
  const orden = [...grupos.entries()].sort(([a, la], [b, lb]) => {
    const na = la.some((m) => m.pendiente);
    const nb = lb.some((m) => m.pendiente);
    if (na !== nb) return na ? -1 : 1;
    if (a === 'Otras' || b === 'Otras') return a === 'Otras' ? 1 : -1;
    return a.localeCompare(b, 'es');
  });

  let i = 0;
  for (const [avion, lista] of orden) {
    const instaladas = lista.filter((m) => m.seleccionado).length;
    const nuevas = lista.filter((m) => m.pendiente).length;
    const grupo = el('section', `grupo-avion${plegados.has(avion) && !nuevas ? ' plegado' : ''}`);
    grupo.style.setProperty('--i', i);

    const cab = el('div', 'grupo-cabecera');
    const titulo = el('button', 'grupo-titulo');
    titulo.innerHTML = '<svg class="grupo-flecha" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>';
    titulo.appendChild(el('h2', null, avion));
    const resumen = `${lista.length} ${lista.length === 1 ? 'skin' : 'skins'} · ${instaladas} instalada${instaladas === 1 ? '' : 's'}`;
    titulo.appendChild(el('span', 'grupo-resumen', resumen));
    if (nuevas) titulo.appendChild(el('span', 'insignia-nuevo', nuevas === 1 ? '1 nueva' : `${nuevas} nuevas`));
    titulo.addEventListener('click', () => {
      grupo.classList.toggle('plegado');
      if (grupo.classList.contains('plegado')) plegados.add(avion); else plegados.delete(avion);
      guardarPlegados();
    });
    cab.appendChild(titulo);

    const sinActivar = lista.filter((m) => !m.seleccionado && !m.pendiente);
    const medidor = el('div', 'grupo-medidor');
    const relleno = el('div');
    relleno.style.width = `${Math.round((instaladas / lista.length) * 100)}%`;
    medidor.appendChild(relleno);
    cab.appendChild(medidor);
    if (sinActivar.length) {
      const todas = el('button', 'btn-texto', 'Instalar todas');
      todas.disabled = ocupado || estado.dcsAbierto;
      todas.addEventListener('click', () => accion(async () => {
        let r;
        for (const m of sinActivar) r = await launcher.seleccionar(m.id, true);
        return r;
      }, `Instalando skins del ${avion}…`));
      cab.appendChild(todas);
    }
    grupo.appendChild(cab);

    const cuerpo = el('div', 'grupo-cuerpo');
    const rejilla = el('div', 'grupo-rejilla');
    ordenarNuevasPrimero(lista).forEach((m, j) => {
      const t = crearTarjeta(m, false);
      t.style.setProperty('--i', i + j);
      rejilla.appendChild(t);
    });
    cuerpo.appendChild(rejilla);
    grupo.appendChild(cuerpo);
    contenedor.appendChild(grupo);
    i++;
  }
}

async function instalarTodoNuevo(tipo) {
  const nuevos = estado.mods.filter((m) => m.pendiente && (tipo === 'mod' ? m.tipo !== 'livery' : m.tipo === 'livery'));
  for (const m of nuevos) await launcher.seleccionar(m.id, true);
  return launcher.estado();
}

function pintarMods() {
  const skins = estado.mods.filter((m) => m.tipo === 'livery');
  const mods = estado.mods.filter((m) => m.tipo !== 'livery');
  pintarGrupos($('lista-skins'), skins, 'No hay skins');
  pintarLista($('lista-mods'), mods, 'No hay mods');

  const nSkins = skins.filter((m) => m.pendiente).length;
  const nMods = mods.filter((m) => m.pendiente).length;
  for (const [vista, n] of [['skins', nSkins], ['mods', nMods]]) {
    document.querySelector(`.rail-btn[data-vista="${vista}"]`).classList.toggle('con-aviso', n > 0);
    const b = document.querySelector(`#vista-${vista} .btn-instalar-nuevo`);
    b.classList.toggle('oculto-total', n < 2);
    b.textContent = `Instalar las ${n} nuevas`;
    b.disabled = ocupado || estado.dcsAbierto;
  }
  for (const [vista, lista] of [['skins', skins], ['mods', mods]]) {
    const noUsadas = lista.filter((m) => m.versionLocal && !m.seleccionado && !m.obligatorio);
    const b = document.querySelector(`#vista-${vista} .btn-borrar-no-usadas`);
    b.classList.toggle('oculto-total', noUsadas.length === 0);
    b.textContent = `Borrar no usadas (${tamano(noUsadas.reduce((t, m) => t + (m.tamano || 0), 0)) || noUsadas.length})`;
    b.disabled = ocupado || estado.dcsAbierto;
    b.onclick = () => {
      if (!confirm(`¿Borrar del PC ${noUsadas.length === 1 ? '1 desactivada' : `las ${noUsadas.length} desactivadas`}?\n\nSe pueden volver a instalar activando su interruptor.`)) return;
      accion(() => launcher.borrar(noUsadas.map((m) => m.id)));
    };
  }
  const total = nSkins + nMods;
  const aviso = $('aviso-hangar');
  aviso.classList.toggle('oculto-total', total === 0);
  $('aviso-hangar-texto').textContent = total === 1 ? '1 novedad en el hangar · Ver' : `${total} novedades en el hangar · Ver`;
  aviso.onclick = () => irA(nSkins ? 'skins' : 'mods');
}

const DURACION_OP = 3 * 3600 * 1000;
let opActual = null;

function proximaOperacion() {
  const ahora = Date.now();
  return (estado?.noticias?.operaciones || []).find((o) => o.inicio + DURACION_OP > ahora) || null;
}

const dos = (n) => String(n).padStart(2, '0');

function pintarOperacion() {
  const op = proximaOperacion();
  const caja = $('operacion');
  caja.classList.toggle('oculto-total', !op);
  if (!op) { opActual = null; return; }
  if (opActual?.inicio !== op.inicio || opActual?.titulo !== op.titulo) {
    opActual = op;
    $('op-titulo').textContent = op.titulo;
    const f = new Date(op.inicio);
    const dia = f.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
    $('op-fecha').textContent = op.conHora ? `${dia} · ${f.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}` : dia;
  }
  const falta = op.inicio - Date.now();
  const enCurso = falta <= 0;
  caja.classList.toggle('en-curso', enCurso);
  $('op-kicker').textContent = enCurso ? 'Operación en curso' : 'Próxima operación';
  const cuenta = $('op-cuenta');
  if (enCurso) {
    if (!cuenta.classList.contains('vivo')) {
      cuenta.replaceChildren(el('span', 'op-vivo', 'En el aire'));
      cuenta.classList.add('vivo');
    }
    return;
  }
  cuenta.classList.remove('vivo');
  const s = Math.floor(falta / 1000);
  const partes = [[Math.floor(s / 86400), 'días'], [Math.floor(s / 3600) % 24, 'horas'], [Math.floor(s / 60) % 60, 'min'], [s % 60, 'seg']];
  if (cuenta.children.length !== 4 || cuenta.querySelector('.op-vivo')) {
    cuenta.replaceChildren(...partes.map(() => {
      const c = el('span', 'op-celda');
      c.append(el('b'), el('i'));
      return c;
    }));
  }
  partes.forEach(([v, txt], k) => {
    const c = cuenta.children[k];
    const b = c.querySelector('b');
    const nuevo = dos(v);
    if (b.textContent !== nuevo) {
      b.textContent = nuevo;
      if (k === 3 || b.dataset.listo) animar(b, 'tic');
      b.dataset.listo = '1';
    }
    c.querySelector('i').textContent = txt;
  });
}
$('operacion').addEventListener('click', () => {
  const op = proximaOperacion();
  if (op) abrirNoticias('Próxima operación', op.titulo, [{ fecha: $('op-fecha').textContent, titulo: op.titulo, texto: op.texto }], true);
});
setInterval(() => { if (estado) pintarOperacion(); }, 1000);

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
  const chip = $('chip-conexion');
  chip.textContent = 'Sin conexión';
  chip.className = `chip mal${estado.sinConexion ? '' : ' oculto'}`;
  $('btn-lanzar').disabled = ocupado || estado.dcsAbierto;
  $('btn-lanzar-texto').textContent = estado.dcsAbierto ? 'DCS en marcha' : 'Lanzar DCS';
  for (const b of $$('.btn-actualizar')) b.disabled = ocupado || estado.dcsAbierto;
  for (const b of $$('.btn-refrescar')) b.disabled = ocupado;
  pintarActualizacion();
  pintarNovedad();
  pintarNoticias();
  pintarOperacion();
  pintarMods();
  if (!ocupado) {
    const pendientes = estado.mods.filter((m) => m.seleccionado && !m.alDia).length;
    if (estado.dcsAbierto) ponerProgreso('DCS en marcha', null);
    else if (pendientes) ponerProgreso(`${pendientes} pendiente(s) de descargar`, 0);
    else mostrarEstado(false);
  }
}

async function accion(fn, textoInicio) {
  if (ocupado) return;
  ocupado = true;
  if (textoInicio) ponerProgreso(textoInicio, 0);
  pintar();
  try {
    const nuevo = await fn();
    if (nuevo) estado = nuevo;
    for (const e of nuevo?.errores || []) avisar(e);
    if (nuevo?.abrirAjustes) irA('ajustes');
  } catch (err) {
    avisar(limpiarError(err));
  } finally {
    ocupado = false;
    for (const k of Object.keys(progresoPorMod)) if (progresoPorMod[k].fase !== 'error') delete progresoPorMod[k];
    pintar();
  }
}

function rellenarAjustes() {
  const a = estado.ajustes;
  $('aj-saved').value = a.savedGames || '';
  $('aj-exe').value = a.dcsExe || '';
  $('aj-args').value = a.argumentos || '';
  $('aj-sesion').checked = a.modoSesion;
  $('aj-auto').checked = a.autoActualizar;
  $('aj-saltar').checked = a.saltarLauncherDcs !== false;
  $('aj-discord').checked = a.discord !== false;
  $('aj-version').textContent = `Launcher v${versionCorta(estado.version)}`;
}
$('aj-saved-elegir').addEventListener('click', async () => { const r = await launcher.elegirCarpeta(); if (r) $('aj-saved').value = r; });
$('aj-exe-elegir').addEventListener('click', async () => { const r = await launcher.elegirExe(); if (r) $('aj-exe').value = r; });
$('aj-abrir-saved').addEventListener('click', () => launcher.abrirCarpeta('savedGames'));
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
$('btn-lanzar').addEventListener('click', () => accion(() => launcher.lanzar(), 'Preparando mods…'));

launcher.alProgreso((p) => {
  progresoPorMod[p.id] = p;
  const mod = estado?.mods.find((m) => m.id === p.id);
  const nombre = mod?.nombre || p.id;
  if (p.fase === 'descomprimiendo') ponerProgreso(`Descomprimiendo ${nombre}…`, 1);
  else if (p.fase === 'error') ponerProgreso(`Error con ${nombre}`, 0);
  else if (p.fase === 'listo') ponerProgreso(`${nombre} listo`, 1);
  else if (p.total) ponerProgreso(`Descargando ${nombre} · ${tamano(p.recibido)} de ${tamano(p.total)}`, p.recibido / p.total);
  else ponerProgreso(`Descargando ${nombre} · ${tamano(p.recibido)}`, null);
  pintarMods();
});

launcher.alEstado((nuevo) => { estado = nuevo; pintar(); });

async function cargarIdentidad() {
  const r = estado.recursos || {};
  const nav = $('enlaces');
  nav.replaceChildren();
  for (const e of estado.enlaces || []) {
    const b = el('button', null, e.texto);
    b.addEventListener('click', () => launcher.abrirEnlace(e.url));
    nav.appendChild(b);
  }

  await Promise.all(Object.entries(r.fuentes || {}).map(async ([nombre, url]) => {
    try {
      const datos = await launcher.recurso(url);
      const fuente = new FontFace(nombre, datos.buffer.slice(datos.byteOffset, datos.byteOffset + datos.byteLength));
      document.fonts.add(await fuente.load());
    } catch { /* se queda con la fuente de respaldo */ }
  }));

  iniciarFondos(r.fondos || []);
}

function iniciarFondos(fondos) {
  if (!fondos.length) return;
  const capas = [$('fondo-a'), $('fondo-b')];
  let actual = 0;
  let indice = Math.floor(Math.random() * fondos.length);
  const mostrar = async () => {
    const f = fondos[indice % fondos.length];
    indice++;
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
        $('credito-foto').textContent = f.autor ? `Captura de ${f.autor}` : '';
        actual = 1 - actual;
      };
      capa.src = url;
    } catch { /* sin conexión y sin caché: se queda el fondo liso */ }
  };
  mostrar();
  if (fondos.length > 1) setInterval(mostrar, 5000);
}

(async () => {
  estado = await launcher.estado();
  pintar();
  document.body.classList.add('arrancando');
  setTimeout(() => document.body.classList.remove('arrancando'), 1600);
  cargarIdentidad();
  for (const a of estado.avisosManifest || []) console.warn('manifest:', a);
  if (estado.ajustes.autoActualizar && estado.mods.some((m) => m.seleccionado && !m.alDia)) {
    accion(() => launcher.sincronizar(), 'Descargando novedades del escuadrón…');
  }
})();
