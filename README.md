# Bandits Squad Launcher

Launcher de DCS World para Bandits Squad.

- Skins y mods del escuadrón
- Noticias
- Ajustes gráficos de DCS
- Actividad en Discord

## Descarga

[Última versión](https://github.com/BanditsEsp/Bandits-Launcher/releases/latest)

## Publicar skins, mods y dependencias

Se gestionan en la web: **banditsesp.com › Admin › Hangar**. Cada pieza tiene su ficha (nombre, escuadrón, avión, fotos, etiqueta Obligatorio / Opcional, publicada u oculta) y su archivo:

- **Subido desde el panel**: va a MinIO y la Action «Skins y mods» lo pasa a la release **Skins y mods**.
- **Subido a mano** a la release **Skins y mods** (como antes): sale en el panel como «archivo sin ficha» para hacérsela.
- **Releases de GitHub** (PoBit, AH-6…) o **Google Drive**: solo se reparte la versión aprobada en el panel. Cuando el autor saca otra, la Action la avisa en el panel y se aprueba con un botón.
- **Descarga directa** (el instalador oficial de Tacview, por ejemplo).

La Action (`tools/generar-manifest.js`) lee la lista de la web (`/api/hangar/pipeline`, con el secreto `HANGAR_PIPELINE_TOKEN`), empaqueta cada pieza en la release **skins-launcher** y devuelve a la web qué ha publicado o por qué no. Cada 10 minutos mira si hay algo nuevo; cada 6 horas hace la pasada completa. Sigue escribiendo `manifest.json` para los launcher hasta la 1.7.2.

## Instalar

Enlace fijo para los pilotos (siempre el mismo archivo, así va ganando confianza en Windows):
https://github.com/BanditsEsp/Bandits-Launcher/releases/download/instalador/Bandits-Launcher-Instalador.exe

Al abrirlo, el launcher se actualiza solo a la última versión. Para cambiar ese archivo: Actions → Instalador fijo → Run workflow (solo de vez en cuando).

## Noticias y operaciones

Las novedades del launcher (arriba en Inicio) son Issues con la etiqueta `launcher`. Abajo salen las próximas operaciones de la web (`/api/launcher/operaciones`), y el carrusel de fondo usa las últimas fotos de su galería (`/api/launcher/galeria`).

## Cuenta del escuadrón

La vista **Perfil** inicia sesión con la cuenta de banditsesp.com. Se hace en el navegador (OAuth con PKCE, sin ninguna clave en este repositorio): la web vuelve al launcher por `http://127.0.0.1` y el launcher guarda un token de ese PC, cifrado con la protección de datos de Windows. Cada piloto ve y quita sus PCs conectados en la web: Perfil › Configurar mi perfil › Cuenta.

- Código: `src/core/cuenta.js` (flujo y API), `src/cuenta-ipc.js` (IPC), `src/interfaz/perfil.js` y `perfil.css` (vista).
- API de la web: `/launcher/autorizar`, `/api/launcher/token`, `/api/launcher/perfil` (JSON con `version`), `/api/launcher/logout`.
- Con la sesión iniciada se ven las skins, los mods y el servidor (`/api/launcher/hangar` y `/api/launcher/servidor`). Sin sesión, esas vistas quedan bloqueadas y no se descarga ni se borra nada: lo ya descargado se sigue poniendo al lanzar (`src/core/hangar.js`, `src/hangar-ipc.js`, `src/interfaz/hangar-web.js`).
- Para probar contra una web local: `LAUNCHER_WEB=http://127.0.0.1:8000 npm start` (solo sin empaquetar).

## Desarrollo

```
npm install
npm start
npm test
```
