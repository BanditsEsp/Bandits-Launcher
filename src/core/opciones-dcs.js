const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

// Claves y valores sacados del optionsDb.lua de DCS 2.9 (MissionEditor/modules/Options), que es
// lo que pinta el menú de opciones del propio DCS. `dcs` es el nombre en inglés de ese menú.
// `si`: la fila solo se enseña cuando otro ajuste tiene uno de esos valores (como hace DCS).
const G = ['graphics'];
const VR = ['VR'];
const CABINA = ['views', 'cockpit'];
const NO_SI = [[0, 'Off'], [1, 'On']];
const OFF_BAJO_ALTO = [[0, 'Off'], [1, 'Bajo'], [2, 'Alto']];
const TAMANOS = [[0, '256'], [1, '512'], [3, '1024']];
const ESCALAS = [[1, '1'], [1.25, '1,25'], [1.5, '1,5'], [1.75, '1,75'], [2, '2']];

const CAMPOS = {
  // Pantalla
  resolucion: { seccion: G, tipo: 'resolucion', etiqueta: 'Resolución', dcs: 'Resolution' },
  multiMonitorSetup: { seccion: G, clave: 'multiMonitorSetup', tipo: 'opcion', dinamico: true, etiqueta: 'Monitores', dcs: 'Monitors', opciones: [['1camera', '1 pantalla']] },
  fullScreen: { seccion: G, clave: 'fullScreen', tipo: 'bool', etiqueta: 'Pantalla completa', dcs: 'Full Screen' },
  sync: { seccion: G, clave: 'sync', tipo: 'bool', etiqueta: 'Sincronización vertical', dcs: 'VSync' },
  box_mouse_cursor: { seccion: G, clave: 'box_mouse_cursor', tipo: 'bool', etiqueta: 'Ratón dentro de la ventana', dcs: 'Cursor Confined to Game Window' },
  maxFPS: { seccion: G, clave: 'maxFPS', tipo: 'num', min: 30, max: 300, paso: 1, etiqueta: 'FPS máximos', dcs: 'Max FPS' },
  defaultFOV: { seccion: G, clave: 'defaultFOV', tipo: 'num', min: 3, max: 140, paso: 1, etiqueta: 'Campo de visión externo', dcs: 'External Field of View', sufijo: '°' },
  outputGamma: { seccion: G, clave: 'outputGamma', tipo: 'num', min: 1, max: 3.5, paso: 0.1, etiqueta: 'Gamma', dcs: 'Gamma' },
  scaleGui: { seccion: G, clave: 'scaleGui', tipo: 'opcion', etiqueta: 'Escala de la interfaz', dcs: 'Scale GUI', opciones: ESCALAS },
  messagesFontScale: { seccion: G, clave: 'messagesFontScale', tipo: 'opcion', etiqueta: 'Tamaño de los mensajes', dcs: 'Messages Font Scale', opciones: ESCALAS },

  // Cabina
  avionics: { seccion: CABINA, clave: 'avionics', tipo: 'opcion', etiqueta: 'Resolución de las pantallas de cabina', dcs: 'Cockpit Displays Resolution', opciones: TAMANOS },
  avionicsMFDEveryFrame: { seccion: CABINA, clave: 'avionicsMFDEveryFrame', tipo: 'bool', etiqueta: 'Pantallas de cabina en cada fotograma', dcs: 'Render cockpit displays every frame' },
  mirrorsResolution: { seccion: CABINA, clave: 'mirrorsResolution', tipo: 'opcion', etiqueta: 'Resolución de los espejos', dcs: 'Mirrors Resolution', opciones: TAMANOS },
  mirrorsEveryFrame: { seccion: CABINA, clave: 'mirrorsEveryFrame', tipo: 'bool', etiqueta: 'Espejos en cada fotograma', dcs: 'Render mirrors every frame' },
  mirrorsSequentialRendering: { seccion: CABINA, clave: 'mirrorsSequentialRendering', tipo: 'bool', etiqueta: 'Espejos de uno en uno', dcs: 'Mirrors Sequential Rendering' },
  cockpitGI: { seccion: G, clave: 'cockpitGI', tipo: 'bool01', etiqueta: 'Iluminación global de cabina', dcs: 'Cockpit Global Illumination' },
  canopyReflections: { seccion: G, clave: 'canopyReflections', tipo: 'num', min: 0, max: 1, paso: 0.05, etiqueta: 'Reflejos de la cúpula', dcs: 'Canopy Reflections' },

  // Suavizado y escalado
  AA: { seccion: G, clave: 'AA', tipo: 'opcion', etiqueta: 'Anti-aliasing', dcs: 'Anti-Aliasing', opciones: [['OFF', 'Off'], ['MSAA', 'MSAA'], ['TAA', 'TAA'], ['DLAA', 'DLAA']] },
  MSAA: { seccion: G, clave: 'MSAA', tipo: 'opcion', etiqueta: 'Nivel de MSAA', dcs: 'MSAA', opciones: [[1, '2x'], [2, '4x']], si: { campo: 'AA', valores: ['MSAA'] } },
  Upscaling: { seccion: G, clave: 'Upscaling', tipo: 'opcion', etiqueta: 'Escalado', dcs: 'Upscaling', opciones: [['OFF', 'Off'], ['DLSS', 'DLSS'], ['FSR', 'FSR'], ['NIS', 'NIS']] },
  DLSS_PerfQuality: { seccion: G, clave: 'DLSS_PerfQuality', tipo: 'opcion', etiqueta: 'Modo de DLSS', dcs: 'DLSS Perf/Quality', opciones: [[1, 'Calidad'], [2, 'Equilibrado'], [3, 'Rendimiento'], [4, 'Ultra rendimiento']], si: { campo: 'Upscaling', valores: ['DLSS'] } },
  Scaling: { seccion: G, clave: 'Scaling', tipo: 'num', min: 0.5, max: 0.9, paso: 0.01, etiqueta: 'Factor de escalado', dcs: 'Scaling', si: { campo: 'Upscaling', valores: ['FSR', 'NIS'] } },
  Sharpening: { seccion: G, clave: 'Sharpening', tipo: 'num', min: 0, max: 1, paso: 0.05, etiqueta: 'Nitidez', dcs: 'Sharpening' },
  anisotropy: { seccion: G, clave: 'anisotropy', tipo: 'opcion', etiqueta: 'Filtrado anisotrópico', dcs: 'Anisotropic Filtering', opciones: [[0, 'Off'], [1, '2x'], [2, '4x'], [3, '8x'], [4, '16x']] },

  // Calidad
  textures: { seccion: G, clave: 'textures', tipo: 'opcion', etiqueta: 'Texturas', dcs: 'Textures', opciones: [[0, 'Bajo'], [1, 'Medio'], [2, 'Alto']] },
  terrainTextures: { seccion: G, clave: 'terrainTextures', tipo: 'opcion', etiqueta: 'Texturas del terreno', dcs: 'Terrain Textures', opciones: [['min', 'Bajo'], ['max', 'Alto']] },
  visibRange: { seccion: G, clave: 'visibRange', tipo: 'opcion', etiqueta: 'Alcance visual', dcs: 'Visibility Range', opciones: [['Low', 'Bajo'], ['Medium', 'Medio'], ['High', 'Alto'], ['Ultra', 'Ultra'], ['Extreme', 'Extremo']] },
  clouds: { seccion: G, clave: 'clouds', tipo: 'opcion', etiqueta: 'Nubes', dcs: 'Clouds', opciones: [[0, 'Bajo'], [1, 'Estándar'], [2, 'Alto'], [3, 'Ultra']] },
  water: { seccion: G, clave: 'water', tipo: 'opcion', etiqueta: 'Agua', dcs: 'Water', opciones: [[0, 'Bajo'], [1, 'Medio'], [2, 'Alto']] },
  civTraffic: { seccion: G, clave: 'civTraffic', tipo: 'opcion', etiqueta: 'Tráfico civil', dcs: 'Civil Traffic', opciones: [['', 'Off'], ['low', 'Bajo'], ['medium', 'Medio'], ['high', 'Alto']] },
  clutterMaxDistance: { seccion: G, clave: 'clutterMaxDistance', tipo: 'num', min: 0, max: 1500, paso: 50, etiqueta: 'Hierba y matorrales', dcs: 'Clutter/Grass' },
  forestDistanceFactor: { seccion: G, clave: 'forestDistanceFactor', tipo: 'num', min: 0.3, max: 1, paso: 0.05, etiqueta: 'Visibilidad del bosque', dcs: 'Forest Visibility', porcentaje: true },
  forestDetailsFactor: { seccion: G, clave: 'forestDetailsFactor', tipo: 'num', min: 0.1, max: 1, paso: 0.05, etiqueta: 'Detalle del bosque', dcs: 'Forest Details Factor' },
  sceneryDetailsFactor: { seccion: G, clave: 'sceneryDetailsFactor', tipo: 'num', min: 0.1, max: 1, paso: 0.05, etiqueta: 'Detalle del escenario', dcs: 'Scenery Details Factor' },
  preloadRadius: { seccion: G, clave: 'preloadRadius', tipo: 'num', min: 100, max: 150000, paso: 100, etiqueta: 'Radio de precarga', dcs: 'Preload Radius' },
  chimneySmokeDensity: { seccion: G, clave: 'chimneySmokeDensity', tipo: 'num', min: 0, max: 10, paso: 1, etiqueta: 'Humo de chimeneas', dcs: 'Chimney Smoke Density' },
  LODmult: { seccion: G, clave: 'LODmult', tipo: 'num', min: 0.1, max: 2, paso: 0.1, etiqueta: 'Distancia de los niveles de detalle', dcs: 'LOD Switch Factor' },

  // Sombras y luz
  shadows: { seccion: G, clave: 'shadows', tipo: 'opcion', etiqueta: 'Sombras', dcs: 'Shadows', opciones: [[0, 'Off'], [1, 'Solo planas'], [2, 'Bajo'], [3, 'Medio'], [4, 'Alto']] },
  flatTerrainShadows: { seccion: G, clave: 'flatTerrainShadows', tipo: 'opcion', etiqueta: 'Sombras de los objetos del terreno', dcs: 'Terrain Objects Shadows', opciones: [[0, 'Por defecto'], [1, 'Planas'], [2, 'Off']] },
  BlurFlatShadows: { seccion: G, clave: 'BlurFlatShadows', tipo: 'bool01', etiqueta: 'Desenfoque de sombras planas', dcs: 'Flat Shadows Blur' },
  secondaryShadows: { seccion: G, clave: 'secondaryShadows', tipo: 'bool01', etiqueta: 'Sombras secundarias', dcs: 'Secondary Shadows' },
  SSS: { seccion: G, clave: 'SSS', tipo: 'bool01', etiqueta: 'Sombras en espacio de pantalla', dcs: 'Screen Space Shadows' },
  SSAO: { seccion: G, clave: 'SSAO', tipo: 'opcion', etiqueta: 'Oclusión ambiental (SSAO)', dcs: 'SSAO', opciones: OFF_BAJO_ALTO },
  SSLR: { seccion: G, clave: 'SSLR', tipo: 'bool01', etiqueta: 'Reflejos en espacio de pantalla', dcs: 'SSLR' },
  volumetricLights: { seccion: G, clave: 'volumetricLights', tipo: 'bool01', etiqueta: 'Luces volumétricas', dcs: 'Volumetric Lights' },

  // Efectos
  LensEffects: { seccion: G, clave: 'LensEffects', tipo: 'opcion', etiqueta: 'Efectos de lente', dcs: 'Lens Effects', opciones: [[0, 'Ninguno'], [1, 'Suciedad'], [2, 'Destello'], [3, 'Suciedad y destello']] },
  heatBlr: { seccion: G, clave: 'heatBlr', tipo: 'opcion', etiqueta: 'Distorsión por calor', dcs: 'Heat Blur', opciones: OFF_BAJO_ALTO },
  motionBlur: { seccion: G, clave: 'motionBlur', tipo: 'opcion', etiqueta: 'Difuminado de movimiento', dcs: 'Motion Blur', opciones: OFF_BAJO_ALTO },
  motionBlurAmount: { seccion: G, clave: 'motionBlurAmount', tipo: 'num', min: 1, max: 3, paso: 0.1, etiqueta: 'Intensidad del difuminado', dcs: 'Motion Blur Amount', si: { campo: 'motionBlur', valores: [1, 2] } },
  DOF: { seccion: G, clave: 'DOF', tipo: 'opcion', etiqueta: 'Profundidad de campo', dcs: 'Depth of Field', opciones: [[0, 'Off'], [1, 'Bokeh'], [2, 'Simple']] },
  rainDroplets: { seccion: G, clave: 'rainDroplets', tipo: 'opcion', etiqueta: 'Gotas de lluvia', dcs: 'Rain Droplets', opciones: OFF_BAJO_ALTO },
  ColorGradingLUT: {
    seccion: G, clave: 'ColorGradingLUT', tipo: 'opcion', etiqueta: 'Corrección de color', dcs: 'Color Grading',
    opciones: [[0, 'Off'], [1, 'Teal Orange 1'], [2, 'Teal Orange 2'], [3, 'Teal Orange 3'], [4, 'Teal Orange 4'], [5, 'Teal Orange 5'], [6, 'Teal Orange 6'],
      [7, 'Tinte rojo'], [8, 'Tinte azul'], [9, 'Sepia'], [10, 'Cinecolor 1'], [11, 'Cinecolor 2'], [12, 'Technicolor 1'], [13, 'Technicolor 2'], [14, 'Technicolor 3']],
  },
  ScreenshotExt: { seccion: G, clave: 'ScreenshotExt', tipo: 'opcion', etiqueta: 'Formato de las capturas', dcs: 'Screenshot Format', opciones: [['jpg', 'jpg'], ['png', 'png'], ['bmp', 'bmp']] },

  // Realidad virtual
  vrEnable: { seccion: VR, clave: 'enable', tipo: 'bool', etiqueta: 'Visor de realidad virtual', dcs: 'Enable Virtual Reality Headset', ayuda: 'Al lanzar desde el launcher manda el selector Monitor / VR de la portada.' },
  vrPixelDensity: { seccion: VR, clave: 'pixel_density', tipo: 'num', min: 0.5, max: 2.5, paso: 0.1, etiqueta: 'Densidad de píxeles', dcs: 'Pixel Density' },
  vrUseMouse: { seccion: VR, clave: 'use_mouse', tipo: 'bool', etiqueta: 'Usar el ratón', dcs: 'Use Mouse' },
  vrBoxMouse: { seccion: VR, clave: 'box_mouse_cursor', tipo: 'bool', etiqueta: 'Ratón dentro de la ventana', dcs: 'Cursor Confined to Game Window' },
  vrForzarIpd: { seccion: VR, clave: 'custom_IPD_enable', tipo: 'bool', etiqueta: 'Forzar la distancia entre ojos (IPD)', dcs: 'Force IPD Distance' },
  vrIpd: { seccion: VR, clave: 'custom_IPD', tipo: 'num', min: 50, max: 80, paso: 0.5, etiqueta: 'IPD personalizada', dcs: 'Custom IPD', sufijo: ' mm', si: { campo: 'vrForzarIpd', valores: [true] } },
  vrBloom: { seccion: VR, clave: 'bloom', tipo: 'bool', etiqueta: 'Efecto bloom', dcs: 'Bloom Effect' },
  vrAudio: { seccion: VR, clave: 'prefer_built_in_audio', tipo: 'bool', etiqueta: 'Usar el audio del visor', dcs: 'Use Built-In Audio Device' },
  vrMsaaMask: { seccion: VR, clave: 'msaaMaskSize', tipo: 'num', min: 0.1, max: 1, paso: 0.01, etiqueta: 'Tamaño de la máscara MSAA', dcs: 'MSAA Mask Size' },
  vrHmdMask: { seccion: VR, clave: 'enableHMDMask', tipo: 'bool', etiqueta: 'Máscara del visor', dcs: 'Enable HMD Mask' },
  vrResolucionDcs: { seccion: VR, clave: 'mirror_use_DCS_resolution', tipo: 'bool', etiqueta: 'Espejo con la resolución de DCS', dcs: 'Use DCS System Resolution' },
  vrEspejoOjo: { seccion: VR, clave: 'mirror_source', tipo: 'opcion', etiqueta: 'Ojo que se ve en el monitor', dcs: 'Mirror Eye Source', opciones: [[0, 'Izquierdo'], [1, 'Derecho'], [2, 'Los dos']] },
  vrEspejoRecorte: { seccion: VR, clave: 'mirror_crop', tipo: 'bool', etiqueta: 'Recortar el espejo a rectángulo', dcs: 'Crop Source to Rectangle' },
  vrQuadView: { seccion: VR, clave: 'openxr_quadView', tipo: 'bool', etiqueta: 'Quad View', dcs: 'Use Quad View' },
  vrEyeTracking: { seccion: VR, clave: 'openxr_eyeGaze', tipo: 'bool', etiqueta: 'Seguimiento ocular', dcs: 'Eye tracking' },

  // Mandos de VR
  vrMandos: { seccion: VR, clave: 'hand_controllers', tipo: 'bool', etiqueta: 'Usar los mandos', dcs: 'Use Hand Controllers' },
  vrMandosPalanca: { seccion: VR, clave: 'hand_controllers_use_stick', tipo: 'bool', etiqueta: 'Los mandos mueven la palanca', dcs: 'Hand Controllers Use Cockpit Stick' },
  vrMandosGases: { seccion: VR, clave: 'hand_controllers_use_throttle', tipo: 'bool', etiqueta: 'Los mandos mueven los gases', dcs: 'Hand Controllers Use Cockpit Throttle' },
  vrMandosGasesJuntos: { seccion: VR, clave: 'hand_controllers_joint_throttle', tipo: 'bool', etiqueta: 'Palancas de gases juntas o separadas', dcs: 'Joint/Separate Use of Throttle Handles' },
  vrSoloAgarrando: { seccion: VR, clave: 'interaction_with_grip_only', tipo: 'bool', etiqueta: 'Interactuar solo al agarrar', dcs: 'Hand Interaction Only When Palm Grip is Obtained' },
  vrPuntero: { seccion: VR, clave: 'pointer_use_type', tipo: 'opcion', etiqueta: 'Puntero y toque', dcs: 'Use Pointer And Touch', opciones: [[0, 'En las dos manos'], [1, 'En la izquierda'], [2, 'En la derecha'], [3, 'Sin puntero'], [4, 'Sin puntero ni toque']] },
  vrManoX: { seccion: VR, clave: 'handOffsetX', tipo: 'num', min: -10, max: 10, paso: 1, etiqueta: 'Desplazamiento de las manos X', dcs: 'X axis (Lng.), cm', sufijo: ' cm' },
  vrManoY: { seccion: VR, clave: 'handOffsetY', tipo: 'num', min: -10, max: 10, paso: 1, etiqueta: 'Desplazamiento de las manos Y', dcs: 'Y axis (Ver.), cm', sufijo: ' cm' },
  vrManoZ: { seccion: VR, clave: 'handOffsetZ', tipo: 'num', min: -10, max: 10, paso: 1, etiqueta: 'Desplazamiento de las manos Z', dcs: 'Z axis (Lat.), cm', sufijo: ' cm' },

  // Otros
  launcherDcs: { seccion: ['miscellaneous'], clave: 'launcher', tipo: 'bool', etiqueta: 'Abrir el launcher de DCS al iniciar', dcs: 'Launcher' },
};

