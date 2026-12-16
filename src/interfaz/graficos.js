let gr = null;
let grPendiente = {};
let grOcupado = false;

// Mismas opciones que el menú de DCS, por temas. Las de cada grupo salen en este orden.
const GRUPOS = [
  ['Pantalla', ['resolucion', 'multiMonitorSetup', 'fullScreen', 'sync', 'box_mouse_cursor', 'maxFPS', 'defaultFOV', 'outputGamma', 'scaleGui', 'messagesFontScale']],
  ['Suavizado y escalado', ['AA', 'MSAA', 'Upscaling', 'DLSS_PerfQuality', 'Scaling', 'Sharpening', 'anisotropy']],
  ['Calidad', ['textures', 'terrainTextures', 'visibRange', 'clouds', 'water', 'civTraffic', 'clutterMaxDistance', 'forestDistanceFactor', 'forestDetailsFactor', 'sceneryDetailsFactor', 'preloadRadius', 'chimneySmokeDensity', 'LODmult']],
  ['Sombras y luz', ['shadows', 'flatTerrainShadows', 'BlurFlatShadows', 'secondaryShadows', 'SSS', 'SSAO', 'SSLR', 'volumetricLights']],
  ['Cabina', ['avionics', 'avionicsMFDEveryFrame', 'mirrorsResolution', 'mirrorsEveryFrame', 'mirrorsSequentialRendering', 'cockpitGI', 'canopyReflections']],
  ['Efectos', ['LensEffects', 'heatBlr', 'motionBlur', 'motionBlurAmount', 'DOF', 'rainDroplets', 'ColorGradingLUT', 'ScreenshotExt']],
  ['Realidad virtual', ['vrEnable', 'vrPixelDensity', 'vrUseMouse', 'vrBoxMouse', 'vrForzarIpd', 'vrIpd', 'vrBloom', 'vrAudio', 'vrMsaaMask', 'vrHmdMask', 'vrResolucionDcs', 'vrEspejoOjo', 'vrEspejoRecorte', 'vrQuadView', 'vrEyeTracking']],
  ['Mandos de VR', ['vrMandos', 'vrMandosPalanca', 'vrMandosGases', 'vrMandosGasesJuntos', 'vrSoloAgarrando', 'vrPuntero', 'vrManoX', 'vrManoY', 'vrManoZ']],
  ['Otros', ['launcherDcs']],
];
const RESOLUCIONES = ['1280x720', '1600x900', '1920x1080', '2560x1080', '2560x1440', '3440x1440', '3840x2160'];

const valorGr = (id) => (id in grPendiente ? grPendiente[id] : gr.valores[id]);
const igualesGr = (a, b) => String(a) === String(b);
const normalizarGr = (id, v) => (gr.campos[id]?.tipo === 'bool01' ? Boolean(v) : v);
// Un perfil guardado con una versión anterior puede traer valores que ya no valen (p. ej. el
// difuminado de movimiento era sí/no y ahora es Off/Bajo/Alto): esos no se cargan.
function valeGr(id, v) {
  const c = gr.campos[id];
  if (!c) return false;
  if (c.tipo === 'opcion' && !c.dinamico) return c.opciones.some(([val]) => igualesGr(val, v));
  if (c.tipo === 'num') return Number.isFinite(Number(v)) && v >= c.min && v <= c.max;
  if (c.tipo === 'bool' || c.tipo === 'bool01') return typeof v === 'boolean';
  return true;
}
// Filas que DCS solo enseña con otro ajuste (p. ej. el modo de DLSS, solo con DLSS).
function visibleGr(id) {
  const si = gr.campos[id]?.si;
  return !si || si.valores.some((v) => igualesGr(v, valorGr(si.campo)));
}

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
  const nombre = el('span', 'fila-ajuste-nombre');
  nombre.appendChild(el('span', 'fila-ajuste-texto', c.etiqueta));
  if (c.dcs && c.dcs !== c.etiqueta) nombre.appendChild(el('small', 'fila-ajuste-dcs', c.dcs));
  if (c.ayuda) nombre.appendChild(el('small', 'fila-ajuste-ayuda', c.ayuda));
  fila.appendChild(nombre);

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
    cont.appendChild(el('div', 'lista-vacia', `No se encontró ${gr.archivo}`));
    return;
  }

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
      avisar(`Preajuste ${txt} cargado`, 'info');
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
    cargar.title = guardado ? 'Cargar' : 'Vacío';
    cargar.addEventListener('click', () => {
      for (const [k, v0] of Object.entries(guardado)) {
        if (!(k in gr.campos) || gr.valores[k] === undefined) continue;
        const v = normalizarGr(k, v0);
        if (!valeGr(k, v)) continue;
        if (igualesGr(v, gr.valores[k])) delete grPendiente[k]; else grPendiente[k] = v;
      }
      pintarGraficos();
      avisar(`Perfil ${n} cargado`, 'info');
    });
    const guardar = el('button', 'btn-texto', 'Guardar');
    guardar.disabled = grOcupado;
    guardar.title = 'Guardar';
    guardar.addEventListener('click', async () => {
      const valores = {};
      for (const id of Object.keys(gr.campos)) if (valorGr(id) !== undefined) valores[id] = valorGr(id);
      gr.perfiles = await launcher.graficosPerfil(n, valores);
      pintarGraficos();
      avisar(`Perfil ${n} guardado`, 'info');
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
    for (const id of ids) if (gr.campos[id] && visibleGr(id)) grupo.appendChild(controlGr(id));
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

$('gr-aplicar').addEventListener('click', () => accionGr(() => launcher.graficosGuardar(grPendiente), 'Ajustes guardados'));
$('gr-restaurar').addEventListener('click', () => accionGr(() => launcher.graficosRestaurar(), 'Cambio deshecho'));
