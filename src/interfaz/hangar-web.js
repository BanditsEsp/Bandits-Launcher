// Lo que sale de la web del escuadrón además del perfil: el saludo de Inicio, las
// próximas operaciones, la vista «Servidor», el bloqueo sin sesión, la sesión en
// Ajustes y, en cada skin o mod, sus fotos, su etiqueta y sus versiones.
//
// Usa las utilidades de app.js ($, el, estado, avisar, irA, accion) y de perfil.js
// (ponerImagen, imagen, perfilActual, iniciarSesion, cerrarSesion). Todo el texto
// entra con textContent: nada de lo que llega de la web se interpreta como HTML.

const hangarWeb = launcher.hangar;

// ── Utilidades ──────────────────────────────────────────────────────────────

const diaHora = (iso) => {
  const d = new Date(iso);
  const dia = d.toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });
  return `${dia} · ${d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`;
};

// «En 2 d 4 h», «En 35 min»… y «En curso» si ya ha empezado.
function cuentaAtras(iso) {
  const min = Math.round((new Date(iso) - Date.now()) / 60000);
  if (min <= 0) return 'En curso';
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  if (d) return `En ${d} d ${h} h`;
  if (h) return `En ${h} h ${min % 60} min`;
  return `En ${min} min`;
}

// Las skins se versionan por fecha (2026.12.14.1930): se enseñan como fecha.
function textoVersion(v) {
  if (!v) return '';
  const f = String(v).match(/^(\d{4})\.(\d{2})\.(\d{2})\.(\d{2})(\d{2})$/);
  if (f) return new Date(Date.UTC(f[1], f[2] - 1, f[3], f[4], f[5])).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
  // Los de Google Drive se versionan como «tamaño-fecha en ms»: también como fecha.
  const d = String(v).match(/^\d+-(\d{13})$/);
  if (d) return new Date(Number(d[1])).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
  return /^\d/.test(v) ? `v${v}` : String(v);
}

// -1, 0 o 1 comparando número a número («2.1.0.6» < «2.4.1.0»). null si no se pueden comparar.
function compararVersiones(a, b) {
  const pa = String(a).match(/\d+/g);
  const pb = String(b).match(/\d+/g);
  if (!pa || !pb) return null;
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = Number(pa[i] || 0) - Number(pb[i] || 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

const ICONO_CANDADO = '<svg viewBox="0 0 24 24"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
const ICONO_COPIAR = '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/></svg>';
const ICONO_OJO = '<svg viewBox="0 0 24 24"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';

const conSesion = () => Boolean(estado?.sesion?.conectado);

// Entrar: la vista Perfil enseña «Termina en el navegador» mientras tanto.
function entrar() {
  irA('perfil');
  iniciarSesion();
}

// Las imágenes del hangar solo se pueden pedir después de que el proceso principal
// las haya permitido (las del catálogo que tiene ahora mismo).
let permiso = Promise.resolve();
let estadoPermitido = null;
function imagenHangar(img, url) {
  if (estadoPermitido !== estado) {
    estadoPermitido = estado;
    permiso = hangarWeb.permitirImagenes().catch(() => {});
  }
  return permiso.then(() => ponerImagen(img, url));
}

// ── Diálogo de detalle (fotos, condecoraciones, evaluaciones) ───────────────

function abrirDetalle(kicker, titulo, contenido, clase = '') {
  $('dialogo-detalle').className = `dialogo dialogo-detalle ${clase}`;
  $('dd-kicker').textContent = kicker;
  $('dd-titulo').textContent = titulo;
  $('dd-contenido').replaceChildren(...[].concat(contenido));
  $('dialogo-detalle').showModal();
}
$('dd-cerrar').addEventListener('click', () => $('dialogo-detalle').close());
$('dialogo-detalle').addEventListener('click', (e) => { if (e.target.id === 'dialogo-detalle') e.target.close(); });

// ── Cada skin, mod o dependencia: fotos, etiqueta y versiones ───────────────

// Skins en ficha: la foto manda. Ocupa todo el ancho de la tarjeta, lleva encima el
// nombre, el avión y el estado, y sus fotos se pasan DENTRO de la tarjeta (flechas y
// puntos; al pulsarla se amplía). Debajo, toda la información y, al pie, interruptor y botones.
const fotoSkin = new Map(); // id → foto que se estaba viendo (sobrevive a los repintados)

function fichaSkin(m, fila) {
  const fotos = m.imagenes || [];
  const foto = el('div', `ficha-foto${fotos.length ? '' : ' sin-fotos'}`);
  const capa = el('img', 'ficha-img');
  capa.alt = '';
  if (fotos.length) {
    foto.append(capa);
  } else {
    const parche = el('img', 'ficha-parche');
    parche.src = parcheEscuadron(nombreEscuadron(m));
    parche.alt = '';
    foto.append(parche, el('span', 'ficha-sin-fotos', 'Sin fotos todavía'));
  }
  foto.append(el('div', 'ficha-velo'));

  // Encima de la foto: estado (arriba a la izquierda), obligatoria (derecha) y el nombre abajo.
  const arriba = el('div', 'ficha-arriba');
  const aviso = fila.querySelector('.insignia-nuevo') || fila.querySelector('.mod-derecha .etiqueta');
  if (aviso) arriba.append(aviso);
  arriba.append(el('span', 'espaciador'));
  arriba.append(el('span', `ficha-oblig ${m.obligatorio ? 'obligatorio' : 'opcional'}`, m.obligatorio ? 'Obligatoria' : 'Opcional'));
  const titulo = el('div', 'ficha-titulo');
  const nombre = fila.querySelector('.mod-nombre');
  if (nombre) titulo.append(nombre);
  if (m.avion) titulo.append(etiquetaAvion(m.avion));
  foto.append(arriba, titulo);

  if (fotos.length > 1) {
    let i = Math.min(fotoSkin.get(m.id) || 0, fotos.length - 1);
    const puntos = el('div', 'ficha-puntos');
    const mostrar = () => {
      fotoSkin.set(m.id, i);
      capa.classList.remove('cambia');
      void capa.offsetWidth;
      capa.classList.add('cambia');
      imagenHangar(capa, fotos[i]);
      [...puntos.children].forEach((p, j) => p.classList.toggle('activo', j === i));
    };
    const mover = (d) => { i = (i + d + fotos.length) % fotos.length; mostrar(); };
    for (const [clase, d, texto, ruta] of [['ant', -1, 'Foto anterior', 'M15 5l-7 7 7 7'], ['sig', 1, 'Foto siguiente', 'M9 5l7 7-7 7']]) {
      const b = el('button', `ficha-flecha ${clase}`);
      b.type = 'button';
      b.title = texto;
      b.setAttribute('aria-label', texto);
      b.innerHTML = `<svg viewBox="0 0 24 24"><path d="${ruta}"/></svg>`;
      b.addEventListener('click', () => mover(d));
      foto.append(b);
    }
    fotos.forEach((_u, j) => {
      const p = el('button', 'ficha-punto');
      p.type = 'button';
      p.title = `Foto ${j + 1} de ${fotos.length}`;
      p.addEventListener('click', () => { i = j; mostrar(); });
      puntos.append(p);
    });
    foto.append(puntos);
    mostrar();
  } else if (fotos.length) {
    imagenHangar(capa, fotos[0]);
  }
  // Pulsar la foto la amplía, empezando por la que se está viendo.
  if (fotos.length) {
    foto.classList.add('ampliable');
    foto.title = 'Ampliar';
    foto.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      abrirDetalle('Skin', m.nombre, galeria(m, Math.min(fotoSkin.get(m.id) || 0, fotos.length - 1)), 'dialogo-fotos');
    });
  }

  // Lo que estaba en la línea de detalle (avión · fecha · tamaño) sin repetir el avión.
  const info = fila.querySelector('.mod-detalle')?.parentElement;
  if (info) {
    info.classList.add('ficha-info');
    info.querySelector('.mod-detalle .avion')?.nextSibling?.remove(); // el « · » de detrás
    info.querySelector('.mod-detalle .avion')?.remove();
    // La etiqueta Obligatoria ya va en la foto.
    info.querySelector('.hg-etiqueta.obligatorio, .hg-etiqueta.opcional')?.remove();
    if (!info.querySelector('.hg-etiquetas')?.children.length) info.querySelector('.hg-etiquetas')?.remove();
  }
  fila.classList.add('ficha');
  fila.prepend(foto);
}

