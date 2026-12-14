#!/usr/bin/env node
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
  if (ref?.object?.sha === SHA) return;

  if (ref) await api(`/repos/${REPO}/git/refs/tags/skins`, { method: 'DELETE' });
  await api(`/repos/${REPO}/git/refs`, { method: 'POST', body: JSON.stringify({ ref: 'refs/tags/skins', sha: SHA }) });

  const releases = await api(`/repos/${REPO}/releases?per_page=100`);
  for (const r of releases || []) {
    if (r.tag_name === 'skins' && r.draft) {
      await api(`/repos/${REPO}/releases/${r.id}`, { method: 'PATCH', body: JSON.stringify({ draft: false, prerelease: true }) });
    }
  }
})().catch((err) => { console.error(err); process.exit(1); });
