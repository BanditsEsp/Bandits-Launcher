// Sesión con la cuenta del escuadrón (la misma de banditsesp.com).
//
// Se inicia en el navegador, no en el launcher: este repositorio es público y no
// puede guardar ninguna clave, así que se usa OAuth para apps de escritorio con
// PKCE (RFC 8252 y RFC 7636):
//
//   1. El launcher abre en el navegador banditsesp.com/launcher/autorizar con un
//      `state` y el sha256 de un secreto (`code_verifier`), y enseña un código de
//      6 cifras sacado del `state` (codigoVerificacion).
//   2. El piloto entra en la web como siempre, comprueba que la web enseña el
//      mismo código y autoriza a este PC. El navegador se queda en la web
//      («Listo, vuelve al launcher»).
//   3. Mientras, el launcher pregunta a la web cada pocos segundos, con el `state`
//      y el secreto, si ya ha contestado (como la autorización de dispositivos de
//      RFC 8628). Al aceptar, la web le da un token propio de este PC, que se guarda
//      cifrado con la protección de datos de Windows (safeStorage).
//
// Hasta la 1.8.1 la web devolvía el navegador a un servidor de un solo uso en
// 127.0.0.1; ya no hace falta ninguno.
//
// El token no caduca: dura hasta «Cerrar sesión» o hasta que se quita el PC en
// la web (Perfil › Configurar mi perfil › Cuenta). Con un 401 se borra y se
// vuelve a pedir iniciar sesión.

const crypto = require('crypto');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');

const ESPERA_NAVEGADOR_MS = 10 * 60 * 1000;
const INTERVALO_MS = 2500; // la web deja 60 peticiones por minuto