// Mods y dependencias: la tarjeta de crearTarjeta se ordena en tres partes iguales para todas.
//   cabecera: icono (su foto o sus iniciales), nombre, etiquetas y tamaño, e interruptor
//   cuerpo:   descripción y avisos (otra versión, ruta del programa, versión nueva del autor)
//   pie:      un solo estado («● Activo en DCS», con sus versiones debajo) y los botones
function fichaMod(m, fila) {
  const texto = fila.querySelector('.hg-texto') || fila.querySelector(':scope > div:not(.mod-derecha):not(.mod-acciones)');
  if (!texto) return;
  const inter = fila.querySelector(':scope > .interruptor');
  const derecha = fila.querySelector(':scope > .mod-derecha, :scope > .mod-acciones');
  const galeriaAbierta = fila.querySelector(':scope > .hg-galeria');

  const icono = fila.querySelector('.hg-mini') || iniciales(m);
  icono.classList.add('tm-icono');
  const titulo = el('div', 'tm-titulo');
  const nombre = texto.querySelector('.mod-nombre');
  const meta = el('div', 'tm-meta');
  meta.append(...(texto.querySelector('.hg-etiquetas')?.children || []));
  const detalle = texto.querySelector('.mod-detalle');
  if (detalle?.textContent) meta.append(el('span', 'tm-tamano', detalle.textContent));
  titulo.append(nombre, meta);
  const cab = el('div', 'tm-cab');
  cab.append(icono, titulo);
  if (inter) cab.append(inter);

  const cuerpo = el('div', 'tm-cuerpo');
  for (const n of texto.querySelectorAll('.mod-desc, .hg-otra-version, .hg-ruta-dep, .hg-autor')) cuerpo.append(n);

  // El estado: la misma .etiqueta (actualizarEtiqueta la cambia durante la descarga), con un
  // punto de su color; las versiones, debajo y en pequeño.
  const etiqueta = derecha?.querySelector('.etiqueta')
    || el('span', `etiqueta ${m.pendiente ? 'nuevo' : 'listo'}`, m.pendiente ? 'Nuevo · sin instalar' : 'Instalador descargado');
  const estadoMod = el('div', 'tm-estado');
  estadoMod.append(etiqueta);
  const versiones = texto.querySelector('.hg-versiones');
  if (versiones) estadoMod.append(versiones);
  const pie = el('div', 'tm-pie');
  pie.append(estadoMod);
  if (derecha) {
    derecha.className = 'tm-acciones';
    pie.append(derecha);
  }

  fila.replaceChildren(cab);
  if (cuerpo.children.length) fila.append(cuerpo);
  fila.append(pie);
  if (galeriaAbierta) fila.append(galeriaAbierta);
  fila.classList.add('tarjeta-mod');
}

// Sin foto: sus iniciales sobre un color propio (siempre el mismo para el mismo mod).
function iniciales(m) {
  const palabras = String(m.nombre).replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean);
  const letras = (palabras.length > 1 ? palabras[0][0] + palabras[1][0] : (palabras[0] || '?').slice(0, 2)).toUpperCase();
  const tono = [...String(m.id)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const caja = el('div', 'tm-iniciales', letras);
  caja.style.setProperty('--tono', tono);
  return caja;
}

// Tarjetas abiertas: sobreviven a los repintados de la lista.
const expandidas = new Set();

