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

1. En GitHub: **Releases → «Skins y mods» → Edit** (lápiz) → arrastra el archivo (**.zip, .rar o .7z**, tal como venga) → espera a que termine de subir → **Update release**.
2. En unos minutos GitHub lo abre, averigua qué es y de qué avión, y lo prepara para el launcher. Los launchers lo descargan al abrirse o al pulsar *Buscar novedades*.

**Cómo sabe qué es:**
- **Skin:** cualquier carpeta con `description.lua`. Vale la skin suelta, la carpeta de la skin o la carpeta del avión con la skin dentro. El avión lo saca de la carpeta (`F-16C_50`, `FA-18C_hornet`…) o, si no la hay, del `description.lua` (F/A-18C, F-16C, C-130J, F-14B, AV-8B).
- **Mod:** el archivo trae las carpetas de `Saved Games\DCS` (`Mods/…`, `Kneeboard/…`, `Scripts/…`, `Missions/…`). La carpeta `Config` nunca se acepta.

**Retoques (opcional), en `skins.json`** — por nombre de archivo de la release:
```json
{
  "VFA-88.Angry.Badgers.CAG.zip": { "nombre": "VFA-88 CAG", "descripcion": "Skin del CAG", "obligatorio": true },
  "Skin.rara.rar": { "avion": "AH-64D_BLK_II" }
}
```
`avion` solo hace falta si GitHub no consigue adivinarlo (lo verás en *Actions → Skins y mods*).

- **Actualizar:** borra el archivo viejo y sube el nuevo con **el mismo nombre**.
- **Quitar:** borra el archivo de la release.
- La release «Archivos del launcher (automático, no tocar)» la gestiona GitHub sola.
- **Cada piloto decide:** lo nuevo le aparece como «Nueva» con *Instalar* / *No, gracias* y no se descarga hasta que lo acepta. Las actualizaciones de lo que ya aceptó bajan solas. Lo marcado `"obligatorio": true` en `skins.json` se instala sin preguntar.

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
