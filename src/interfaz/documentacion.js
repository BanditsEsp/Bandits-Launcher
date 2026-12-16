// Vista «Docs» (1.10.0): la biblioteca del escuadrón.
//
//   Manuales · Guías · Piernógrafos · Briefings · Cualificaciones
//
// Todo sale de la web (Admin › Documentación, misiones y cualificaciones; GET
// /api/launcher/documentacion, web 3.222.0). Los archivos se piden por id al
// proceso principal (docs-ipc.js), que los descarga con el token y los guarda en
// caché. Los PDF se abren en una ventana del launcher.
//
// Piernógrafos: los del escuadrón se añaden a DCS con un botón y se mantienen al
// día solos; en «Mi piernógrafo» el piloto pone sus propias hojas (PNG o JPG).
//
// Usa lo que ya hay en el resto de la interfaz: el(), $(), avisar(), confirmar(),
// irA(), vistaActual (app.js), imagen(), fechaCorta() (perfil.js), conSesion(),
// panelBloqueo() (hangar-web.js) y ESTADOS_CQ (cualificaciones.js).

const PESTANAS_DC = [
  ['manuales', 'Manuales'],
  ['guias', 'Guías'],
  ['piernografos', 'Piernógrafos'],
  ['briefings', 'Briefings'],
  ['cualificaciones', 'Cualificaciones'],
];

const ICONOS_DC = {
  manuales: '<svg viewBox="0 0 24 24"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5"/><path d="M8 7h8M8 11h6"/></svg>',
  guias: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/></svg>',
  piernografos: '<svg viewBox="0 0 24 24"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2.5h6V4M8.5 10h7M8.5 14h7M8.5 18h4"/></svg>',
  candado: '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
};

// Carpetas del piernógrafo de DCS que se ofrecen en «Mi piernógrafo» (además de las
// que traen los piernógrafos del escuadrón). '' = la común: sale en todos los aviones.
const CARPETAS_KB = {
  '': 'Todos los aviones',
  'F-16C_50': 'F-16C Viper',
  'FA-18C_hornet': 'F/A-18C Hornet',
  'F-15ESE': 'F-15E Strike Eagle',
  'F-14B': 'F-14B Tomcat',
  'A-10C_2': 'A-10C II',
  'AV8BNA': 'AV-8B Harrier',
  'AH-64D_BLK_II': 'AH-64D Apache',
  'UH-1H': 'UH-1H Huey',
  'CH-47Fbl1': 'CH-47F Chinook',
  'OH58D': 'OH-58D Kiowa',
  'Ka-50_3': 'Ka-50 III',
  'Mi-24P': 'Mi-24P Hind',
  'C-130J-30': 'C-130J Hercules',
};

let datosDc = null;
let cargandoDc = false;
let leidoDc = 0;
let pestanaDc = 'manuales';
let avionDc = null;            // filtro por avión (null = todos)
let añadidosDc = new Set();    // piernógrafos del escuadrón que el piloto tiene en DCS
let carpetaKb = (() => { try { return localStorage.getItem('kb-carpeta') || ''; } catch { return ''; } })();
let hojasKb = null;            // las hojas de «Mi piernógrafo» en carpetaKb
const abiertosDc = new Set();  // briefings desplegados
const portadasDc = new Map();  // id -> Promise<blob url>

async function cargarDocs(forzar = false) {
  const c = $('dc-contenido');
  $('dc-refrescar').classList.toggle('oculto-total', !conSesion());
  if (!conSesion()) {
    datosDc = null;
    return c.replaceChildren(panelBloqueo('documentacion'));
  }
  if (cargandoDc || (!forzar && datosDc && Date.now() - leidoDc < 5 * 60 * 1000)) return pintarDocs();
  cargandoDc = true;
  if (!datosDc) c.replaceChildren(el('p', 'pf-vacio', 'Cargando la documentación del escuadrón…'));
  try {
    const r = await launcher.docs.lista();
    if (r.error) {
      if (!datosDc) c.replaceChildren(el('p', 'pf-vacio', r.error));
      else avisar(r.error);
      return;
    }
    datosDc = r.datos;
    añadidosDc = new Set(r.añadidos || []);
    leidoDc = Date.now();
    portadasDc.clear();
    pintarDocs();
  } finally {
    cargandoDc = false;
  }
}

