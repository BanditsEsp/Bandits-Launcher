// Cuando la carpeta de DCS está en Archivos de programa, Windows solo deja escribir en ella a un
// administrador. El launcher no se abre como administrador por eso: hace los cambios en un proceso aparte
// (plan-mods.js) y Windows pregunta UNA vez, por muchos archivos o mods que sean.

const { execFile } = require('child_process');
const fsp = require('fs/promises');
const path = require('path');
const { huellaDe } = require('./plan-mods');

const CANCELADO = 1223; // ERROR_CANCELLED: el piloto dice que no en el aviso de Windows

// Entre comillas simples de PowerShell (una ' se escribe ''): ninguna ruta puede romper el comando.
const texto = (s) => `'${String(s).replace(/'/g, "''")}'`;
const enBase64 = (script) => Buffer.from(script, 'utf16le').toString('base64');

// Lo que se ejecuta ya como administrador. El propio .exe del launcher hace de Node con
// ELECTRON_RUN_AS_NODE, y esa variable no pasa por el aviso de permisos: hay que ponerla dentro.
const ordenElevada = (programa, argumentos) => [
  "$env:ELECTRON_RUN_AS_NODE = '1'",
  `$i = New-Object Diagnostics.ProcessStartInfo ${texto(programa)}`,
  `$i.Arguments = ${texto(argumentos.map((a) => `"${a}"`).join(' '))}`,
  '$i.UseShellExecute = $false; $i.CreateNoWindow = $true',
  '$p = [Diagnostics.Process]::Start($i); $p.WaitForExit(); exit $p.ExitCode',
].join('\n');

const ordenConPermisos = (elevada, ventana) => [
  '$i = New-Object Diagnostics.ProcessStartInfo',
  `$i.FileName = 'powershell.exe'; $i.Arguments = '-NoProfile -NonInteractive -EncodedCommand ${enBase64(elevada)}'`,
  "$i.UseShellExecute = $true; $i.Verb = 'runas'; $i.WindowStyle = 'Hidden'",
  `$i.ErrorDialog = $true; $i.ErrorDialogParentHandle = [IntPtr]${ventana}`,
  'try { $p = [Diagnostics.Process]::Start($i); $p.WaitForExit() }',
  'catch { "codigo=$($_.Exception.InnerException.NativeErrorCode)"; exit 1 }',
].join('\n');

const powershell = (script) => new Promise((resolve) => {
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', enBase64(script)], { windowsHide: true }, (err, salida) => resolve({ err, salida: salida || '' }));
});

/**
 * Hace (o deshace) un plan como administrador.
 * @param {'hacer'|'deshacer'} modo
 * @param {string} archivoPlan
 * @param {object} [o]
 * @param {bigint} [o.ventana]     la del launcher: con ella delante, el aviso de Windows sale encima
 * @param {boolean} [o.elevar]     false solo en las pruebas: lo mismo, sin el aviso de Windows
 */
async function planConPermisos(modo, archivoPlan, { ventana = 0n, programa = process.execPath, elevar = true } = {}) {
  const resultado = `${archivoPlan}.resultado`;
  await fsp.rm(resultado, { force: true });
  const huella = huellaDe(await fsp.readFile(archivoPlan, 'utf8'));
  const orden = ordenElevada(programa, [path.join(__dirname, 'plan-mods.js'), modo, archivoPlan, huella, resultado]);
  const { err, salida } = await powershell(elevar ? ordenConPermisos(orden, ventana) : orden);
  const r = await fsp.readFile(resultado, 'utf8').then(JSON.parse, () => null);
  await fsp.rm(resultado, { force: true });
  if (r) return r;
  if (Number(/codigo=(\d+)/.exec(salida)?.[1]) === CANCELADO) return { bien: false, codigo: 'CANCELADO', sinDeshacer: [] };
  return { bien: false, codigo: 'SIN_RESULTADO', mensaje: err?.message || '', sinDeshacer: [] };
}

module.exports = { planConPermisos, ordenElevada, ordenConPermisos };
