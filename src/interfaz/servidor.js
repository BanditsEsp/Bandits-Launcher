// Vista «Servidor»: la sala de operaciones. Qué se está volando ahora (el mapa de la web, quién vuela y las actividades de
// la misión), quién está en la voz de Discord y el botón «Volar».
//
// Los datos llegan de la web cada 15 s mientras la vista está abierta. El armazón se monta una vez y luego se repinta solo la
// parte que haya cambiado: así ni el mapa se recarga ni nada parpadea. Todo el texto entra con textContent.
// Usa app.js ($, el, estado, avisar, accion, ocupado, modoVr), perfil.js (imagen) y hangar-web.js (hangarWeb, conSesion,
// panelBloqueo, avisoAntesDeLanzar y los iconos).

const CADA_MS = 15 * 1000;
const ICONO_VOZ = '<svg viewBox="0 0 24 24"><path d="M11 5L6 9H3v6h3l5 4zM15 9a4 4 0 0 1 0 6M18 6a8 8 0 0 1 0 12"/></svg>';
const ICONO_VOZ_CANDADO = '<svg viewBox="0 0 24 24"><path d="M11 5L6 9H3v6h3l5 4zM15 15a4 4 0 0 1 0 4"/><rect x="14.5" y="6" width="7" height="5.5" rx="1" fill="currentColor"/><path d="M16 6V4.7a2 2 0 0 1 4 0V6"/></svg>';

let servidorActual = null;
let cargandoServidor = false;
let partesSala = null; // las partes del armazón ya montado
let firmasSala = {}; // lo último que se pintó en cada parte

// ── Datos ───────────────────────────────────────────────────────────────────

async function cargarServidor() {
  $('sv-refrescar').classList.toggle('oculto-total', !conSesion());
  if (!conSesion()) {
    servidorActual = null;
    return vaciarSala(panelBloqueo('servidor'));
  }
  if (cargandoServidor) return;
  cargandoServidor = true;
  if (!servidorActual) vaciarSala(el('p', 'pf-vacio', 'Preguntando al servidor…'));
  try {
    const r = await hangarWeb.servidor();
    if (r.error) {
      if (r.codigo === 'sin-sesion') return vaciarSala(panelBloqueo('servidor'));
      if (!servidorActual) vaciarSala(el('p', 'pf-vacio', r.error));
      else pintarParte('aviso', r.error, avisoSala);
      return;
    }
    servidorActual = r.servidor;
    // Si mientras tanto se ha salido de la vista no se pinta: volvería a crear el mapa, escondido y preguntando a la web.
    if (vistaActual === 'servidor') pintarSala(r.servidor);
  } finally {
    cargandoServidor = false;
  }
}

function vaciarSala(contenido) {
  partesSala = null;
  firmasSala = {};
  $('vista-servidor').classList.remove('con-sala');
  $('sv-contenido').replaceChildren(contenido);
}

// ── Armazón ─────────────────────────────────────────────────────────────────

function montarSala() {
  const p = {};
  for (const [nombre, clase] of [['aviso', 'sv-aviso'], ['tira', 'sv-tira'], ['conexion', 'sv-conexion'], ['mapa', 'sv-mapa'], ['voz', 'sv-panel sv-voz'],
    ['vuelan', 'sv-panel sv-vuelan'], ['actividades', 'sv-panel sv-actividades']]) p[nombre] = el('section', clase);
  const lado = el('div', 'sv-lado');
  lado.append(p.voz, p.vuelan);
  const arriba = el('div', 'sv-arriba');
  // Las actividades, debajo del mapa: así la columna de la gente puede crecer sin empujarlas fuera de la pantalla.
  const principal = el('div', 'sv-principal');
  principal.append(p.mapa, p.actividades);
  arriba.append(principal, lado);
  $('sv-contenido').replaceChildren(p.aviso, p.tira, p.conexion, arriba);
  $('vista-servidor').classList.add('con-sala');
  partesSala = p;
  firmasSala = {};
}

// Repinta una parte solo si sus datos han cambiado.
function pintarParte(nombre, datos, pintar) {
  const firma = JSON.stringify(datos ?? null);
  if (!partesSala || firmasSala[nombre] === firma) return;
  firmasSala[nombre] = firma;
  partesSala[nombre].replaceChildren(...[].concat(pintar(datos)).filter(Boolean));
}

