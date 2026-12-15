// Sesión con la cuenta del escuadrón (la misma de banditsesp.com).
//
// Se inicia en el navegador, no en el launcher: este repositorio es público y no
// puede guardar ninguna clave, así que se usa OAuth para apps de escritorio con
// PKCE (RFC 8252 y RFC 7636), como hacen gh o gcloud:
//
//   1. El launcher abre un servidor de un solo uso en 127.0.0.1 y abre en el
//      navegador banditsesp.com/launcher/autorizar con la dirección de vuelta,
//      un `state` y el sha256 de un secreto (`code_verifier`).
//   2. El piloto entra en la web como siempre y autoriza a este PC.
//   3. La web devuelve al navegador a 127.0.0.1 con un código de un solo uso.
//   4. El launcher canjea el código, más el secreto, por un token propio de este
//      PC y lo guarda cifrado con la protección de datos de Windows (safeStorage).
//
// El token no caduca: dura hasta «Cerrar sesión» o hasta que se quita el PC en
// la web (Perfil › Configurar mi perfil › Cuenta). Con un 401 se borra y se
// vuelve a pedir iniciar sesión.

const crypto = require('crypto');
const fsp = require('fs/promises');
const http = require('http');
const os = require('os');
const path = require('path');

const ESPERA_NAVEGADOR_MS = 5 * 60 * 1000;

