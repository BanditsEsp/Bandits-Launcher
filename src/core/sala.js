// La sala de operaciones de «Servidor»: lo que manda la web en `sala` y entrar a la voz de Discord.
// Aquí solo lo que se puede probar sin Electron (test/prueba-completa.js); lo usa hangar-ipc.js.

/** Las imágenes de la sala (fotos de los pilotos e iconos de sus aviones): las únicas que luego puede pedir la interfaz. */
function imagenesSala(sala) {
  const gente = [
    ...(sala?.pilotos || []),
    ...(sala?.categorias || []).flatMap((c) => (c.actividades || []).flatMap((a) => (a.grupos || []).flatMap((g) => g.pilotos || []))),
    ...(sala?.voz?.canales || []).flatMap((c) => c.gente || []),
  ];
  return [...new Set(gente.flatMap((p) => [p.avatar, p.icono]).filter(Boolean))];
}

const ID_DISCORD = /^\d{15,22}$/;

/**
 * Dónde se abre un canal de voz: en la app de Discord o, si no está instalada, en el navegador.
 * null si los identificadores no lo parecen: esto acaba en shell.openExternal.
 */
function enlaceCanal(servidor, canal, invitacion, conApp) {
  // La invitación entra en el canal; el enlace al canal solo lo enseña, y queda para cuando el bot no puede invitar.
  if (/^[\w-]{2,32}$/.test(String(invitacion ?? ''))) return conApp ? `discord://-/invite/${invitacion}` : `https://discord.gg/${invitacion}`;
  if (!ID_DISCORD.test(String(servidor)) || !ID_DISCORD.test(String(canal))) return null;
  return `${conApp ? 'discord://-' : 'https://discord.com'}/channels/${servidor}/${canal}`;
}

module.exports = { imagenesSala, enlaceCanal };
