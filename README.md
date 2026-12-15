# Bandits Squad Launcher

Launcher de DCS World para Bandits Squad.

- Skins y mods del escuadrón
- Noticias
- Ajustes gráficos de DCS
- Actividad en Discord

## Descarga

[Última versión](https://github.com/BanditsEsp/Bandits-Launcher/releases/latest)

## Publicar skins o mods

Subir el archivo (.zip, .rar o .7z) a la release **Skins y mods**. Si no se reconoce el avión, añadirlo en `skins.json`:

```json
{
  "Skin.zip": { "avion": "FA-18C_hornet", "nombre": "Nombre", "obligatorio": false },
  "Mod.zip": { "destino": "Mods/tech/Nombre del mod" }
}
```

## Mods de otros repositorios

En `fuentes.json`. Solo se publica la versión indicada en `"version"`. Cuando el autor saca otra, se abre una Issue «Mods externos por aprobar» y no cambia nada hasta que actualices `"version"`:

```json
[
  { "github": "usuario/repo", "version": "v1.2", "archivo": "Nombre-*.zip", "nombre": "Nombre" },
  { "github": "usuario/repo", "version": "v3.1", "archivo": "Pack-*.zip", "nombre": "Nombre", "tipo": "instalador", "ejecutable": "Carpeta/Instalador.exe" },
  { "drive": "https://drive.google.com/file/d/ID/view", "version": "la que diga la Issue", "nombre": "Nombre" }
]
```

## Instalar

Enlace fijo para los pilotos (siempre el mismo archivo, así va ganando confianza en Windows):
https://github.com/BanditsEsp/Bandits-Launcher/releases/download/instalador/Bandits-Launcher-Instalador.exe

Al abrirlo, el launcher se actualiza solo a la última versión. Para cambiar ese archivo: Actions → Instalador fijo → Run workflow (solo de vez en cuando).

## Noticias

Issues con la etiqueta `noticia` (abajo) o `launcher` (arriba).

## Cuenta del escuadrón

La vista **Perfil** inicia sesión con la cuenta de banditsesp.com. Se hace en el navegador (OAuth con PKCE, sin ninguna clave en este repositorio): la web vuelve al launcher por `http://127.0.0.1` y el launcher guarda un token de ese PC, cifrado con la protección de datos de Windows. Cada piloto ve y quita sus PCs conectados en la web: Perfil › Configurar mi perfil › Cuenta.

- Código: `src/core/cuenta.js` (flujo y API), `src/cuenta-ipc.js` (IPC), `src/interfaz/perfil.js` y `perfil.css` (vista).
- API de la web: `/launcher/autorizar`, `/api/launcher/token`, `/api/launcher/perfil` (JSON con `version`), `/api/launcher/logout`.
- Para probar contra una web local: `LAUNCHER_WEB=http://127.0.0.1:8000 npm start` (solo sin empaquetar).

## Desarrollo

```
npm install
npm start
npm test
```