const base64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function crearPkce() {
  const verifier = base64url(crypto.randomBytes(48));
  const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

// Lo que ve el piloto en el navegador al volver. Sin scripts ni recursos externos.
function paginaVuelta(ok, texto) {
  const color = ok ? '#4ade80' : '#f87171';
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Bandits Launcher</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0f172e;color:#cbd5e1;font:16px "Segoe UI",sans-serif}
div{max-width:440px;padding:32px 36px;border-radius:16px;border:1px solid rgba(96,165,250,.25);background:rgba(30,41,72,.8);text-align:center}
h1{margin:0 0 10px;font-size:20px;letter-spacing:.08em;text-transform:uppercase;color:${color}}p{margin:0;line-height:1.5}</style></head>
<body><div><h1>${ok ? 'Sesión iniciada' : 'No se ha iniciado sesión'}</h1><p>${texto}</p></div></body></html>`;
}

// Todas las URLs de imagen que trae el perfil: solo esas se pueden pedir.
function urlsDeImagenes(perfil) {
  const urls = new Set();
  const poner = (u) => { if (typeof u === 'string' && u) urls.add(u); };
  poner(perfil?.piloto?.avatar);
  poner(perfil?.cifras?.aeronaveFavorita?.icono);
  poner(perfil?.cifras?.masVolada?.icono);
  for (const f of perfil?.servidor?.aeronaves?.filas || []) poner(f.icono);
  for (const m of perfil?.historial || []) poner(m.aeronave?.icono);
  for (const g of perfil?.condecoraciones || []) for (const c of g.items || []) poner(c.imagen);
  for (const m of perfil?.modulos || []) poner(m.icono);
  for (const e of perfil?.cualificaciones?.evaluaciones || []) poner(e.aeronave?.icono);
  return urls;
}

class ErrorCuenta extends Error {
  constructor(mensaje, codigo) {
    super(mensaje);
    this.codigo = codigo;
  }
}

class Cuenta {
  /**
   * @param {object} o
   * @param {string} o.web            https://banditsesp.com
   * @param {string} o.dirDatos       carpeta de datos del launcher
   * @param {object} [o.cifrado]      safeStorage de Electron (isEncryptionAvailable, encryptString, decryptString)
   * @param {(url: string) => any} o.abrirNavegador
   * @param {(m: string) => void} [o.log]
   * @param {() => void} [o.alCambiar]  se llama al entrar o salir (refresca el hangar)
   */
  constructor({ web, dirDatos, cifrado, abrirNavegador, log = () => {}, alCambiar = () => {} }) {
    this.web = web.replace(/\/$/, '');
    this.archivo = path.join(dirDatos, 'cuenta.bin');
    this.archivoPerfil = path.join(dirDatos, 'perfil-cache.json');
    this.archivoHangar = path.join(dirDatos, 'hangar-cache.json');
    this.alCambiar = alCambiar;
    this.imagenes = new Set(); // URLs de imagen de la web que la interfaz puede pedir
    this.cifrado = cifrado;
    this.abrirNavegador = abrirNavegador;
    this.log = log;
    this.token = null;
    this.apodo = null;
    this.espera = null; // inicio de sesión en curso
  }

  async cargar() {
    try {
      const datos = await fsp.readFile(this.archivo);
      const json = JSON.parse(this.descifrar(datos));
      this.token = typeof json.token === 'string' ? json.token : null;
      this.apodo = json.apodo || null;
    } catch {
      this.token = null;
    }
  }

  estado() {
    return { conectado: Boolean(this.token), apodo: this.apodo, esperando: Boolean(this.espera) };
  }

  // Sin protección de datos (no debería pasar en Windows) no se guarda el token
  // en claro: la sesión dura lo que el launcher esté abierto.
  cifrar(texto) {
    if (this.cifrado?.isEncryptionAvailable()) return this.cifrado.encryptString(texto);
    return null;
  }

  descifrar(datos) {
    if (!this.cifrado?.isEncryptionAvailable()) throw new Error('Sin cifrado');
    return this.cifrado.decryptString(datos);
  }

  async guardar() {
    const datos = this.cifrar(JSON.stringify({ token: this.token, apodo: this.apodo }));
    if (!datos) {
      this.log('Sin protección de datos de Windows: la sesión no se guarda en disco');
      return;
    }
    await fsp.writeFile(this.archivo + '.tmp', datos);
    await fsp.rename(this.archivo + '.tmp', this.archivo);
  }

  async olvidar() {
    const habia = Boolean(this.token);
    this.token = null;
    this.apodo = null;
    await fsp.rm(this.archivo, { force: true });
    await fsp.rm(this.archivoPerfil, { force: true });
    await fsp.rm(this.archivoHangar, { force: true });
    if (habia) this.alCambiar();
  }

  /** Abre el navegador y espera a que el piloto autorice. Devuelve el estado nuevo. */
  async iniciarSesion() {
    this.cancelar();
    const { verifier, challenge } = crearPkce();
    const state = base64url(crypto.randomBytes(24));

    const { servidor, puerto, codigo } = await this.esperarVuelta(state);
    const espera = this.espera;
    const redirectUri = `http://127.0.0.1:${puerto}/callback`;
    const url = `${this.web}/launcher/autorizar?${new URLSearchParams({
      redirect_uri: redirectUri,
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      nombre: os.hostname().slice(0, 60),
    })}`;

    try {
      await this.abrirNavegador(url);
      const code = await codigo;
      const res = await fetch(`${this.web}/api/launcher/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ code, code_verifier: verifier, redirect_uri: redirectUri }),
      });
      if (!res.ok) throw new ErrorCuenta('La web no ha aceptado el inicio de sesión. Inténtalo otra vez.', 'rechazado');
      const datos = await res.json();
      this.token = datos.token;
      this.apodo = datos.apodo || null;
      await this.guardar();
      this.alCambiar();
    } finally {
      servidor.close();
      if (this.espera === espera) this.espera = null;
    }
    return this.estado();
  }

  /** Corta un inicio de sesión que espera al navegador. */
  cancelar() {
    if (this.espera) this.espera.cancelar();
  }

  // Servidor de un solo uso en 127.0.0.1 (nunca en todas las interfaces): recibe
  // la vuelta del navegador y se cierra.
  async esperarVuelta(state) {
    let resolver;
    let rechazar;
    const codigo = new Promise((ok, mal) => { resolver = ok; rechazar = mal; });
    codigo.catch(() => {}); // si se cancela antes de que alguien la espere

    const servidor = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname !== '/callback') { res.writeHead(404); return res.end(); }
      const responder = (ok, texto) => {
        res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(paginaVuelta(ok, texto));
      };
      if (u.searchParams.get('state') !== state) {
        return responder(false, 'Este enlace no es de este inicio de sesión. Vuelve al launcher y pulsa otra vez «Iniciar sesión».');
      }
      if (u.searchParams.get('error') || !u.searchParams.get('code')) {
        responder(false, 'Has cancelado. Puedes cerrar esta pestaña.');
        return rechazar(new ErrorCuenta('Inicio de sesión cancelado.', 'cancelado'));
      }
      responder(true, 'Ya puedes cerrar esta pestaña y volver al launcher.');
      resolver(u.searchParams.get('code'));
    });

    await new Promise((ok, mal) => { servidor.once('error', mal); servidor.listen(0, '127.0.0.1', ok); });
    const temporizador = setTimeout(() => rechazar(new ErrorCuenta('Se ha agotado el tiempo para iniciar sesión.', 'tiempo')), ESPERA_NAVEGADOR_MS);
    codigo.finally(() => clearTimeout(temporizador)).catch(() => {});
    this.espera = { cancelar: () => rechazar(new ErrorCuenta('Inicio de sesión cancelado.', 'cancelado')) };

    return { servidor, puerto: servidor.address().port, codigo };
  }

  async peticion(ruta, opciones = {}) {
    if (!this.token) throw new ErrorCuenta('No has iniciado sesión.', 'sin-sesion');
    const res = await fetch(`${this.web}${ruta}`, {
      ...opciones,
      headers: { Accept: 'application/json', Authorization: `Bearer ${this.token}`, ...(opciones.headers || {}) },
    });
    if (res.status === 401) {
      await this.olvidar();
      throw new ErrorCuenta('La sesión se ha cerrado desde la web. Vuelve a iniciar sesión.', 'sin-sesion');
    }
    if (!res.ok) throw new ErrorCuenta(`La web ha respondido con un error (HTTP ${res.status}).`, 'web');
    return res;
  }

  /**
   * El perfil del piloto. Sin conexión devuelve el último que se vio, marcado
   * con `sinConexion`, para que la vista no se quede en blanco.
   */
  async perfil() {
    try {
      const perfil = await (await this.peticion('/api/launcher/perfil')).json();
      this.apodo = perfil?.piloto?.apodo || this.apodo;
      await fsp.writeFile(this.archivoPerfil, JSON.stringify(perfil)).catch(() => {});
      return perfil;
    } catch (err) {
      // Sin sesión no hay perfil que enseñar; sin conexión o con la web caída, el último.
      if (err instanceof ErrorCuenta && err.codigo === 'sin-sesion') throw err;
      try {
        return { ...JSON.parse(await fsp.readFile(this.archivoPerfil, 'utf8')), sinConexion: true };
      } catch {
        throw new ErrorCuenta('No se puede conectar con la web del escuadrón.', 'sin-conexion');
      }
    }
  }

  /**
   * Skins, mods y dependencias del escuadrón (Admin › Hangar en la web). Solo con
   * sesión. Sin conexión devuelve el último que se vio, marcado con `sinConexion`.
   */
  async hangar() {
    try {
      const datos = await (await this.peticion('/api/launcher/hangar')).json();
      await fsp.writeFile(this.archivoHangar, JSON.stringify(datos)).catch(() => {});
      return datos;
    } catch (err) {
      if (err instanceof ErrorCuenta && err.codigo === 'sin-sesion') throw err;
      try {
        return { ...JSON.parse(await fsp.readFile(this.archivoHangar, 'utf8')), sinConexion: true };
      } catch {
        throw new ErrorCuenta('No se puede conectar con la web del escuadrón.', 'sin-conexion');
      }
    }
  }

  /** Cómo conectarse al servidor de DCS del escuadrón. Solo con sesión y sin caché (lleva la contraseña). */
  async servidor() {
    try {
      return await (await this.peticion('/api/launcher/servidor')).json();
    } catch (err) {
      if (err instanceof ErrorCuenta) throw err;
      throw new ErrorCuenta('No se puede conectar con la web del escuadrón.', 'sin-conexion');
    }
  }

  // Lo público de la web (operaciones y galería). Con sesión se manda el token para
  // que la web diga si el piloto está apuntado; sin ella, también funciona.
  async publica(ruta) {
    try {
      const headers = { Accept: 'application/json' };
      if (this.token) headers.Authorization = `Bearer ${this.token}`;
      const res = await fetch(`${this.web}${ruta}`, { headers });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch {
      throw new ErrorCuenta('No se puede conectar con la web del escuadrón.', 'sin-conexion');
    }
  }

  operaciones() {
    return this.publica('/api/launcher/operaciones');
  }

  galeria() {
    return this.publica('/api/launcher/galeria');
  }

  async cerrarSesion() {
    // Se borra en la web si se puede; si no hay conexión, al menos deja de estar en este PC.
    try { await this.peticion('/api/launcher/logout', { method: 'POST' }); } catch { /* da igual */ }
    await this.olvidar();
    return this.estado();
  }
}

module.exports = { Cuenta, ErrorCuenta, crearPkce, urlsDeImagenes };
