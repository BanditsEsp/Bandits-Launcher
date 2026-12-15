const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const GUID_SAVED_GAMES = '{4C5C32FF-BB9D-43b0-B5B4-2D72E54EAAA4}';

function expandirVariables(texto) {
  return texto.replace(/%([^%]+)%/g, (todo, nombre) => process.env[nombre] ?? todo);
}

function consultarRegistro(clave, valor) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(null);
    execFile('reg', ['query', clave, '/v', valor], { windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null);
      const linea = stdout.split(/\r?\n/).find((l) => /REG_(EXPAND_)?SZ/.test(l));
      if (!linea) return resolve(null);
      const dato = linea.split(/REG_(?:EXPAND_)?SZ/)[1].trim();
      resolve(expandirVariables(dato));
    });
  });
}

function existe(p) {
  try { return fs.existsSync(p); } catch { return false; }
}

async function detectarSavedGames() {
  let base = await consultarRegistro(
    'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders',
    GUID_SAVED_GAMES
  );
  if (!base || !existe(base)) base = path.join(os.homedir(), 'Saved Games');
  for (const nombre of ['DCS', 'DCS.openbeta']) {
    const p = path.join(base, nombre);
    if (existe(p)) return p;
  }
  return path.join(base, 'DCS');
}

async function rutasSteam() {
  const steam = await consultarRegistro('HKCU\\Software\\Valve\\Steam', 'SteamPath');
  if (!steam) return [];
  const bibliotecas = [steam];
  try {
    const vdf = fs.readFileSync(path.join(steam, 'steamapps', 'libraryfolders.vdf'), 'utf8');
    for (const m of vdf.matchAll(/"path"\s+"([^"]+)"/g)) bibliotecas.push(m[1].replace(/\\\\/g, '\\'));
  } catch { /* sin libraryfolders.vdf */ }
  return bibliotecas.map((b) => path.join(b, 'steamapps', 'common', 'DCSWorld'));
}

async function detectarDcsExe() {
  const raices = [];
  for (const clave of ['DCS World', 'DCS World OpenBeta']) {
    const p = await consultarRegistro(`HKCU\\Software\\Eagle Dynamics\\${clave}`, 'Path');
    if (p) raices.push(p);
  }
  raices.push(...(await rutasSteam()));
  raices.push('C:\\Program Files\\Eagle Dynamics\\DCS World', 'C:\\Program Files\\Eagle Dynamics\\DCS World OpenBeta');
  for (const raiz of raices) {
    const exe = path.join(raiz, 'bin', 'DCS.exe');
    if (existe(exe)) return exe;
  }
  return null;
}

// Sitios dentro de la carpeta de DCS donde hay pilotos que ponen skins y mods a mano, con la misma
// forma que Saved Games\DCS (Liveries/..., Mods/...): la propia carpeta de DCS (Mods), Bazar
// (Bazar/Liveries) y cada módulo de CoreMods (CoreMods/<tipo>/<módulo>/Liveries).
function sitiosDcs(dcsExe) {
  if (!dcsExe) return [];
  const raiz = path.dirname(path.dirname(dcsExe));
  const hijos = (dir) => {
    try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name)); } catch { return []; }
  };
  const coreMods = hijos(path.join(raiz, 'CoreMods')).flatMap(hijos).filter((m) => existe(path.join(m, 'Liveries')));
  return [raiz, path.join(raiz, 'Bazar'), ...coreMods].filter(existe);
}

module.exports = { detectarSavedGames, detectarDcsExe, consultarRegistro, sitiosDcs };