// Galería dentro de la tarjeta: foto grande, flechas y miniaturas (sin ampliar: todo se ve en la tarjeta).
function galeria(m, inicio = 0) {
  const fotos = m.imagenes;
  let i = inicio;
  const caja = el('div', 'hg-galeria');
  const escenario = el('div', 'hg-escenario');
  const fondo = el('img', 'hg-escenario-fondo');
  const grande = el('img', 'hg-escenario-foto');
  fondo.alt = '';
  grande.alt = m.nombre;
  const marco = el('div', 'hg-ampliar');
  marco.append(grande);
  escenario.append(fondo, marco);
  const tira = el('div', 'hg-galeria-tira');
  const mostrar = () => {
    imagenHangar(grande, fotos[i]);
    imagenHangar(fondo, fotos[i]);
    [...tira.children].forEach((t, j) => t.classList.toggle('activa', j === i));
    contador.textContent = `${i + 1} / ${fotos.length}`;
  };
  const contador = el('span', 'hg-foto-contador');
  if (fotos.length > 1) {
    const mover = (d) => { i = (i + d + fotos.length) % fotos.length; mostrar(); };
    for (const [clase, d, titulo, ruta] of [['hg-visor-ant', -1, 'Anterior', 'M15 5l-7 7 7 7'], ['hg-visor-sig', 1, 'Siguiente', 'M9 5l7 7-7 7']]) {
      const b = el('button', `btn-flecha ${clase}`);
      b.innerHTML = `<svg viewBox="0 0 24 24"><path d="${ruta}"/></svg>`;
      b.title = titulo;
      b.addEventListener('click', () => mover(d));
      escenario.append(b);
    }
    escenario.append(contador);
    fotos.forEach((u, j) => {
      const b = el('button', 'hg-foto-mini');
      const img = el('img');
      img.alt = '';
      imagenHangar(img, u);
      b.append(img);
      b.addEventListener('click', () => { i = j; mostrar(); });
      tira.append(b);
    });
  }
  caja.append(escenario);
  if (fotos.length > 1) caja.append(tira);
  mostrar();
  return caja;
}

function lineaVersiones(m) {
  const linea = el('div', 'hg-versiones');
  const parte = (texto, clase = '') => linea.append(el('span', `hg-version ${clase}`, texto));

  if (m.categoria === 'dependencia') {
    const pc = m.versionPc;
    if (!pc) parte('No instalado en Windows', 'falta');
    else {
      const viejo = pc.version && compararVersiones(pc.version, m.version) === -1;
      parte(pc.version ? `Instalado: ${textoVersion(pc.version)}` : 'Instalado', viejo ? 'viejo' : 'ok');
      if (pc.manual) parte('Ruta indicada por ti');
      if (viejo) parte('Actualízalo con el instalador', 'nueva');
    }
    parte(`Última: ${textoVersion(m.version)}`);
  } else if (m.propio && !m.propio.igual) {
    parte('Tienes otra versión', 'viejo');
    parte(`Del escuadrón: ${textoVersion(m.version)}`, 'nueva');
  } else if (m.propio || m.externo) {
    parte('La tienes por tu cuenta', 'ok');
    parte(`Última: ${textoVersion(m.version)}`);
  } else if (!m.versionLocal) {
    parte('Sin descargar', 'falta');
    parte(`Última: ${textoVersion(m.version)}`);
  } else if (m.alDia) {
    parte(`Descargada: ${textoVersion(m.versionLocal)}`, 'ok');
    parte('Al día', 'ok');
  } else {
    parte(`Descargada: ${textoVersion(m.versionLocal)}`, 'viejo');
    parte(`Nueva: ${textoVersion(m.version)}`, 'nueva');
  }
  return linea;
}

