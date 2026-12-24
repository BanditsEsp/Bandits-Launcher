// Ajustes: los agradecimientos. Los textos están en index.html; aquí solo se añade lo que da la web, que es la lista de
// Colaboradores (los pilotos con esa condecoración). Sin sesión o sin conexión, el panel se
// queda con sus textos. Usa $ y el de app.js, conSesion de hangar-web.js y ponerImagen de perfil.js.

let agradecimientosPedidos = false; // se piden una vez por sesión

function pintarColaboradores(colaboradores = []) {
  $('cr-lista').classList.toggle('oculto-total', !colaboradores.length);
  $('cr-lista').replaceChildren(...colaboradores.map(({ apodo, avatar }) => {
    const foto = el('img');
    foto.alt = '';
    ponerImagen(foto, avatar).then((ok) => {
      if (ok) return;
      // Una foto que ya no existe: el emblema del escuadrón en su lugar.
      foto.onload = () => foto.classList.remove('pf-img-oculta');
      foto.src = 'emblema.png';
    });
    const nombre = el('span', null, apodo);
    nombre.title = apodo; // por si no cabe entero
    const fila = el('li');
    fila.append(foto, nombre);
    return fila;
  }));
}

async function cargarAgradecimientos() {
  if (!conSesion() || agradecimientosPedidos) return;
  agradecimientosPedidos = true;
  const r = await launcher.hangar.agradecimientos();
  if (r.error) agradecimientosPedidos = false; // se vuelve a intentar la próxima vez que se abra Ajustes
  else if (conSesion()) pintarColaboradores(r.colaboradores);
}

document.addEventListener('vista', (e) => { if (e.detail === 'ajustes') cargarAgradecimientos(); });

// Al cerrar la sesión la lista se quita: es del escuadrón. La sesión siguiente la vuelve a pedir.
document.addEventListener('sesion-cerrada', () => {
  agradecimientosPedidos = false;
  pintarColaboradores();
});
