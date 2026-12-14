#!/usr/bin/env node
// Publica (o actualiza) una skin/mod en el repositorio de skins del escuadrón.
//
// Ejemplo:
//   node tools/publicar.js --repo-local "C:\GitHub\Bandits-Launcher" ^
//     --carpeta "C:\Users\yo\Saved Games\DCS\Liveries\FA-18C_hornet\Escuadron 2026" ^
//     --destino "Liveries/FA-18C_hornet" --nombre "F/A-18C · Escuadrón 2026" ^
//     --avion "F/A-18C" --version 1.0.0 --obligatorio --subir
//
// Hace: crea el .zip, calcula su huella (sha256), actualiza manifest.json y,
// con --subir, lo sube a la release "skins" de GitHub usando la herramienta gh.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const archiver = require('archiver');
const { destinoValido } = require('../src/core/repositorio');

function leerArgs() {
  const args = {};
  const v = process.argv.slice(2);
  for (let i = 0; i < v.length; i++) {
    if (!v[i].startsWith('--')) continue;
    const clave = v[i].slice(2);
    if (v[i + 1] && !v[i + 1].startsWith('--')) args[clave] = v[++i];
    else args[clave] = true;
  }
  return args;
}

function slug(texto) {
  return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

function comprimir(carpeta, zipDestino) {
  return new Promise((resolve, reject) => {
    const salida = fs.createWriteStream(zipDestino);
    const zip = archiver('zip', { zlib: { level: 6 } });
    salida.on('close', resolve);
    zip.on('error', reject);
    zip.pipe(salida);
    zip.directory(carpeta, path.basename(carpeta)); // el zip contiene la carpeta de la skin con su nombre
    zip.finalize();
  });
}

function sha256(archivo) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(archivo).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

function fallar(msg) {
  console.error(`\n✖ ${msg}\n`);
  process.exit(1);
}

(async () => {
  const a = leerArgs();
  const obligatorios = ['repo-local', 'carpeta', 'destino', 'nombre', 'version'];
  const faltan = obligatorios.filter((k) => !a[k] || a[k] === true);
  if (faltan.length) fallar(`Faltan opciones: ${faltan.map((f) => '--' + f).join(', ')}\nMira el ejemplo al principio de tools/publicar.js`);

  const repoLocal = path.resolve(a['repo-local']);
  const carpeta = path.resolve(a.carpeta);
  if (!fs.existsSync(carpeta) || !fs.statSync(carpeta).isDirectory()) fallar(`No existe la carpeta ${carpeta}`);
  if (!destinoValido(a.destino)) fallar('--destino debe ser una ruta dentro de Saved Games\\DCS, p. ej. Liveries/F-16C_50');

  const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf8'));
  const repo = a.repo || config.repoSkins;
  const id = a.id || slug(a.nombre);
  const nombreZip = `${id}-${a.version}.zip`.replace(/[^\w.-]/g, '_');
  const dirZips = path.join(repoLocal, '_zips');
  fs.mkdirSync(dirZips, { recursive: true });
  const zip = path.join(dirZips, nombreZip);

  console.log(`→ Comprimiendo ${path.basename(carpeta)}…`);
  await comprimir(carpeta, zip);
  const huella = await sha256(zip);
  const bytes = fs.statSync(zip).size;
  console.log(`  ${nombreZip} · ${(bytes / 1048576).toFixed(1)} MB`);

  const archivoManifest = path.join(repoLocal, 'manifest.json');
  const manifest = fs.existsSync(archivoManifest) ? JSON.parse(fs.readFileSync(archivoManifest, 'utf8')) : { mods: [] };
  manifest.mods ||= [];
  const anterior = manifest.mods.find((m) => m.id === id);
  const entrada = {
    id,
    nombre: a.nombre,
    tipo: a.tipo === 'mod' ? 'mod' : 'livery',
    avion: a.avion || anterior?.avion || '',
    destino: a.destino.replace(/\\/g, '/'),
    version: a.version,
    url: `https://github.com/${repo}/releases/download/skins/${nombreZip}`,
    sha256: huella,
    tamano: bytes,
    descripcion: a.descripcion || anterior?.descripcion || '',
    obligatorio: Boolean(a.obligatorio ?? anterior?.obligatorio),
  };
  if (anterior) Object.assign(anterior, entrada);
  else manifest.mods.push(entrada);
  fs.writeFileSync(archivoManifest, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`→ manifest.json ${anterior ? 'actualizado' : 'con nueva entrada'}: ${id} v${a.version}`);

  if (a.subir) {
    const gh = (...args) => execFileSync('gh', args, { cwd: repoLocal, stdio: 'inherit' });
    try {
      try {
        execFileSync('gh', ['release', 'view', 'skins'], { cwd: repoLocal, stdio: 'ignore' });
      } catch {
        // Pre-release: así no se confunde con las versiones del launcher (actualizaciones automáticas).
        gh('release', 'create', 'skins', '--prerelease', '--title', 'Skins del escuadrón', '--notes', 'Archivos que descarga el launcher. No borrar.');
      }
      console.log('→ Subiendo a GitHub…');
      gh('release', 'upload', 'skins', zip, '--clobber');
    } catch {
      fallar('No se pudo subir con gh. ¿Está instalado y has hecho "gh auth login"? También puedes subir el zip a mano a la release "skins".');
    }
  }

  console.log('\n✔ Listo. Último paso, en la carpeta del repositorio:');
  console.log('   git add manifest.json && git commit -m "Skin ' + a.nombre.replace(/"/g, '') + ' v' + a.version + '" && git push');
  if (!a.subir) console.log(`   (y sube ${zip} a la release "skins" del repo)`);
  console.log('Los pilotos la recibirán la próxima vez que abran el launcher.\n');
})();
