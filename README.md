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

En `fuentes.json`. Se usa la última release de cada repositorio y se actualiza solo:

```json
[
  { "github": "usuario/repo", "archivo": "Nombre-*.zip", "nombre": "Nombre" },
  { "github": "usuario/repo", "archivo": "Pack-*.zip", "nombre": "Nombre", "tipo": "instalador", "ejecutable": "Carpeta/Instalador.exe" }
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
