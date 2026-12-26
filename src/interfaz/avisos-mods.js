// El cuadro que sale al abrir el launcher cuando una skin o un mod de los que tiene el piloto se ha
// actualizado, y la cola para que los cuadros que salen solos vayan de uno en uno.
// Qué se cuenta y cuántas veces lo decide el proceso principal (core/avisos-mods.js).
// Usa las utilidades de app.js ($, el, estado, accion, irA, avisar, tamano) y de hangar-web.js.

// Un cuadro solo se abre con el sitio libre: sin otro cuadro delante y sin que el launcher se esté
// actualizando (se reiniciaría con él abierto). `mostrar` devuelve una promesa que acaba al cerrarse.
class ColaDeCuadros {
  constructor(libre) {
    this.libre = libre;
    this.espera = [];
    this.abierto = false;
  }

  poner(mostrar) {
    this.espera.push(mostrar);
    this.revisar();
  }

  async revisar() {
    if (this.abierto || !this.espera.length || !this.libre()) return;
    this.abierto = true;
    try {
      await this.espera.shift()();
    } catch (err) {
      console.warn('[cuadros]', err);
    }
    this.abierto = false;
    this.revisar();
  }
}

// «13 dic 2026 → 25 dic 2026»; si no se sabe la anterior, o se leen igual, solo la nueva.
function cambioDeVersion(de, a, texto) {
  const nueva = texto(a);
  const vieja = de ? texto(de) : '';
  return vieja && vieja !== nueva ? `${vieja} → ${nueva}` : nueva;
}

const cuantos = (lista) => {
  const skins = lista.filter((a) => a.tipo === 'livery').length;
  const mods = lista.length - skins;
  return [skins && `${skins} ${skins === 1 ? 'skin' : 'skins'}`, mods && `${mods} ${mods === 1 ? 'mod' : 'mods'}`].filter(Boolean).join(' y ');
};

function textosCuadro(lista, { dcsAbierto = false, autoActualizar = true } = {}) {
  const pendientes = lista.filter((a) => a.estado === 'pendiente');
  const hechas = lista.filter((a) => a.estado === 'hecha');
  const uno = lista.length === 1;
  // PoBit: se actualiza desde su propio instalador, no con el launcher.
  const suyos = lista.filter((a) => a.estado === 'instalador').map((a) => `${a.nombre} se actualiza en su propio instalador: ábrelo en Mods.`);
  if (!pendientes.length) {
    const texto = hechas.length ? [`El launcher ya ha actualizado ${hechas.length === 1 ? hechas[0].nombre : cuantos(hechas)}.`] : [];
    return {
      titulo: uno ? (hechas.length ? 'Versión nueva instalada' : 'Hay una versión nueva') : suyos.length ? 'Hay versiones nuevas' : 'Versiones nuevas instaladas',
      texto: [...texto, ...suyos].join(' '),
      botones: [['ok', 'Entendido', 'btn-primario']],
    };
  }
  const titulo = uno ? 'Hay una versión nueva' : 'Hay versiones nuevas';
  if (dcsAbierto) {
    return {
      titulo,
      texto: `DCS está abierto y no se puede instalar nada. Cuando lo cierres, ${autoActualizar ? 'vuelve a abrir el launcher y se instala solo' : 'pulsa «Actualizar» en Inicio'}.`,
      botones: [['ok', 'Entendido', 'btn-primario']],
    };
  }
  return {
    titulo,
    texto: ['Si lo dejas para más tarde, se instala al lanzar DCS desde el launcher.', ...suyos].join(' '),
    botones: [['luego', 'Más tarde', 'btn-contorno'], ['actualizar', 'Actualizar ahora', 'btn-primario']],
  };
}

