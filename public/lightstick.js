// Perfiles Bluetooth por versión. null = autodetectar el primer canal de escritura.
// Cuando la página /diagnostico encuentre los valores reales, pégalos aquí.
// template: bytes en hex; {r} {g} {b} se reemplazan por 0-255.
const PROFILES = {
  // SE: formato tomado del tráfico de la app oficial (SELF MODE). {ck} = suma de bytes desde el 3.º, módulo 256
  SE: { service: '00010203-0405-0607-0809-0a0b0c0d1911', char: '00010203-0405-0607-0809-0a0b0c0d2b19', template: '01 01 0b 00 00 {r} {g} {b} 00 00 {ck}' },
  V3: { service: null, char: null, template: '53 03 {r} {g} {b}' }, // SIN VERIFICAR
  // V4: formato tomado del tráfico de la app oficial (Modo Auto), 225 escrituras a esta característica.
  // El brillo no se manda aparte: la app escala R, G y B. Se escribe CON respuesta (Write), sin checksum.
  V4: { service: '0001fe01-0000-1000-8000-00805f9800c4', char: '0001ff02-0000-1000-8000-00805f9800c4', template: '01 {r} {g} {b}' },
};

const COMMON_SERVICES = [
  '00010203-0405-0607-0809-0a0b0c0d1911', // servicio propio del lightstick SE (visto en chrome://bluetooth-internals)
  '0000ffe0-0000-1000-8000-00805f9b34fb', '0000fff0-0000-1000-8000-00805f9b34fb',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e', '0000180a-0000-1000-8000-00805f9b34fb',
  '0000180f-0000-1000-8000-00805f9b34fb', '0000ffd0-0000-1000-8000-00805f9b34fb',
  '0000ff00-0000-1000-8000-00805f9b34fb', '0000fee0-0000-1000-8000-00805f9b34fb',
];

const LS = {
  dev: null, ch: null, tpl: null, busy: false, next: null,
  supported: () => !!navigator.bluetooth,

  // cb: { onLost(reintentando:boolean), onBack() }
  async connect(version, cb = {}) {
    const p = PROFILES[version] || PROFILES.SE;
    const optionalServices = [...COMMON_SERVICES];
    if (p.service) optionalServices.push(p.service);
    this.p = p; this.cb = cb; this.manual = false;
    this.dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices });
    this.dev.addEventListener('gattserverdisconnected', () => this._lost());
    try { await this._link(); }
    catch (e) { this.cb = {}; this.manual = true; this.disconnect(); throw e; }
  },

  async _link() {
    const p = this.p;
    const srv = await this.dev.gatt.connect();
    this.tpl = p.template; this.ch = null;
    if (p.service && p.char) {
      this.ch = await (await srv.getPrimaryService(p.service)).getCharacteristic(p.char);
    } else {
      // Sin perfil verificado NO se escribe nada: podría ser el canal de actualización de firmware.
      throw new Error('Este modelo aún no tiene un canal de color verificado. Usa /diagnostico.');
    }
    if (!this.ch) throw new Error('No encontré un canal de control en este lightstick.');
  },

  // Si se cae la conexión, reintenta solo (hasta 8 veces, esperando 1, 2, 4, 8… segundos)
  async _lost() {
    this.ch = null; this.busy = false; this.next = null;
    if (this.manual) { this.cb.onLost && this.cb.onLost(false); return; }
    this.cb.onLost && this.cb.onLost(true);
    for (let i = 0; i < 8 && !this.manual; i++) {
      await new Promise(r => setTimeout(r, Math.min(1000 * 2 ** i, 8000)));
      if (this.manual) return;
      try { await this._link(); this.cb.onBack && this.cb.onBack(); return; } catch (e) {}
    }
    this.cb.onLost && this.cb.onLost(false);
  },

  bytes(tpl, hex) {
    const v = { '{r}': parseInt(hex.slice(1, 3), 16), '{g}': parseInt(hex.slice(3, 5), 16), '{b}': parseInt(hex.slice(5, 7), 16) };
    const toks = tpl.trim().split(/\s+/);
    const arr = toks.filter(t => t !== '{ck}').map(t => (t in v ? v[t] : parseInt(t, 16)));
    if (toks.includes('{ck}')) arr.push(arr.slice(2).reduce((a, b) => a + b, 0) & 0xff);
    return Uint8Array.from(arr);
  },

  // Cola de 1: si llegan colores mientras se escribe, solo se envía el último
  async send(hex, tpl = this.tpl) {
    if (!this.ch) return;
    if (this.busy) { this.next = hex; return; }
    this.busy = true;
    try {
      const data = this.bytes(tpl, hex);
      if (this.ch.properties.writeWithoutResponse) await this.ch.writeValueWithoutResponse(data);
      else await this.ch.writeValue(data);
    } catch (e) { console.error('Error BLE:', e); }
    this.busy = false;
    if (this.next) { const n = this.next; this.next = null; this.send(n, tpl); }
  },

  disconnect() { this.manual = true; try { this.dev && this.dev.gatt.connected && this.dev.gatt.disconnect(); } catch (e) {} },
};