function decorarTarjeta(m, fila, info) {
  const etiquetas = el('div', 'hg-etiquetas');
  etiquetas.append(el('span', `hg-etiqueta ${m.obligatorio ? 'obligatorio' : 'opcional'}`, m.obligatorio ? 'Obligatorio' : 'Opcional'));
  if (m.origen?.tipo === 'github') {
    const origen = el('span', 'hg-etiqueta origen', `GitHub · ${m.origen.repo}`);
    origen.title = m.origen.repo;
    etiquetas.append(origen);
  }
  else if (m.origen?.tipo === 'drive') etiquetas.append(el('span', 'hg-etiqueta origen', 'Google Drive'));
  info.append(etiquetas, lineaVersiones(m));

  // Tiene otra versión puesta por su cuenta (p. ej. otro AH-6): puede cambiarla por la del
  // escuadrón. La suya se guarda en «versiones anteriores» o se borra (gestor-mods.js): el ajuste
  // «Guardar copia de mis versiones antiguas» decide cuál sale como botón principal.
  if (m.propio && !m.propio.igual && !progresoPorMod[m.id]) {
    const aviso = el('div', 'hg-otra-version'); // la línea de versiones ya dice cuál es la del escuadrón
    const cambiar = el('button', 'btn-primario', 'Usar la del escuadrón');
    cambiar.disabled = ocupado || estado.dcsAbierto;
    cambiar.addEventListener('click', async () => {
      const copia = estado.ajustes?.guardarCopias !== false;
      const guardar = ['guardar', 'Cambiar y guardar copia'];
      const borrar = ['borrar', 'Cambiar sin copia'];
      const r = await elegir({
        titulo: `¿Cambiar tu «${m.nombre}» por la del escuadrón?`,
        texto: 'Se descarga la versión del escuadrón y, cuando esté lista, se quita la tuya.\n\n'
          + '· Guardar copia: la tuya pasa a Saved Games\\DCS\\Bandits Launcher - versiones anteriores (DCS no la carga). Para volver a ella, cópiala otra vez a su carpeta.\n'
          + '· Sin copia: la tuya se borra del PC y no se puede recuperar.\n\n'
          + `Tienes puesto en Ajustes ${copia ? 'guardar copia' : 'no guardar copia'}; puedes cambiarlo allí.`,
        botones: [['no', 'Cancelar', 'btn-texto'], [...(copia ? borrar : guardar), 'btn-contorno'], [...(copia ? guardar : borrar), 'btn-primario']],
      });
      if (r === 'guardar' || r === 'borrar') accion(() => launcher.usarVersionEscuadron(m.id, r === 'guardar'), `Descargando ${m.nombre}…`);
    });
    aviso.append(cambiar);
    info.append(aviso);
  }

  // SRS, Tacview…: si el launcher no lo encuentra en «Programas instalados» (portable, copiado
  // de otro PC…), el piloto indica dónde está su .exe y deja de salir como «No instalado».
  if (m.categoria === 'dependencia' && (!m.versionPc || m.versionPc.manual)) {
    const fila = el('div', 'hg-ruta-dep');
    const manual = m.versionPc?.manual;
    if (manual) {
      const ruta = el('span', 'hg-ruta-dep-texto', m.versionPc.ruta);
      ruta.title = m.versionPc.ruta;
      fila.append(ruta);
    }
    const boton = el('button', 'btn-texto', manual ? 'Cambiar' : 'Ya lo tengo: indicar dónde está');
    boton.disabled = ocupado;
    boton.addEventListener('click', (ev) => {
      ev.stopPropagation();
      accion(() => launcher.indicarDependencia(m.id));
    });
    fila.append(boton);
    if (manual) {
      const quitar = el('button', 'btn-texto', 'Quitar');
      quitar.disabled = ocupado;
      quitar.addEventListener('click', (ev) => {
        ev.stopPropagation();
        accion(() => launcher.indicarDependencia(m.id, true));
      });
      fila.append(quitar);
    }
    info.append(fila);
  }

  // Versión nueva del autor que el mando aún no ha aprobado: se ve, pero no se descarga.
  if (m.ultimaVersion) {
    const aviso = el('div', 'hg-autor');
    aviso.append(el('span', null, `El autor ya tiene ${textoVersion(m.ultimaVersion)} · el mando la está revisando`));
    if (m.origen?.url) {
      const ver = el('button', 'btn-texto', 'Ver en GitHub');
      ver.addEventListener('click', () => hangarWeb.abrirOrigen(m.id));
      aviso.append(ver);
    }
    info.append(aviso);
  }

  // Miniatura con las fotos que subió el mando; al pulsar la tarjeta, se abre la galería.
  // Las skins llevan la foto arriba, en formato ficha (fichaSkin).
  if (m.imagenes?.length && m.categoria !== 'skin') {
    const texto = el('div', 'hg-texto');
    texto.append(...info.childNodes);
    // Las dependencias (SRS, Tacview) traen su icono, no una foto: entero, sin recortar y sin ampliar.
    const dependencia = m.categoria === 'dependencia';
    const mini = el(dependencia ? 'div' : 'button', `hg-mini${dependencia ? ' icono' : ''}`);
    const img = el('img');
    img.alt = '';
    imagenHangar(img, m.imagenes[0]);
    mini.append(img);
    info.classList.add('hg-info');
    info.append(mini, texto);
    if (dependencia) { fila.classList.add(`cat-${m.categoria}`); return; }
    mini.title = 'Ver fotos';
    mini.setAttribute('aria-expanded', String(expandidas.has(m.id)));
    if (m.imagenes.length > 1) mini.append(el('span', 'hg-mini-n', `${m.imagenes.length} fotos`));
    fila.classList.add('con-fotos');
    if (expandidas.has(m.id)) fila.append(galeria(m));
    fila.addEventListener('click', (e) => {
      if (e.target.closest('button:not(.hg-mini), input, label, .hg-galeria')) return;
      const abrir = !expandidas.has(m.id);
      if (abrir) expandidas.add(m.id); else expandidas.delete(m.id);
      fila.classList.toggle('expandida', abrir);
      mini.setAttribute('aria-expanded', String(abrir));
      fila.querySelector('.hg-galeria')?.remove();
      if (abrir) {
        const g = galeria(m);
        g.classList.add('abriendo');
        fila.append(g);
        fila.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    });
    fila.classList.toggle('expandida', expandidas.has(m.id));
  }
  fila.classList.add(`cat-${m.categoria}`);
}

// ── Sin sesión: el hangar y el servidor, bloqueados ─────────────────────────

function panelBloqueo(que) {
  const caja = el('div', 'hg-bloqueo');
  const icono = el('div', 'hg-bloqueo-icono');
  icono.innerHTML = ICONO_CANDADO;
  const titulos = {
    skins: 'Inicia sesión para ver las skins',
    mods: 'Inicia sesión para ver los mods',
    servidor: 'Inicia sesión para ver el servidor',
    cualificaciones: 'Inicia sesión para ver tus cualificaciones',
    documentacion: 'Inicia sesión para ver la documentación',
  };
  caja.append(icono, el('div', 'kicker', 'Solo para pilotos del escuadrón'), el('h2', null, titulos[que]));
  caja.append(el('p', null, que === 'cualificaciones'
    ? 'Tu escalera del programa de instrucción, avión por avión, sale de tu cuenta de banditsesp.com. Entra y aparecerá aquí.'
    : que === 'documentacion'
    ? 'Los manuales, guías, piernógrafos y briefings son del escuadrón. Entra con tu cuenta de banditsesp.com y aparecerán aquí.'
    : 'Las skins, los mods y los datos para entrar al servidor son del escuadrón. Entra con tu cuenta de banditsesp.com y aparecerán aquí.'));
  const b = el('button', 'btn-primario', 'Iniciar sesión');
  b.addEventListener('click', entrar);
  caja.append(b, el('p', 'nota', 'Lo que ya tienes instalado sigue en DCS.'));
  return caja;
}

function pintarBloqueo() {
  const bloqueado = Boolean(estado.hangarBloqueado);
  for (const vista of ['skins', 'mods']) {
    document.querySelector(`#vista-${vista} .vista-acciones`).classList.toggle('oculto-total', bloqueado);
    if (bloqueado) $(`lista-${vista}`).replaceChildren(panelBloqueo(vista));
  }
}

// ── Inicio: saludo ──────────────────────────────────────────────────────────

let firmaSaludo = '';

function saludoDelDia() {
  const h = new Date().getHours();
  if (h >= 6 && h < 14) return 'Buenos días';
  if (h >= 14 && h < 21) return 'Buenas tardes';
  return 'Buenas noches';
}

const proximaOperacion = () => (operaciones || []).find((o) => new Date(o.inicio) > Date.now() - 3 * 3600 * 1000) || null;

function pintarSaludo() {
  if (!estado) return;
  const p = typeof perfilActual !== 'undefined' ? perfilActual : null;
  const apodo = p?.piloto?.apodo || estado.sesion?.apodo || 'piloto';
  const prox = proximaOperacion();
  const firma = JSON.stringify([conSesion(), apodo, p?.piloto?.avatar, p?.cifras?.horas, p?.cifras?.misiones, saludoDelDia(), prox?.id, prox?.apuntado]);
  if (firma === firmaSaludo) return actualizarCuentas();
  firmaSaludo = firma;

  const s = $('saludo');
  s.replaceChildren();
  s.className = `saludo ${conSesion() ? 'conectado' : 'invitado'}`;

  if (!conSesion()) {
    const t = el('div', 'saludo-texto');
    t.append(el('span', 'kicker', 'Bienvenido al hangar, piloto'), letras('Identifícate'));
    t.append(el('p', 'saludo-invita', 'Sin iniciar sesión el launcher no sabe quién eres: no te llegan las skins, los mods ni los datos del servidor del escuadrón.'));
    const ventajas = el('ul', 'saludo-ventajas');
    for (const texto of ['Skins y mods del escuadrón, siempre al día', 'Aviso de lo obligatorio antes de volar', 'Dirección y contraseña del servidor', 'Tu ficha, condecoraciones y cualificaciones']) {
      ventajas.append(el('li', null, texto));
    }
    const b = el('button', 'btn-primario saludo-entrar', 'Iniciar sesión');
    b.addEventListener('click', entrar);
    t.append(ventajas, b);
    s.append(t);
    return;
  }

  const anillo = el('div', 'saludo-anillo');
  const avatar = el('img', 'saludo-avatar');
  avatar.alt = '';
  anillo.append(avatar);
  ponerImagen(avatar, p?.piloto?.avatar).then((ok) => {
    if (ok) return;
    avatar.onload = () => avatar.classList.remove('pf-img-oculta');
    avatar.src = 'emblema.png';
  });
  anillo.addEventListener('click', () => irA('perfil'));
  anillo.title = 'Tu perfil';

  const t = el('div', 'saludo-texto');
  t.append(el('span', 'kicker', `${saludoDelDia()},`), letras(apodo));
  if (p?.cifras) {
    const datos = el('div', 'saludo-datos');
    datos.append(
      el('span', null, `${numero(p.cifras.horas, 1)} h de vuelo`),
      el('span', null, `${numero(p.cifras.misiones)} ${p.cifras.misiones === 1 ? 'misión' : 'misiones'}`),
    );
    if (p.piloto?.situacion?.texto) datos.append(el('span', `situacion-${p.piloto.situacion.clave}`, p.piloto.situacion.texto));
    t.append(datos);
  }
  const linea = el('div', 'saludo-proxima');
  if (prox) {
    linea.append(el('span', 'saludo-proxima-etiqueta', 'Próxima operación'), el('strong', null, prox.titulo));
    const c = el('span', 'op-cuenta');
    c.dataset.inicio = prox.inicio;
    c.textContent = cuentaAtras(prox.inicio);
    linea.append(c);
    if (prox.apuntado) linea.append(el('span', 'op-apuntado', 'Apuntado'));
  }
  t.append(linea);
  s.append(anillo, t);
}

// El nombre entra letra a letra.
function letras(texto) {
  const h = el('h1', 'saludo-nombre');
  h.setAttribute('aria-label', texto);
  [...texto].forEach((c, i) => {
    const l = el('span', null, c === ' ' ? ' ' : c);
    l.style.setProperty('--i', i);
    l.setAttribute('aria-hidden', 'true');
    h.append(l);
  });
  return h;
}

function actualizarCuentas() {
  for (const c of document.querySelectorAll('.op-cuenta[data-inicio]')) {
    c.textContent = cuentaAtras(c.dataset.inicio);
    c.classList.toggle('en-curso', new Date(c.dataset.inicio) <= Date.now());
  }
}

// ── Inicio: próximas operaciones ────────────────────────────────────────────

let operaciones = null; // null: aún no se han cargado
let errorOperaciones = false;
let firmaOperaciones = '';

async function cargarOperaciones() {
  const r = await hangarWeb.operaciones();
  if (r.error) {
    errorOperaciones = true;
    if (operaciones === null) operaciones = [];
  } else {
    errorOperaciones = false;
    operaciones = r.operaciones;
  }
  pintarOperaciones();
  pintarSaludo();
}

function pintarOperaciones() {
  const firma = JSON.stringify([operaciones, errorOperaciones]);
  if (firma === firmaOperaciones) return;
  firmaOperaciones = firma;
  const cont = $('lista-operaciones');
  cont.replaceChildren();
  if (operaciones === null) {
    cont.append(el('div', 'tira-vacia', 'Cargando operaciones…'));
    return;
  }
  if (!operaciones.length) {
    const v = el('div', 'op-vacia');
    v.append(el('strong', null, errorOperaciones ? 'No se pueden cargar las operaciones' : 'No hay operaciones programadas'));
    v.append(el('span', null, errorOperaciones ? 'Sin conexión con la web del escuadrón.' : 'Cuando el mando publique la próxima, aparecerá aquí.'));
    cont.append(v);
    return;
  }
  operaciones.forEach((o, i) => {
    const t = el('button', `tarjeta-op${o.apuntado ? ' apuntado' : ''}`);
    t.style.setProperty('--i', i);
    t.title = 'Abrir la operación en la web';
    const fondo = el('img', 'op-fondo');
    fondo.alt = '';
    ponerImagen(fondo, o.imagen);
    const cuerpo = el('div', 'op-cuerpo');
    const arriba = el('div', 'op-arriba');
    const cuenta = el('span', 'op-cuenta');
    cuenta.dataset.inicio = o.inicio;
    cuenta.textContent = cuentaAtras(o.inicio);
    arriba.append(el('time', null, diaHora(o.inicio)), cuenta);
    const pie = el('div', 'op-pie');
    pie.append(el('span', null, `${o.apuntados} ${o.apuntados === 1 ? 'apuntado' : 'apuntados'}`));
    if (o.apuntado) pie.append(el('span', 'op-apuntado', 'Apuntado'));
    cuerpo.append(arriba, el('h3', null, o.titulo), el('p', null, [o.tipo, o.mapa, o.base].filter(Boolean).join(' · ')), pie);
    t.append(fondo, el('div', 'op-velo'), cuerpo);
    t.addEventListener('click', () => launcher.cuenta.abrirWeb(o.url));
    cont.append(t);
  });
  actualizarCuentas();
}

$('op-todas').addEventListener('click', () => estado?.web && launcher.cuenta.abrirWeb(`${estado.web.replace(/\/$/, '')}/operations`));

// ── Vista «Servidor» ────────────────────────────────────────────────────────

let servidorActual = null;
let cargandoServidor = false;

async function cargarServidor() {
  const c = $('sv-contenido');
  $('sv-refrescar').classList.toggle('oculto-total', !conSesion());
  if (!conSesion()) {
    servidorActual = null;
    return c.replaceChildren(panelBloqueo('servidor'));
  }
  if (cargandoServidor) return;
  cargandoServidor = true;
  if (!servidorActual) c.replaceChildren(el('p', 'pf-vacio', 'Preguntando al servidor…'));
  try {
    const r = await hangarWeb.servidor();
    if (r.error) {
      if (r.codigo === 'sin-sesion') return c.replaceChildren(panelBloqueo('servidor'));
      if (!servidorActual) c.replaceChildren(el('p', 'pf-vacio', r.error));
      else avisar(r.error);
      return;
    }
    servidorActual = r.servidor;
    pintarVistaServidor(r.servidor);
  } finally {
    cargandoServidor = false;
  }
}

function campoCopiable(etiqueta, valor, secreto = false) {
  const f = el('div', 'sv-campo');
  f.append(el('span', 'sv-campo-etiqueta', etiqueta));
  const fila = el('div', 'sv-campo-fila');
  if (!valor) {
    fila.append(el('span', 'sv-campo-valor vacio', secreto ? 'Sin contraseña' : 'Pendiente: pregunta al mando'));
    f.append(fila);
    return f;
  }
  const v = el('span', 'sv-campo-valor', secreto ? '•'.repeat(Math.min(12, valor.length)) : valor);
  fila.append(v);
  if (secreto) {
    const ver = el('button', 'btn-icono');
    ver.innerHTML = ICONO_OJO;
    ver.title = 'Mostrar';
    ver.addEventListener('click', () => {
      const oculto = v.textContent !== valor;
      v.textContent = oculto ? valor : '•'.repeat(Math.min(12, valor.length));
      ver.title = oculto ? 'Ocultar' : 'Mostrar';
      ver.classList.toggle('activo', oculto);
    });
    fila.append(ver);
  }
  const copiar = el('button', 'btn-icono');
  copiar.innerHTML = ICONO_COPIAR;
  copiar.title = 'Copiar';
  copiar.addEventListener('click', async () => {
    await hangarWeb.copiar(valor);
    copiar.classList.add('copiado');
    setTimeout(() => copiar.classList.remove('copiado'), 1200);
    avisar(`${etiqueta} copiada`, 'info');
  });
  fila.append(copiar);
  f.append(fila);
  return f;
}

function pintarVistaServidor(s) {
  const c = $('sv-contenido');
  // Al repintar (volver a la vista, refresco de cada minuto, «Actualizar») no se repite la animación.
  const rejilla = el('div', `sv-rejilla${c.querySelector('.sv-rejilla') ? ' sin-animar' : ''}`);
  c.replaceChildren();

  // Estado
  const est = el('section', `sv-panel sv-estado estado-${s.estado?.clave || 'unknown'}`);
  const cab = el('div', 'sv-estado-cab');
  cab.append(el('span', 'sv-luz'), el('span', 'sv-estado-texto', s.estado?.texto || 'Sin datos'));
  est.append(cab, el('h2', 'sv-nombre', s.nombre || 'Servidor del escuadrón'));
  if (s.subtitulo) est.append(el('p', 'sv-subtitulo', s.subtitulo));
  const datos = el('div', 'sv-datos');
  const dato = (etiqueta, valor, extra) => {
    const d = el('div', 'sv-dato');
    d.append(el('span', 'sv-dato-etiqueta', etiqueta));
    const v = el('span', 'sv-dato-valor');
    if (extra) v.append(extra);
    v.append(el('span', null, valor ?? '—'));
    d.append(v);
    datos.append(d);
  };
  dato('Misión', s.mision || '—');
  const icono = s.iconoMapa ? imagen('sv-mapa-icono', s.iconoMapa) : null;
  dato('Mapa', s.mapa || '—', icono);
  dato('Jugadores', s.maxJugadores ? `${s.jugadores ?? 0} / ${s.maxJugadores}` : String(s.jugadores ?? '—'));
  dato('En marcha', s.enMarchaDesde ? `desde hace ${cuentaHacia(s.enMarchaDesde)}` : '—');
  est.append(datos);
  if (s.maxJugadores) {
    const barra = el('div', 'sv-ocupacion');
    const relleno = el('div', 'sv-ocupacion-relleno');
    relleno.style.width = `${Math.min(100, Math.round(((s.jugadores || 0) / s.maxJugadores) * 100))}%`;
    barra.append(relleno);
    est.append(barra);
  }
  if (s.leido) est.append(el('p', 'nota', `Datos de hace ${cuentaHacia(s.leido)}`));
  rejilla.append(est);

  // Cómo conectarse
  const con = el('section', 'sv-panel sv-conexion');
  con.append(el('div', 'kicker', 'Cómo conectarse'));
  con.append(campoCopiable('Dirección', s.direccion), campoCopiable('Contraseña', s.contrasena, true));
  if (s.srs) {
    con.append(el('div', 'kicker sv-srs', 'Radio (SRS)'));
    con.append(campoCopiable('Dirección SRS', s.srs.direccion), campoCopiable('Contraseña SRS', s.srs.contrasena, true));
  }
  const pasos = el('ol', 'sv-pasos');
  for (const p of [
    'Lanza DCS desde aquí: así llevas las skins y los mods del escuadrón.',
    'En DCS, entra en Multijugador y pulsa «Conectar por IP».',
    'Pega la dirección y la contraseña, y elige tu plaza.',
  ]) pasos.append(el('li', null, p));
  con.append(pasos);
  if (s.notas) con.append(el('p', 'sv-notas', s.notas));
  const lanzar = el('button', 'btn-primario sv-lanzar', estado.dcsAbierto ? 'DCS en marcha' : 'Lanzar DCS');
  lanzar.disabled = ocupado || estado.dcsAbierto;
  lanzar.addEventListener('click', lanzarDcs);
  con.append(lanzar);
  rejilla.append(con);

  c.append(rejilla);
}

// «3 h», «12 min», «2 d»: cuánto hace de una fecha.
function cuentaHacia(iso) {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000));
  if (min < 60) return `${min} min`;
  if (min < 1440) return `${Math.floor(min / 60)} h ${min % 60} min`;
  return `${Math.floor(min / 1440)} d ${Math.floor((min % 1440) / 60)} h`;
}