function contarDc(clave) {
  if (!datosDc) return 0;
  if (clave === 'cualificaciones') return datosDc.cualificaciones.reduce((n, c) => n + c.programas.reduce((m, p) => m + p.documentos.length, 0), 0);
  return datosDc[clave].length;
}

function pintarDocs() {
  const c = $('dc-contenido');
  if (!datosDc) return;
  c.replaceChildren();
  if (datosDc.sinConexion) c.append(el('p', 'pf-aviso', 'Sin conexión con la web: es lo último que se descargó.'));

  const pestanas = el('div', 'dc-pestanas');
  pestanas.setAttribute('role', 'tablist');
  for (const [clave, texto] of PESTANAS_DC) {
    const b = el('button', `dc-pestana${clave === pestanaDc ? ' activa' : ''}`);
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(clave === pestanaDc));
    b.append(el('span', null, texto), el('span', 'dc-pestana-n', String(contarDc(clave))));
    b.addEventListener('click', () => { pestanaDc = clave; avionDc = null; pintarDocs(); });
    pestanas.append(b);
  }
  c.append(pestanas);

  if (pestanaDc === 'briefings') return c.append(vistaBriefings());
  if (pestanaDc === 'cualificaciones') return c.append(vistaCualificacionesDc());
  if (pestanaDc === 'piernografos') c.append(miPiernografo());
  c.append(vistaDocumentos(pestanaDc));
}

// ── Manuales, guías y piernógrafos ──────────────────────────────────────────

function vistaDocumentos(clave) {
  const caja = el('div');
  const lista = datosDc[clave];
  const aviones = [...new Set(lista.map((d) => d.avion || ''))];
  if (aviones.length > 1) {
    const filtros = el('div', 'dc-filtros');
    for (const a of [null, ...aviones.sort()]) {
      const b = el('button', `dc-filtro${a === avionDc ? ' activo' : ''}`, a === null ? 'Todos' : (a || 'Comunes'));
      b.addEventListener('click', () => { avionDc = a; pintarDocs(); });
      filtros.append(b);
    }
    caja.append(filtros);
  }
  const visibles = lista.filter((d) => avionDc === null || (d.avion || '') === avionDc);
  if (!visibles.length) {
    caja.append(el('p', 'pf-vacio', {
      manuales: 'El escuadrón todavía no ha publicado ningún manual.',
      guias: 'Todavía no hay guías publicadas.',
      piernografos: 'Todavía no hay piernógrafos del escuadrón.',
    }[clave]));
    return caja;
  }
  if (clave === 'piernografos') caja.append(el('h2', 'dc-titulo', 'Del escuadrón'));
  const rejilla = el('div', 'dc-rejilla');
  for (const d of visibles) rejilla.append(fichaDoc(d, clave));
  caja.append(rejilla);
  return caja;
}

