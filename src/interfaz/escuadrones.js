// Escuadrones e iconos de módulo, copiados de la web (bandits_website): los nombres son los
// de la página Escuadrones (index_title de database/seeders/SquadronProfileSeeder.php) y los
// iconos, de config/dcs_modules.php. Si cambian allí, cambiarlos aquí.
const ESCUADRONES = {
  BANDITS: '117th FS "BANDITS"',
  KNIGHTS: 'Escuadrón Knights', // retirado de la página pública: sin título allí
  BADGERS: 'VFA-88 "ANGRY BADGERS"',
  LOBOS: 'ESC. 171 "LOBOS"',
  NOMADS: '2nd Bn 415th AR "NOMADS"',
  TITANS: '41st TMS "IRON TITANS"',
  BHELMA: 'BHELMA X "HUEY"',
  BHELTRA: 'BHELTRA VII "CHINOOK"',
  QUEBRANTAHUESOS: 'ESC. 161 "QUEBRANTAHUESOS"',
  MOONDANCERS: 'VA-57 "MOONDANCERS"',
  COBRAS: 'VF-182 "COBRAS"',
};

// Gana la PRIMERA que aparezca en el nombre de la skin: los compuestos van antes que BANDITS.
const PALABRAS = [
  ['WHITEKNIGHTS', 'KNIGHTS'],
  ['ANGRYBADGERS', 'BADGERS'],
  ['MOONDANCERS', 'MOONDANCERS'],
  ['COBRAS', 'COBRAS'],
  ['IRONTITANS', 'TITANS'],
  ['QUEBRANTAHUESOS', 'QUEBRANTAHUESOS'],
  ['161TH', 'QUEBRANTAHUESOS'],
  ['BHELMA', 'BHELMA'],
  ['BHELTRA', 'BHELTRA'],
  ['BANDITS', 'BANDITS'],
  ['KNIGHTS', 'KNIGHTS'],
  ['BADGERS', 'BADGERS'],
  ['TITANS', 'TITANS'],
  ['NOMADS', 'NOMADS'],
  ['LOBOS', 'LOBOS'],
  ['NOCTIS', 'LOBOS'],
];

const OTRAS = 'Otras';

function escuadronDe(nombreSkin) {
  const n = String(nombreSkin || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const hallada = PALABRAS.find(([palabra]) => n.includes(palabra));
  return hallada ? ESCUADRONES[hallada[1]] : OTRAS;
}

// Parche del escuadrón (los de public/images de la web, reducidos). «Otras» lleva el emblema de Bandits.
// Nombre del escuadrón de una skin: por la clave que manda la web (su escuadronNombre es el
// interno, «Escuadrón Bandits»), y si no, por el nombre de la skin.
function nombreEscuadron(m) {
  return ESCUADRONES[String(m?.escuadron || '').toUpperCase()] || m?.escuadronNombre || escuadronDe(m?.nombre);
}

function parcheEscuadron(nombre) {
  const clave = Object.keys(ESCUADRONES).find((k) => ESCUADRONES[k] === nombre);
  return clave ? `escuadrones/${clave.toLowerCase()}.png` : 'emblema.png';
}

const ICONOS = [
  [/18C/i, 'f-18c'],
  [/F-16/i, 'f-16c'],
  [/F-15E/i, 'f-15e'],
  [/A-10C/i, 'a-10c'],
  [/AH-64/i, 'ah-64'],
  [/F-14/i, 'f-14'],
  [/F-4/i, 'f-4'],
  [/UH-1/i, 'uh-1'],
  [/CH-47/i, 'ch-47'],
  [/C-130/i, 'c-130'],
];

// Ruta del icono del módulo de un avión («F/A-18C Hornet»), o null si no hay.
function iconoModulo(avion) {
  const hallado = ICONOS.find(([re]) => re.test(avion || ''));
  return hallado ? `modulos/${hallado[1]}.png` : null;
}

if (typeof module !== 'undefined') module.exports = { ESCUADRONES, escuadronDe, nombreEscuadron, parcheEscuadron, iconoModulo, OTRAS };
