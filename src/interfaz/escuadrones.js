// Escuadrones e iconos de módulo, copiados de la web (bandits_website):
// app/Support/SquadronCatalog.php y config/dcs_modules.php. Si cambian allí, cambiarlos aquí.
const ESCUADRONES = {
  BANDITS: 'Escuadrón Bandits',
  KNIGHTS: 'Escuadrón Knights',
  BADGERS: 'Escuadrón Badgers',
  LOBOS: 'Escuadrón 171 Lobos',
  NOMADS: 'Escuadrón Nomads',
  TITANS: 'Escuadrón Titans',
  BHELMA: 'BHELMA X',
  BHELTRA: 'BHELTRA VII',
  QUEBRANTAHUESOS: 'Escuadrón 161 Quebrantahuesos',
  MOONDANCERS: 'Escuadrón VA-57 Moondancers',
  COBRAS: 'Escuadrón VF-182 Cobras',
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

if (typeof module !== 'undefined') module.exports = { escuadronDe, parcheEscuadron, iconoModulo, OTRAS };
