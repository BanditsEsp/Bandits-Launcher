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

**Sacar el instalador:** crea una etiqueta de versión (`git tag v1.0.0 && git push --tags`, o desde GitHub: Releases → Draft a new release → tag `v1.0.0`). GitHub Actions compila `Bandits Launcher Setup 1.0.0.exe` y lo deja en Releases (unos 5 minutos). Ese es el enlace que se reparte a los pilotos. Para una versión nueva, sube `version` en `package.json` y crea la etiqueta `v1.0.1`: los launchers instalados se actualizan solos.

## Publicar o actualizar una skin

Desde la carpeta del launcher (la primera vez: `npm install` y `gh auth login`):

```
npm run publicar -- --repo-local "C:\GitHub\Bandits-Launcher" ^
  --carpeta "C:\Users\yo\Saved Games\DCS\Liveries\FA-18C_hornet\Escuadron 2026" ^
  --destino "Liveries/FA-18C_hornet" ^
  --nombre "F/A-18C · Escuadrón 2026" --avion "F/A-18C" ^
  --version 1.0.0 --obligatorio --subir
```

Después, en la carpeta del repositorio:

```
git add manifest.json && git commit -m "Skin Hornet 1.0.0" && git push
```

| Opción | Qué es |
|---|---|
| `--carpeta` | La carpeta de la skin, la que contiene `description.lua` |
| `--destino` | Dónde va dentro de `Saved Games\DCS`. Para skins: `Liveries/<nombre interno del avión>` |
| `--version` | Súbela cada vez que cambies la skin; así los pilotos la reciben |
| `--obligatorio` | Los pilotos no la pueden desactivar |
| `--tipo mod` | Para mods que no son skins (p. ej. `--destino "Mods/aircraft"`) |
| `--descripcion "..."` | Texto que sale debajo del nombre |
| `--subir` | Sube el zip a GitHub automáticamente |

Para **retirar** una skin, borra su bloque de `manifest.json`. Los launchers la quitarán de DCS.

Algunos nombres de carpeta habituales en `Liveries`: `F-16C_50`, `FA-18C_hornet`, `F-14B`, `A-10C_2`, `AV8BNA`, `M-2000C`, `AH-64D_BLK_II`, `Ka-50_3`, `UH-1H`. El nombre interno exacto es el de la carpeta que DCS usa para ese avión.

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
