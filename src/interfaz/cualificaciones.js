// Vista «Cualificaciones» (1.9.0): el programa de instrucción del piloto, avión por avión.
//
// Los datos vienen de la web (GET /api/launcher/cualificaciones, web 3.218.0), que
// calcula la escalera con la misma lógica que el hub de Discord:
//
//   Plan (AQP) → Programa (BCR, MCR) → Bloque (AA, AG, MC) → Cualificación.
//
//   - Es una escalera: toca la primera que aún no está en «apto», en orden.
//   - Se sube por separado con cada avión (el BCR 2 en F-16 no vale para el F-18).
//   - Se pide en el hub de cualificaciones de Discord y la evalúa un instructor.
//
// Usa lo que ya hay en el resto de la interfaz: el(), $(), avisar() (app.js),
// imagen(), abrirEvaluacion(), perfilActual, fechaCorta(), numero() (perfil.js),
// abrirDetalle(), panelBloqueo() y conSesion() (hangar-web.js).

const ESTADOS_CQ = {
  apto: { texto: 'Aprobada', clase: 'apto' },
  siguiente: { texto: 'Te toca', clase: 'siguiente' },
  pedida: { texto: 'Pedida', clase: 'pedida' },
  repetir: { texto: 'Repetir', clase: 'repetir' },
  no_apto: { texto: 'No apta', clase: 'no-apto' },
  bloqueada: { texto: 'Bloqueada', clase: 'bloqueada' },
};

// Qué tiene que hacer el piloto en cada estado.
const QUE_HACER_CQ = {
  apto: 'La tienes aprobada con este avión.',
  siguiente: 'Es tu siguiente escalón. Prepárala y, cuando estés listo, pídela en el hub de cualificaciones de Discord (botón «Solicitar»). Un instructor te la evaluará.',
  pedida: 'Ya la has pedido en Discord. Un instructor se pondrá en contacto contigo para volarla.',
  repetir: 'La última vez quedó en «Repetir»: vuelve a pedirla en el hub de Discord cuando la tengas preparada.',
  no_apto: 'La última evaluación fue «No apto». Repásala con tu instructor y vuelve a pedirla en el hub de Discord.',
  bloqueada: 'Primero tienes que aprobar las anteriores de esta escalera.',
};

const ICONOS_CQ = {
  apto: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  siguiente: '<svg viewBox="0 0 24 24"><path d="M5 12h12M13 7l5 5-5 5"/></svg>',
  pedida: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/></svg>',
  repetir: '<svg viewBox="0 0 24 24"><path d="M5 12a7 7 0 0 1 12-5l2 2M19 4v5h-5M19 12a7 7 0 0 1-12 5l-2-2M5 20v-5h5"/></svg>',
  no_apto: '<svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7L7 17"/></svg>',
  bloqueada: '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
};
const ICONO_ESTRELLA_CQ = '<svg viewBox="0 0 24 24"><path d="M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z"/></svg>';

let datosCq = null;      // la última respuesta de la web
let cargandoCq = false;
let leidoCq = 0;         // cuándo se leyó (se vuelve a pedir pasados 5 minutos)
let planCq = null;       // id del plan elegido
let avionCq = (() => { try { return localStorage.getItem('cq-avion'); } catch { return null; } })();

async function cargarCualificaciones(forzar = false) {
  const c = $('cq-contenido');
  $('cq-refrescar').classList.toggle('oculto-total', !conSesion());
  if (!conSesion()) {
    datosCq = null;
    return c.replaceChildren(panelBloqueo('cualificaciones'));
  }
  if (cargandoCq || (!forzar && datosCq && Date.now() - leidoCq < 5 * 60 * 1000)) return;
  cargandoCq = true;
  if (!datosCq) c.replaceChildren(el('p', 'pf-vacio', 'Cargando tu programa de instrucción…'));
  try {
    const r = await launcher.cuenta.cualificaciones();
    if (r.error) {
      if (r.codigo === 'sin-sesion') return c.replaceChildren(panelBloqueo('cualificaciones'));
      if (!datosCq) c.replaceChildren(el('p', 'pf-vacio', r.error));
      else avisar(r.error);
      return;
    }
    datosCq = r.datos;
    leidoCq = Date.now();
    pintarCualificacionesVista();
  } finally {
    cargandoCq = false;
  }
}

