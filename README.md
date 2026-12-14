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
{ "Archivo.zip": { "avion": "FA-18C_hornet", "nombre": "Nombre", "obligatorio": false } }
```

## Noticias

Issues con la etiqueta `noticia` (abajo) o `launcher` (arriba).

## Desarrollo

```
npm install
npm start
npm test
```
