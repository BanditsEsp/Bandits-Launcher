/* global launcher, $, el, avisar, limpiarError */
// Pestaña «Gráficos»: cambia los ajustes de DCS (options.lua) como la pantalla de ajustes de DCS.
let gr = null; // { existe, archivo, valores, campos, presets, perfiles, copias }
let grPendiente = {}; // cambios sin aplicar {campo: valor}
let grOcupado = false;

const GRUPOS = [
  ['Pantalla', ['resolucion', 'fullScreen', 'sync', 'maxFPS', 'defaultFOV', 'outputGamma']],
  ['Calidad', ['textures', 'terrainTextures', 'visibRange', 'shadows', 'clouds', 'water', 'civTraffic', 'anisotropy', 'AA', 'clutterMaxDistance', 'forestDistanceFactor']],
  ['Efectos', ['SSAO', 'SSLR', 'heatBlr', 'BlurFlatShadows', 'volumetricLights', 'cockpitGI', 'motionBlur', 'DOF']],
  ['Realidad virtual y otros', ['vrEnable', 'vrPixelDensity', 'launcherDcs']],
];
const RESOLUCIONES = ['1280x720', '1600x900', '1920x1080', '2560x1080', '2560x1440', '3440x1440', '3840x2160'];

const valorGr = (id) => (id in grPendiente ? grPendiente[id] : gr.valores[id]);
const igualesGr = (a, b) => String(a) === String(b);
// Los presets y perfiles guardan 0/1 en los interruptores: se pasan a true/false para comparar bien.
const normalizarGr = (id, v) => (gr.campos[id]?.tipo === 'bool01' ? Boolean(v) : v);

function cambiarGr(id, valor) {
  if (igualesGr(valor, gr.valores[id])) delete grPendiente[id];
  else grPendiente[id] = valor;
  pintarGraficos();
}

function textoNumero(c, v) {
  if (v === undefined) return '—';
  if (c.porcentaje) return `${Math.round(v * 100)}%`;
  const decimales = String(c.paso).includes('.') ? String(c.paso).split('.')[1].length : 0;
  return `${Number(v).toFixed(decimales)}${c.sufijo || ''}`;
}

function controlGr(id) {
  const c = gr.campos[id];
  const v = valorGr(id);
  const fila = el('div', `fila-ajuste${id in grPendiente ? ' cambiado' : ''}`);
  fila.appendChild(el('span', 'fila-ajuste-nombre', id === 'resolucion' ? 'Resolución' : c.etiqueta));

  if (c.tipo === 'opcion' || c.tipo === 'resolucion') {
    const sel = document.createElement('select');
    sel.className = 'selector';
    const opciones = c.tipo === 'resolucion' ? RESOLUCIONES.map((r) => [r, r.replace('x', ' × ')]) : c.opciones.map(([val, txt]) => [val, txt]);
    if (v !== undefined && !opciones.some(([val]) => igualesGr(val, v))) opciones.unshift([v, `Actual (${v})`]);
    if (v === undefined) opciones.unshift(['', '—']);
    for (const [val, txt] of opciones) {
      const o = document.createElement('option');
      o.value = JSON.stringify(val);
      o.textContent = txt;
      if (igualesGr(val, v)) o.selected = true;
      sel.appendChild(o);
    }
    sel.disabled = grOcupado;
    sel.addEventListener('change', () => cambiarGr(id, JSON.parse(sel.value)));
    fila.appendChild(sel);
  } else if (c.tipo === 'bool' || c.tipo === 'bool01') {
    const inter = el('label', 'interruptor');
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.checked = Boolean(v);
    chk.disabled = grOcupado || v === undefined;
    chk.addEventListener('change', () => cambiarGr(id, chk.checked));
    inter.append(chk, el('span'));
    fila.appendChild(inter);
  } else if (c.tipo === 'num') {
    const caja = el('div', 'deslizador');
    const r = document.createElement('input');
    r.type = 'range';
    r.min = c.min; r.max = c.max; r.step = c.paso;
    r.value = v ?? c.min;
    r.disabled = grOcupado || v === undefined;
    const etiqueta = el('span', 'deslizador-valor', textoNumero(c, v));
    r.addEventListener('input', () => { etiqueta.textContent = textoNumero(c, Number(r.value)); });
    r.addEventListener('change', () => cambiarGr(id, Number(r.value)));
    caja.append(r, etiqueta);
    fila.appendChild(caja);
  }
  return fila;
}

