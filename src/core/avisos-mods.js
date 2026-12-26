// Qué skins y mods de los que tiene el piloto se han actualizado, para el cuadro que sale al abrir el
// launcher (interfaz/avisos-mods.js):
//   - «hecha»: el launcher ya ha puesto la versión nueva (al abrirse o al lanzar DCS la vez anterior).
//   - «pendiente»: hay versión nueva y sigue sin instalar.
//   - «instalador»: la hay de un mod que se actualiza desde su propio instalador (PoBit). Se dice una vez.
// Cada versión se cuenta una vez. Si sigue pendiente, se recuerda como mucho una vez al día.
// Lo ya contado se guarda con la skin o el mod (estado.json), en `aviso`.
const UN_DIA = 24 * 60 * 60 * 1000;

function avisosDeMods(mods, gestor, ahora = Date.now()) {
  const avisos = [];
  for (const m of mods) {
    const e = gestor.entrada(m.id);
    // Los programas (SRS, Tacview) los instala el piloto en Windows: tienen su propio botón en Mods.
    if (!e?.seleccionado || !(e.version || e.propio || e.externo) || m.categoria === 'dependencia') continue;
    const visto = e.aviso?.version === m.version ? e.aviso : null;
    const suyo = gestor.novedad(m.id, m);
    const alDia = !suyo && gestor.alDia(m.id, m);
    if (suyo && visto) continue;
    if (alDia && (e.actualizada?.a !== m.version || visto?.cerrado)) continue;
    if (!alDia && visto && ahora - visto.cuando < UN_DIA) continue;
    avisos.push({
      id: m.id,
      nombre: m.nombre,
      tipo: m.tipo,
      categoria: m.categoria,
      avion: m.avion || '',
      tamano: m.tamano || 0,
      estado: suyo ? 'instalador' : alDia ? 'hecha' : 'pendiente',
      de: (alDia ? e.actualizada.de : e.version) || null,
      a: m.version,
    });
  }
  return avisos;
}

// Con DCS abierto solo se le ha dicho que espera: cuando se instale, se le cuenta que ya está.
async function marcarVistos(gestor, avisos, { dcsAbierto = false, ahora = Date.now() } = {}) {
  for (const a of avisos) {
    const e = gestor.entrada(a.id);
    if (e) e.aviso = { version: a.a, cuando: ahora, cerrado: a.estado === 'hecha' || !dcsAbierto };
  }
  if (avisos.length) await gestor.guardar();
}

module.exports = { avisosDeMods, marcarVistos, UN_DIA };