function filaDeMod(a) {
  const sinAbrir = a.estado !== 'pendiente' && a.tipo === 'instalador'; // PoBit: el launcher solo lo descarga
  const fila = el('li', `dl-item am-item${a.estado === 'hecha' && !sinAbrir ? ' puesto' : ''}`);
  const texto = el('div', 'dl-item-texto');
  const detalle = el('span', null, [a.tipo === 'livery' ? 'Skin' : 'Mod', a.avion].filter(Boolean).join(' · '));
  texto.append(el('strong', null, a.nombre), detalle);
  const version = el('div', 'am-version');
  version.append(el('strong', null, cambioDeVersion(a.de, a.a, textoVersion)));
  let que = a.estado === 'pendiente' ? tamano(a.tamano) || 'Sin instalar' : 'Instalado';
  if (sinAbrir) que = 'Abre su instalador en Mods';
  else if (a.estado === 'hecha' && estado.ajustes.modoSesion) que = 'Se pone al lanzar DCS';
  version.append(el('span', null, que));
  const emblema = Object.assign(el('img', 'am-emblema'), { src: 'emblema.png', alt: '' });
  fila.append(iconoAvion(a.avion) || emblema, texto, version);
  return fila;
}

// Se cierra con cualquier botón, la X, Esc o pinchando fuera. Devuelve el botón pulsado ('' si ninguno).
function abrirCuadroMods(lista, opciones) {
  const d = $('dialogo-mods');
  const { titulo, texto, botones } = textosCuadro(lista, opciones);
  $('am-titulo').textContent = titulo;
  $('am-texto').textContent = texto;
  $('am-lista').replaceChildren(...lista.map(filaDeMod));
  const bs = botones.map(([valor, t, clase]) => {
    const b = el('button', clase, t);
    b.addEventListener('click', () => d.close(valor));
    return b;
  });
  $('am-botones').replaceChildren(el('span', 'espaciador'), ...bs);
  $('am-cerrar').onclick = () => d.close('');
  d.onclick = (e) => { if (e.target === d) d.close(''); };
  d.returnValue = '';
  d.showModal();
  bs[bs.length - 1].focus();
  return new Promise((resolve) => d.addEventListener('close', () => resolve(d.returnValue), { once: true }));
}

const colaCuadros = new ColaDeCuadros(() => !document.querySelector('dialog[open]')
  && !['descargando', 'lista'].includes(estado?.actualizacion?.estado));

// Al abrir el launcher: pone al día lo que haga falta (si el piloto no lo ha quitado en Ajustes y DCS
// está cerrado) y cuenta qué ha cambiado.
async function ponerModsAlDia() {
  // El estado puede llegar antes de que se carguen los demás archivos de la página.
  if (document.readyState !== 'complete') await new Promise((r) => window.addEventListener('load', r, { once: true }));
  // Los «close» de los cuadros no suben por la página: se cogen al bajar.
  document.addEventListener('close', () => setTimeout(() => colaCuadros.revisar()), true);
  launcher.alActualizacion(() => setTimeout(() => colaCuadros.revisar()));

  const { autoActualizar } = estado.ajustes;
  let { avisos, dcsAbierto } = await launcher.avisosMods();
  if (autoActualizar && !dcsAbierto && estado.mods.some((m) => m.seleccionado && !m.alDia)) {
    const r = await accion(() => launcher.sincronizar(true), 'Descargando novedades del escuadrón…');
    ({ avisos, dcsAbierto } = await launcher.avisosMods());
    if (r?.cancelado) avisos = avisos.filter((a) => a.estado === 'hecha'); // la acaba de parar él
  }
  if (!avisos.length) return;
  colaCuadros.poner(async () => {
    const eleccion = await abrirCuadroMods(avisos, { dcsAbierto, autoActualizar });
    await launcher.avisosModsVistos(avisos.map((a) => a.id));
    if (eleccion !== 'actualizar') return;
    const r = await accion(() => launcher.sincronizar(), 'Actualizando skins y mods…');
    if (r && !r.cancelado && !r.errores?.length) avisar('Skins y mods al día.', 'info');
  });
}

if (typeof module !== 'undefined') module.exports = { ColaDeCuadros, textosCuadro, cambioDeVersion };
