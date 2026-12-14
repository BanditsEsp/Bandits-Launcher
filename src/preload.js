const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('launcher', {
  estado: () => ipcRenderer.invoke('estado'),
  refrescar: () => ipcRenderer.invoke('refrescar'),
  sincronizar: () => ipcRenderer.invoke('sincronizar'),
  seleccionar: (id, valor) => ipcRenderer.invoke('seleccionar', id, valor),
  lanzar: () => ipcRenderer.invoke('lanzar'),
  guardarAjustes: (a) => ipcRenderer.invoke('guardar-ajustes', a),
  desactivarTodo: () => ipcRenderer.invoke('desactivar-todo'),
  elegirExe: () => ipcRenderer.invoke('elegir-exe'),
  elegirCarpeta: () => ipcRenderer.invoke('elegir-carpeta'),
  recurso: (url) => ipcRenderer.invoke('recurso', url),
  abrirEnlace: (url) => ipcRenderer.invoke('abrir-enlace', url),
  graficosLeer: () => ipcRenderer.invoke('graficos-leer'),
  graficosGuardar: (cambios) => ipcRenderer.invoke('graficos-guardar', cambios),
  graficosRestaurar: () => ipcRenderer.invoke('graficos-restaurar'),
  graficosPerfil: (n, valores) => ipcRenderer.invoke('graficos-perfil', n, valores),
  abrirCarpeta: (cual) => ipcRenderer.invoke('abrir-carpeta', cual),
  alProgreso: (fn) => ipcRenderer.on('progreso', (_e, d) => fn(d)),
  actualizar: () => ipcRenderer.invoke('actualizar'),
  alActualizacion: (fn) => ipcRenderer.on('actualizacion', (_e, d) => fn(d)),
  alEstado: (fn) => ipcRenderer.on('estado', (_e, d) => fn(d)),
});