function fichaDoc(d, clave) {
  const ficha = el('article', `dc-ficha dc-${clave}`);
  const portada = el('div', 'dc-portada');
  portada.innerHTML = ICONOS_DC[clave];
  if (d.portada) ponerPortada(portada, d.id);
  if (clave === 'piernografos' && añadidosDc.has(d.id)) portada.append(el('span', 'dc-sello', 'En tu piernógrafo'));
  ficha.append(portada);

  const cuerpo = el('div', 'dc-cuerpo');
  const avion = el('div', 'dc-avion');
  if (d.icono) avion.append(imagen('dc-avion-icono', d.icono));
  avion.append(el('span', null, d.avion || 'Todos los aviones'));
  cuerpo.append(avion, el('h3', null, d.titulo));
  if (d.descripcion) cuerpo.append(el('p', 'dc-desc', d.descripcion));
  const meta = clave === 'piernografos'
    ? `${d.archivos.length} ${d.archivos.length === 1 ? 'hoja' : 'hojas'}`
    : d.archivos.length ? tamano(d.archivos.reduce((n, a) => n + a.tamano, 0)) : (d.enlace ? 'En la web' : '');
  if (meta) cuerpo.append(el('span', 'dc-meta', meta));

  const botones = el('div', 'dc-botones');
  const pdf = d.archivos.find((a) => /pdf/i.test(a.tipo));
  if (d.bloqueado) {
    // Bloqueado desde la web: se ve, pero sin botones (no vienen archivos ni enlace).
    ficha.classList.add('bloqueado');
    const sello = el('span', 'dc-sello dc-sello-candado');
    sello.innerHTML = ICONOS_DC.candado;
    sello.append(el('span', null, 'Bloqueado'));
    portada.append(sello);
    botones.append(candadoDc(d.motivo || 'El mando lo ha bloqueado por ahora.'));
  } else if (clave === 'piernografos') {
    const dentro = añadidosDc.has(d.id);
    botones.append(boton(dentro ? 'Quitar de mi piernógrafo' : 'Añadir a mi piernógrafo', dentro ? 'btn-contorno' : 'btn-primario', async (b) => {
      const r = await (dentro ? launcher.docs.quitarEscuadron(d.id) : launcher.docs.añadirEscuadron(d.id));
      if (r.error) return avisar(r.error);
      añadidosDc = new Set(r.añadidos);
      avisar(dentro ? `«${d.titulo}» ya no está en tu piernógrafo.` : `«${d.titulo}» está en tu piernógrafo de DCS${d.avion ? ` (${d.avion})` : ''}.`, 'info');
      pintarDocs();
    }));
    if (d.archivos.length) {
      // Toda la portada abre las hojas.
      portada.classList.add('dc-portada-abrir');
      portada.tabIndex = 0;
      portada.setAttribute('role', 'button');
      portada.setAttribute('aria-label', `Ver las hojas de ${d.titulo}`);
      portada.title = 'Ver las hojas';
      portada.addEventListener('click', () => verHojas(d));
      portada.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); verHojas(d); } });
    }
  } else {
    if (pdf) botones.append(boton('Leer', 'btn-primario', () => abrirArchivo(pdf.id)));
    if (d.enlace) botones.append(boton('Abrir en la web', pdf ? 'btn-contorno' : 'btn-primario', () => launcher.docs.enlace(d.enlace)));
    if (pdf) botones.append(boton('Guardar copia', 'btn-texto', () => guardarArchivo(pdf.id)));
  }
  cuerpo.append(botones);
  ficha.append(cuerpo);
  return ficha;
}

function candadoDc(texto) {
  const c = el('div', 'dc-cq-candado');
  const icono = el('span', 'dc-cq-candado-icono');
  icono.innerHTML = ICONOS_DC.candado;
  c.append(icono, el('span', null, texto));
  return c;
}

function boton(texto, clase, fn) {
  const b = el('button', clase, texto);
  b.addEventListener('click', async (e) => {
    e.stopPropagation();
    b.disabled = true;
    try { await fn(b); } finally { b.disabled = false; }
  });
  return b;
}

async function ponerPortada(caja, id) {
  try {
    if (!portadasDc.has(id)) portadasDc.set(id, launcher.docs.portada(id).then((d) => URL.createObjectURL(new Blob([d]))));
    const img = el('img', 'dc-portada-img');
    img.alt = '';
    img.onload = () => caja.classList.add('con-foto');
    img.src = await portadasDc.get(id);
    caja.prepend(img);
  } catch { portadasDc.delete(id); }
}

async function abrirArchivo(id) {
  avisar('Abriendo…', 'info');
  const r = await launcher.docs.abrir(id);
  if (r.error) avisar(r.error);
  return r;
}

async function guardarArchivo(id) {
  const r = await launcher.docs.guardar(id);
  if (r.error) avisar(r.error);
}