function pintarSala(s) {
  if (!partesSala) montarSala();
  const sala = s.sala || {};
  const abierto = Boolean(s.estado?.enLinea);
  pintarParte('aviso', s.fuente === 'live' ? null : 'El servidor no contesta ahora: esto es lo último que se sabe.', avisoSala);
  pintarParte('tira', { s: { ...s, leido: null, sala: null }, sala: { reloj: sala.reloj, meteo: sala.meteo }, reinicio: reinicioEn(sala.reinicio), dcs: estado.dcsAbierto, ocupado }, tiraSala);
  pintarParte('mapa', { abierto, url: sala.mapa, ver: !estado.dcsAbierto }, mapaSala);
  pintarParte('voz', { voz: sala.voz }, vozSala);
  pintarParte('vuelan', { abierto, pilotos: sala.pilotos || [] }, vuelanSala);
  pintarParte('actividades', { abierto, categorias: sala.categorias || [], apoyo: sala.apoyo || [] }, actividadesSala);
  pintarParte('conexion', { d: s.direccion, c: s.contrasena, srs: s.srs, n: s.notas }, () => conexionSala(s));
}

const avisoSala = (texto) => (texto ? el('p', null, texto) : []);

// ── Arriba: estado, hora, meteo y «Volar» ───────────────────────────────────

