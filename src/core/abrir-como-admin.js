const { execFile } = require('child_process');
const path = require('path');

const CANCELADO = 1223; // ERROR_CANCELLED: el piloto dice que no en el aviso de permisos de Windows

// Entre comillas simples de PowerShell (una ' se escribe ''): ninguna ruta puede romper el comando.
const texto = (s) => `'${String(s).replace(/'/g, "''")}'`;

// `ventana` es la del launcher: con ella delante, el aviso de permisos sale encima. Sin ella Windows
// puede dejarlo parpadeando en la barra de tareas, y parece que no pasa nada.
const ordenParaAbrir = (exe, ventana = 0n) => [
  '$i = New-Object Diagnostics.ProcessStartInfo',
  `$i.FileName = ${texto(exe)}; $i.WorkingDirectory = ${texto(path.win32.dirname(exe))}`,
  "$i.UseShellExecute = $true; $i.Verb = 'runas'",
  `$i.ErrorDialog = $true; $i.ErrorDialogParentHandle = [IntPtr]${ventana}`,
  'try { [void][Diagnostics.Process]::Start($i) }',
  'catch { "codigo=$($_.Exception.InnerException.NativeErrorCode)"; exit 1 }',
].join('\n');

/**
 * Abre un programa como administrador. Es para el instalador de PoBit, que escribe en la carpeta de DCS
 * pero no pide él los permisos: sin ellos falla a medias. No espera a que se cierre.
 */
function abrirComoAdmin(exe, { ventana = 0n, ejecutar = execFile } = {}) {
  const codificado = Buffer.from(ordenParaAbrir(exe, ventana), 'utf16le').toString('base64');
  return new Promise((resolve, reject) => {
    ejecutar('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', codificado], { windowsHide: true }, (err, salida) => {
      if (!err) return resolve();
      const codigo = Number(/codigo=(\d+)/.exec(salida || '')?.[1]);
      return reject(new Error(codigo === CANCELADO
        ? 'No se ha abierto: necesita permisos de administrador. Vuelve a pulsar el botón y acepta el aviso de Windows.'
        : `No se ha podido abrir como administrador${codigo ? ` (error ${codigo} de Windows)` : ''}. Prueba desde su carpeta: botón derecho › «Ejecutar como administrador».`));
    });
  });
}

module.exports = { abrirComoAdmin, ordenParaAbrir };
