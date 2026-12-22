const { execFile } = require('child_process');

// Borra carpetas que Windows no deja borrar sin ser administrador (una skin vieja en la carpeta de
// DCS dentro de Archivos de programa). Abre un PowerShell elevado: Windows enseña su aviso de
// permisos UNA vez para todas las rutas. Si el piloto lo cancela, falla y no se borra nada.
// Las rutas van entre comillas simples de PowerShell (una ' se escribe '') y el script, en Base64
// (UTF-16LE, como pide -EncodedCommand): así ninguna ruta puede romper el comando.
function borrarConPermisos(rutas) {
  if (process.platform !== 'win32') return Promise.reject(new Error('Solo en Windows'));
  const lista = rutas.map((r) => `'${String(r).replace(/'/g, "''")}'`).join(',');
  const script = `foreach ($r in @(${lista})) { Remove-Item -LiteralPath $r -Recurse -Force -ErrorAction Stop }`;
  const codificado = Buffer.from(script, 'utf16le').toString('base64');
  const elevar = `$p = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${codificado}'; exit $p.ExitCode`;
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', elevar], { windowsHide: true }, (err) => (err ? reject(err) : resolve()));
  });
}

module.exports = { borrarConPermisos };