$('sv-refrescar').addEventListener('click', cargarServidor);
document.addEventListener('vista', (e) => { if (e.detail === 'servidor') cargarServidor(); });

// ── Ajustes: la sesión ──────────────────────────────────────────────────────

let firmaCuenta = '';

function pintarCuentaAjustes() {
  const p = typeof perfilActual !== 'undefined' ? perfilActual : null;
  const firma = JSON.stringify([conSesion(), estado.sesion?.apodo, p?.piloto?.avatar, p?.piloto?.apodo]);
  if (firma === firmaCuenta) return;
  firmaCuenta = firma;
  const c = $('aj-cuenta');
  c.replaceChildren();
  c.className = `aj-cuenta ${conSesion() ? 'conectado' : 'invitado'}`;

  const avatar = el('img', 'aj-cuenta-avatar');
  avatar.alt = '';
  if (conSesion() && p?.piloto?.avatar) {
    ponerImagen(avatar, p.piloto.avatar).then((ok) => { if (!ok) { avatar.onload = () => avatar.classList.remove('pf-img-oculta'); avatar.src = 'emblema.png'; } });
  } else {
    avatar.src = 'emblema.png';
  }
  const texto = el('div', 'aj-cuenta-texto');
  const botones = el('div', 'aj-cuenta-botones');
  if (conSesion()) {
    const chip = el('span', 'aj-cuenta-estado', 'Sesión iniciada');
    texto.append(chip, el('strong', null, p?.piloto?.apodo || estado.sesion.apodo || 'Piloto'));
    texto.append(el('span', 'nota', 'Este PC está conectado a tu cuenta de banditsesp.com. Puedes quitarlo también desde la web (Configurar mi perfil › Cuenta).'));
    const perfil = el('button', 'btn-contorno', 'Ver perfil');
    perfil.type = 'button';
    perfil.addEventListener('click', () => irA('perfil'));
    const salir = el('button', 'btn-peligro', 'Cerrar sesión');
    salir.type = 'button';
    salir.addEventListener('click', cerrarSesion);
    botones.append(perfil, salir);
  } else {
    texto.append(el('span', 'aj-cuenta-estado', 'Sin sesión'), el('strong', null, 'No has iniciado sesión'));
    texto.append(el('span', 'nota', 'Sin sesión no se ven las skins, los mods ni el servidor del escuadrón.'));
    const b = el('button', 'btn-primario', 'Iniciar sesión');
    b.type = 'button';
    b.addEventListener('click', entrar);
    botones.append(b);
  }
  c.append(avatar, texto, botones);
}

