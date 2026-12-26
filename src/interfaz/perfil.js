// Vista «Perfil»: la ficha del piloto con la cuenta del escuadrón (la misma de la web).
// Usa las utilidades de app.js ($, el, avisar, confirmar). Todo el texto entra con
// textContent: nada de lo que llega de la web se interpreta como HTML.

const cuenta = launcher.cuenta;
let perfilActual = null;
let cargandoPerfil = false;
// url -> promesa de su blob: URL. La promesa y no el resultado: la misma imagen (el
// avatar) se pide a la vez desde varios sitios y así solo se descarga una vez.
const imagenesPerfil = new Map();

const fechaCorta = (iso) => (iso ? new Date(iso).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—');
const fechaLarga = (iso) => (iso ? new Date(iso).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const numero = (n, dec = 0) => (n == null ? '—' : Number(n).toLocaleString('es-ES', { minimumFractionDigits: dec, maximumFractionDigits: dec }));

// Las imágenes remotas no se pueden poner directamente (la CSP solo deja las
// locales): las pide el proceso principal, que las guarda en caché. Mientras
// cargan, y si fallan, la imagen sigue ocupando su sitio pero no se ve (clase
// pf-img-oculta): así no se descolocan las filas. Devuelve si se ha podido poner.
// Un SVG solo se pinta en <img> si el Blob dice que lo es (los PNG/WebP se reconocen solos).
// En <img> el SVG no ejecuta scripts.
const tipoImagen = (url) => (/\.svg(\?|$)/i.test(url) ? { type: 'image/svg+xml' } : {});

function ponerImagen(img, url) {
  img.classList.add('pf-img-oculta');
  if (!url) return Promise.resolve(false);
  return new Promise(async (fin) => {
    let src;
    try {
      if (!imagenesPerfil.has(url)) imagenesPerfil.set(url, cuenta.imagen(url).then((d) => URL.createObjectURL(new Blob([d], tipoImagen(url)))));
      src = await imagenesPerfil.get(url);
    } catch {
      imagenesPerfil.delete(url); // se puede volver a intentar
      return fin(false);
    }
    img.onload = () => { img.classList.remove('pf-img-oculta'); fin(true); };
    img.onerror = () => fin(false);
    img.src = src;
  });
}

// Una imagen (en base64, de cualquier formato que lea una página) a PNG de 256×256, también en base64.
// «cubrir» recorta lo que sobra (la foto); «encajar» la deja entera con transparencia alrededor (el
// parche). La llama main.js para el Panel BANDITS de DCS, que solo lee PNG.
async function aPngCuadrado(base64, modo) {
  const LADO = 256;
  const datos = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const img = await createImageBitmap(new Blob([datos]));
  const escala = (modo === 'cubrir' ? Math.max : Math.min)(LADO / img.width, LADO / img.height);
  const [ancho, alto] = [img.width * escala, img.height * escala];
  const lienzo = Object.assign(document.createElement('canvas'), { width: LADO, height: LADO });
  const c = lienzo.getContext('2d');
  c.imageSmoothingQuality = 'high';
  c.drawImage(img, (LADO - ancho) / 2, (LADO - alto) / 2, ancho, alto);
  return lienzo.toDataURL('image/png').split(',')[1];
}

function imagen(clase, url, alt = '') {
  const img = el('img', clase);
  img.alt = alt;
  ponerImagen(img, url);
  return img;
}

// Caja «Documentación» de Perfil y Cualificaciones: lleva a Docs › Cualificaciones.
function enlaceDocs(texto) {
  const docs = el('div', 'pf-docs');
  docs.append(el('span', 'pf-docs-icono'), el('div', 'pf-docs-texto'));
  docs.lastChild.append(el('strong', null, 'Documentación'), el('span', null, texto));
  const b = el('button', 'btn-contorno', 'Ver en Docs');
  b.addEventListener('click', () => abrirDocs('cualificaciones'));
  docs.append(b);
  return docs;
}

function seccion(titulo, extra) {
  const s = el('section', 'pf-seccion');
  const cab = el('div', 'pf-seccion-cab');
  cab.append(el('h2', null, titulo));
  if (extra) cab.append(el('span', 'pf-contador', extra));
  s.append(cab);
  return s;
}

function cifra(etiqueta, valor, nota, icono, esTexto = false) {
  const c = el('div', `pf-cifra${esTexto ? ' es-texto' : ''}`);
  if (icono) c.append(imagen('pf-cifra-icono', icono));
  const t = el('div', 'pf-cifra-texto');
  t.append(el('span', 'pf-cifra-etiqueta', etiqueta), el('span', 'pf-cifra-valor', valor));
  if (nota) t.append(el('span', 'pf-cifra-nota', nota));
  c.append(t);
  return c;
}

function enlaceWeb(nodo, url) {
  if (!url) return;
  nodo.classList.add('pf-enlace');
  nodo.title = 'Abrir en la web';
  nodo.addEventListener('click', () => cuenta.abrirWeb(url));
}

// ── Sin sesión ──────────────────────────────────────────────────────────────

function pintarSinSesion(esperando = false) {
  perfilActual = null;
  for (const id of ['pf-web', 'pf-refrescar', 'pf-cerrar']) $(id).classList.add('oculto-total');
  pintarRail(null);

  const c = $('pf-contenido');
  c.replaceChildren();
  const caja = el('div', 'pf-entrar');
  const emblema = el('img', 'pf-entrar-emblema');
  emblema.src = 'emblema.png';
  emblema.alt = '';
  caja.append(emblema, el('h2', null, 'Tu cuenta del escuadrón'));

  if (esperando) {
    caja.append(el('p', null, 'Termina en el navegador: entra con tu cuenta, comprueba que la web enseña este código y pulsa «Autorizar». El launcher te espera aquí.'));
    // Llega por cuenta.alCodigo en cuanto se abre el navegador.
    const codigo = el('div', 'pf-codigo');
    codigo.append(el('span', null, 'Código'), el('strong', null, codigoSesion || '··· ···'));
    caja.append(codigo);
    const fila = el('div', 'pf-entrar-botones');
    const cancelar = el('button', 'btn-contorno', 'Cancelar');
    cancelar.addEventListener('click', () => cuenta.cancelar());
    const otra = el('button', 'btn-texto', 'Abrir el navegador otra vez');
    otra.addEventListener('click', () => { cuenta.cancelar(); setTimeout(iniciarSesion, 50); });
    fila.append(el('span', 'pf-esperando'), cancelar, otra);
    caja.append(fila);
  } else {
    caja.append(el('p', null, 'Inicia sesión con la misma cuenta de banditsesp.com para ver aquí tu ficha de piloto: horas, misiones, actividad en el servidor, cualificaciones, condecoraciones y módulos.'));
    const entrar = el('button', 'btn-primario', 'Iniciar sesión');
    entrar.addEventListener('click', iniciarSesion);
    caja.append(entrar, el('p', 'nota', 'Se abrirá tu navegador. La sesión se queda guardada en este PC hasta que la cierres.'));
  }
  c.append(caja);
  avisarCambioPerfil();
}

// Cada intento lleva su número: si se cancela uno para abrir otro, la respuesta
// tardía del primero no debe pintar encima del segundo.
let intentoSesion = 0;
let codigoSesion = null;
cuenta.alCodigo((codigo) => {
  codigoSesion = codigo;
  const caja = document.querySelector('.pf-codigo strong');
  if (caja) caja.textContent = codigo;
});

async function iniciarSesion() {
  const intento = ++intentoSesion;
  codigoSesion = null;
  pintarSinSesion(true);
  const r = await cuenta.iniciar();
  if (intento !== intentoSesion) return;
  if (r.error) {
    if (r.codigo !== 'cancelado') avisar(r.error);
    return pintarSinSesion(false);
  }
  avisar(`Sesión iniciada${r.apodo ? ` como ${r.apodo}` : ''}.`, 'info');
  cargarPerfil();
}

// ── Con sesión ──────────────────────────────────────────────────────────────

function pintarRail(perfil) {
  const avatar = $('rail-perfil-avatar');
  const icono = document.querySelector('#rail-perfil svg');
  // El icono de siempre hasta que el avatar se ha cargado bien; si no carga, se queda el icono.
  avatar.classList.add('oculto-total');
  icono.classList.remove('oculto-total');
  if (!perfil?.piloto?.avatar) return;
  ponerImagen(avatar, perfil.piloto.avatar).then((ok) => {
    if (!ok || perfilActual !== perfil) return;
    avatar.classList.remove('oculto-total');
    icono.classList.add('oculto-total');
  });
}

function pintarCabecera(p) {
  const piloto = p.piloto;
  const cab = el('div', 'pf-ficha');
  const avatar = el('img', 'pf-avatar');
  avatar.alt = piloto.apodo;
  cab.append(avatar);
  // Un avatar de Discord que ya no existe: el emblema del escuadrón en su lugar.
  ponerImagen(avatar, piloto.avatar).then((ok) => {
    if (ok) return;
    avatar.onload = () => avatar.classList.remove('pf-img-oculta');
    avatar.src = 'emblema.png';
  });
  const datos = el('div', 'pf-ficha-datos');
  datos.append(el('div', 'pf-apodo', piloto.apodo));
  if (piloto.nombreReal) datos.append(el('div', 'pf-nombre', piloto.nombreReal));
  const chips = el('div', 'pf-chips');
  chips.append(el('span', `pf-chip situacion-${piloto.situacion?.clave || 'active'}`, piloto.situacion?.texto || 'Activo'));
  if (piloto.mando) chips.append(el('span', 'pf-chip mando', 'Mando'));
  chips.append(el('span', 'pf-chip', `En el escuadrón desde ${fechaCorta(piloto.enEscuadronDesde)}`));
  datos.append(chips);
  cab.append(datos);
  return cab;
}

function pintarCifras(p) {
  const c = p.cifras;
  const fila = el('div', 'pf-cifras');
  fila.append(
    cifra('Misiones', numero(c.misiones)),
    cifra('Horas de vuelo', `${numero(c.horas, 1)} h`),
    cifra('Aeronave favorita', c.aeronaveFavorita?.nombre || 'Sin elegir', null, c.aeronaveFavorita?.icono || null, true),
  );
  const mv = c.masVolada;
  const nota = !mv ? null : mv.metrica === 'time' ? `${numero(mv.horas, 1)} h en el servidor` : `${mv.misiones} ${mv.misiones === 1 ? 'misión' : 'misiones'}`;
  fila.append(cifra('Más volada', mv?.nombre || 'Sin datos', nota, mv?.icono || null, true));
  return fila;
}

function pintarServidor(s) {
  const sec = seccion('En el servidor');
  if (!s) {
    sec.append(el('p', 'pf-vacio', 'Tu cuenta de DCS no está vinculada todavía. Vincúlala desde el servidor para ver aquí tu actividad.'));
    return sec;
  }
  if (s.aviso) sec.append(el('p', 'pf-aviso', s.aviso));
  const kpis = el('div', 'pf-kpis');
  const kpi = (etiqueta, valor) => { const k = el('div', 'pf-kpi'); k.append(el('span', 'pf-kpi-valor', valor), el('span', 'pf-kpi-etiqueta', etiqueta)); return k; };
  kpis.append(
    kpi('Despegues', numero(s.despegues)),
    kpi('Aterrizajes', s.porcentajeAterrizajes == null ? numero(s.aterrizajes) : `${numero(s.aterrizajes)} · ${s.porcentajeAterrizajes}%`),
    kpi('Sesiones', numero(s.sesiones)),
    kpi('Min. por sesión', numero(s.minutosPorSesion)),
    kpi('Eyecciones', numero(s.eyecciones)),
    kpi('Último vuelo', s.ultimoVuelo ? fechaCorta(s.ultimoVuelo) : '—'),
  );
  sec.append(kpis);

  const filas = s.aeronaves?.filas || [];
  if (filas.length) {
    const lista = el('div', 'pf-barras');
    const unidad = s.aeronaves.metrica === 'hours' ? ' h' : '';
    for (const f of filas) {
      const b = el('div', 'pf-barra');
      const nombre = el('div', 'pf-barra-nombre');
      nombre.append(imagen('pf-barra-icono', f.icono), el('span', null, f.nombre));
      const pista = el('div', 'pf-barra-pista');
      const relleno = el('div', 'pf-barra-relleno');
      relleno.style.width = `${Math.max(2, Math.min(100, f.porcentaje))}%`;
      pista.append(relleno);
      b.append(nombre, pista, el('span', 'pf-barra-valor', `${numero(f.valor, unidad ? 1 : 0)}${unidad}`));
      lista.append(b);
    }
    sec.append(lista);
  }

  if (s.areas?.length) {
    const areas = el('div', 'pf-areas');
    for (const a of s.areas) {
      const chip = el('span', 'pf-area', `${a.nombre} · ${a.veces}`);
      chip.style.setProperty('--color-area', /^#[0-9a-f]{3,8}$/i.test(a.color) ? a.color : 'var(--acento)');
      areas.append(chip);
    }
    sec.append(areas);
  }
  return sec;
}

function pintarHistorial(lista) {
  const sec = seccion('Historial operativo');
  if (!lista.length) {
    sec.append(el('p', 'pf-vacio', 'Todavía no hay misiones en tu historial.'));
    return sec;
  }
  for (const m of lista) {
    const fila = el('div', 'pf-mision');
    fila.append(imagen('pf-mision-icono', m.aeronave?.icono));
    const t = el('div', 'pf-mision-texto');
    t.append(el('span', 'pf-mision-titulo', m.titulo), el('span', 'pf-mision-detalle', [m.escuadron, m.indicativo, m.aeronave?.nombre].filter(Boolean).join(' · ')));
    fila.append(t, el('time', 'pf-mision-fecha', fechaCorta(m.fecha)));
    enlaceWeb(fila, m.url);
    sec.append(fila);
  }
  return sec;
}

function pintarActividad(lista) {
  const sec = seccion('Actividad');
  if (!lista.length) {
    sec.append(el('p', 'pf-vacio', 'Sin actividad todavía.'));
    return sec;
  }
  const ul = el('ul', 'pf-actividad');
  for (const a of lista) {
    const li = el('li', `pf-evento tipo-${String(a.tipo || '').replace(/[^a-z-]/g, '')}`);
    const t = el('div', 'pf-evento-texto');
    t.append(el('span', 'pf-evento-titulo', a.titulo));
    if (a.detalle) t.append(el('span', 'pf-evento-detalle', a.detalle));
    li.append(el('span', 'pf-evento-punto'), t, el('time', 'pf-evento-fecha', fechaLarga(a.fecha)));
    ul.append(li);
  }
  sec.append(ul);
  return sec;
}

// Al pulsar una condecoración: qué es y cuándo se obtuvo.
function abrirCondecoracion(c) {
  const caja = el('div', 'pf-cond');
  const img = imagen('pf-cond-img', c.imagen, c.nombre);
  if (!c.obtenida) img.classList.add('bloqueada');
  const texto = el('div', 'pf-cond-texto');
  texto.append(el('span', `pf-cond-estado${c.obtenida ? ' obtenida' : ''}`,
    c.obtenida ? (c.fecha ? `Obtenida el ${new Date(c.fecha).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' })}` : 'Obtenida') : 'Aún no la tienes'));
  texto.append(el('p', null, c.descripcion || (c.obtenida ? 'Sin descripción.' : 'Lo que significa se ve cuando la consigues.')));
  caja.append(img, texto);
  abrirDetalle(c.categoria || 'Condecoración', c.nombre, caja);
}

function pintarCondecoraciones(grupos) {
  const total = grupos.reduce((n, g) => n + g.items.filter((i) => i.obtenida).length, 0);
  const sec = seccion('Condecoraciones', total ? `${total} obtenidas` : null);
  if (!grupos.length) {
    sec.append(el('p', 'pf-vacio', 'Todavía no tienes condecoraciones.'));
    return sec;
  }
  for (const g of grupos) {
    if (g.grupo) sec.append(el('div', 'pf-grupo', g.grupo));
    const rejilla = el('div', 'pf-medallas');
    for (const c of g.items) {
      const m = el('button', `pf-medalla${c.obtenida ? '' : ' bloqueada'}`);
      m.title = c.obtenida ? `${c.nombre} · ${c.fecha ? fechaLarga(c.fecha) : 'obtenida'}` : `${c.nombre} (sin obtener)`;
      m.append(imagen('pf-medalla-img', c.imagen, c.nombre), el('span', 'pf-medalla-nombre', c.nombre));
      m.addEventListener('click', () => abrirCondecoracion({ categoria: g.grupo, ...c }));
      rejilla.append(m);
    }
    sec.append(rejilla);
  }
  return sec;
}

const RESULTADOS = { apto: 'apto', repetir: 'repetir', no_apto: 'no-apto' };

// ── Notas de la rúbrica (1-4) ──
// Cada tarea se puntúa de 1 a 4 con los mismos colores que la web: 1 rojo, 2 ámbar, 3 azul,
// 4 verde y N/A gris. Se usan aquí (rúbrica del perfil) y en el detalle de Cualificaciones.
const ESCALA_NOTAS = { 1: 'Unsatisfactory', 2: 'Accepted', 3: 'Proficient', 4: 'Above Standard' };

function textoNota(n) {
  const web = typeof datosCq !== 'undefined' ? datosCq?.escala?.find((s) => Number(s.valor) === n) : null;
  return web?.texto || ESCALA_NOTAS[n] || '';
}

const redondearNota = (nota) => (nota == null || isNaN(nota) ? null : Math.min(4, Math.max(1, Math.round(Number(nota)))));

// «3 · Proficient»: el número en un círculo de color y el nombre de la nota.
function chipNota(nota) {
  const n = redondearNota(nota);
  const chip = el('span', `nota-chip nota-${n ?? 'na'}`);
  chip.append(el('span', 'nota-n', n == null ? '–' : String(n)), el('span', 'nota-t', n == null ? 'N/A' : textoNota(n)));
  return chip;
}

// Cuántas tareas sacaron cada nota: «4 ×12 · 3 ×10 · 2 ×5».
function repartoNotas(rubrica) {
  const caja = el('div', 'notas-reparto');
  for (const n of [4, 3, 2, 1, null]) {
    const cuantas = rubrica.filter((r) => redondearNota(r.nota) === n).length;
    if (!cuantas) continue;
    const c = el('span', `nota-cuenta nota-${n ?? 'na'}`);
    c.append(el('span', 'nota-n', n == null ? '–' : String(n)), el('span', null, `× ${cuantas}`));
    c.title = `${cuantas} ${cuantas === 1 ? 'tarea' : 'tareas'} con ${n == null ? 'N/A' : `${n} · ${textoNota(n)}`}`;
    caja.append(c);
  }
  return caja;
}

// La rúbrica tarea a tarea: número, tarea y su nota.
function listaRubrica(rubrica) {
  const ol = el('ol', 'notas-lista');
  rubrica.forEach((r, i) => {
    const li = el('li', `nota-fila nota-${redondearNota(r.nota) ?? 'na'}`);
    li.append(el('span', 'nota-fila-num', String(i + 1)), el('span', 'nota-fila-tarea', r.aspecto), chipNota(r.nota));
    ol.append(li);
  });
  return ol;
}

function abrirEvaluacion(e) {
  const caja = el('div', 'pf-eval');
  const cab = el('div', 'pf-eval-cab');
  if (e.aeronave?.icono) cab.append(imagen('pf-eval-icono', e.aeronave.icono));
  cab.append(el('span', `pf-resultado ${RESULTADOS[e.resultado?.clave] || ''}`, e.resultado?.texto || 'Sin resultado'));
  caja.append(cab);
  const datos = el('dl', 'pf-eval-datos');
  for (const [k, v] of [
    ['Programa', e.programa],
    ['Aeronave', e.aeronave?.nombre],
    ['Fecha', e.fecha ? fechaLarga(e.fecha) : null],
    ['Evaluador', e.evaluador],
    ['Nota media', e.nota == null ? null : `${numero(e.nota, 1)} · ${textoNota(redondearNota(e.nota))}`],
  ]) {
    if (!v) continue;
    datos.append(el('dt', null, k), el('dd', null, v));
  }
  caja.append(datos);
  if (e.rubrica?.length) {
    caja.append(el('div', 'pf-grupo', `Rúbrica (${e.rubrica.length})`), repartoNotas(e.rubrica), listaRubrica(e.rubrica));
  }
  abrirDetalle(e.checkride ? 'Check ride' : 'Cualificación', e.nombre, caja);
}

function pintarCualificaciones(q) {
  const evaluaciones = q?.evaluaciones || [];
  const sec = seccion('Cualificaciones', q?.enVigor ? `${q.enVigor} en vigor` : null);
  const kpis = el('div', 'pf-kpis pf-kpis-cuatro');
  const kpi = (etiqueta, valor, clase = '') => { const k = el('div', `pf-kpi ${clase}`); k.append(el('span', 'pf-kpi-valor', numero(valor)), el('span', 'pf-kpi-etiqueta', etiqueta)); return k; };
  kpis.append(kpi('En vigor', q?.enVigor || 0, 'vigor'), kpi('Aptos', q?.aptos || 0, 'apto'), kpi('Repetir', q?.repetir || 0, 'repetir'), kpi('No aptos', q?.noAptos || 0, 'no-apto'));
  sec.append(kpis);
  if (!evaluaciones.length) {
    sec.append(el('p', 'pf-vacio', 'Todavía no tienes evaluaciones. Pídelas a tu instructor cuando estés listo.'));
  } else {
    const lista = el('div', 'pf-evaluaciones');
    for (const e of evaluaciones) {
      const fila = el('button', 'pf-evaluacion');
      fila.append(imagen('pf-mision-icono', e.aeronave?.icono));
      const t = el('div', 'pf-mision-texto');
      t.append(el('span', 'pf-mision-titulo', e.nombre), el('span', 'pf-mision-detalle', [e.programa, e.aeronave?.nombre, e.fecha ? fechaCorta(e.fecha) : null].filter(Boolean).join(' · ')));
      fila.append(t, el('span', `pf-resultado ${RESULTADOS[e.resultado?.clave] || ''}`, e.resultado?.texto || '—'));
      fila.addEventListener('click', () => abrirEvaluacion(e));
      lista.append(fila);
    }
    sec.append(lista);
  }
  sec.append(enlaceDocs('Los documentos de las cualificaciones a las que ya has llegado están en Docs.'));
  return sec;
}

function pintarModulos(lista) {
  const sec = seccion('Módulos', lista.length ? `${lista.length} adquiridos` : null);
  if (!lista.length) {
    sec.append(el('p', 'pf-vacio', 'No hay módulos registrados. Se sacan de tus roles de Discord.'));
    return sec;
  }
  const rejilla = el('div', 'pf-modulos');
  for (const m of lista) {
    const chip = el('div', 'pf-modulo');
    chip.title = m.nombre;
    chip.append(imagen('pf-modulo-icono', m.icono), el('span', null, m.nombre));
    rejilla.append(chip);
  }
  sec.append(rejilla);
  return sec;
}

function pintarPerfil(p) {
  perfilActual = p;
  for (const id of ['pf-web', 'pf-refrescar', 'pf-cerrar']) $(id).classList.remove('oculto-total');
  pintarRail(p);

  const c = $('pf-contenido');
  c.replaceChildren();
  if (p.sinConexion) c.append(el('p', 'pf-aviso', 'Sin conexión con la web: es la última ficha que se descargó.'));
  c.append(pintarCabecera(p), pintarCifras(p));
  const columnas = el('div', 'pf-columnas');
  const izq = el('div', 'pf-columna');
  const der = el('div', 'pf-columna');
  izq.append(pintarServidor(p.servidor), pintarHistorial(p.historial || []), pintarCondecoraciones(p.condecoraciones || []));
  der.append(pintarCualificaciones(p.cualificaciones), pintarActividad(p.actividad || []), pintarModulos(p.modulos || []));
  columnas.append(izq, der);
  c.append(columnas);
  avisarCambioPerfil();
}

// El saludo de Inicio y la sesión en Ajustes (hangar-web.js) usan la ficha.
function avisarCambioPerfil() {
  if (typeof pintarSaludo === 'function' && estado) { pintarSaludo(); pintarCuentaAjustes(); }
}

async function cargarPerfil() {
  if (cargandoPerfil) return;
  cargandoPerfil = true;
  if (!perfilActual) $('pf-contenido').replaceChildren(el('p', 'pf-vacio', 'Cargando tu ficha…'));
  try {
    const r = await cuenta.perfil();
    if (r.error) {
      if (r.codigo === 'sin-sesion') {
        if (perfilActual || vistaActual === 'perfil') avisar(r.error, 'info');
        return pintarSinSesion(false);
      }
      avisar(r.error);
      if (!perfilActual) $('pf-contenido').replaceChildren(el('p', 'pf-vacio', r.error));
      return;
    }
    pintarPerfil(r.perfil);
  } finally {
    cargandoPerfil = false;
  }
}

$('pf-refrescar').addEventListener('click', cargarPerfil);
$('pf-web').addEventListener('click', () => perfilActual?.piloto?.perfilUrl && cuenta.abrirWeb(perfilActual.piloto.perfilUrl));
async function cerrarSesion() {
  const si = await confirmar({
    titulo: '¿Cerrar sesión?',
    texto: 'Este PC dejará de estar conectado a tu cuenta del escuadrón. Podrás volver a entrar cuando quieras.',
    aceptar: 'Cerrar sesión',
    peligro: true,
  });
  if (!si) return;
  await cuenta.cerrar();
  pintarSinSesion(false);
}
$('pf-cerrar').addEventListener('click', cerrarSesion);

// Al entrar en la vista se refresca; app.js ya se encarga de enseñarla.
$('rail-perfil').addEventListener('click', () => {
  if (perfilActual) cargarPerfil();
});

(async () => {
  const e = await cuenta.estado();
  if (e.conectado) cargarPerfil();
  else pintarSinSesion(false);
})();