// Las hojas de un piernógrafo, en grande, una a una.
async function verHojas(d) {
  const visor = $('dc-visor');
  const img = $('dc-visor-img');
  let i = 0;
  let turno = 0;
  img.removeAttribute('src');
  // Sin parpadeo: la hoja de antes sigue a la vista hasta que la nueva está decodificada.
  const pintar = async () => {
    const yo = ++turno;
    const a = d.archivos[i];
    $('dc-visor-titulo').textContent = `${d.titulo} · ${i + 1} / ${d.archivos.length}`;
    $('dc-visor-ant').disabled = i === 0;
    $('dc-visor-sig').disabled = i === d.archivos.length - 1;
    const r = await launcher.docs.abrir(a.id);
    if (r.error) return avisar(r.error);
    if (!r.imagen || yo !== turno) return;
    const nueva = new Image();
    nueva.src = URL.createObjectURL(new Blob([r.imagen], { type: r.tipo }));
    await nueva.decode().catch(() => {});
    if (yo !== turno) return URL.revokeObjectURL(nueva.src);
    if (img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
    img.src = nueva.src;
  };
  $('dc-visor-ant').onclick = () => { if (i > 0) { i--; pintar(); } };
  $('dc-visor-sig').onclick = () => { if (i < d.archivos.length - 1) { i++; pintar(); } };
  $('dc-visor-guardar').onclick = () => guardarArchivo(d.archivos[i].id);
  visor.showModal();
  await pintar();
}

// ── Mi piernógrafo ──────────────────────────────────────────────────────────

function carpetasKb() {
  const lista = { ...CARPETAS_KB };
  for (const d of datosDc?.piernografos || []) for (const c of d.carpetasDcs) if (!lista[c]) lista[c] = d.avion ? `${d.avion} (${c})` : c;
  return lista;
}

function miPiernografo() {
  const caja = el('section', 'dc-mio');
  const cab = el('div', 'dc-mio-cab');
  const texto = el('div');
  texto.append(el('h2', 'dc-titulo', 'Mi piernógrafo'), el('p', null, 'Tus propias hojas (PNG o JPG) en el piernógrafo de DCS. Elige en qué avión salen; en «Todos los aviones» salen en cualquiera. DCS las enseña en este orden, después de las de la misión.'));
  const sel = el('select', 'dc-carpeta');
  sel.setAttribute('aria-label', 'Avión del piernógrafo');
  for (const [valor, nombre] of Object.entries(carpetasKb())) {
    const o = el('option', null, nombre);
    o.value = valor;
    o.selected = valor === carpetaKb;
    sel.append(o);
  }
  sel.addEventListener('change', () => {
    carpetaKb = sel.value;
    try { localStorage.setItem('kb-carpeta', carpetaKb); } catch { /* da igual */ }
    hojasKb = null;
    pintarDocs();
  });
  cab.append(texto, sel);
  caja.append(cab);

  const zona = el('div', 'dc-soltar');
  zona.append(el('strong', null, 'Suelta aquí tus imágenes'), el('span', null, 'PNG o JPG, o elígelas:'));
  const acciones = el('div', 'dc-botones');
  acciones.append(
    boton('Elegir imágenes', 'btn-primario', () => cambiarHojas(launcher.docs.añadirPropias(carpetaKb))),
    boton('Abrir la carpeta', 'btn-texto', () => launcher.docs.abrirCarpeta(carpetaKb)),
  );
  zona.append(acciones);
  zona.addEventListener('dragover', (e) => { e.preventDefault(); zona.classList.add('encima'); });
  zona.addEventListener('dragleave', () => zona.classList.remove('encima'));
  zona.addEventListener('drop', (e) => {
    e.preventDefault();
    zona.classList.remove('encima');
    const rutas = [...e.dataTransfer.files].map((f) => launcher.docs.rutaDe(f)).filter(Boolean);
    const validas = rutas.filter((r) => /\.(png|jpe?g)$/i.test(r));
    if (validas.length < rutas.length) avisar('DCS solo lee PNG y JPG en el piernógrafo: las demás no se han añadido.');
    if (validas.length) cambiarHojas(launcher.docs.añadirPropias(carpetaKb, validas));
  });
  caja.append(zona);

  const lista = el('ol', 'dc-hojas');
  caja.append(lista);
  if (hojasKb === null) {
    lista.append(el('li', 'pf-vacio', 'Cargando…'));
    cambiarHojas(launcher.docs.propias(carpetaKb));
  } else if (!hojasKb.length) {
    lista.append(el('li', 'dc-hojas-vacio', 'Todavía no has puesto ninguna hoja en este avión.'));
  } else {
    hojasKb.forEach((h, i) => lista.append(hojaKb(h, i)));
  }
  return caja;
}

function hojaKb(h, i) {
  const li = el('li', 'dc-hoja');
  const img = el('img');
  img.alt = `Hoja ${i + 1}`;
  img.src = URL.createObjectURL(new Blob([h.datos]));
  const pie = el('div', 'dc-hoja-pie');
  pie.append(el('span', null, String(i + 1)));
  const mover = (d) => {
    const orden = hojasKb.map((x) => x.archivo);
    [orden[i], orden[i + d]] = [orden[i + d], orden[i]];
    cambiarHojas(launcher.docs.ordenar(carpetaKb, orden));
  };
  const sube = boton('↑', 'btn-icono', () => mover(-1));
  sube.title = 'Antes';
  sube.disabled = i === 0;
  const baja = boton('↓', 'btn-icono', () => mover(1));
  baja.title = 'Después';
  baja.disabled = i === hojasKb.length - 1;
  const quitar = boton('✕', 'btn-icono', async () => {
    // Las que puso el piloto a mano no tienen copia en ningún sitio: se borran del PC.
    if (!h.archivo.startsWith('BND_P_') && !(await confirmar({ titulo: 'Quitar la hoja', texto: `«${h.archivo}» la pusiste tú en la carpeta del piernógrafo. Se borrará del PC.`, aceptar: 'Borrar', peligro: true }))) return;
    await cambiarHojas(launcher.docs.quitarPropia(carpetaKb, h.archivo));
  });
  quitar.title = 'Quitar del piernógrafo';
  sube.setAttribute('aria-label', `Mover la hoja ${i + 1} antes`);
  baja.setAttribute('aria-label', `Mover la hoja ${i + 1} después`);
  quitar.setAttribute('aria-label', `Quitar la hoja ${i + 1}`);
  pie.append(sube, baja, quitar);
  li.append(img, pie);
  return li;
}

async function cambiarHojas(promesa) {
  const r = await promesa;
  if (r?.error) { avisar(r.error); if (hojasKb === null) hojasKb = []; } else if (r?.hojas) hojasKb = r.hojas;
  if (vistaActual === 'documentacion' && pestanaDc === 'piernografos') pintarDocs();
}

// ── Briefings ───────────────────────────────────────────────────────────────

function vistaBriefings() {
  const caja = el('div', 'dc-briefings');
  if (!datosDc.briefings.length) return el('p', 'pf-vacio', 'No hay operaciones próximas ni recientes.');
  const proximas = datosDc.briefings.filter((b) => !b.pasada).sort((a, b) => Number(b.apuntado) - Number(a.apuntado));
  const pasadas = datosDc.briefings.filter((b) => b.pasada);
  for (const [titulo, lista] of [['Próximas operaciones', proximas], ['Del historial', pasadas]]) {
    if (!lista.length) continue;
    caja.append(el('h2', 'dc-titulo', titulo));
    for (const b of lista) caja.append(fichaBriefing(b));
  }
  return caja;
}

function fichaBriefing(b) {
  const abierto = abiertosDc.has(b.id);
  const ficha = el('article', `dc-briefing${b.apuntado ? ' apuntado' : ''}${abierto ? ' abierto' : ''}`);
  const cab = el('button', 'dc-briefing-cab');
  cab.setAttribute('aria-expanded', String(abierto));
  const fecha = b.inicio ? new Date(b.inicio) : null;
  const dia = el('div', 'dc-briefing-dia');
  if (fecha) dia.append(el('strong', null, String(fecha.getDate())), el('span', null, fecha.toLocaleDateString('es-ES', { month: 'short' }).replace('.', '')));
  const textos = el('div', 'dc-briefing-textos');
  textos.append(el('strong', null, b.titulo), el('span', null, [b.tipo, fecha && fecha.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })].filter(Boolean).join(' · ')));
  cab.append(dia, textos);
  if (b.apuntado) cab.append(el('span', 'dc-chip ok', 'Apuntado'));
  if (!b.briefing && !b.documentos.length) cab.append(el('span', 'dc-chip', 'Sin briefing aún'));
  cab.addEventListener('click', () => { if (abierto) abiertosDc.delete(b.id); else abiertosDc.add(b.id); pintarDocs(); });
  ficha.append(cab);

  if (abierto) {
    const cuerpo = el('div', 'dc-briefing-cuerpo');
    if (b.briefing) {
      const texto = el('div', 'dc-briefing-texto');
      for (const linea of b.briefing.split('\n')) texto.append(el('p', linea.startsWith('• ') ? 'punto' : null, linea));
      cuerpo.append(texto);
    } else {
      cuerpo.append(el('p', 'pf-vacio', 'El briefing todavía no está escrito.'));
    }
    const botones = el('div', 'dc-botones');
    for (const d of b.documentos) botones.append(boton(d.titulo, 'btn-contorno', () => launcher.docs.enlace(d.url)));
    if (b.url) botones.append(boton('Ver la operación en la web', 'btn-texto', () => launcher.docs.enlace(b.url)));
    cuerpo.append(botones);
    ficha.append(cuerpo);
  }
  return ficha;
}