// ── Antes de lanzar DCS ─────────────────────────────────────────────────────

const AVISO_SESION = 'aviso-lanzar-sin-sesion';
const AVISO_OBLIGATORIAS = 'aviso-lanzar-obligatorias'; // las que faltaban cuando dijo «no volver a mostrar»

// Lo obligatorio que no va a estar en DCS: skins y mods sin activar, y dependencias
// (SRS…) que no están instaladas en Windows.
function obligatoriasQueFaltan() {
  return (estado.mods || []).filter((m) => m.obligatorio && (m.categoria === 'dependencia'
    ? !m.versionPc
    : !m.seleccionado && !m.externo && !m.propio));
}

function leerAviso(clave) {
  try { return JSON.parse(localStorage.getItem(clave) || 'null'); } catch { return null; }
}

/**
 * Si hace falta, avisa antes de lanzar. Devuelve true si hay que lanzar.
 * «No volver a mostrar»: sin sesión, para siempre; con lo obligatorio, hasta que
 * falte algo distinto de lo que faltaba (una skin obligatoria nueva vuelve a avisar).
 */
function avisoAntesDeLanzar() {
  if (estado.dcsAbierto) return Promise.resolve(true);
  if (!conSesion()) {
    if (leerAviso(AVISO_SESION)) return Promise.resolve(true);
    return dialogoLanzar({
      titulo: 'No has iniciado sesión',
      texto: 'Sin sesión no se descargan ni se ponen al día las skins y los mods del escuadrón, ni se comprueba lo obligatorio. En el servidor puedes ver aviones sin su pintura o que te falte algo para volar con el resto.',
      botones: [['Iniciar sesión', 'entrar', 'btn-primario']],
      guardar: () => localStorage.setItem(AVISO_SESION, 'true'),
    });
  }
  if (!estado.hangarListo) return Promise.resolve(true);
  const faltan = obligatoriasQueFaltan();
  const ids = faltan.map((m) => m.id).sort();
  const vistas = leerAviso(AVISO_OBLIGATORIAS) || [];
  if (!faltan.length || ids.every((id) => vistas.includes(id))) return Promise.resolve(true);
  const skins = faltan.filter((m) => m.categoria === 'skin');
  const resto = faltan.filter((m) => m.categoria !== 'skin');
  const botones = [];
  if (skins.length) botones.push([`Ir a Skins (${skins.length})`, 'skins', 'btn-primario']);
  if (resto.length) botones.push([`Ir a Mods (${resto.length})`, 'mods', skins.length ? 'btn-contorno' : 'btn-primario']);
  return dialogoLanzar({
    titulo: faltan.length === 1 ? 'Te falta 1 cosa obligatoria' : `Te faltan ${faltan.length} cosas obligatorias`,
    texto: 'El escuadrón vuela con esto. Puedes instalarlo ahora o lanzar DCS igualmente.',
    lista: faltan,
    botones,
    textoNoMostrar: 'No volver a avisar de estas',
    guardar: () => localStorage.setItem(AVISO_OBLIGATORIAS, JSON.stringify([...new Set([...vistas, ...ids])])),
  });
}