function pintarGraficos() {
  const cont = $('gr-contenido');
  cont.replaceChildren();
  const hayCambios = Object.keys(grPendiente).length > 0;
  $('gr-aplicar').disabled = grOcupado || !hayCambios;
  $('gr-aplicar').textContent = hayCambios ? `Aplicar (${Object.keys(grPendiente).length})` : 'Aplicar';
  $('gr-restaurar').disabled = grOcupado || !gr?.copias;

  if (!gr) return;
  if (!gr.existe) {
    cont.appendChild(el('div', 'lista-vacia', `No encuentro los ajustes de DCS en ${gr.archivo}. Abre DCS una vez para que los cree, o revisa la carpeta Saved Games en Ajustes.`));
    return;
  }

  // Preajustes y perfiles (como en el launcher de DCS)
  const barra = el('div', 'gr-barra');
  const presets = el('div', 'gr-bloque');
  presets.appendChild(el('div', 'kicker', 'Preajustes'));
  const filaP = el('div', 'gr-botones');
  for (const [id, txt] of [['bajo', 'Bajo'], ['medio', 'Medio'], ['alto', 'Alto'], ['vr', 'VR']]) {
    const b = el('button', 'btn-contorno', txt);
    b.disabled = grOcupado;
    b.addEventListener('click', () => {
      for (const [k, v0] of Object.entries(gr.presets[id])) {
        if (gr.valores[k] === undefined) continue;
        const v = normalizarGr(k, v0);
        if (igualesGr(v, gr.valores[k])) delete grPendiente[k]; else grPendiente[k] = v;
      }
      pintarGraficos();
      avisar(`Preajuste «${txt}» preparado. Pulsa Aplicar para guardarlo.`, 'info');
    });
    filaP.appendChild(b);
  }
  presets.appendChild(filaP);

  const perfiles = el('div', 'gr-bloque');
  perfiles.appendChild(el('div', 'kicker', 'Mis perfiles'));
  const filaPf = el('div', 'gr-botones');
  for (const n of [1, 2, 3]) {
    const guardado = gr.perfiles[n];
    const caja = el('div', 'gr-perfil');
    const cargar = el('button', 'btn-contorno', `Perfil ${n}`);
    cargar.disabled = grOcupado || !guardado;
    cargar.title = guardado ? 'Cargar este perfil' : 'Vacío';
    cargar.addEventListener('click', () => {
      for (const [k, v0] of Object.entries(guardado)) {
        if (!(k in gr.campos) || gr.valores[k] === undefined) continue;
        const v = normalizarGr(k, v0);
        if (igualesGr(v, gr.valores[k])) delete grPendiente[k]; else grPendiente[k] = v;
      }
      pintarGraficos();
      avisar(`Perfil ${n} preparado. Pulsa Aplicar para guardarlo.`, 'info');
    });
    const guardar = el('button', 'btn-texto', 'Guardar');
    guardar.disabled = grOcupado;
    guardar.title = 'Guardar aquí los ajustes que ves ahora';
    guardar.addEventListener('click', async () => {
      const valores = {};
      for (const id of Object.keys(gr.campos)) if (valorGr(id) !== undefined) valores[id] = valorGr(id);
      gr.perfiles = await launcher.graficosPerfil(n, valores);
      pintarGraficos();
      avisar(`Guardado en el perfil ${n}.`, 'info');
    });
    caja.append(cargar, guardar);
    filaPf.appendChild(caja);
  }
  perfiles.appendChild(filaPf);
  barra.append(presets, perfiles);
  cont.appendChild(barra);

  const rejilla = el('div', 'gr-rejilla');
  for (const [titulo, ids] of GRUPOS) {
    const grupo = el('section', 'gr-grupo');
    grupo.appendChild(el('h2', null, titulo));
    for (const id of ids) if (gr.campos[id]) grupo.appendChild(controlGr(id));
    rejilla.appendChild(grupo);
  }
  cont.appendChild(rejilla);
}

async function cargarGraficos() {
  try {
    gr = await launcher.graficosLeer();
    grPendiente = {};
  } catch (err) {
    gr = null;
    avisar(limpiarError(err));
  }
  pintarGraficos();
}

async function accionGr(fn, mensajeOk) {
  grOcupado = true;
  pintarGraficos();
  try {
    gr.valores = await fn();
    grPendiente = {};
    gr.copias = (await launcher.graficosLeer()).copias;
    avisar(mensajeOk, 'info');
  } catch (err) {
    avisar(limpiarError(err));
  } finally {
    grOcupado = false;
    pintarGraficos();
  }
}

$('gr-aplicar').addEventListener('click', () => accionGr(() => launcher.graficosGuardar(grPendiente), 'Ajustes de DCS guardados. Se usarán la próxima vez que abras DCS.'));
$('gr-restaurar').addEventListener('click', () => accionGr(() => launcher.graficosRestaurar(), 'Se ha deshecho el último cambio.'));
