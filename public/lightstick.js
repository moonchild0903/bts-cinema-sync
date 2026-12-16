// Perfiles Bluetooth por versión. null = autodetectar el primer canal de escritura.
// Cuando la página /diagnostico encuentre los valores reales, pégalos aquí.
// template: bytes en hex; {r} {g} {b} se reemplazan por 0-255.
const PROFILES = {
  SE: { service: null, char: null, template: '53 03 {r} {g} {b}' }, // SIN VERIFICAR
  V3: { service: null, char: null, template: '53 03 {r} {g} {b}' }, // SIN VERIFICAR
  V4: { service: null, char: null, template: '53 03 {r} {g} {b}' }, // SIN VERIFICAR
};

const COMMON_SERVICES = [
  '0000ffe0-0000-1000-8000-00805f9b34fb', '0000fff0-0000-1000-8000-00805f9b34fb',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e', '0000180a-0000-1000-8000-00805f9b34fb',
  '0000180f-0000-1000-8000-00805f9b34fb', '0000ffd0-0000-1000-8000-00805f9b34fb',
  '0000ff00-0000-1000-8000-00805f9b34fb', '0000fee0-0000-1000-8000-00805f9b34fb',
];
const GENERIC = /^0000(1800|1801|180a)-/;

const LS = {
  dev: null, ch: null, tpl: null, busy: false, next: null,
  supported: () => !!navigator.bluetooth,

  async connect(version, onDisconnect) {
    const p = PROFILES[version] || PROFILES.SE;
    const optionalServices = [...COMMON_SERVICES];
    if (p.service) optionalServices.push(p.service);
    this.dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices });
    this.dev.addEventListener('gattserverdisconnected', () => { this.ch = null; onDisconnect && onDisconnect(); });
    const srv = await this.dev.gatt.connect();
    this.tpl = p.template;
    this.ch = null;
    if (p.service && p.char) {
      this.ch = await (await srv.getPrimaryService(p.service)).getCharacteristic(p.char);
    } else {
      for (const s of await srv.getPrimaryServices()) {
        if (GENERIC.test(s.uuid)) continue;
        try {
          for (const c of await s.getCharacteristics()) {
            if (c.properties.write || c.properties.writeWithoutResponse) { this.ch = c; break; }
          }
        } catch (e) {}
        if (this.ch) break;
      }
    }
    if (!this.ch) throw new Error('No encontré un canal de control en este lightstick.');
  },

  bytes(tpl, hex) {
    const v = { '{r}': parseInt(hex.slice(1, 3), 16), '{g}': parseInt(hex.slice(3, 5), 16), '{b}': parseInt(hex.slice(5, 7), 16) };
    return Uint8Array.from(tpl.trim().split(/\s+/).map(t => (t in v ? v[t] : parseInt(t, 16))));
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

  disconnect() { try { this.dev && this.dev.gatt.connected && this.dev.gatt.disconnect(); } catch (e) {} },
};
