# Launcher del Escuadrón para DCS World

Launcher para Windows que:

- **Instala las skins y mods del escuadrón con un clic** y las mantiene al día solo.
- **Lanza DCS** directamente.
- Muestra las **noticias del escuadrón**.
- **No toca la instalación de DCS.** Las descargas se guardan en la carpeta del propio launcher. Al activarlas se ponen en `Saved Games\DCS`, y el launcher apunta cada archivo que pone para poder quitarlo después.
- **Modo sesión** (activado por defecto): los mods solo se ponen al pulsar *LANZAR DCS* y se quitan al cerrar DCS. Si abres DCS con su launcher normal, arranca limpio. Si el piloto ya tenía puesta a mano una skin con el mismo nombre, se guarda y se restaura al desactivar.

Se actualiza solo: las skins, desde el repositorio de skins, y el propio launcher, desde GitHub Releases.

---

## Montaje

Todo vive en un único repositorio público: **github.com/catalindenesalin-gif/Bandits-Launcher**.

- El código del launcher.
- `manifest.json`: la lista de skins y mods (se rellena con `npm run publicar`).
- `media.json`: las fotos de fondo.
- **Issues** con etiqueta `noticia` o `launcher`: las noticias.
- **Releases**: los instaladores del launcher (`v1.0.0`, `v1.0.1`…) y una pre-release llamada `skins` con los zips de las skins.

**Sacar una versión nueva del launcher:** en GitHub abre `package.json`, pulsa el lápiz ✏️, cambia `"version": "1.0.0"` por `"1.0.1"` y guarda (*Commit changes*). GitHub Actions fabrica `Bandits Launcher Setup 1.0.1.exe` y lo publica en Releases (unos 5–10 minutos). Los launchers instalados se actualizan solos. El enlace para repartir a pilotos nuevos es siempre la última release.

## Añadir skins y mods (sin instalar nada)

1. Prepara el **.zip** de una de estas dos formas:
   - **Skin:** crea una carpeta con el nombre interno del avión (el mismo que en `Saved Games\DCS\Liveries`, p. ej. `F-16C_50`), mete dentro la carpeta de la skin y comprime **la carpeta del avión** (clic derecho → Comprimir en archivo ZIP). Puede llevar varias skins del mismo avión.
   - **Mod o cualquier otra cosa:** el zip lleva las carpetas tal y como van en `Saved Games\DCS`: `Mods/…`, `Kneeboard/…`, `Scripts/…`, `Liveries/…`, `Missions/…`.
2. En GitHub: **Releases → «Skins y mods» → Edit** (lápiz) → arrastra el zip abajo → **Update release**.
3. En un par de minutos GitHub actualiza `manifest.json` solo y los launchers lo descargan al abrirse o al pulsar *Buscar novedades*.

- **Actualizar** una skin: borra el zip viejo de la release y sube el nuevo con **el mismo nombre**.
- **Quitar** una skin: borra su zip de la release (los launchers la quitan de DCS en unas horas, o al momento si en *Actions → Skins y mods* pulsas *Run workflow*).
- **Nombre, descripción u obligatoria:** edita su bloque en `manifest.json` desde GitHub (lápiz ✏️). Esos cambios se respetan en las siguientes actualizaciones.
- Si un zip no tiene la forma correcta, no se publica: el motivo aparece en *Actions → Skins y mods* → la última ejecución.
- Tamaño máximo por zip: 2 GB.

## Noticias y fotos de fondo

- **Noticias (la forma fácil):** en el repositorio → pestaña **Issues** → **New issue**. El título es el titular y el texto, la noticia. A la derecha, en *Labels*, elige **noticia** (sale abajo, en Noticias de Bandits) o **launcher** (sale arriba, en Novedades del launcher). Se puede hacer desde la app de GitHub del móvil. Para quitar una noticia: **Close issue**. Solo cuentan las de los administradores del repositorio, así que nadie de fuera puede colar mensajes.
  - Crea las dos etiquetas una vez: Issues → Labels → New label → `noticia` y `launcher`.
  - Los launchers abiertos ven la noticia en unos 10 minutos; los demás, al abrirse.
- **Alternativa:** también se puede escribir en `news.json` (listas `launcher` y `noticias`).
- **Fotos de fondo:** salen de la galería de banditsesp.com (en `config.json`). Para cambiarlas sin sacar otra versión del launcher, edita `media.json` en el repositorio: pega la dirección de cualquier foto de la sección Media (clic derecho → Copiar dirección de imagen) y el nombre de quien la hizo.
- El emblema y las fuentes (Horizon, Krinkes) también se cargan de la web; el launcher los guarda en el PC para funcionar sin conexión.

## Para los pilotos

1. Descargar e instalar `Launcher del Escuadrón Setup.exe`. Windows puede avisar con SmartScreen porque el programa no está firmado: *Más información → Ejecutar de todas formas*.
2. Abrirlo. Detecta DCS solo; si no lo encuentra, hay que elegir `DCS.exe` en ⚙ Ajustes.
3. Pulsar **LANZAR DCS**.

## Desarrollo

```
npm install
npm test        # prueba completa con un servidor local que hace de GitHub
npm start       # abrir el launcher
```

Estructura:

- `src/core/gestor-mods.js` → descarga, verificación sha256, activar/desactivar.
- `src/core/repositorio.js` → lectura de manifest y noticias.
- `src/core/rutas.js` → detección de DCS.
- `src/core/lanzador.js` → lanzar DCS y detectar su cierre.
- `src/interfaz/` → diseño (HTML/CSS).
- `tools/publicar.js` → publicar skins.