const PRESETS = {
  bajo: { textures: 1, terrainTextures: 'min', visibRange: 'Low', shadows: 2, clouds: 0, water: 0, civTraffic: 'low', anisotropy: 2, SSAO: 0, heatBlr: 0, clutterMaxDistance: 400, forestDistanceFactor: 0.5, SSLR: 0, volumetricLights: 0, cockpitGI: 0, motionBlur: 0, DOF: 0 },
  medio: { textures: 2, terrainTextures: 'max', visibRange: 'Medium', shadows: 3, clouds: 1, water: 1, civTraffic: 'medium', anisotropy: 3, SSAO: 0, heatBlr: 1, clutterMaxDistance: 800, forestDistanceFactor: 0.75, SSLR: 0, volumetricLights: 1, cockpitGI: 1, motionBlur: 0, DOF: 0 },
  alto: { textures: 2, terrainTextures: 'max', visibRange: 'High', shadows: 4, clouds: 2, water: 2, civTraffic: 'high', anisotropy: 4, SSAO: 1, heatBlr: 1, clutterMaxDistance: 1500, forestDistanceFactor: 1, SSLR: 1, volumetricLights: 1, cockpitGI: 1, motionBlur: 0, DOF: 0 },
  vr: { textures: 2, terrainTextures: 'max', visibRange: 'Medium', shadows: 2, clouds: 1, water: 1, civTraffic: 'low', anisotropy: 4, SSAO: 0, heatBlr: 0, clutterMaxDistance: 500, forestDistanceFactor: 0.6, SSLR: 0, volumetricLights: 0, cockpitGI: 1, motionBlur: 0, DOF: 0 },
};

