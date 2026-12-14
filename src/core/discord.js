class PresenciaDiscord {
  constructor({ clientId, imagen, textoImagen, botones = [], log = () => {} }) {
    this.clientId = clientId;
    this.imagen = imagen;
    this.textoImagen = textoImagen;
    this.botones = botones.slice(0, 2);
    this.log = log;
    this.activo = false;
    this.listo = false;
    this.cliente = null;
    this.reintento = null;
    this.actividad = null;
  }

  activar(si) {
    if (!this.clientId) return;
    if (si && !this.activo) {
      this.activo = true;
      this.conectar();
    } else if (!si && this.activo) {
      this.activo = false;
      clearTimeout(this.reintento);
      this.reintento = null;
      const c = this.cliente;
      this.cliente = null;
      this.listo = false;
      if (c) c.user?.clearActivity().catch(() => {}).finally(() => c.destroy().catch(() => {}));
    }
  }

  async conectar() {
    if (!this.activo || this.cliente) return;
    try {
      const { Client } = require('@xhayper/discord-rpc');
      const cliente = new Client({ clientId: this.clientId, transport: { type: 'ipc' } });
      this.cliente = cliente;
      cliente.on('ready', () => {
        this.listo = true;
        this.log('Discord conectado');
        this.aplicar();
      });
      cliente.on('disconnected', () => {
        if (this.cliente !== cliente) return;
        this.listo = false;
        this.cliente = null;
        this.programarReintento();
      });
      await cliente.login();
    } catch {
      const c = this.cliente;
      this.cliente = null;
      this.listo = false;
      if (c) c.destroy().catch(() => {});
      this.programarReintento();
    }
  }

  programarReintento() {
    if (!this.activo || this.reintento) return;
    this.reintento = setTimeout(() => {
      this.reintento = null;
      this.conectar();
    }, 30000);
    this.reintento.unref?.();
  }

  poner({ detalles, estado, desde }) {
    this.actividad = {
      details: detalles,
      state: estado,
      startTimestamp: desde ? new Date(desde) : undefined,
      largeImageKey: this.imagen,
      largeImageText: this.textoImagen,
      buttons: this.botones.length ? this.botones.map((b) => ({ label: b.texto.slice(0, 32), url: b.url })) : undefined,
      instance: false,
    };
    this.aplicar();
  }

  aplicar() {
    if (!this.activo || !this.listo || !this.cliente?.user || !this.actividad) return;
    this.cliente.user.setActivity(this.actividad).catch((err) => this.log(`Discord: ${err?.message}`));
  }
}

module.exports = { PresenciaDiscord };