// El avión con el que lleva más actividad reciente, si no ha elegido ninguno.
function avionPorDefecto(plan) {
  const lista = plan.aeronaves || [];
  return lista.find((a) => a.nombre === avionCq)
    || [...lista].filter((a) => a.ultimaActividad).sort((a, b) => b.ultimaActividad.localeCompare(a.ultimaActividad))[0]
    || lista[0];
}

function pintarCualificacionesVista() {
  const c = $('cq-contenido');
  c.replaceChildren();
  const planes = datosCq?.planes || [];
  if (datosCq?.sinConexion) c.append(el('p', 'pf-aviso', 'Sin conexión con la web: es lo último que se descargó.'));
  if (!planes.length) {
    c.append(el('p', 'pf-vacio', 'El escuadrón todavía no tiene ningún programa de instrucción publicado.'));
    return;
  }
  const plan = planes.find((p) => p.id === planCq) || planes[0];
  planCq = plan.id;
  const ladder = avionPorDefecto(plan);

  // ── Menú: plan y avión ──
  const menu = el('div', 'cq-menu');
  if (planes.length > 1) {
    const pestanas = el('div', 'cq-planes');
    for (const p of planes) {
      const b = el('button', `cq-plan${p.id === plan.id ? ' activo' : ''}`, p.codigo || p.nombre);
      b.title = p.nombre;
      b.addEventListener('click', () => { planCq = p.id; pintarCualificacionesVista(); });
      pestanas.append(b);
    }
    menu.append(pestanas);
  }
  const cabPlan = el('div', 'cq-plan-cab');
  cabPlan.append(el('span', 'cq-plan-codigo', plan.codigo || ''), el('div', 'cq-plan-texto'));
  cabPlan.lastChild.append(el('strong', null, plan.nombre), el('span', null, plan.porAeronave
    ? 'Elige el avión: cada uno tiene su propia escalera.'
    : 'Este plan no distingue por avión.'));
  if (plan.resultadoManual) cabPlan.append(chipResultado(plan.resultadoManual, 'Plan'));
  menu.append(cabPlan);

  if (plan.porAeronave) {
    const aviones = el('div', 'cq-aviones');
    aviones.setAttribute('role', 'tablist');
    for (const a of plan.aeronaves) aviones.append(tarjetaAvion(a, a === ladder));
    menu.append(aviones);
  }
  c.append(menu);

  // ── Escalera y columna lateral ──
  const cuerpo = el('div', 'cq-cuerpo');
  const escalera = el('div', 'cq-escalera');
  let n = 0;
  for (const prog of ladder.programas || []) escalera.append(seccionPrograma(prog, ladder, () => n++));
  cuerpo.append(escalera, columnaLateral(plan, ladder));
  c.append(cuerpo);
}

function tarjetaAvion(a, activa) {
  const b = el('button', `cq-avion${activa ? ' activo' : ''}${a.hechas === a.total && a.total ? ' completo' : ''}`);
  b.setAttribute('role', 'tab');
  b.setAttribute('aria-selected', String(activa));
  const anillo = el('div', 'cq-anillo');
  const pct = a.total ? a.hechas / a.total : 0;
  anillo.innerHTML = `<svg viewBox="0 0 44 44"><circle class="pista" cx="22" cy="22" r="19"/><circle class="valor" cx="22" cy="22" r="19"/></svg>`;
  // Con la CSP no vale style="" dentro del HTML: se pone desde JS. 119,4 = perímetro (2·π·19).
  anillo.querySelector('.valor').style.strokeDasharray = `${(pct * 119.4).toFixed(1)} 119.4`;
  if (a.icono) anillo.append(imagen('cq-avion-icono', a.icono));
  else anillo.append(el('span', 'cq-avion-sin-icono', (a.nombre || '?').slice(0, 3)));
  const t = el('div', 'cq-avion-texto');
  t.append(el('strong', null, a.nombre || 'Sin avión'), el('span', 'cq-avion-cuenta', `${a.hechas} de ${a.total}`));
  t.append(el('span', 'cq-avion-sig', a.siguiente ? `${a.empezada ? 'Siguiente' : 'Empieza por'}: ${a.siguiente.nombre}` : 'Completado'));
  b.append(anillo, t);
  b.addEventListener('click', () => {
    avionCq = a.nombre;
    try { localStorage.setItem('cq-avion', a.nombre); } catch { /* da igual */ }
    pintarCualificacionesVista();
  });
  return b;
}

