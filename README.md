# Bandits Squad Launcher

Launcher de DCS World para Bandits Squad.

- Skins y mods del escuadrón
- Noticias
- Ajustes gráficos de DCS
- Actividad en Discord

## Descarga

[Última versión](https://github.com/catalindenesalin-gif/Bandits-Launcher/releases/latest)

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

## Noticias

Issues con la etiqueta `noticia` (abajo) o `launcher` (arriba).

## Desarrollo

```
npm install
npm start
npm test
```
