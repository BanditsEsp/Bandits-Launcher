# Bandits Squad Launcher

Launcher de DCS World para Bandits Squad.

- Skins y mods del escuadrón
- Noticias
- Ajustes gráficos de DCS: las mismas opciones que su menú (pantalla, cabina, escalado, VR y mandos)
- Entrar en DCS con o sin VR (recuerda la última)
- SRS y Tacview: se detectan en «Programas instalados»; si no, el piloto indica dónde está su .exe
- Docs: manuales, guías, briefings de las misiones y los documentos de las cualificaciones a las que has llegado (se publican en banditsesp.com › Admin › Documentación)
- Piernógrafo de DCS: los del escuadrón se añaden con un botón y se mantienen al día solos; tus propias hojas (PNG o JPG) se sueltan en «Mi piernógrafo»
- Servidor: la sala de operaciones. Mapa en directo, quién vuela y en qué, las actividades de la misión, quién está en la voz de Discord (y entrar con un botón) y «Volar», que abre DCS con la contraseña ya copiada
- Actividad en Discord

## Descarga

[Última versión](https://github.com/BanditsEsp/Bandits-Launcher/releases/latest)

## Publicar skins, mods y dependencias

Se gestionan en la web: **banditsesp.com › Admin › Hangar**. Cada pieza tiene su ficha (nombre, escuadrón, avión, fotos, etiqueta Obligatorio / Opcional, publicada u oculta) y su archivo:

- **Subido desde el panel**: va a MinIO y la Action «Skins y mods» lo pasa a la release **Skins y mods**.
- **Subido a mano** a la release **Skins y mods** (como antes): sale en el panel como «archivo sin ficha» para hacérsela.
- **Releases de GitHub** (PoBit, AH-6…) o **Google Drive**: solo se reparten los archivos aprobados en `aprobados.json` (ver abajo).
- **Descarga directa** (el instalador oficial de Tacview, por ejemplo).

La Action (`tools/generar-manifest.js`) lee la lista de la web (`/api/hangar/pipeline`, con el secreto `HANGAR_PIPELINE_TOKEN`), empaqueta cada pieza en la release **skins-launcher** y devuelve a la web qué ha publicado o por qué no. Los mods de GitHub y Drive esperan a que alguien los apruebe. La web la lanza al momento cada vez que el panel guarda, sube o borra algo (`repository_dispatch` con `event_type: hangar`, con el secreto `LAUNCHER_DISPATCH_TOKEN` de la web: un token que solo escribe en este repo). Además, cada 10 minutos mira si hay algo nuevo en la web o una versión nueva del autor (GitHub no garantiza esos cron: a veces se retrasan horas) y cada 6 horas hace la pasada completa. Sigue escribiendo `manifest.json` para los launcher hasta la 1.7.2.

### Aprobar un mod de GitHub o Drive

Estos mods llevan código que se ejecuta en el PC de los pilotos, así que una versión nueva no se publica sola:

1. La Action la apunta en `pendientes.json`: el enlace, su `sha256` y qué archivos con código son nuevos, han cambiado, se han movido o se han borrado. Los pilotos siguen con la que ya estaba.
2. Alguien del escuadrón descarga el archivo de `enlace` y **calcula su SHA-256** (en PowerShell, `Get-FileHash archivo.zip`). Tiene que ser el mismo que el de `pendientes.json`. Si no lo es, el autor lo ha cambiado: se para ahí y se espera a que la Action apunte el nuevo.
3. Revisa **ese mismo archivo**, el que ha descargado: los que han cambiado, y un antivirus o VirusTotal para los `.exe` y `.dll`. La lista de `pendientes.json` es una ayuda para saber dónde mirar, no una garantía.
4. Si está bien, pone en `aprobados.json` el SHA-256 **que ha calculado** (`"id": "sha256"`) y lo sube a `main`. La Action la publica en su siguiente pasada (cada 10 minutos, si GitHub no se retrasa) o al lanzarla a mano. Solo publica un archivo con esa huella.

Si el autor cambia el archivo, aunque no cambie el número de versión, hay que aprobarlo otra vez. Lo que ya estaba publicado no necesita aprobación. Lo que se sube a mano desde el panel, tampoco.

En GitHub el cambio se detecta por la huella. Google Drive no la da, así que ahí se detecta por el tamaño y la fecha del archivo; lo que se publica se comprueba siempre con la huella aprobada.

## Instalar

Enlace fijo para los pilotos (siempre el mismo, instala la última versión):
https://github.com/BanditsEsp/Bandits-Launcher/releases/download/instalador/Bandits-Launcher-Instalador.exe

La Action «Compilar launcher» lo sustituye por el de cada versión nueva al publicarla. Solo hace falta para la primera instalación: después el launcher se actualiza solo (el piloto abre el launcher y acepta la actualización; no hay que desinstalar ni volver a instalar).

## Noticias y operaciones

Las novedades del launcher (arriba en Inicio) salen de `news.json` (`launcher`) y de los Issues con la etiqueta `launcher`; se enseñan solo las 3 últimas. Cada versión lleva la suya: al subir `version` en `package.json`, escribe arriba en `news.json` su novedad (para pilotos, sin lenguaje técnico, con `"version"` igual a la nueva) y borra la más vieja para que queden 3. Si no, `npm test` falla y la Action no publica. Abajo salen las próximas operaciones de la web (`/api/launcher/operaciones`), y el carrusel de fondo usa las últimas fotos de su galería (`/api/launcher/galeria`).

## Cuenta del escuadrón

La vista **Perfil** inicia sesión con la cuenta de banditsesp.com. Se hace en el navegador (PKCE, sin ninguna clave en este repositorio y sin abrir ningún puerto en el PC): el launcher y la web enseñan el mismo código de 6 cifras, el piloto pulsa «Autorizar» y el launcher recoge el token preguntando a la web cada 2,5 s con el `state` y el `code_verifier` (como el «device flow» de OAuth, RFC 8628). El token de ese PC se guarda cifrado con la protección de datos de Windows. Cada piloto ve y quita sus PCs conectados en la web: Perfil › Configurar mi perfil › Cuenta.

- Código: `src/core/cuenta.js` (flujo y API), `src/cuenta-ipc.js` (IPC), `src/interfaz/perfil.js` y `perfil.css` (vista).
- API de la web: `/launcher/autorizar`, `/api/launcher/token`, `/api/launcher/perfil` (JSON con `version`), `/api/launcher/cualificaciones`, `/api/launcher/logout`.
- Con la sesión iniciada se ven las skins, los mods y el servidor (`/api/launcher/hangar` y `/api/launcher/servidor`). Sin sesión, esas vistas quedan bloqueadas y no se descarga ni se borra nada: lo ya instalado sigue en DCS (`src/core/hangar.js`, `src/hangar-ipc.js`, `src/interfaz/hangar-web.js`).
- Al pulsar «Lanzar DCS» avisa si no hay sesión o si falta algo obligatorio (skins, mods o programas), con opción de ir a instalarlo, lanzar igualmente o no volver a avisar (`avisoAntesDeLanzar` en `hangar-web.js`).
- Las skins y los mods se quedan instalados en `Saved Games\DCS` (por ejemplo `Liveries\UH-1H\<skin>`), así que DCS los ve aunque se abra sin el launcher. El ajuste «Quitar las skins y los mods al cerrar DCS» (`modoSesion`) los pone solo al lanzar; desde la 1.9.1 viene apagado (`instalacionFija` en `ajustes.json` marca que ya se apagó una vez).
- Si el piloto ya tiene una skin o un mod puesto por su cuenta, solo cuenta como al día si es **igual** (mismos archivos, tamaños y huella sha256 de cada uno: solo el tamaño no basta, las .dds pesan lo mismo aunque cambie el dibujo) a la que publica ahora el escuadrón. Si es vieja o distinta (p. ej. otro AH-6), sale «Actualización» en su ficha y en Inicio, con botón «Actualizar», y el launcher la cambia por la nuestra como cualquier otra actualización: se descarga la nuestra y, solo cuando está descargada, la suya se borra si era una nuestra vieja, o se mueve a `Saved Games\DCS\Bandits Launcher - versiones anteriores` si era otra (salvo que en Ajustes se quite «Guardar copia»). Si la descarga falla o se cancela, se queda con la suya hasta la próxima vez.
- Lo mismo con las que están en la carpeta de DCS (CoreMods, Bazar, Mods; `externo` + `externoInfo`): hasta la 2.2.5 se daban siempre por al día. Ahora se comparan igual y, al actualizar, la nuestra va a `Saved Games\DCS` y la vieja se borra de la carpeta de DCS. Si Windows no deja (DCS en Archivos de programa), se borra con un PowerShell elevado: Windows enseña su aviso de permisos una vez (`src/core/borrar-con-permisos.js`). Si no se acepta, error con la ruta y sigue la vieja. Sin lista del catálogo no se comparan ni se tocan.
- **Mis mods** (segunda pestaña de Mods, desde la 2.7.0): los mods que cada piloto se baja por su cuenta, como hace OVGME. No son los del escuadrón y no pasan por el manifest.
  - Biblioteca en `Saved Games\Bandits Launcher - mis mods`; cada carpeta o comprimido que haya dentro es un mod. Se pueden usar además otras carpetas, y `src/core/ovgme.js` encuentra la de OVGME.
  - `src/core/estructura-mod.js` reconoce dónde va cada archivo (`Saved Games\DCS` o la carpeta de DCS) sin importar cómo venga empaquetado. Si no puede saberlo, lo pregunta. `tools/generar-manifest.js` usa el mismo código.
  - `src/core/mis-mods.js` decide qué se ve cuando varios mods cambian el mismo archivo: manda el último activado y, al quitarlo, vuelve el de debajo o el original. En Saved Games enlaza y en la carpeta de DCS copia. Los originales se guardan fuera de DCS, en `mis-mods/originales` de la carpeta de datos, porque la reparación de DCS borra los archivos que no conoce.
  - Cada cambio es un plan de pasos (`src/core/plan-mods.js`): si uno falla se deshacen los anteriores, y si se corta a medias (un apagón), el diario permite arreglarlo con el botón «Arreglar». Si la carpeta de DCS pide permiso, `src/core/permisos-mods.js` ejecuta el plan entero con un solo aviso de Windows.
  - Los del escuadrón tienen preferencia. Antes de reparar o actualizar DCS se retiran los propios, y después el launcher ofrece volver a ponerlos.
  - Pruebas: `node test/mis-mods.js`.
- Al abrir el launcher, un cuadro dice qué skins y mods de los que tiene el piloto se han actualizado, con la versión de antes y la nueva (`src/core/avisos-mods.js`, `src/interfaz/avisos-mods.js`). Con la actualización automática las pone primero y luego lo cuenta («Entendido»); si está quitada en Ajustes, ofrece «Actualizar ahora» o «Más tarde»; con DCS abierto no instala nada y lo dice. Una vez por versión; si sigue sin instalar, se recuerda como mucho una vez al día. Los cuadros que salen solos van por `colaCuadros`: de uno en uno, nunca encima de otro ni mientras el launcher se actualiza.
- Con el MOD BANDITS puesto y la sesión iniciada, deja en `Saved Games\DCS\Config\BanditsPanel` los datos del piloto para el panel de dentro de DCS (`src/core/perfil-panel.js`): `perfil.json` (apodo, escuadrón con el que más ha volado sus últimas misiones, situación, horas y cualificaciones en vigor; lo que no se sabe no va), `avatar.png` y `escuadron.png` (256×256). Sin nombre real, correo ni ids. Se renuevan al abrir, cada 15 minutos y al cambiar el mod, y se borran al cerrar sesión o quitar el mod.
- Cada ficha lleva botones claros en lugar de interruptor: «Instalar», «Activar», «Actualizar», «Desactivar», «Descargar» o «Abrir instalador» según el caso, más el icono de borrar y el de abrir su carpeta.
- El icono de borrar sale en todas las fichas, venga de donde venga: también borra lo puesto a mano en Saved Games (activo o desactivado) o lo de la carpeta de DCS (`borrarDelPc`). Queda sin instalar; la del escuadrón se pone con «Instalar». «Borrar no usadas» y la limpieza de instaladores siguen sin tocar nunca lo del piloto (`borrarDescarga`).
- Ajustes › «Borrar mis skins puestas a mano» (`copiasDelPiloto` y `borrarCopias`): lista cada skin que el piloto tiene por su cuenta y dónde (Saved Games o carpeta de DCS, también una copia vieja que quedó en la carpeta de DCS aunque el launcher ya lleve la suya, porque DCS vería las dos), con «Abrir carpeta» en cada una. Al confirmar las borra (una sola petición de permisos) y pone la versión del escuadrón. Lo que lleva el launcher no se toca.
- Skins agrupadas como la página de Escuadrones de la web: país › fuerza › escuadrón (campo `fuerza` de `/api/launcher/hangar`).
- La vista **Cualificaciones** (`src/interfaz/cualificaciones.js`) enseña el programa de instrucción del piloto avión por avión (`/api/launcher/cualificaciones`): plan → programa (BCR, MCR) → bloque → cualificación, en escalera.
- Para probar contra una web local: `LAUNCHER_WEB=http://127.0.0.1:8000 npm start` (solo sin empaquetar).

## Desarrollo

```
npm install
npm start
npm test
```