function seccionPrograma(prog, ladder, contador) {
  const sec = el('section', 'cq-programa');
  const cab = el('div', 'cq-programa-cab');
  cab.append(el('span', 'cq-programa-codigo', prog.codigo || '—'));
  const t = el('div', 'cq-programa-texto');
  t.append(el('h2', null, prog.nombre || prog.codigo));
  if (prog.descripcion) t.append(el('p', null, prog.descripcion));
  cab.append(t);
  const progreso = el('div', 'cq-programa-progreso');
  progreso.append(el('span', null, `${prog.hechas}/${prog.total}`));
  const barra = el('div', 'cq-barra');
  const relleno = el('div', 'cq-barra-relleno');
  relleno.style.width = `${prog.total ? Math.round((prog.hechas / prog.total) * 100) : 0}%`;
  barra.append(relleno);
  progreso.append(barra);
  if (prog.resultadoManual) progreso.append(chipResultado(prog.resultadoManual, 'Programa'));
  cab.append(progreso);
  sec.append(cab);

  // Cada bloque es una columna; el programa pide tanto ancho como bloques tiene (CSS: --bloques).
  const bloques = el('div', 'cq-bloques');
  sec.style.setProperty('--bloques', Math.max(1, (prog.bloques || []).length));
  for (const bloque of prog.bloques || []) {
    const col = el('div', 'cq-bloque-col');
    if (bloque.nombre) col.append(el('div', 'cq-bloque', `Bloque ${bloque.nombre}`));
    const lista = el('ol', 'cq-pasos');
    for (const item of bloque.items || []) lista.append(paso(item, prog, bloque, ladder, contador()));
    col.append(lista);
    bloques.append(col);
  }
  sec.append(bloques);
  return sec;
}

function paso(item, prog, bloque, ladder, i) {
  const e = ESTADOS_CQ[item.estado] || ESTADOS_CQ.bloqueada;
  const actual = item.id === ladder.siguiente?.id; // el escalón que le toca, sea cual sea su estado
  const li = el('li', `cq-paso estado-${e.clase}${item.checkride ? ' checkride' : ''}${actual ? ' actual' : ''}`);
  li.style.setProperty('--i', i);
  const b = el('button', 'cq-paso-boton');
  const nodo = el('span', 'cq-nodo');
  nodo.innerHTML = item.checkride && item.estado !== 'apto' ? ICONO_ESTRELLA_CQ : ICONOS_CQ[item.estado] || ICONOS_CQ.bloqueada;
  const t = el('div', 'cq-paso-texto');
  const nombre = el('strong', null, item.nombre);
  if (item.checkride) nombre.append(el('span', 'cq-insignia-cr', 'Checkride'));
  t.append(nombre);
  const meta = [];
  if (item.ultima?.fecha) meta.push(fechaCorta(item.ultima.fecha));
  if (item.ultima?.nota != null) meta.push(`nota ${numero(item.ultima.nota, 1)} / 4`);
  if (item.intentos > 1) meta.push(`${item.intentos} intentos`);
  if (!meta.length && item.tareas?.length) meta.push(`${item.tareas.length} tareas a evaluar`);
  t.append(el('span', 'cq-paso-meta', meta.join(' · ')));
  b.append(nodo, t, el('span', `cq-estado ${e.clase}`, e.texto));
  b.addEventListener('click', () => abrirPasoCq(item, prog, bloque, ladder));
  li.append(b);
  return li;
}

