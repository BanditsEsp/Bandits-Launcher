// Abre el launcher, espera a que cargue y guarda una captura (solo desarrollo).
//   LAUNCHER_URL_BASE=http://127.0.0.1:8123 electron test/captura.js salida.png
const { app } = require('electron');
const fs = require('fs');
const salida = process.argv[process.argv.length - 1];

app.on('browser-window-created', (_e, win) => {
  if (process.env.ANCHO) win.setSize(Number(process.env.ANCHO), Number(process.env.ALTO || 740));
  win.webContents.on('did-finish-load', () => setTimeout(async () => {
    if (process.env.VISTA) { await win.webContents.executeJavaScript(`document.querySelector('[data-vista=${process.env.VISTA}]').click()`); await new Promise((r) => setTimeout(r, 500)); }
    if (process.env.JS) { await win.webContents.executeJavaScript(process.env.JS); await new Promise((r) => setTimeout(r, 600)); }
    const img = await win.webContents.capturePage();
    fs.writeFileSync(salida, img.toPNG());
    app.exit(0);
  }, Number(process.env.ESPERA_MS || 5000)));
});
require('../src/main.js');
