// Lee y cambia los ajustes de DCS (Saved Games\DCS\Config\options.lua).
//
// Reglas para no estropear nada:
//   - Solo se tocan las claves que el launcher conoce (ver CAMPOS); el resto del archivo queda igual.
//   - Antes de escribir se guarda una copia (options.lua.copia-launcher-AAAAMMDD-HHMMSS).
//   - Se edita línea a línea, respetando el formato que escribe DCS.
//   - Solo se debe llamar con DCS cerrado (DCS reescribe el archivo al salir).
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

// Cada campo: sección dentro de options (ruta) + clave + tipo/opciones.
// Valores comprobados con un options.lua real de DCS 2.9.33 y su pantalla de ajustes.
const CAMPOS = {
  // Pantalla
  resolucion: { seccion: ['graphics'], tipo: 'resolucion' },
  fullScreen: { seccion: ['graphics'], clave: 'fullScreen', tipo: 'bool', etiqueta: 'Pantalla completa' },
  sync: { seccion: ['graphics'], clave: 'sync', tipo: 'bool', etiqueta: 'Sincronización vertical' },
  maxFPS: { seccion: ['graphics'], clave: 'maxFPS', tipo: 'num', min: 30, max: 240, paso: 5, etiqueta: 'FPS máximos' },
  defaultFOV: { seccion: ['graphics'], clave: 'defaultFOV', tipo: 'num', min: 50, max: 120, paso: 1, etiqueta: 'Campo de visión externo', sufijo: '°' },
  outputGamma: { seccion: ['graphics'], clave: 'outputGamma', tipo: 'num', min: 1.4, max: 3, paso: 0.1, etiqueta: 'Gamma' },
  // Calidad
  textures: { seccion: ['graphics'], clave: 'textures', tipo: 'opcion', etiqueta: 'Texturas', opciones: [[0, 'Bajo'], [1, 'Medio'], [2, 'Alto']] },
  terrainTextures: { seccion: ['graphics'], clave: 'terrainTextures', tipo: 'opcion', etiqueta: 'Texturas del terreno', opciones: [['min', 'Bajo'], ['max', 'Alto']] },
  visibRange: { seccion: ['graphics'], clave: 'visibRange', tipo: 'opcion', etiqueta: 'Alcance visual', opciones: [['Low', 'Bajo'], ['Medium', 'Medio'], ['High', 'Alto'], ['Ultra', 'Ultra'], ['Extreme', 'Extremo']] },
  shadows: { seccion: ['graphics'], clave: 'shadows', tipo: 'opcion', etiqueta: 'Sombras', opciones: [[0, 'Off'], [1, 'Solo planas'], [2, 'Bajo'], [3, 'Medio'], [4, 'Alto']] },
  clouds: { seccion: ['graphics'], clave: 'clouds', tipo: 'opcion', etiqueta: 'Nubes', opciones: [[0, 'Estándar'], [1, 'Bajas'], [2, 'Altas'], [3, 'Ultra']] },
  water: { seccion: ['graphics'], clave: 'water', tipo: 'opcion', etiqueta: 'Agua', opciones: [[0, 'Bajo'], [1, 'Medio'], [2, 'Alto']] },
  civTraffic: { seccion: ['graphics'], clave: 'civTraffic', tipo: 'opcion', etiqueta: 'Tráfico civil', opciones: [['low', 'Bajo'], ['medium', 'Medio'], ['high', 'Alto']] },
  anisotropy: { seccion: ['graphics'], clave: 'anisotropy', tipo: 'opcion', etiqueta: 'Filtrado anisotrópico', opciones: [[0, 'Off'], [1, '2x'], [2, '4x'], [3, '8x'], [4, '16x']] },
  AA: { seccion: ['graphics'], clave: 'AA', tipo: 'opcion', etiqueta: 'Anti-aliasing', opciones: [['MSAA', 'MSAA'], ['TAA', 'TAA'], ['DLAA', 'DLAA']] },
  SSAO: { seccion: ['graphics'], clave: 'SSAO', tipo: 'opcion', etiqueta: 'Oclusión ambiental (SSAO)', opciones: [[0, 'Off'], [1, 'Bajo']] },
  heatBlr: { seccion: ['graphics'], clave: 'heatBlr', tipo: 'opcion', etiqueta: 'Desenfoque de calor', opciones: [[0, 'Off'], [1, 'Bajo'], [2, 'Alto']] },
  clutterMaxDistance: { seccion: ['graphics'], clave: 'clutterMaxDistance', tipo: 'num', min: 0, max: 1500, paso: 50, etiqueta: 'Vegetación' },
  forestDistanceFactor: { seccion: ['graphics'], clave: 'forestDistanceFactor', tipo: 'num', min: 0.5, max: 1, paso: 0.05, etiqueta: 'Visibilidad de bosque', porcentaje: true },
  // Efectos (0/1)
  SSLR: { seccion: ['graphics'], clave: 'SSLR', tipo: 'bool01', etiqueta: 'SSLR' },
  BlurFlatShadows: { seccion: ['graphics'], clave: 'BlurFlatShadows', tipo: 'bool01', etiqueta: 'Desenfoque de sombras planas' },
  volumetricLights: { seccion: ['graphics'], clave: 'volumetricLights', tipo: 'bool01', etiqueta: 'Luces volumétricas' },
  cockpitGI: { seccion: ['graphics'], clave: 'cockpitGI', tipo: 'bool01', etiqueta: 'Iluminación global de cabina' },
  motionBlur: { seccion: ['graphics'], clave: 'motionBlur', tipo: 'bool01', etiqueta: 'Difuminación por movimiento' },
  DOF: { seccion: ['graphics'], clave: 'DOF', tipo: 'bool01', etiqueta: 'Profundidad de campo' },
  // VR
  vrEnable: { seccion: ['VR'], clave: 'enable', tipo: 'bool', etiqueta: 'Habilitar visor de realidad virtual' },
  vrPixelDensity: { seccion: ['VR'], clave: 'pixel_density', tipo: 'num', min: 0.5, max: 2.5, paso: 0.1, etiqueta: 'Densidad de píxeles (VR)' },
  // Varios
  launcherDcs: { seccion: ['miscellaneous'], clave: 'launcher', tipo: 'bool', etiqueta: 'Abrir el launcher de DCS al iniciar' },
};