const base64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function crearPkce() {
  const verifier = base64url(crypto.randomBytes(48));
  const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

/**
 * Código de 6 cifras («123 456») que enseñan a la vez el launcher y la web, sacado
 * del `state`. Si no coinciden, la página de autorización no la ha abierto este
 * launcher. La web lo calcula igual (AuthorizeController::verificationCode).
 */
function codigoVerificacion(state) {
  const n = parseInt(crypto.createHash('sha256').update(state).digest('hex').slice(0, 8), 16) % 1000000;
  return String(n).padStart(6, '0').replace(/^(\d{3})/, '$1 ');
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
  for (const e of perfil?.cualificaciones?.evaluaciones || []) {
    poner(e.aeronave?.icono);
    poner(e.evaluadorAvatar);
  }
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
   * @param {number} [o.intervaloMs]    cada cuánto se pregunta a la web al iniciar sesión
   */
  constructor({ web, dirDatos, cifrado, abrirNavegador, log = () => {}, alCambiar = () => {}, intervaloMs = INTERVALO_MS }) {
    this.web = web.replace(/\/$/, '');
    this.archivo = path.join(dirDatos, 'cuenta.bin');
    this.archivoPerfil = path.join(dirDatos, 'perfil-cache.json');
    this.archivoHangar = path.join(dirDatos, 'hangar-cache.json');
    this.archivoCualificaciones = path.join(dirDatos, 'cualificaciones-cache.json');
    this.archivoDocumentacion = path.join(dirDatos, 'documentacion-cache.json');
    this.alCambiar = alCambiar;
    this.imagenes = new Set(); // URLs de imagen de la web que la interfaz puede pedir
    this.cifrado = cifrado;
    this.abrirNavegador = abrirNavegador;
    this.log = log;
    this.token = null;
    this.apodo = null;
    this.intervaloMs = intervaloMs;
    this.espera = null; // inicio de sesión en curso: { cancelar, codigo }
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
    return { conectado: Boolean(this.token), apodo: this.apodo, esperando: Boolean(this.espera), codigo: this.espera?.codigo || null };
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
    await fsp.rm(this.archivoCualificaciones, { force: true });
    if (habia) this.alCambiar();
  }

  /**
   * Abre el navegador y espera a que el piloto autorice. Devuelve el estado nuevo.
   * `alEsperar(codigo)` se llama en cuanto se sabe el código de verificación, para
   * que la interfaz lo enseñe mientras tanto.
   */
  async iniciarSesion(alEsperar = () => {}) {
    this.cancelar();
    const { verifier, challenge } = crearPkce();
    const state = base64url(crypto.randomBytes(24));
    const codigo = codigoVerificacion(state);
    const url = `${this.web}/launcher/autorizar?${new URLSearchParams({
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      nombre: os.hostname().slice(0, 60),
    })}`;

    let cancelado = false;
    let despertar = () => {};
    const espera = { codigo, cancelar: () => { cancelado = true; despertar(); } };
    this.espera = espera;

    try {
      alEsperar(codigo);
      await this.abrirNavegador(url);
      const datos = await this.esperarRespuesta(state, verifier, () => cancelado, (fn) => { despertar = fn; });
      this.token = datos.token;
      this.apodo = datos.apodo || null;
      await this.guardar();
      this.alCambiar();
    } finally {
      if (this.espera === espera) this.espera = null;
    }
    return this.estado();
  }

  /** Corta un inicio de sesión que espera al navegador. */
  cancelar() {
    if (this.espera) this.espera.cancelar();
  }

  // Pregunta a la web cada pocos segundos si el piloto ya ha contestado. Un fallo de
  // red suelto no corta la espera: se vuelve a preguntar.
  async esperarRespuesta(state, verifier, cancelado, alDormir) {
    const limite = Date.now() + ESPERA_NAVEGADOR_MS;
    const cortado = () => new ErrorCuenta('Inicio de sesión cancelado.', 'cancelado');
    for (;;) {
      await new Promise((ok) => {
        const t = setTimeout(ok, this.intervaloMs);
        alDormir(() => { clearTimeout(t); ok(); });
      });
      if (cancelado()) throw cortado();
      if (Date.now() > limite) throw new ErrorCuenta('Se ha agotado el tiempo para iniciar sesión.', 'tiempo');

      let res;
      try {
        res = await fetch(`${this.web}/api/launcher/token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ state, code_verifier: verifier }),
        });
      } catch {
        continue; // sin conexión un momento
      }
      if (cancelado()) throw cortado();
      if (res.ok) return res.json();

      const { error } = await res.json().catch(() => ({}));
      if (error === 'authorization_pending' || res.status === 429 || res.status >= 500) continue;
      if (error === 'access_denied') throw new ErrorCuenta('Has cancelado en la web: el launcher no ha entrado con tu cuenta.', 'cancelado');
      throw new ErrorCuenta('La web no ha aceptado el inicio de sesión. Inténtalo otra vez.', 'rechazado');
    }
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
        const vistoEl = (await fsp.stat(this.archivoPerfil)).mtime.toISOString();
        return { ...JSON.parse(await fsp.readFile(this.archivoPerfil, 'utf8')), sinConexion: true, vistoEl };
      } catch {
        throw new ErrorCuenta('No se puede conectar con la web del escuadrón.', 'sin-conexion');
      }
    }
  }

  /**
   * La escalera de cualificaciones del piloto, avión por avión (vista
   * «Cualificaciones», web 3.218.0). Sin conexión, la última que se vio.
   */
  async cualificaciones() {
    try {
      const datos = await (await this.peticion('/api/launcher/cualificaciones')).json();
      await fsp.writeFile(this.archivoCualificaciones, JSON.stringify(datos)).catch(() => {});
      return datos;
    } catch (err) {
      if (err instanceof ErrorCuenta && err.codigo === 'sin-sesion') throw err;
      try {
        return { ...JSON.parse(await fsp.readFile(this.archivoCualificaciones, 'utf8')), sinConexion: true };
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

  /**
   * La biblioteca «Docs» (web 3.222.0): manuales, guías, piernógrafos, briefings y
   * los documentos de las cualificaciones alcanzadas. Sin conexión, la última que se vio.
   */
  async documentacion() {
    try {
      const datos = await (await this.peticion('/api/launcher/documentacion')).json();
      await fsp.writeFile(this.archivoDocumentacion, JSON.stringify(datos)).catch(() => {});
      return datos;
    } catch (err) {
      if (err instanceof ErrorCuenta && err.codigo === 'sin-sesion') throw err;
      try {
        return { ...JSON.parse(await fsp.readFile(this.archivoDocumentacion, 'utf8')), sinConexion: true };
      } catch {
        throw new ErrorCuenta('No se puede conectar con la web del escuadrón.', 'sin-conexion');
      }
    }
  }

  /** Un archivo de la documentación, con el token. Solo de la web del escuadrón. */
  async descargarArchivo(url) {
    let u;
    try { u = new URL(url); } catch { u = null; }
    if (!u || u.origin !== new URL(this.web).origin) throw new ErrorCuenta('Ese archivo no es de la web del escuadrón.', 'web');
    const res = await this.peticion(u.pathname + u.search, { headers: { Accept: '*/*' } });
    return Buffer.from(await res.arrayBuffer());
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

  /** Pide entrar en un canal de voz de Discord: 'movido', 'dentro', 'abrir' (no estaba en voz) o 'sin-canal'. */
  async entrarVoz(canal) {
    try {
      const res = await this.peticion('/api/launcher/voz', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ canal }),
      });
      return await res.json();
    } catch (err) {
      if (err instanceof ErrorCuenta) throw err;
      throw new ErrorCuenta('No se puede conectar con la web del escuadrón.', 'sin-conexion');
    }
  }

  /** Para los agradecimientos de Ajustes: los pilotos con la condecoración «Colaborador» (apodo y foto). */
  async agradecimientos() {
    try {
      const datos = await (await this.peticion('/api/launcher/agradecimientos')).json();
      return (Array.isArray(datos?.colaboradores) ? datos.colaboradores : []).filter((c) => typeof c?.apodo === 'string' && c.apodo);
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

module.exports = { Cuenta, ErrorCuenta, codigoVerificacion, crearPkce, urlsDeImagenes };
