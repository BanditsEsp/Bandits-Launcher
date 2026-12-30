// Dónde va cada archivo de un mod: a Saved Games\DCS o a la carpeta de DCS World. Lo usan «Mis mods»
// (mis-mods.js), con lo que el piloto se baja por su cuenta, y tools/generar-manifest.js (los nombres de
// los aviones), con lo que publica el escuadrón.
//
// Aquí no se toca el disco: entra la lista de archivos del mod y sale qué se copia y a dónde. Lo que hay
// en DCS se pregunta con enDcs() y enSg().

const EXTENSIONES = /\.(zip|rar|7z)$/i;

const AVIONES = {
  'FA-18C_hornet': 'F/A-18C Hornet',
  'F-16C_50': 'F-16C Viper',
  'C-130J-30': 'C-130J Super Hercules',
  'F-14B': 'F-14B Tomcat',
  'F-14BU': 'F-14B(U) Tomcat',
  'F-14A-135-GR': 'F-14A Tomcat',
  'F-15ESE': 'F-15E Strike Eagle',
  'A-10C_2': 'A-10C II',
  'AV8BNA': 'AV-8B Harrier',
  'AH-64D_BLK_II': 'AH-64D Apache',
  'UH-1H': 'UH-1H Huey',
  'Mi-8MT': 'Mi-8',
  'Ka-50_3': 'Ka-50',
  'M-2000C': 'Mirage 2000C',
  'F-5E-3': 'F-5E Tiger II',
  'OH58D': 'OH-58D Kiowa',
  'CH-47F': 'CH-47F Chinook',
  'AJS37': 'AJS-37 Viggen',
  'JF-17': 'JF-17 Thunder',
};