// Presets (como los botones Bajo/Medio/Alta/VR de DCS). Solo cambian calidad y efectos, no la pantalla.
const PRESETS = {
  bajo: { textures: 1, terrainTextures: 'min', visibRange: 'Low', shadows: 2, clouds: 0, water: 0, civTraffic: 'low', anisotropy: 2, SSAO: 0, heatBlr: 0, clutterMaxDistance: 400, forestDistanceFactor: 0.5, SSLR: 0, volumetricLights: 0, cockpitGI: 0, motionBlur: 0, DOF: 0 },
  medio: { textures: 2, terrainTextures: 'max', visibRange: 'Medium', shadows: 3, clouds: 1, water: 1, civTraffic: 'medium', anisotropy: 3, SSAO: 0, heatBlr: 1, clutterMaxDistance: 800, forestDistanceFactor: 0.75, SSLR: 0, volumetricLights: 1, cockpitGI: 1, motionBlur: 0, DOF: 0 },
  alto: { textures: 2, terrainTextures: 'max', visibRange: 'High', shadows: 4, clouds: 2, water: 2, civTraffic: 'high', anisotropy: 4, SSAO: 1, heatBlr: 1, clutterMaxDistance: 1500, forestDistanceFactor: 1, SSLR: 1, volumetricLights: 1, cockpitGI: 1, motionBlur: 0, DOF: 0 },
  vr: { textures: 2, terrainTextures: 'max', visibRange: 'Medium', shadows: 2, clouds: 1, water: 1, civTraffic: 'low', anisotropy: 4, SSAO: 0, heatBlr: 0, clutterMaxDistance: 500, forestDistanceFactor: 0.6, SSLR: 0, volumetricLights: 0, cockpitGI: 1, motionBlur: 0, DOF: 0 },
};

const rutaOptions = (savedGames) => path.join(savedGames, 'Config', 'options.lua');

// Nivel de anidamiento al principio de cada línea (0 = fuera de "options = {").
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

// Busca el bloque de una sección (p. ej. ['views', 'cockpit']) → { inicio, fin } (líneas que abren y cierran).
function buscarBloque(lineas, seccion) {
  const nivel = niveles(lineas);
  let desde = 0;
  let hasta = lineas.length;
  let profundidad = 1; // dentro de "options = {"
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

// Valores (directos) de una sección.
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

// Aplica cambios {campo: valor} sobre el texto y devuelve el texto nuevo.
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
    // No existía: se añade antes del cierre del bloque, con la misma sangría que el resto.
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
      if (!c.opciones.some(([v]) => v === valor)) throw new Error(`Valor no válido para ${c.etiqueta}`);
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

async function leer(savedGames) {
  const archivo = rutaOptions(savedGames);
  let texto;
  try { texto = await fsp.readFile(archivo, 'utf8'); } catch {
    return { existe: false, archivo, valores: {} };
  }
  return { existe: true, archivo, valores: leerTexto(texto) };
}

async function escribir(savedGames, cambios) {
  const archivo = rutaOptions(savedGames);
  const texto = await fsp.readFile(archivo, 'utf8');
  const nuevo = aplicarTexto(texto, cambios);
  // Comprobación: lo escrito se vuelve a leer igual.
  const releido = leerTexto(nuevo);
  for (const [id, v] of Object.entries(cambios)) {
    const esperado = CAMPOS[id].tipo === 'bool01' ? Boolean(v) : v;
    if (String(releido[id]) !== String(esperado)) throw new Error(`No se pudo comprobar el cambio de ${id}; no se ha tocado nada.`);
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
  for (const f of lista.slice(10)) await fsp.rm(f, { force: true }); // se guardan las 10 últimas
}

// Deja options.lua como estaba antes del primer cambio de esta tanda (la copia más reciente).
async function restaurar(savedGames) {
  const [ultima] = await copias(savedGames);
  if (!ultima) throw new Error('No hay ninguna copia que restaurar.');
  const archivo = rutaOptions(savedGames);
  await fsp.copyFile(ultima, archivo);
  await fsp.rm(ultima, { force: true });
  return leerTexto(fs.readFileSync(archivo, 'utf8'));
}

module.exports = { CAMPOS, PRESETS, leer, escribir, restaurar, copias, leerTexto, aplicarTexto, rutaOptions };
