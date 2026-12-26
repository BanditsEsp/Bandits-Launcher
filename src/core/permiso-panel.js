const fsp = require('fs/promises');
const path = require('path');

// El panel del MOD BANDITS le llega de la misión en textos que no deben verse en pantalla. Los aparta desde
// la interfaz de DCS («gui»), y DCS solo deja tocarla desde un gancho de Scripts/Hooks si lo autoriza el
// Config\autoexec.cfg del piloto. El permiso vale para todos los ganchos de ese PC, así que el launcher lo
// pone solo mientras el panel está instalado y lo quita con él.
// Va entre dos marcas y nunca se toca nada más del archivo.
const GANCHO = 'Scripts/Hooks/BanditsPanel.lua';
const INICIO = '-- MOD BANDITS: permiso del panel (lo pone y lo quita el Bandits Launcher)';
const FIN = '-- MOD BANDITS: fin';
const PERMISO = [
  INICIO,
  'net.allow_unsafe_api = net.allow_unsafe_api or {}',
  'table.insert(net.allow_unsafe_api, "userhooks")',
  'net.allow_dostring_in = net.allow_dostring_in or {}',
  'table.insert(net.allow_dostring_in, "gui")',
  FIN,
];

const esta = (p) => fsp.access(p).then(() => true, () => false);

function sinPermiso(texto) {
  const desde = texto.indexOf(INICIO);
  const hasta = texto.indexOf(FIN, desde);
  if (desde < 0 || hasta < 0) return texto;
  return texto.slice(0, desde) + texto.slice(hasta + FIN.length).replace(/^\r?\n/, '');
}

// Al final del archivo, por si el piloto tiene ahí sus propios permisos: los suyos no borran los nuestros.
function conPermiso(texto) {
  const suyo = sinPermiso(texto);
  const salto = suyo.includes('\n') && !suyo.includes('\r\n') ? '\n' : '\r\n';
  return suyo + (suyo && !suyo.endsWith('\n') ? salto : '') + PERMISO.join(salto) + salto;
}

// Deja el autoexec.cfg como toca según esté o no el panel en esa carpeta de Saved Games\DCS.
// Devuelve 'puesto', 'quitado' o null si no había nada que cambiar.
async function ajustarPermiso(savedGames) {
  if (!savedGames) return null;
  const archivo = path.join(savedGames, 'Config', 'autoexec.cfg');
  const conPanel = await esta(path.join(savedGames, GANCHO));
  // latin1: cada byte vuelve igual, lo haya guardado el piloto en UTF-8 o en ANSI
  const antes = await fsp.readFile(archivo, 'latin1').catch((e) => { if (e.code === 'ENOENT') return ''; throw e; });
  const despues = conPanel ? conPermiso(antes) : sinPermiso(antes);
  if (despues === antes) return null;

  if (!despues) {
    await fsp.rm(archivo);
  } else {
    await fsp.mkdir(path.dirname(archivo), { recursive: true });
    await fsp.writeFile(`${archivo}.nuevo`, despues, 'latin1');
    await fsp.rename(`${archivo}.nuevo`, archivo);
  }
  return conPanel ? 'puesto' : 'quitado';
}

module.exports = { GANCHO, ajustarPermiso };
