// Vista «Módulos»: los módulos de DCS instalados y los comprados que faltan, como el gestor del launcher oficial.
let datosModulos = null;
let moduloEnCurso = null;

async function cargarModulos() {
  try {
    datosModulos = await launcher.modulosLeer();
  } catch (err) {
    datosModulos = { soportado: false, motivo: limpiarError(err) };
  }
  pintarModulos();
}

function tarjetaModulo(id, instalado) {
  const info = infoModulo(id);
  const fila = el('div', `mod modulo${instalado ? ' activo' : ''}`);
  const icono = info.icono ? el('img', 'modulo-icono') : el('div', 'modulo-icono modulo-icono-vacio', info.mapa ? 'MAPA' : info.nombre.slice(0, 2));
  if (info.icono) { icono.src = info.icono; icono.alt = ''; }
  const datos = el('div');
  const nombre = el('div', 'mod-nombre', info.nombre);
  if (info.escuadron) nombre.prepend(el('span', 'insignia-nuevo', 'Escuadrón'));
  datos.append(nombre, el('div', 'mod-detalle', `${info.mapa ? 'Mapa' : 'Módulo'} · ${id}`));

  const ocupadoAqui = moduloEnCurso === id;
  const boton = el('button', instalado ? 'btn-contorno' : 'btn-primario', ocupadoAqui ? 'En el updater…' : instalado ? 'Desinstalar' : 'Instalar');
  boton.disabled = Boolean(moduloEnCurso) || estado?.dcsAbierto;
  boton.addEventListener('click', () => cambiarModulo(instalado ? 'uninstall' : 'install', id, info.nombre));
  fila.append(icono, datos, boton);
  return fila;
}

function seccionModulos(titulo, ids, instalado, vacio) {
  const filtro = $('md-filtro').value.trim().toLowerCase();
  const visibles = ids
    .filter((id) => !filtro || `${id} ${infoModulo(id).nombre}`.toLowerCase().includes(filtro))
    .sort((a, b) => {
      const ia = infoModulo(a);
      const ib = infoModulo(b);
      if (ia.escuadron !== ib.escuadron) return ia.escuadron ? -1 : 1;
      if (ia.mapa !== ib.mapa) return ia.mapa ? 1 : -1;
      return ia.nombre.localeCompare(ib.nombre, 'es');
    });
  const bloque = el('section', 'md-seccion');
  bloque.appendChild(el('h2', 'md-titulo', `${titulo} (${visibles.length})`));
  const rejilla = el('div', 'grupo-rejilla md-rejilla');
  if (!visibles.length) rejilla.appendChild(el('div', 'lista-vacia', filtro ? 'Ningún módulo coincide con la búsqueda' : vacio));
  visibles.forEach((id, i) => {
    const t = tarjetaModulo(id, instalado);
    t.style.setProperty('--i', i);
    rejilla.appendChild(t);
  });
  bloque.appendChild(rejilla);
  return bloque;
}

function pintarModulos() {
  const cont = $('md-contenido');
  cont.replaceChildren();
  const d = datosModulos;
  const conCuenta = Boolean(d?.soportado && d.cuenta);
  $('md-entrar').classList.toggle('oculto-total', !d?.soportado || conCuenta);
  $('md-actualizar').classList.toggle('oculto-total', !conCuenta);
  $('md-salir').classList.toggle('oculto-total', !conCuenta);
  $('md-filtro').classList.toggle('oculto-total', !d?.soportado);
  $('md-cuenta').textContent = conCuenta ? `Cuenta ED: ${d.cuenta.usuario}` : '';
  if (!d) return;
  if (!d.soportado) {
    cont.appendChild(el('div', 'lista-vacia', d.motivo));
    return;
  }
  cont.appendChild(seccionModulos('Instalados', d.instalados, true, 'No hay módulos instalados'));
  if (conCuenta) {
    const disponibles = d.cuenta.licencias.filter((id) => !d.instalados.includes(id));
    cont.appendChild(seccionModulos('Disponibles para instalar', disponibles, false, 'Tienes instalados todos tus módulos'));
  } else {
    const aviso = el('div', 'md-aviso');
    aviso.append(el('p', null, 'Para ver los módulos que tienes comprados y aún no has instalado, entra una vez con tu cuenta de Eagle Dynamics.'));
    const b = el('button', 'btn-primario', 'Ver mis módulos');
    b.addEventListener('click', abrirLoginEd);
    aviso.appendChild(b);
    cont.appendChild(aviso);
  }
}

async function cambiarModulo(accion, id, nombre) {
  if (moduloEnCurso) return;
  const desinstalar = accion === 'uninstall';
  if (!(await confirmar({
    kicker: 'Módulos de DCS',
    titulo: `¿${desinstalar ? 'Desinstalar' : 'Instalar'} ${nombre}?`,
    texto: desinstalar
      ? 'Se abrirá el updater oficial de DCS. Lo puedes volver a instalar cuando quieras.'
      : 'Se abrirá el updater oficial de DCS con el progreso de la descarga. Windows puede pedir permiso.',
    aceptar: desinstalar ? 'Desinstalar' : 'Instalar',
    peligro: desinstalar,
  }))) return;
  moduloEnCurso = id;
  pintarModulos();
  try {
    datosModulos = await launcher.modulosCambiar(accion, id);
    const ahora = datosModulos.instalados?.includes(id);
    if (ahora === !desinstalar) avisar(`${nombre} ${desinstalar ? 'desinstalado' : 'instalado'}`, 'info');
    else avisar(`El updater terminó pero ${nombre} sigue ${desinstalar ? 'instalado' : 'sin instalar'}.`);
  } catch (err) {
    avisar(limpiarError(err));
  } finally {
    moduloEnCurso = null;
    pintarModulos();
  }
}

function abrirLoginEd() {
  $('ed-usuario').value = datosModulos?.cuenta?.usuario || '';
  $('ed-clave').value = '';
  $('dialogo-ed').showModal();
  ($('ed-usuario').value ? $('ed-clave') : $('ed-usuario')).focus();
}

$('form-ed').addEventListener('submit', async (e) => {
  e.preventDefault();
  const enviar = $('ed-enviar');
  enviar.disabled = true;
  enviar.textContent = 'Comprobando…';
  try {
    datosModulos = await launcher.modulosEntrar($('ed-usuario').value, $('ed-clave').value);
    $('dialogo-ed').close();
    pintarModulos();
  } catch (err) {
    avisar(limpiarError(err));
  } finally {
    $('ed-clave').value = '';
    enviar.disabled = false;
    enviar.textContent = 'Entrar';
  }
});
$('ed-cancelar').addEventListener('click', () => $('dialogo-ed').close());
$('md-entrar').addEventListener('click', abrirLoginEd);
$('md-actualizar').addEventListener('click', abrirLoginEd);
$('md-salir').addEventListener('click', async () => {
  datosModulos = await launcher.modulosSalir();
  pintarModulos();
});
$('md-filtro').addEventListener('input', pintarModulos);
