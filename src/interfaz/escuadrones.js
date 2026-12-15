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

// Módulos de DCS por su ID del updater: nombre, icono y si lo vuela el escuadrón
// (los que tienen emoji en el Discord, según config/dcs_modules.php de la web).
const MODULOS = [
  [/^F-16C/i, 'F-16C Viper', 'f-16c', true],
  [/^FA-18C/i, 'F/A-18C Hornet', 'f-18c', true],
  [/^F-15E/i, 'F-15E Strike Eagle', 'f-15e', true],
  [/^A-10C/i, 'A-10C II', 'a-10c', true],
  [/^AH-64D/i, 'AH-64D Apache', 'ah-64', true],
  [/^F-14/i, 'F-14 Tomcat', 'f-14', true],
  [/^F-4E/i, 'F-4E Phantom II', 'f-4', true],
  [/^UH-1H/i, 'UH-1H Huey', 'uh-1', true],
  [/^CH-47/i, 'CH-47F Chinook', 'ch-47', true],
  [/^C-130/i, 'C-130J Hercules', 'c-130', true],
  [/^SUPERCARRIER$/i, 'Supercarrier', 'supercarrier', true],
  [/^(CA|COMBINED_?ARMS)$/i, 'Combined Arms', 'combined-arms', true],
  [/^(FC3|FLAMING_?CLIFFS)/i, 'Flaming Cliffs 3', 'fc3', true],
  [/^CAUCASUS_terrain$/i, 'Cáucaso', null, false],
  [/^MARIANAISLANDS_terrain$/i, 'Islas Marianas', 'marianas', true],
  [/^MARIANAISLANDSWWII_terrain$/i, 'Islas Marianas WWII', null, false],
  [/^SYRIA_terrain$/i, 'Siria', 'siria', true],
  [/^PERSIANGULF_terrain$/i, 'Golfo Pérsico', 'golfo-persico', true],
  [/^AFGHANISTAN_terrain$/i, 'Afganistán', 'afganistan', true],
  [/^KOLA_terrain$/i, 'Kola', 'kola', true],
  [/^IRAQ_terrain$/i, 'Irak', 'irak', true],
  [/^GERMANYCW_terrain$/i, 'Alemania Guerra Fría', 'alemania-gf', true],
  [/^NEVADA_terrain$/i, 'Nevada', 'nevada', true],
  [/^SINAIMAP_terrain$/i, 'Sinaí', 'sinai', true],
  [/^NORMANDY_terrain$/i, 'Normandía', null, false],
  [/^THECHANNEL_terrain$/i, 'El Canal', null, false],
  [/^FALKLANDS_terrain$/i, 'Malvinas', null, false],
];

function infoModulo(id) {
  const mapa = /_terrain$/i.test(id);
  const m = MODULOS.find(([re]) => re.test(id));
  if (!m) return { nombre: id.replace(/_terrain$/i, '').replace(/_/g, ' '), icono: null, escuadron: false, mapa };
  return { nombre: m[1], icono: m[2] ? `modulos/${m[2]}.png` : null, escuadron: m[3], mapa };
}

if (typeof module !== 'undefined') module.exports = { escuadronDe, parcheEscuadron, iconoModulo, infoModulo, OTRAS };