function chipResultado(resultado, nivel) {
  const textos = { apto: 'Apto', repetir: 'Repetir', no_apto: 'No apto' };
  const chip = el('span', `cq-chip-manual ${resultado.replace('_', '-')}`, `${nivel}: ${textos[resultado] || resultado}`);
  chip.title = 'Resultado del programa completo, puesto por el mando';
  return chip;
}

function columnaLateral(plan, ladder) {
  const lado = el('aside', 'cq-lado');

  // El siguiente paso, en grande.
  const sig = el('section', 'cq-tarjeta cq-siguiente');
  const actual = buscarItemCq(ladder, ladder.siguiente?.id);
  if (!actual) {
    sig.classList.add('completo');
    sig.append(el('div', 'kicker', ladder.nombre ? `${plan.codigo} · ${ladder.nombre}` : plan.codigo));
    sig.append(el('h3', null, '¡Escalera completada!'));
    sig.append(el('p', null, `Tienes aprobadas las ${ladder.total} cualificaciones de este plan${ladder.nombre ? ` con el ${ladder.nombre}` : ''}.`));
  } else {
    const e = ESTADOS_CQ[actual.item.estado];
    sig.append(el('div', 'kicker', 'Tu siguiente paso'));
    const h = el('h3', null, actual.item.nombre);
    if (actual.item.checkride) h.append(el('span', 'cq-insignia-cr', 'Checkride'));
    sig.append(h);
    sig.append(el('span', 'cq-ruta', [plan.codigo, actual.prog.codigo, actual.bloque.nombre, ladder.nombre].filter(Boolean).join(' › ')));
    sig.append(el('span', `cq-estado ${e.clase}`, e.texto));
    sig.append(el('p', null, QUE_HACER_CQ[actual.item.estado]));
    const ver = el('button', 'btn-primario', actual.item.tareas?.length ? `Ver qué se evalúa (${actual.item.tareas.length})` : 'Ver detalle');
    ver.addEventListener('click', () => abrirPasoCq(actual.item, actual.prog, actual.bloque, ladder));
    sig.append(ver);
  }
  lado.append(sig);

  // Resumen de las evaluaciones (las mismas cifras que el Perfil).
  const q = typeof perfilActual !== 'undefined' ? perfilActual?.cualificaciones : null;
  const res = el('section', 'cq-tarjeta');
  res.append(el('div', 'kicker', 'Tus evaluaciones'));
  const kpis = el('div', 'cq-kpis');
  const kpi = (etiqueta, valor, clase) => { const k = el('div', `cq-kpi ${clase}`); k.append(el('strong', null, String(valor)), el('span', null, etiqueta)); return k; };
  const total = (plan.aeronaves || []).reduce((s, a) => s + a.hechas, 0);
  kpis.append(kpi('En vigor', q?.enVigor ?? total, 'vigor'), kpi('Aptos', q?.aptos ?? total, 'apto'), kpi('Repetir', q?.repetir ?? 0, 'repetir'), kpi('No aptos', q?.noAptos ?? 0, 'no-apto'));
  res.append(kpis);
  const perfil = el('button', 'btn-contorno', 'Ver el historial en tu perfil');
  perfil.addEventListener('click', () => irA('perfil'));
  res.append(perfil);
  lado.append(res);

  // Leyenda y documentación.
  const leyenda = el('section', 'cq-tarjeta cq-leyenda');
  leyenda.append(el('div', 'kicker', 'Leyenda'));
  for (const [clave, e] of Object.entries(ESTADOS_CQ)) {
    const fila = el('div', `cq-leyenda-fila estado-${e.clase}`);
    const nodo = el('span', 'cq-nodo mini');
    nodo.innerHTML = ICONOS_CQ[clave];
    fila.append(nodo, el('span', null, e.texto));
    leyenda.append(fila);
  }
  const cr = el('div', 'cq-leyenda-fila checkride');
  const estrella = el('span', 'cq-nodo mini');
  estrella.innerHTML = ICONO_ESTRELLA_CQ;
  cr.append(estrella, el('span', null, 'Checkride: cierra su programa o bloque'));
  leyenda.append(cr);
  lado.append(leyenda);

  lado.append(enlaceDocs('Los documentos de tu cualificación actual y de las que ya tienes están en Docs. Los siguientes se desbloquean al avanzar.'));
  return lado;
}