function reinicioEn(iso) {
  if (!iso) return null;
  const min = Math.max(0, Math.round((new Date(iso) - Date.now()) / 60000));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

function tiraSala({ s, sala, reinicio }) {
  const luz = el('span', `sv-luz luz-${s.estado?.clave || 'unknown'}`);
  const nombre = el('div', 'sv-nombre');
  const mision = String(s.mision || '').replace(/_/g, ' ').trim();
  nombre.append(el('h2', null, mision || s.nombre || 'Servidor del escuadrón'));
  nombre.append(el('p', null, [s.estado?.texto || 'Sin datos', s.estado?.enLinea && reinicio ? `se reinicia en ${reinicio} si no hay nadie dentro` : null].filter(Boolean).join(', ')));
  const datos = el('dl');
  const dato = (titulo, valor, detalle) => {
    if (!valor) return;
    const d = el('div');
    d.append(el('dt', null, titulo), el('dd', null, valor));
    if (detalle) d.title = detalle;
    datos.append(d);
  };
  if (s.estado?.enLinea) {
    dato('Hora en misión', sala.reloj);
    for (const m of sala.meteo || []) {
      if (m.etiqueta === 'Viento') dato('Viento', [m.valor.replace(/^\D+/, ''), m.detalle?.split(' · ').pop()].filter(Boolean).join(' '), [m.valor, m.detalle].filter(Boolean).join(' '));
      if (m.etiqueta === 'QNH') dato('QNH', m.valor, m.detalle);
      if (m.etiqueta === 'Visibilidad') dato('Visibilidad', m.valor);
    }
    dato('Dentro', s.maxJugadores ? `${s.jugadores ?? 0} de ${s.maxJugadores}` : String(s.jugadores ?? 0));
  }
  const volar = el('button', 'btn-primario sv-volar', estado.dcsAbierto ? 'DCS en marcha' : 'Volar');
  volar.disabled = ocupado || estado.dcsAbierto;
  volar.addEventListener('click', () => volarAlServidor());
  return [luz, nombre, datos, volar];
}

// ── Mapa: la página de la web preparada para incrustarse ────────────────────

function mapaSala({ abierto, url, ver }) {
  if (!abierto || !url) return el('p', 'pf-vacio', abierto ? 'El mapa no está disponible ahora.' : 'El servidor está apagado. Cuando arranque, aquí verás lo que se vuela.');
  if (!ver) return el('p', 'pf-vacio', 'El mapa se para mientras vuelas, para no quitarle nada a DCS.');
  const marco = el('iframe');
  marco.src = url;
  marco.title = 'Mapa en directo';
  marco.setAttribute('sandbox', 'allow-scripts allow-same-origin');
  const ampliar = el('button', 'btn-contorno sv-ampliar', 'Ampliar mapa');
  ampliar.addEventListener('click', () => {
    ampliar.textContent = partesSala.mapa.classList.toggle('ampliado') ? 'Reducir mapa' : 'Ampliar mapa';
  });
  // Detrás del marco: se ve hasta que la página llega y lo tapa.
  return [el('p', 'pf-vacio', 'Cargando el mapa…'), marco, ampliar];
}

// ── Voz de Discord ──────────────────────────────────────────────────────────

function gente(personas, max = 6) {
  const fila = el('div', 'sv-caras');
  for (const p of personas.slice(0, max)) {
    const cara = imagen('sv-cara', p.avatar, p.nombre);
    cara.title = p.nombre;
    fila.append(cara);
  }
  if (personas.length > max) fila.append(el('span', 'sv-mas', `+${personas.length - max}`));
  return fila;
}

// El canal al que se invita: el que más gente tiene; si están vacíos, uno de entrenamiento.
function canalInvitado(voz) {
  const canales = voz?.canales || [];
  return canales.find((c) => c.gente.length) || canales.find((c) => /^entrenamiento/i.test(c.nombre)) || canales[0] || null;
}

function cabeceraVoz(titulo, texto) {
  const cab = el('header');
  const icono = el('span', 'sv-voz-icono');
  icono.innerHTML = ICONO_VOZ;
  const t = el('div');
  t.append(el('h3', null, titulo), el('p', null, texto));
  cab.append(icono, t);
  return cab;
}

function filaCanal(canal, caja, texto) {
  const icono = el('i');
  icono.innerHTML = canal.privado ? ICONO_VOZ_CANDADO : ICONO_VOZ;
  caja.append(icono, el('span', null, canal.nombreDiscord || canal.nombre), el('em', null, texto));
  return caja;
}

function vozSala({ voz }) {
  if (!voz) return cabeceraVoz('Voz de Discord', 'Ahora no se puede ver quién hay.');
  const invitado = canalInvitado(voz);
  if (!invitado) return cabeceraVoz('Voz de Discord', 'Tu cuenta no tiene canales de voz disponibles.');
  const total = voz.canales.reduce((n, c) => n + c.gente.length, 0);
  const partes = [total
    ? cabeceraVoz(total === 1 ? 'Hay 1 en voz' : `Hay ${total} en voz`, voz.miCanal ? 'Ya estás dentro.' : 'Entra y vuela con ellos.')
    : cabeceraVoz('No hay nadie en voz', 'Entra tú: los demás te verán aquí y se animarán.')];

  // Los canales, con el mismo nombre y el mismo candado que en Discord; debajo de cada uno, su gente.
  const lista = el('ul', 'sv-canales');
  for (const c of voz.canales) {
    const li = el('li', c.gente.length ? 'con-gente' : null);
    li.append(c.id === voz.miCanal ? filaCanal(c, el('div', 'sv-canal aqui'), 'Estás aquí') : filaCanal(c, botonVoz(voz, c, '', c === invitado ? 'sv-canal invitado' : 'sv-canal'), 'Entrar'));
    for (const p of c.gente) {
      const persona = el('div', 'sv-persona');
      persona.append(imagen('sv-cara', p.avatar), el('b', null, p.nombre));
      if (p.volando) persona.append(el('span', null, 'En el servidor'));
      li.append(persona);
    }
    lista.append(li);
  }
  partes.push(lista);
  return partes;
}

function botonVoz(voz, canal, texto, clase) {
  const b = el('button', clase, texto);
  b.title = `Entrar en ${canal.nombre}`;
  b.addEventListener('click', async () => {
    b.disabled = true;
    await entrarVoz(voz, canal);
    b.disabled = false;
  });
  return b;
}

// Si ya estás en voz, el bot te mueve. Si no, Discord solo deja abrirte el canal: allí pulsas tú para entrar.
async function entrarVoz(voz, canal) {
  const r = await hangarWeb.entrarVoz(voz.servidor, canal.id);
  if (r.error) return avisar(r.error);
  if (r.resultado === 'movido') avisar(`Ya estás en ${canal.nombre}`, 'info');
  else if (r.resultado === 'dentro') avisar(`Ya estabas en ${canal.nombre}`, 'info');
  else if (r.resultado === 'abrir') avisar(`Discord se abre: acepta la invitación a ${canal.nombre} y estás dentro`, 'info');
  else avisar('Ese canal ya no está disponible.');
  // Al abrir Discord falta el clic del piloto: se mira varias veces para que se vea dentro en cuanto entre.
  for (const ms of r.resultado === 'abrir' ? [4000, 8000, 13000] : [1500]) setTimeout(() => { if (salaALaVista()) cargarServidor(); }, ms);
  return r.resultado;
}

// Hasta 30 s a que el piloto acepte en Discord: si DCS arrancase ya, le taparía la invitación.
async function esperarVoz() {
  for (let i = 0; i < 10; i++) {
    await new Promise((sigue) => setTimeout(sigue, 3000));
    const r = await hangarWeb.servidor();
    if (r.servidor?.sala?.voz?.enVoz) return;
  }
}

// ── Quién vuela y qué se puede volar ────────────────────────────────────────

function vuelanSala({ abierto, pilotos }) {
  const titulo = el('h3', null, pilotos.length ? `En el servidor (${pilotos.length})` : 'En el servidor');
  if (!pilotos.length) return [titulo, el('p', 'sv-nadie', abierto ? 'No hay nadie ahora. Buen momento para empezar algo.' : 'El servidor está apagado.')];
  const lista = el('ul');
  for (const p of pilotos) {
    const li = el('li');
    const t = el('div');
    t.append(el('b', null, p.nombre), el('span', null, p.volando ? p.actividad || 'Sin tarea' : 'Eligiendo plaza'));
    li.append(imagen('sv-cara', p.avatar), t);
    if (p.avion) {
      if (p.icono) li.append(imagen('sv-avion', p.icono));
      li.append(el('em', null, p.avion));
    }
    if (p.minutos != null) li.title = `${p.nombre}: ${p.minutos} min en el servidor`;
    lista.append(li);
  }
  return [titulo, lista];
}

function tarjetaActividad(a) {
  const t = el('div', `sv-act ${a.estado}`);
  t.append(el('b', null, a.nombre));
  if (a.estado === 'libre') {
    t.append(el('span', null, 'Libre'));
    return t;
  }
  for (const g of a.grupos) {
    const plazas = g.plazas ? `${g.ocupadas} de ${g.plazas} plazas` : `${g.ocupadas} dentro`;
    const caja = el('div', 'sv-grupo');
    if (g.nombre !== a.nombre) caja.append(el('p', null, g.nombre));
    if (g.detalle) caja.append(el('p', null, g.detalle));
    caja.append(el('span', null, `En marcha, ${plazas}`), gente(g.pilotos, 8));
    t.append(caja);
  }
  return t;
}

function actividadesSala({ abierto, categorias, apoyo }) {
  const cab = el('header');
  cab.append(el('h3', null, 'Qué se puede volar'));
  const apoyos = apoyo.map((x) => [x.nombre, x.zona, x.frecuencia, x.tacan && `TACAN ${x.tacan}`].filter(Boolean).join(' '));
  if (apoyos.length) {
    const p = el('p', null, `En el aire: ${apoyos.slice(0, 3).join(', ')}${apoyos.length > 3 ? ` y ${apoyos.length - 3} más` : ''}`);
    p.title = apoyos.join('\n');
    cab.append(p);
  }
  if (!categorias.length) return [cab, el('p', 'sv-nadie', abierto ? 'La misión aún no ha mandado sus actividades.' : 'Se verán cuando el servidor esté encendido.')];
  const rejilla = el('div', 'sv-categorias');
  for (const c of categorias) {
    const col = el('div');
    col.append(el('h4', null, c.nombre));
    const orden = [...c.actividades.filter((a) => a.estado === 'marcha'), ...c.actividades.filter((a) => a.estado === 'libre')];
    for (const a of orden) col.append(tarjetaActividad(a));
    const pendientes = c.actividades.filter((a) => a.estado === 'preparacion').map((a) => a.nombre);
    if (pendientes.length) col.append(el('p', 'sv-pendientes', `En preparación: ${pendientes.join(', ')}`));
    rejilla.append(col);
  }
  return [cab, rejilla];
}

// ── Datos de conexión ───────────────────────────────────────────────────────

// Un dato para entrar: se ve entero y se copia pulsándolo.
function datoCopiable(etiqueta, valor) {
  const b = el('button', 'sv-dato');
  const texto = el('span');
  texto.append(el('small', null, etiqueta), el('strong', null, valor));
  const icono = el('i');
  icono.innerHTML = ICONO_COPIAR;
  b.append(texto, icono);
  b.title = `Copiar: ${etiqueta.toLowerCase()}`;
  b.addEventListener('click', async () => {
    await hangarWeb.copiar(valor);
    b.classList.add('copiado');
    setTimeout(() => b.classList.remove('copiado'), 1200);
    avisar(`${etiqueta}: copiado`, 'info');
  });
  return b;
}

function conexionSala(s) {
  const datos = [['Dirección del servidor', s.direccion], ['Contraseña', s.contrasena], ['SRS (radio)', s.srs?.direccion], ['Contraseña de SRS', s.srs?.contrasena]].filter(([, v]) => v);
  const partes = [];
  if (datos.length) {
    const fila = el('div', 'sv-datos');
    fila.append(...datos.map(([etiqueta, valor]) => datoCopiable(etiqueta, valor)));
    partes.push(fila);
  }
  if (s.notas) partes.push(el('p', 'sv-notas', s.notas));
  return partes;
}

// ── «Volar» ─────────────────────────────────────────────────────────────────

// Primero lo obligatorio (el aviso de siempre), luego la invitación a la voz si no estás en ella, y a DCS con la contraseña ya copiada.
async function volarAlServidor() {
  if (!(await avisoAntesDeLanzar())) return;
  const voz = servidorActual?.sala?.voz;
  const canal = voz && !voz.enVoz ? canalInvitado(voz) : null;
  const srsAbierto = await hangarWeb.srsAbierto();
  if (canal || !srsAbierto) {
    const eleccion = await invitarVoz(canal, srsAbierto);
    if (!eleccion) return;
    if (eleccion === 'voz' && (await entrarVoz(voz, canal)) === 'abrir') {
      avisar('DCS arranca en cuanto entres en el canal, o en 30 segundos', 'info');
      await esperarVoz();
    }
  }
  if (servidorActual?.contrasena) {
    await hangarWeb.copiar(servidorActual.contrasena);
    avisar('Contraseña del servidor copiada', 'info');
  }
  accion(() => launcher.lanzar(false, modoVr || estado.ajustes?.modoVr || 'monitor'), 'Preparando mods…');
}

/** Devuelve 'voz', 'volar' o null si se cierra. */
function invitarVoz(canal, srsAbierto) {
  const d = $('dialogo-voz');
  const n = canal?.gente.length || 0;
  $('dv-titulo').textContent = !canal ? 'SRS no está abierto' : n === 0 ? 'Sé el primero en la voz' : n === 1 ? `${canal.gente[0].nombre} está en voz` : `Hay ${n} en voz ahora mismo`;
  $('dv-caras').replaceChildren(...(n ? [gente(canal.gente, 10)] : []));
  $('dv-texto').textContent = !canal ? 'Ábrelo antes de entrar para poder hablar por radio.'
    : n ? `En ${canal.nombre}. Entra antes de despegar.` : `No hay nadie ahora. Si entras en ${canal.nombre}, los demás lo verán en su launcher.`;
  $('dv-srs').textContent = canal && !srsAbierto ? 'SRS no está abierto: ábrelo antes de entrar para hablar por radio.' : '';
  return new Promise((resolve) => {
    const cerrar = (valor) => { d.close(); resolve(valor); };
    const botones = [];
    if (canal) {
      const b = el('button', 'sv-entrar', 'Entrar a la voz y volar');
      b.addEventListener('click', () => cerrar('voz'));
      botones.push(b);
    }
    const solo = el('button', canal ? 'btn-contorno' : 'btn-primario', canal ? 'Solo volar' : 'Volar igualmente');
    solo.addEventListener('click', () => cerrar('volar'));
    botones.push(solo);
    $('dv-botones').replaceChildren(...botones);
    $('dv-cerrar').onclick = () => cerrar(null);
    d.oncancel = () => resolve(null);
    d.showModal();
    botones[0].focus();
  });
}

// ── Cuándo se pregunta ──────────────────────────────────────────────────────

// Solo con la vista delante: ni en otra pestaña, ni en la bandeja, ni con DCS abierto.
const salaALaVista = () => vistaActual === 'servidor' && !document.hidden && !estado?.dcsAbierto;

$('sv-refrescar').addEventListener('click', cargarServidor);
document.addEventListener('vista', (e) => {
  if (e.detail === 'servidor') return cargarServidor();
  // Al salir se quita el mapa: dentro de su marco seguiría preguntando cada 2 s.
  if (partesSala) { partesSala.mapa.replaceChildren(); partesSala.mapa.classList.remove('ampliado'); delete firmasSala.mapa; }
  return null;
});
document.addEventListener('visibilitychange', () => { if (salaALaVista()) cargarServidor(); });
setInterval(() => { if (salaALaVista() && conSesion()) cargarServidor(); }, CADA_MS);
// Lo llama hangar-web.js cuando cambia el estado del launcher (DCS se abre o se cierra, hay una descarga…).
function repintarSala() { if (vistaActual === 'servidor' && partesSala && servidorActual) pintarSala(servidorActual); }