// ── Cualificaciones ─────────────────────────────────────────────────────────

function vistaCualificacionesDc() {
  const caja = el('div', 'dc-cq');
  caja.append(el('p', 'dc-nota', 'Tienes los documentos de las cualificaciones que ya has aprobado y de la que te toca. Los de las siguientes se desbloquean al avanzar en tu escalera.'));
  if (!datosDc.cualificaciones.length) {
    caja.append(el('p', 'pf-vacio', 'Todavía no hay documentos de cualificaciones para ti.'));
    return caja;
  }
  for (const c of datosDc.cualificaciones) {
    const sec = el('section', 'dc-cq-avion');
    const cab = el('div', 'dc-cq-cab');
    if (c.icono) cab.append(imagen('dc-avion-icono', c.icono));
    cab.append(el('strong', null, c.avion || c.plan || ''), el('span', null, c.avion ? c.plan || '' : ''));
    sec.append(cab);
    for (const p of c.programas) {
      sec.append(el('h3', 'dc-cq-programa', p.nombre));
      const lista = el('div', 'dc-cq-lista');
      for (const d of p.documentos) {
        // La de una cualificación que aún no le toca: se ve en su sitio, con candado y sin abrirse.
        const fila = el(d.bloqueado ? 'div' : 'button', `dc-cq-doc${d.bloqueado ? ' bloqueado' : ''}`);
        const estado = ESTADOS_CQ[d.estado] || ESTADOS_CQ.apto;
        fila.append(el('span', `cq-estado ${estado.clase}`, estado.texto), el('div', 'dc-cq-textos'));
        fila.lastChild.append(el('strong', null, d.nombre), el('span', null, d.titulo));
        if (d.bloqueado) {
          const candado = el('span', 'dc-cq-abrir dc-cq-cerrado');
          candado.innerHTML = ICONOS_DC.candado;
          candado.append(el('span', null, d.motivo || 'Al avanzar'));
          fila.append(candado);
          lista.append(fila);
          continue;
        }
        fila.append(el('span', 'dc-cq-abrir', d.privado ? 'Abrir' : 'Abrir enlace'));
        fila.addEventListener('click', async () => {
          fila.disabled = true;
          try {
            const r = await launcher.docs.cualificacion(d.url);
            if (r?.error) avisar(r.error);
          } finally { fila.disabled = false; }
        });
        lista.append(fila);
      }
      if (p.bloqueadas) lista.append(candadoDc(p.bloqueadas === 1 ? '1 documento más al avanzar' : `${p.bloqueadas} documentos más al avanzar`));
      sec.append(lista);
    }
    caja.append(sec);
  }
  return caja;
}

// Desde Perfil y Cualificaciones: abrir Docs directamente en una pestaña.
function abrirDocs(pestana = 'manuales') {
  pestanaDc = pestana;
  irA('documentacion');
}

$('dc-refrescar').addEventListener('click', () => { hojasKb = null; cargarDocs(true); });
$('dc-visor-cerrar').addEventListener('click', () => $('dc-visor').close());
document.addEventListener('vista', (e) => { if (e.detail === 'documentacion') cargarDocs(); });

// Al entrar o salir de la sesión (lo llama pintarHangarWeb en hangar-web.js).
function reiniciarDocs() {
  datosDc = null;
  hojasKb = null;
  if (vistaActual === 'documentacion') cargarDocs(true);
}