function buscarItemCq(ladder, id) {
  if (id == null) return null;
  for (const prog of ladder.programas || []) {
    for (const bloque of prog.bloques || []) {
      const item = (bloque.items || []).find((x) => x.id === id);
      if (item) return { item, prog, bloque };
    }
  }
  return null;
}

// ── Detalle de un escalón ──

function abrirPasoCq(item, prog, bloque, ladder) {
  const e = ESTADOS_CQ[item.estado] || ESTADOS_CQ.bloqueada;
  const caja = el('div', `cq-detalle estado-${e.clase}`);

  // Cabecera: el avión en grande, el estado y, si ya se voló, la nota media.
  const hero = el('div', 'cq-hero');
  const avion = el('div', 'cq-hero-avion');
  if (ladder.icono) avion.append(imagen('cq-hero-icono', ladder.icono));
  else avion.append(el('span', 'cq-avion-sin-icono', (ladder.nombre || prog.codigo || '?').slice(0, 3)));
  const t = el('div', 'cq-hero-texto');
  const chips = el('div', 'cq-hero-chips');
  const estadoChip = el('span', `cq-estado ${e.clase}`);
  estadoChip.innerHTML = item.checkride && item.estado !== 'apto' ? ICONO_ESTRELLA_CQ : ICONOS_CQ[item.estado] || ICONOS_CQ.bloqueada;
  estadoChip.append(e.texto);
  chips.append(estadoChip);
  if (item.checkride) chips.append(el('span', 'cq-insignia-cr', 'Checkride'));
  t.append(chips, el('span', 'cq-hero-ruta', [prog.nombre || prog.codigo, bloque.nombre && `Bloque ${bloque.nombre}`, ladder.nombre].filter(Boolean).join(' · ')));
  hero.append(avion, t);
  const nota = redondearNota(item.ultima?.nota);
  if (nota) {
    const media = el('div', `cq-hero-nota nota-${nota}`);
    media.append(el('strong', null, numero(item.ultima.nota, 1)), el('span', null, textoNota(nota)));
    media.title = 'Nota media de la última evaluación';
    hero.append(media);
  }
  caja.append(hero);

  if (item.descripcion) caja.append(el('p', 'cq-detalle-desc', item.descripcion));
  const queHacer = el('div', `cq-que-hacer ${e.clase}`);
  const icono = el('span', 'cq-que-hacer-icono');
  icono.innerHTML = ICONOS_CQ[item.estado] || ICONOS_CQ.bloqueada;
  queHacer.append(icono, el('p', null, QUE_HACER_CQ[item.estado]));
  caja.append(queHacer);

  // Última evaluación: sus datos y la nota de cada tarea («3 · Proficient», con su color).
  const completa = (typeof perfilActual !== 'undefined' ? perfilActual?.cualificaciones?.evaluaciones : null)?.find((x) => x.id === item.ultima?.evaluacion);
  const rubrica = item.ultima?.rubrica?.length ? item.ultima.rubrica : completa?.rubrica || [];
  if (item.ultima) {
    caja.append(el('div', 'pf-grupo', 'Última evaluación'));
    const textos = { apto: 'Apto', repetir: 'Repetir', no_apto: 'No apto' };
    const datos = el('div', 'cq-datos');
    const dato = (etiqueta, valor, clase = '') => {
      if (!valor) return;
      const d = el('div', `cq-dato ${clase}`);
      d.append(el('span', null, etiqueta), el('strong', null, valor));
      datos.append(d);
    };
    dato('Fecha', item.ultima.fecha ? fechaCorta(item.ultima.fecha) : null);
    dato('Resultado', textos[item.ultima.resultado] || item.ultima.resultado, `resultado ${String(item.ultima.resultado || '').replace('_', '-')}`);
    // Evaluador: su foto de perfil junto al apodo (el emblema si no carga).
    if (completa?.evaluador) {
      const d = el('div', 'cq-dato cq-evaluador');
      const quien = el('div', 'cq-evaluador-quien');
      const foto = el('img', 'cq-evaluador-foto');
      foto.alt = '';
      ponerImagen(foto, completa.evaluadorAvatar).then((ok) => {
        if (ok) return;
        foto.onload = () => foto.classList.remove('pf-img-oculta');
        foto.src = 'emblema.png';
      });
      quien.append(foto, el('strong', null, completa.evaluador));
      d.append(el('span', null, 'Evaluador'), quien);
      datos.append(d);
    }
    dato('Intentos', item.intentos ? String(item.intentos) : null);
    caja.append(datos);
  }
  if (rubrica.length) {
    const cab = el('div', 'cq-grupo-fila');
    cab.append(el('div', 'pf-grupo', `Cómo te fue en cada tarea (${rubrica.length})`), repartoNotas(rubrica));
    caja.append(cab, listaRubrica(rubrica));
  } else if (item.tareas?.length) {
    // Aún sin evaluar: qué se le va a evaluar, en dos columnas.
    caja.append(el('div', 'pf-grupo', `Qué se evalúa (${item.tareas.length})`));
    const ol = el('ol', 'cq-tareas');
    item.tareas.forEach((tarea, i) => {
      const li = el('li', 'cq-tarea');
      li.append(el('span', 'cq-tarea-num', String(i + 1)), el('span', null, tarea));
      ol.append(li);
    });
    caja.append(ol);
  }
  if (rubrica.length || item.tareas?.length) {
    const escala = el('div', 'cq-escala');
    escala.append(el('span', 'cq-escala-texto', 'Cada tarea se puntúa de 1 a 4 (o N/A si no aplica):'));
    for (const n of [1, 2, 3, 4]) escala.append(chipNota(n));
    caja.append(escala);
  }
  const ruta = [prog.codigo, bloque.nombre, ladder.nombre].filter(Boolean).join(' › ');
  abrirDetalle(ruta || 'Cualificación', item.nombre, caja);
}