const PISTAS = [
  [/["']f18c[12]["']/i, 'FA-18C_hornet'],
  [/["']f16_bl50/i, 'F-16C_50'],
  [/["']c-130j_ext/i, 'C-130J-30'],
  [/["']hb_f14_ext/i, 'F-14B'],
  [/["']av8bna/i, 'AV8BNA'],
  [/["']AH-64D_/i, 'AH-64D_BLK_II'],
  [/["'](uh1_main|uh1_tail|UH1-cpt)/i, 'UH-1H'],
  [/["']ch-47f_tex/i, 'CH-47F'],
];

// El F-14B(U) usa las mismas texturas que el F-14B, pero para DCS es otro avión, con su propia carpeta
// de skins (F-14BU). Solo los distingue el nombre: «F-14B(U)», «F-14BU» o «F-14B.U», como lo deja GitHub.
const ES_F14BU = /F-?14B[\s._-]*\(?U(?![a-z])/i;

function adivinarAvion(descriptionLua, nombre = '') {
  for (const [re, avion] of PISTAS) if (re.test(descriptionLua)) return avion === 'F-14B' && ES_F14BU.test(nombre) ? 'F-14BU' : avion;
  return null;
}

const nombreBonito = (archivo) => archivo.replace(EXTENSIONES, '').replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();

// Los que se pueden pilotar son aviones; el resto (paneles, armas, utilidades), «tech».
const tipoDePlugin = (entryLua) => (/add_aircraft\s*\(|make_flyable\s*\(/.test(entryLua) ? 'aircraft' : 'tech');
const nombreDePlugin = (entryLua) => (entryLua.match(/shortName\s*=\s*["']([^"']+)["']/) || [])[1];

// ── Reconocer un mod ──────────────────────────────────────────────────────────

const BASURA = /(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db|desktop\.ini)(\/|$)/i;
const DOCUMENTOS = /^(docs?|documentation|documentacion|readme|manuals?|screenshots?|images?|previews?)$/i;
// Las que solo están en Saved Games\DCS, las que solo están en la carpeta de DCS y las que hay en los dos sitios.
const DE_SG = ['Liveries', 'Kneeboard', 'Missions', 'Tracks'];
const DE_DCS = ['Bazar', 'CoreMods', 'FUI', 'bin', 'bin-mt', 'dxgui', 'API', 'l10n', 'LuaSocket'];
const DE_LOS_DOS = ['Mods', 'Scripts', 'Sounds', 'Config', 'Data', 'MissionEditor'];
const COMO_SE_ESCRIBE = new Map([...DE_SG, ...DE_DCS, ...DE_LOS_DOS].map((c) => [c.toLowerCase(), c]));
const SG = new Set(DE_SG.map((c) => c.toLowerCase()));
const DCS = new Set(DE_DCS.map((c) => c.toLowerCase()));

// Hay quien comprime desde más arriba: «Saved Games/DCS/Liveries…» o «DCS World/Bazar…».
function raizDelEnvoltorio(carpeta) {
  if (/^(saved games|dcs\.openbeta)$/i.test(carpeta)) return 'sg';
  if (/^(dcs ?world.*|eagle dynamics|program files.*)$/i.test(carpeta)) return 'dcs';
  return null;
}

// Hay autores que reparten su mod en varias carpetas: «1 - Saved Games DCS», con lo que va a Saved Games\DCS, y al lado
// «2 - OvGME», con lo que cambia archivos del juego. Del catálogo solo se instala lo primero. Dice cuál es esa carpeta,
// o null si las de DCS ya están arriba del todo.
const DE_UN_PILOTO = new Set([...DE_SG, 'Mods', 'Scripts', 'Sounds'].map((c) => c.toLowerCase()));
function carpetaDeSavedGames(archivos) {
  const partes = archivos.map((a) => a.split('/'));
  if (partes.some(([primera]) => COMO_SE_ESCRIBE.has(primera.toLowerCase()))) return null;
  const candidatas = [...new Set(partes.map(([primera]) => primera))].filter((c) => /saved[\s._-]*games/i.test(c)
    && partes.every((p) => p[0] !== c || (p.length > 2 && DE_UN_PILOTO.has(p[1].toLowerCase()))));
  return candidatas.length === 1 ? candidatas[0] : null;
}

const hondo = (rel) => rel.split('/').length;
const claveDe = (c) => `${c.raiz}:${c.destino.toLowerCase()}`;

function juntar(planes) {
  const copias = new Map(); // si dos partes traen el mismo archivo, manda la última
  for (const p of planes) for (const c of p.copias) copias.set(claveDe(c), c);
  return { copias: [...copias.values()], sinCopiar: planes.flatMap((p) => p.sinCopiar) };
}

// Saved Games\DCS o la carpeta de DCS, para una carpeta que existe en los dos sitios.
function raizDe(rel, ctx) {
  const p = rel.split('/');
  const [primera, segunda = ''] = p.map((x) => x.toLowerCase());
  if (SG.has(primera)) return 'sg';
  if (DCS.has(primera)) return 'dcs';
  if (!COMO_SE_ESCRIBE.has(primera)) return 'dcs'; // una carpeta que solo existe en la de DCS
  if (primera === 'scripts' && ['hooks', 'export.lua'].includes(segunda)) return 'sg';
  if (primera === 'config' && (/\.diff\.lua$/i.test(rel) || ['monitorsetup', 'autoexec.cfg'].includes(segunda))) return 'sg';
  // Lo que cambia algo que ya trae DCS (un módulo, una carpeta de sonidos…) va encima de lo suyo.
  const unidad = p.slice(0, primera === 'mods' ? 3 : 2).join('/');
  if (ctx.enDcs(unidad)) return 'dcs';
  if (ctx.enSg(unidad)) return 'sg';
  return ctx.raiz || 'sg';
}

function mirar(ctx, prefijo, rels, raizFija = null) {
  const completa = (rel) => (prefijo ? `${prefijo}/${rel}` : rel);
  const sueltos = rels.filter((r) => !r.includes('/'));
  const carpetas = new Map();
  for (const r of rels) {
    const corte = r.indexOf('/');
    if (corte < 0) continue;
    const nombre = r.slice(0, corte);
    if (!carpetas.has(nombre)) carpetas.set(nombre, []);
    carpetas.get(nombre).push(r.slice(corte + 1));
  }
  const ultima = prefijo.split('/').pop();
  const suelto = (nombre) => sueltos.find((s) => s.toLowerCase() === nombre);
  const todoA = (destino, raiz) => ({ copias: rels.map((r) => ({ origen: completa(r), raiz, destino: `${destino}/${r}` })), sinCopiar: [] });

  // Un mod suelto (la carpeta que va dentro de Mods\aircraft o Mods\tech).
  const entry = suelto('entry.lua');
  if (entry) {
    const lua = ctx.leer(completa(entry));
    const nombre = (ultima || nombreDePlugin(lua) || nombreBonito(ctx.nombre)).replace(/[\\/:*?"<>|]/g, '').trim();
    return todoA(`Mods/${tipoDePlugin(lua)}/${nombre}`, 'sg');
  }
  // Una skin suelta (la carpeta que va dentro de Liveries\<avión>).
  const descripcion = suelto('description.lua');
  if (descripcion) {
    const partes = prefijo.split('/').filter(Boolean);
    const padre = partes[partes.length - 2];
    const conocido = padre && Object.keys(AVIONES).find((a) => a.toLowerCase() === padre.toLowerCase());
    const yaExiste = padre && (ctx.enSg(`Liveries/${padre}`) || ctx.enDcs(`Bazar/Liveries/${padre}`)) ? padre : null;
    const avion = conocido || yaExiste || adivinarAvion(ctx.leer(completa(descripcion)), `${ctx.nombre} ${prefijo}`) || ctx.avion;
    if (!avion) return { faltaAvion: true };
    return todoA(`Liveries/${avion}/${ultima || nombreBonito(ctx.nombre)}`, 'sg');
  }

  // Carpetas de DCS: cada una a su sitio, y lo que las acompaña (léeme, capturas) no se copia.
  const deDcs = (c) => COMO_SE_ESCRIBE.has(c.toLowerCase()) || (ctx.enDcs(c) && !DOCUMENTOS.test(c));
  const conocidas = [...carpetas.keys()].filter(deDcs);
  if (conocidas.length) {
    const copias = conocidas.flatMap((c) => carpetas.get(c).map((r) => {
      const destino = `${COMO_SE_ESCRIBE.get(c.toLowerCase()) || c}/${r}`;
      return { origen: completa(`${c}/${r}`), raiz: raizFija || raizDe(destino, ctx), destino };
    }));
    const resto = [...sueltos, ...[...carpetas].filter(([c]) => !conocidas.includes(c)).flatMap(([c, rs]) => rs.map((r) => `${c}/${r}`))];
    return { copias, sinCopiar: resto.map(completa) };
  }

  if (hondo(prefijo) > 8) return null;
  const partes = [];
  let faltaAvion = false;
  const nada = sueltos.map(completa);
  for (const [c, rs] of carpetas) {
    const plan = mirar(ctx, completa(c), rs, raizFija || raizDelEnvoltorio(c));
    if (plan?.faltaAvion) faltaAvion = true;
    if (plan?.opciones) partes.push(...plan.opciones);
    else if (plan?.copias) partes.push({ prefijo: completa(c), ...plan });
    else nada.push(...rs.map((r) => completa(`${c}/${r}`)));
  }
  if (!partes.length) return faltaAvion ? { faltaAvion } : null;
  const total = partes.reduce((n, p) => n + p.copias.length, 0);
  const todas = juntar(partes);
  // Dos carpetas que ponen los mismos archivos son variantes del mod («Verano», «Invierno»): elige el piloto.
  if (todas.copias.length < total) return { opciones: partes };
  return { copias: todas.copias, sinCopiar: [...todas.sinCopiar, ...nada] };
}

const problema = (codigo, texto) => ({ problema: codigo, texto });

/**
 * @param {string[]} archivos  rutas dentro del mod, con «/»
 * @param {object} ctx
 * @param {string} ctx.nombre                    cómo se llama la carpeta o el comprimido
 * @param {(rel: string) => string} ctx.leer     el texto de uno de sus archivos
 * @param {(rel: string) => boolean} ctx.enDcs   ¿existe en la carpeta de DCS?
 * @param {(rel: string) => boolean} ctx.enSg    ¿existe en Saved Games\DCS?
 * @param {'sg'|'dcs'|null} [ctx.raiz]           en la duda, a dónde (la carpeta de mods de OVGME lo dice)
 * @param {'sg'|'dcs'|null} [ctx.forzar]         lo ha elegido el piloto: el mod entero, tal cual, ahí
 * @param {string[]|null} [ctx.partes]           las variantes que ha elegido el piloto
 * @param {string|null} [ctx.avion]              el avión de una skin que no dice de cuál es
 * @returns {{copias: {origen: string, raiz: 'sg'|'dcs', destino: string}[], sinCopiar: string[]}
 *   | {opciones: {prefijo: string, archivos: number}[]} | {problema: string, texto: string}}
 */
function reconocer(archivos, ctx) {
  const c = { enDcs: () => false, enSg: () => false, leer: () => '', ...ctx };
  const utiles = archivos.filter((a) => !BASURA.test(a));
  if (!utiles.length) return problema('vacio', 'Está vacío.');

  if (c.forzar) {
    // Como en OVGME: lo de dentro de la carpeta es un espejo de la de DCS. Solo se quita la carpeta repetida.
    const repetida = `${nombreBonito(c.nombre)}/`.toLowerCase();
    const sobra = utiles.every((a) => `${nombreBonito(a.split('/')[0])}/`.toLowerCase() === repetida && a.includes('/')) ? utiles[0].indexOf('/') + 1 : 0;
    return { copias: utiles.map((a) => ({ origen: a, raiz: c.forzar, destino: a.slice(sobra) })), sinCopiar: [] };
  }

  const dentroDe = (prefijo) => utiles.filter((a) => a.startsWith(`${prefijo}/`)).map((a) => a.slice(prefijo.length + 1));
  const elegidas = (c.partes || []).map((p) => mirar(c, p, dentroDe(p))).filter((p) => p?.copias);
  const plan = elegidas.length ? juntar(elegidas) : mirar(c, '', utiles);
  if (plan?.opciones) return { opciones: plan.opciones.map((o) => ({ prefijo: o.prefijo, archivos: o.copias.length })) };
  if (plan?.copias) return plan;
  if (plan?.faltaAvion) return problema('avion', 'Es una skin, pero no dice de qué avión.');
  if (utiles.some((a) => EXTENSIONES.test(a))) return problema('comprimidos', 'Dentro trae otros comprimidos. Descomprímelos y añade cada uno.');
  if (utiles.some((a) => /\.(exe|msi)$/i.test(a))) return problema('instalador', 'Trae su propio instalador: ábrelo desde su carpeta. Aquí no se puede activar ni quitar.');
  if (utiles.some((a) => /\.miz$/i.test(a))) return problema('mision', 'Es una misión, no un mod: cópiala en Saved Games\\DCS\\Missions.');
  return problema('desconocido', 'No reconozco sus carpetas. Dime tú dónde va.');
}

module.exports = { AVIONES, EXTENSIONES, adivinarAvion, nombreBonito, tipoDePlugin, nombreDePlugin, carpetaDeSavedGames, reconocer };
