// El programa de Oculus (ahora Meta Horizon Link), que une las Meta Quest con el PC. Según cuándo se instaló, su carpeta
// se llama Oculus o Meta Horizon, y su programa OculusClient.exe o Client.exe.
const fs = require('fs');
const path = require('path');

const PROGRAMAS = ['OculusClient.exe', 'Client.exe'];

/** Su ruta, o '' si no está en los sitios de siempre: entonces la elige el piloto en Ajustes. */
function buscarMetaLink(entorno = process.env, existe = fs.existsSync) {
  const discos = [entorno.ProgramFiles, entorno.ProgramW6432].filter(Boolean);
  // OculusBase la deja puesta el instalador: apunta a la carpeta elegida aunque sea otro disco.
  const carpetas = [entorno.OculusBase, ...discos.flatMap((d) => [path.win32.join(d, 'Meta Horizon'), path.win32.join(d, 'Oculus')])].filter(Boolean);
  for (const c of carpetas) {
    for (const p of PROGRAMAS) {
      const ruta = path.win32.join(c, 'Support', 'oculus-client', p);
      if (existe(ruta)) return ruta;
    }
  }
  return '';
}

module.exports = { buscarMetaLink };