function dialogoLanzar({ titulo, texto, lista = [], botones, guardar, textoNoMostrar = 'No volver a mostrar este aviso' }) {
  const d = $('dialogo-lanzar');
  $('dl-titulo').textContent = titulo;
  $('dl-texto').textContent = texto;
  $('dl-no-mostrar').checked = false;
  $('dl-no-mostrar-texto').textContent = textoNoMostrar;
  const ul = $('dl-lista');
  ul.replaceChildren(...lista.map((m) => {
    const li = el('li', `dl-item cat-${m.categoria}`);
    const tipo = { skin: 'Skin', mod: 'Mod', dependencia: 'Programa' }[m.categoria] || 'Mod';
    const t = el('div', 'dl-item-texto');
    t.append(el('strong', null, m.nombre), el('span', null, [tipo, m.avion, m.escuadronNombre && nombreEscuadron(m)].filter(Boolean).join(' · ')));
    li.append(iconoAvion(m.avion) || el('span', 'dl-item-punto'), t, el('span', 'dl-item-estado', m.categoria === 'dependencia' ? 'No instalado' : 'Sin activar'));
    return li;
  }));
  ul.classList.toggle('oculto-total', !lista.length);

  const fila = $('dl-botones');
  fila.replaceChildren();
  return new Promise((resolve) => {
    const cerrar = (valor, accionTras) => {
      if ($('dl-no-mostrar').checked) guardar();
      d.close();
      resolve(valor);
      accionTras?.();
    };
    const cancelar = el('button', 'btn-texto', 'Cancelar');
    cancelar.addEventListener('click', () => cerrar(false));
    fila.append(cancelar, el('span', 'espaciador'));
    const igual = el('button', 'btn-contorno', 'Lanzar igualmente');
    igual.addEventListener('click', () => cerrar(true));
    fila.append(igual);
    for (const [texto, destino, clase] of botones) {
      const b = el('button', clase, texto);
      b.addEventListener('click', () => cerrar(false, () => (destino === 'entrar' ? entrar() : irA(destino))));
      fila.append(b);
    }
    d.addEventListener('cancel', () => resolve(false), { once: true });
    d.showModal();
    fila.lastChild.focus();
  });
}

