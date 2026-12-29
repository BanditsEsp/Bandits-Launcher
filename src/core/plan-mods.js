// Los cambios de «Mis mods» en el disco: una lista de pasos que se hace entera o se deshace entera.
//
// mis-mods.js decide qué hay que hacer y aquí se hace, siempre igual: dentro del launcher o, cuando la
// carpeta de DCS está en Archivos de programa, en otro proceso con permisos de administrador (al final
// de este archivo). Por cada paso hecho se apunta un byte en el diario: sirve para la barra de progreso
// y para poder deshacerlo si el PC se apaga a la mitad.

const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

const existe = (ruta) => fsp.access(ruta).then(() => true, () => false);

/** ¿Está `ruta` dentro de alguna de las carpetas permitidas? */
function dentro(ruta, raices) {
  if (typeof ruta !== 'string' || !path.isAbsolute(ruta)) return false;
  return raices.some((raiz) => {
    const rel = path.relative(raiz, ruta);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  });
}

async function copiar(de, a) {
  try {
    await fsp.copyFile(de, a, fs.constants.COPYFILE_EXCL);
  } catch (err) {
    if (err.code !== 'EEXIST') await fsp.rm(a, { force: true }).catch(() => {}); // a medio copiar (disco lleno)
    throw err;
  }
}

async function enlazarOCopiar(de, a) {
  try {
    await fsp.link(de, a);
  } catch (err) {
    if (err.code === 'EEXIST' || err.code === 'ENOENT') throw err;
    await copiar(de, a); // en otro disco no se puede enlazar
  }
}

// Mover es copiar y borrar: con un cambio de nombre, el archivo se llevaría los permisos de la carpeta de
// la que sale (lo de Archivos de programa no se podría tocar luego, ni al revés).
async function mover(de, a) {
  await fsp.mkdir(path.dirname(a), { recursive: true });
  await copiar(de, a);
  await fsp.rm(de);
}

// Cada paso: qué hace y cómo se deshace. Deshacer vale también para un paso que se quedó a medias.
const PASOS = {
  dir: {
    rutas: (p) => [p.ruta],
    hacer: (p) => fsp.mkdir(p.ruta),
    deshacer: (p) => fsp.rmdir(p.ruta).catch(() => {}),
  },
  quitardir: {
    rutas: (p) => [p.ruta],
    hacer: (p) => fsp.rmdir(p.ruta).catch(() => {}), // si tiene algo dentro, se queda
    deshacer: (p) => fsp.mkdir(p.ruta, { recursive: true }),
  },
  poner: {
    rutas: (p) => [p.a],
    hacer: (p) => (p.enlace ? enlazarOCopiar(p.de, p.a) : copiar(p.de, p.a)),
    deshacer: (p) => fsp.rm(p.a, { force: true }),
  },
  quitar: {
    rutas: (p) => [p.a],
    hacer: (p) => fsp.rm(p.a, { force: true }),
    deshacer: async (p) => { if (!(await existe(p.a)) && (await existe(p.de))) await (p.enlace ? enlazarOCopiar(p.de, p.a) : copiar(p.de, p.a)); },
  },
  mover: {
    rutas: (p) => [p.de, p.a],
    hacer: (p) => mover(p.de, p.a),
    deshacer: async (p) => {
      if (await existe(p.de)) await fsp.rm(p.a, { force: true });
      else if (await existe(p.a)) await mover(p.a, p.de);
    },
  },
};

function comprobar(plan) {
  for (const p of plan.pasos) {
    const paso = Object.hasOwn(PASOS, p.t) ? PASOS[p.t] : null;
    if (!paso || !paso.rutas(p).every((r) => dentro(r, plan.raices))) throw new Error(`Paso no permitido: ${p.t} ${p.a || p.ruta || ''}`);
  }
}

/** Deshace los primeros `hechos` pasos, del último al primero. Devuelve lo que no se ha podido deshacer. */
async function deshacer(plan, hechos) {
  comprobar(plan);
  const fallos = [];
  for (let i = Math.min(hechos, plan.pasos.length) - 1; i >= 0; i--) {
    const p = plan.pasos[i];
    await PASOS[p.t].deshacer(p).catch((err) => fallos.push({ codigo: err.code || '', ruta: p.a || p.ruta }));
  }
  return fallos;
}

/**
 * @param {{raices: string[], diario: string, pasos: object[]}} plan
 * @param {(hechos: number) => void} [alAvanzar]
 */
async function hacer(plan, alAvanzar = () => {}) {
  comprobar(plan);
  const diario = await fsp.open(plan.diario, 'w');
  let hechos = 0;
  try {
    for (const p of plan.pasos) {
      await PASOS[p.t].hacer(p);
      hechos += 1;
      await diario.write('.');
      alAvanzar(hechos);
    }
  } catch (err) {
    const p = plan.pasos[hechos];
    err.ruta = p.a || p.ruta || p.de;
    err.sinDeshacer = await deshacer(plan, hechos);
    throw err;
  } finally {
    await diario.close();
  }
}

/** Los pasos hechos según el diario. El siguiente pudo quedarse a medias: también se deshace. */
async function hechosSegunDiario(plan) {
  const st = await fsp.stat(plan.diario).catch(() => null);
  return st ? Math.min(st.size + 1, plan.pasos.length) : 0;
}

const huellaDe = (texto) => crypto.createHash('sha256').update(texto).digest('hex');

// ── Como proceso aparte, con permisos de administrador (permisos-mods.js) ──────
// node plan-mods.js <hacer|deshacer> <plan.json> <su sha256> <resultado.json>
// La huella va en la orden que acepta el piloto: si alguien cambia el plan entre medias, no se hace.
async function comoProceso([modo, archivoPlan, huella, archivoResultado]) {
  let resultado;
  try {
    const texto = await fsp.readFile(archivoPlan, 'utf8');
    if (huellaDe(texto) !== huella) throw new Error('El plan ha cambiado');
    const plan = JSON.parse(texto);
    if (modo === 'deshacer') resultado = { bien: true, sinDeshacer: await deshacer(plan, await hechosSegunDiario(plan)) };
    else {
      await hacer(plan);
      resultado = { bien: true };
    }
  } catch (err) {
    resultado = { bien: false, codigo: err.code || '', ruta: err.ruta || '', mensaje: err.message, sinDeshacer: err.sinDeshacer || [] };
  }
  await fsp.writeFile(archivoResultado, JSON.stringify(resultado));
}

if (require.main === module) comoProceso(process.argv.slice(2)).catch(() => { process.exitCode = 1; });

module.exports = { hacer, deshacer, hechosSegunDiario, huellaDe, dentro };