const rutaOptions = (savedGames) => path.join(savedGames, 'Config', 'options.lua');

function niveles(lineas) {
  const out = [];
  let d = 0;
  for (const l of lineas) {
    out.push(d);
    d += (l.match(/\{/g) || []).length - (l.match(/\}/g) || []).length;
  }
  return out;
}
const nivelEn = (lineas, i) => niveles(lineas)[i];

function buscarBloque(lineas, seccion) {
  const nivel = niveles(lineas);
  let desde = 0;
  let hasta = lineas.length;
  let profundidad = 1;
  let bloque = null;
  for (const nombre of seccion) {
    const re = new RegExp(`^\\s*\\["${nombre.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\\]\\s*=\\s*\\{\\s*$`);
    let inicio = -1;
    for (let i = desde; i < hasta; i++) if (nivel[i] === profundidad && re.test(lineas[i])) { inicio = i; break; }
    if (inicio < 0) return null;
    let fin = inicio;
    for (let i = inicio + 1; i < lineas.length; i++) if (nivel[i + 1] === profundidad || i === lineas.length - 1) { fin = i; break; }
    bloque = { inicio, fin };
    desde = inicio + 1;
    hasta = fin;
    profundidad += 1;
  }
  return bloque;
}

function interpretar(texto) {
  const t = texto.trim();
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (/^".*"$/.test(t)) return t.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

function serializar(valor) {
  if (typeof valor === 'boolean') return valor ? 'true' : 'false';
  if (typeof valor === 'number') return String(Math.round(valor * 1e10) / 1e10);
  return `"${String(valor).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

const RE_ENTRADA = /^(\s*)\["([^"]+)"\]\s*=\s*(.*?),\s*$/;

function leerSeccion(lineas, seccion) {
  const b = buscarBloque(lineas, seccion);
  if (!b) return {};
  const base = nivelEn(lineas, b.inicio) + 1;
  const out = {};
  for (let i = b.inicio + 1; i < b.fin; i++) {
    const m = lineas[i].match(RE_ENTRADA);
    if (m && nivelEn(lineas, i) === base && !m[3].trim().startsWith('{')) out[m[2]] = interpretar(m[3]);
  }
  return out;
}

function leerTexto(texto) {
  const lineas = texto.split(/\r?\n/);
  const cache = {};
  const seccionDe = (s) => (cache[s.join('/')] ||= leerSeccion(lineas, s));
  const valores = {};
  for (const [id, c] of Object.entries(CAMPOS)) {
    const sec = seccionDe(c.seccion);
    if (c.tipo === 'resolucion') {
      if (sec.width && sec.height) valores[id] = `${sec.width}x${sec.height}`;
    } else if (sec[c.clave] !== undefined) {
      valores[id] = c.tipo === 'bool01' ? Boolean(sec[c.clave]) : sec[c.clave];
    }
  }
  return valores;
}

function aplicarTexto(texto, cambios) {
  const fin = texto.includes('\r\n') ? '\r\n' : '\n';
  const lineas = texto.split(/\r?\n/);
  const poner = (seccion, clave, valor) => {
    const b = buscarBloque(lineas, seccion);
    if (!b) throw new Error(`No encuentro la sección ${seccion.join('.')} en options.lua`);
    const base = nivelEn(lineas, b.inicio) + 1;
    for (let i = b.inicio + 1; i < b.fin; i++) {
      const m = lineas[i].match(RE_ENTRADA);
      if (m && m[2] === clave && nivelEn(lineas, i) === base) {
        lineas[i] = `${m[1]}["${clave}"] = ${serializar(valor)},`;
        return;
      }
    }
    const sangria = (lineas[b.fin].match(/^\s*/) || [''])[0] + '\t';
    lineas.splice(b.fin, 0, `${sangria}["${clave}"] = ${serializar(valor)},`);
  };

  for (const [id, valor] of Object.entries(cambios)) {
    const c = CAMPOS[id];
    if (!c) throw new Error(`Ajuste desconocido: ${id}`);
    if (c.tipo === 'resolucion') {
      const m = String(valor).match(/^(\d{3,5})x(\d{3,5})$/);
      if (!m) throw new Error('Resolución no válida');
      const [w, h] = [Number(m[1]), Number(m[2])];
      poner(c.seccion, 'width', w);
      poner(c.seccion, 'height', h);
      poner(c.seccion, 'aspect', Math.round((w / h) * 1e13) / 1e13);
    } else if (c.tipo === 'opcion') {
      const valido = c.dinamico ? /^[\w .+()-]{1,80}$/.test(String(valor)) : c.opciones.some(([v]) => v === valor);
      if (!valido) throw new Error(`Valor no válido para ${c.etiqueta}`);
      poner(c.seccion, c.clave, valor);
    } else if (c.tipo === 'num') {
      const n = Number(valor);
      if (!Number.isFinite(n) || n < c.min || n > c.max) throw new Error(`Valor fuera de rango para ${c.etiqueta}`);
      poner(c.seccion, c.clave, n);
    } else if (c.tipo === 'bool') {
      poner(c.seccion, c.clave, Boolean(valor));
    } else if (c.tipo === 'bool01') {
      poner(c.seccion, c.clave, valor ? 1 : 0);
    }
  }
  return lineas.join(fin);
}

// Las configuraciones de monitores son los .lua de Config/MonitorSetup, en la carpeta de DCS y en
// Saved Games (las propias del piloto). En options.lua se guarda el nombre del archivo sin «.lua».
async function monitores(savedGames, dcsExe) {
  const carpetas = [path.join(savedGames, 'Config', 'MonitorSetup')];
  if (dcsExe) carpetas.unshift(path.join(path.dirname(path.dirname(dcsExe)), 'Config', 'MonitorSetup'));
  const vistos = new Map();
  for (const dir of carpetas) {
    let archivos = [];
    try { archivos = await fsp.readdir(dir); } catch { continue; }
    for (const f of archivos.filter((a) => a.toLowerCase().endsWith('.lua')).sort()) {
      const valor = f.slice(0, -4);
      let nombre = valor;
      try {
        const m = (await fsp.readFile(path.join(dir, f), 'utf8')).match(/\bname\s*=\s*_?\(?\s*['"]([^'"]+)['"]/);
        if (m) nombre = m[1];
      } catch { /* sin nombre: el del archivo */ }
      vistos.set(valor, nombre);
    }
  }
  return [...vistos];
}

async function leer(savedGames, dcsExe) {
  const archivo = rutaOptions(savedGames);
  const lista = await monitores(savedGames, dcsExe);
  let texto;
  try { texto = await fsp.readFile(archivo, 'utf8'); } catch {
    return { existe: false, archivo, valores: {}, monitores: lista };
  }
  return { existe: true, archivo, valores: leerTexto(texto), monitores: lista };
}

async function escribir(savedGames, cambios) {
  const archivo = rutaOptions(savedGames);
  const texto = await fsp.readFile(archivo, 'utf8');
  const nuevo = aplicarTexto(texto, cambios);
  const releido = leerTexto(nuevo);
  for (const [id, v] of Object.entries(cambios)) {
    const esperado = CAMPOS[id].tipo === 'bool01' ? Boolean(v) : v;
    if (String(releido[id]) !== String(esperado)) throw new Error(`Error al guardar ${id}`);
  }
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const copia = `${archivo}.copia-launcher-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  await fsp.copyFile(archivo, copia);
  await fsp.writeFile(archivo + '.tmp', nuevo, 'utf8');
  await fsp.rename(archivo + '.tmp', archivo);
  await podarCopias(archivo);
  return leerTexto(nuevo);
}

async function copias(savedGames) {
  const archivo = rutaOptions(savedGames);
  const dir = path.dirname(archivo);
  try {
    return (await fsp.readdir(dir)).filter((f) => f.startsWith('options.lua.copia-launcher-')).sort().reverse().map((f) => path.join(dir, f));
  } catch { return []; }
}

async function podarCopias(archivo) {
  const lista = await copias(path.dirname(path.dirname(archivo)));
  for (const f of lista.slice(10)) await fsp.rm(f, { force: true });
}

async function restaurar(savedGames) {
  const [ultima] = await copias(savedGames);
  if (!ultima) throw new Error('No hay cambios que deshacer.');
  const archivo = rutaOptions(savedGames);
  await fsp.copyFile(ultima, archivo);
  await fsp.rm(ultima, { force: true });
  return leerTexto(fs.readFileSync(archivo, 'utf8'));
}

module.exports = { CAMPOS, PRESETS, leer, monitores, escribir, restaurar, copias, leerTexto, aplicarTexto, rutaOptions };