// ── Inicio: quién hizo la foto del fondo ────────────────────────────────────

let creditoActual = '';
let avatarCredito = null;

function pintarCreditoFoto(f) {
  const c = $('credito-foto');
  const firma = JSON.stringify([f.autor, f.avatar]);
  if (firma === creditoActual) return;
  creditoActual = firma;
  c.className = 'credito-foto';
  c.replaceChildren();
  if (!f.autor) return;
  const avatar = el('img', 'cf-avatar');
  avatar.alt = '';
  avatar.src = 'emblema.png';
  if (f.avatar) {
    launcher.recurso(f.avatar).then((datos) => {
      if (creditoActual !== firma) return;
      if (avatarCredito) URL.revokeObjectURL(avatarCredito);
      avatarCredito = URL.createObjectURL(new Blob([datos]));
      avatar.src = avatarCredito;
    }).catch(() => {});
  }
  const t = el('div', 'cf-texto');
  t.append(el('span', 'cf-kicker', f.piloto ? 'Captura de un piloto del escuadrón' : 'Captura de la comunidad'), el('strong', null, f.autor));
  c.append(avatar, t);
  void c.offsetWidth;
  c.classList.add('visible');
}

// ── Todo junto, cada vez que app.js repinta ─────────────────────────────────

let sesionAnterior = null;

function pintarHangarWeb() {
  pintarBloqueo();
  pintarSaludo();
  pintarCuentaAjustes();
  // Sin sesión: el botón de Perfil llama la atención y el de lanzar lo recuerda.
  $('rail-perfil').classList.toggle('pide-sesion', !conSesion());
  if (!conSesion() && !estado.dcsAbierto) {
    $('btn-lanzar-sub').textContent = 'Sin sesión iniciada';
  }
  $('btn-lanzar').classList.toggle('sin-sesion', !conSesion() && !estado.dcsAbierto);
  // Al entrar o salir: las operaciones (para saber si está apuntado) y el servidor.
  if (sesionAnterior !== conSesion()) {
    const habia = sesionAnterior !== null;
    sesionAnterior = conSesion();
    if (habia) cargarOperaciones();
    if (vistaActual === 'servidor') cargarServidor();
    if (habia && typeof reiniciarCualificaciones === 'function') reiniciarCualificaciones();
    if (habia && typeof reiniciarDocs === 'function') reiniciarDocs();
  }
}

cargarOperaciones();
setInterval(cargarOperaciones, 5 * 60 * 1000);
setInterval(() => {
  actualizarCuentas();
  if (vistaActual === 'servidor' && conSesion()) cargarServidor();
}, 60 * 1000);

// app.js puede haber pintado antes de que este archivo se cargara (la respuesta del
// estado llega entre un script y otro): se vuelve a pintar ya con todo.
if (estado) pintar();