// ── «¿Cómo funciona?» ──

function abrirComoFuncionaCq() {
  const caja = el('div', 'cq-como');
  const bloque = (titulo, texto) => {
    const s = el('section', 'cq-como-paso');
    s.append(el('strong', null, titulo), el('p', null, texto));
    caja.append(s);
  };
  bloque('1. Un plan, por niveles', 'El plan de instrucción del escuadrón (AQP) se divide en programas: BCR (Basic Combat Ready) y MCR (Mission Combat Ready). Algunos programas van por bloques, como AG (aire-suelo), AA (aire-aire) o MC. Dentro de cada uno están las cualificaciones.');
  bloque('2. Es una escalera', 'Se hacen en orden: solo puedes pedir la primera que aún no tienes aprobada. Al final de cada programa o bloque hay un checkride (la estrella), que evalúa todo lo anterior.');
  bloque('3. Cada avión, su escalera', 'Se sube por separado con cada avión: aprobar el BCR 2 en F-16 no te da el BCR 2 en F-18. Hay cualificaciones de un solo avión, como la Carrier Qualification del F-18.');
  bloque('4. Cómo se pide', 'En el hub de cualificaciones de Discord, con «Solicitar». Un instructor te contacta, vuela contigo y te evalúa. Con «Mi documentación» tienes el manual de la que te toca.');
  bloque('5. El resultado', 'Cada tarea se puntúa de 1 (Unsatisfactory) a 4 (Above Standard). El resultado es Apto (subes un escalón), Repetir o No apto (sigues en el mismo escalón y la vuelves a pedir). Lo que ves aquí es lo mismo que en la web y en Discord.');
  abrirDetalle('Programa de instrucción', '¿Cómo funcionan las cualificaciones?', caja);
}

$('cq-como').addEventListener('click', abrirComoFuncionaCq);
$('cq-refrescar').addEventListener('click', () => cargarCualificaciones(true));
document.addEventListener('vista', (e) => { if (e.detail === 'cualificaciones') cargarCualificaciones(); });

// Al entrar o salir de la sesión (lo llama pintarHangarWeb en hangar-web.js).
function reiniciarCualificaciones() {
  datosCq = null;
  if (vistaActual === 'cualificaciones') cargarCualificaciones(true);
}
