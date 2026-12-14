#!/usr/bin/env node
// Lo ejecuta GitHub Actions al final del workflow "Skins y mods".
//
// Cuando alguien edita la release «Skins y mods», GitHub ejecuta el workflow tal y como estaba
// en el commit al que apunta la etiqueta "skins". Si esa etiqueta se queda en un commit viejo,
// se ejecuta código viejo. Este script mueve la etiqueta al commit actual de main.
const { execFileSync } = require('child_process');

const REPO = process.env.GITHUB_REPOSITORY;
const TOKEN = process.env.GITHUB_TOKEN;
const SHA = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

async function api(ruta, opciones = {}) {
  const res = await fetch(`https://api.github.com${ruta}`, {
    ...opciones,
    headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/vnd.github+json', ...(opciones.headers || {}) },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${opciones.method || 'GET'} ${ruta} → HTTP ${res.status}: ${await res.text()}`);
  return res.status === 204 ? true : res.json();
}

(async () => {
  const ref = await api(`/repos/${REPO}/git/ref/tags/skins`);
  if (ref?.object?.sha === SHA) return console.log('La etiqueta «skins» ya está al día.');

  // Se borra y se vuelve a crear (moverla directamente no siempre está permitido).
  if (ref) await api(`/repos/${REPO}/git/refs/tags/skins`, { method: 'DELETE' });
  await api(`/repos/${REPO}/git/refs`, { method: 'POST', body: JSON.stringify({ ref: 'refs/tags/skins', sha: SHA }) });
  console.log(`Etiqueta «skins» → ${SHA.slice(0, 7)}`);

  // Al borrar la etiqueta, GitHub puede pasar la release a borrador: se vuelve a publicar.
  const releases = await api(`/repos/${REPO}/releases?per_page=100`);
  for (const r of releases || []) {
    if (r.tag_name === 'skins' && r.draft) {
      await api(`/repos/${REPO}/releases/${r.id}`, { method: 'PATCH', body: JSON.stringify({ draft: false, prerelease: true }) });
      console.log('Release «Skins y mods» publicada de nuevo.');
    }
  }
})().catch((err) => { console.error(err); process.exit(1); });
