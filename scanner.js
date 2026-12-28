// Talks to an ELM327-style scanner, one request at a time. The Guard is the last check before anything is sent.
(function (root) {
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  /** The car is read-only. This lists what may be sent and refuses everything else, whatever the page asks for. */
  class Guard {
    constructor(trials) {
      const ok = trials.filter(t => t.approved); this.trials = ok.map(t => t.address + ' ' + t.request);
      // Lexus-only requests may only use the two read services: 21 and 22. Writing is a different service (2E, 3B).
      if (ok.some(t => !/^(21[0-9A-F]{2}|22[0-9A-F]{4})$/.test(t.request))) throw new Error('A Lexus-only request on the list is not a read');
      // Settings inside the scanner that let it hear the other computers. Only for computers with an approved read.
      this.routes = ok.filter(t => t.reply).flatMap(t => ['ATD', 'ATSH' + t.address, 'ATCRA' + t.reply, ...(t.ext ? ['ATCEA' + t.ext, 'ATTA' + t.ext] : [])]);
    }
    allowed(command, address) {
      return /^AT(I|RV|DPN|E0|L0|S0|H0|AT1|SP[06]|SH7E[01])$/.test(command) // this scanner's own settings, lost when it is unplugged
        || /^01[0-9A-F]{2}$/.test(command)                                 // live data
        || /^(03|07|0A)$/.test(command)                                    // stored, pending and permanent codes
        || /^06[0-9A-F]{2}$/.test(command)                                 // self-test results
        || this.routes.includes(command)
        || this.trials.includes(address + ' ' + command);                  // Lexus-only reads Ken has approved, each at its own address
    }
  }

  const clean = lines => lines.map(l => l.replace(/\s/g, '').toUpperCase());
  const split = h => (h.match(/../g) || []).map(x => parseInt(x, 16));

  /** One reply as bytes. Long replies come as "01D", "0:61...", "1:...". cut is true when the scanner dropped the end. */
  function parse(lines) {
    const all = clean(lines).filter(l => !/^7F..78$/.test(l)); // 78 = "still working", the real answer follows
    const size = all.find(l => /^[0-9A-F]{3}$/.test(l)), frames = all.filter(l => /^[0-9A-F]:([0-9A-F]{2})+$/.test(l));
    if (size && frames.length) {
      let k = 0; while (k < frames.length && parseInt(frames[k][0], 16) === k % 16) k++; // a missing or swapped piece makes everything after it untrustworthy
      const n = parseInt(size, 16), b = split(frames.slice(0, k).map(f => f.slice(2)).join(''));
      return { bytes: n === 27 ? b : b.slice(0, n), cut: k < frames.length || b.length < n || n === 27 }; // the black clone says 27 when the answer is longer, so keep all it printed
    }
    const one = all.find(l => /^([0-9A-F]{2})+$/.test(l));
    return { bytes: one ? split(one) : [], cut: false };
  }

  function codes(bytes, service) {
    if (bytes[0] !== service + 0x40) return null;
    const out = [];
    for (let i = 2; i + 1 < bytes.length; i += 2) if (bytes[i] || bytes[i + 1])
      out.push('PCBU'[bytes[i] >> 6] + (bytes[i] >> 4 & 3) + ((bytes[i] & 15) * 256 + bytes[i + 1]).toString(16).toUpperCase().padStart(3, '0'));
    return [...new Set(out)];
  }

  /** Self-test records: 9 bytes each, all starting with the monitor that was asked for. */
  function selfTests(b, monitor) {
    const out = [];
    for (let i = 1; b[0] === 0x46 && i + 9 <= b.length && b[i] === monitor; i += 9) {
      const signed = b[i + 2] > 0x80 && b[i + 2] < 0xC0, v = k => { const n = b[i + k] * 256 + b[i + k + 1]; return signed && n > 32767 ? n - 65536 : n; };
      out.push({ monitor, test: b[i + 1], unit: b[i + 2], value: v(3), min: v(5), max: v(7) });
    }
    return out;
  }

  const REFUSED = { 0x11: 'this computer doesn’t have that kind of request', 0x12: 'it wants the request in another form', 0x22: 'it can’t answer in its present state', 0x31: 'it doesn’t have that item', 0x33: 'it is locked', 0x7F: 'it only answers that in another session', 0x80: 'it only answers that in another session' };

  class Scanner {
    constructor(link, guard, log = () => {}) {
      Object.assign(this, { link, guard, log, buffer: '', address: '', lost: false, queue: Promise.resolve() });
      link.onData = text => { this.buffer += text; const i = this.buffer.indexOf('>'); if (i >= 0 && this.done) { const r = this.buffer.slice(0, i); this.buffer = ''; this.done(r); } };
      link.onClose = () => { this.lost = true; this.fail && this.fail(new Error('The scanner disconnected')); this.onLost && this.onLost(); };
    }
    /** Sends one line and waits for the prompt. Everything that reaches the scanner goes through here. */
    async raw(command, ms) {
      if (!this.guard.allowed(command, this.address)) throw new Error('Refused to send ' + command + ': it is not on the read-only list');
      if (this.lost) throw new Error('The scanner disconnected');
      this.buffer = '';
      const reply = await new Promise((ok, bad) => {
        const timer = setTimeout(() => { this.late = true; bad(new Error('No answer to ' + command)); }, ms);
        this.done = r => { clearTimeout(timer); ok(r); };
        this.fail = e => { clearTimeout(timer); bad(e); };
        Promise.resolve(this.link.write(command + '\r')).catch(this.fail);
      }).finally(() => { this.done = this.fail = null; });
      const lines = reply.replace(/\0/g, '').split(/[\r\n]+/).map(l => l.trim()).filter(l => l && l !== command && !/^SEARCHING/i.test(l));
      this.log(command, lines);
      // A voltage dip while cranking can restart the scanner without dropping Bluetooth. Its settings are gone then.
      if (command !== 'ATI' && lines.some(l => /ELM327|LV RESET/i.test(l))) { await this.setup(); throw new Error('The scanner restarted'); }
      return lines;
    }
    /** After a missed reply, a late answer must never be taken for the next one. Wait for quiet, then ask for the scanner's name until it comes back. */
    async settle() {
      for (let i = 0; i < 4; i++) { await sleep(600); try { if ((await this.raw('ATI', 1500)).some(l => /ELM/i.test(l))) { this.late = false; return; } } catch (e) { if (this.lost) throw e; } }
      throw new Error('The scanner stopped answering');
    }
    async setup() { this.address = ''; for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATAT1', 'ATSP' + (this.protocol || '6')]) await this.raw(c, 3000); }
    run(job) { const p = this.queue.then(job); this.queue = p.catch(() => {}); return p; }
    ask(address, request, ms = 3000) {
      return this.run(async () => {
        if (this.late) await this.settle();
        if (this.address !== address) { const r = await this.raw('ATSH' + address, 2500); if (!r.some(l => /^OK$/i.test(l))) throw new Error('The scanner refused to address ' + address); this.address = address; }
        const lines = await this.raw(request, ms), r = parse(lines), refused = r.bytes[0] === 0x7F ? r.bytes[2] : null;
        return { ...r, refused, reason: refused === null ? '' : REFUSED[refused] || 'reason ' + refused.toString(16), silent: !r.bytes.length };
      });
    }
    /** One read from a computer other than the engine or transmission. Afterwards the scanner goes back to its normal settings, whatever happened. */
    askOther(t) {
      return this.run(async () => {
        if (this.late) await this.settle();
        try {
          for (const c of ['ATSH' + t.address, 'ATCRA' + t.reply, ...(t.ext ? ['ATCEA' + t.ext, 'ATTA' + t.ext] : [])]) { this.address = ''; if (!(await this.raw(c, 2500)).some(l => /^OK$/i.test(l))) return { bytes: [], unable: c }; }
          this.address = t.address;
          const r = parse(await this.raw(t.request, 5000)), refused = r.bytes[0] === 0x7F ? r.bytes[2] : null;
          return { ...r, refused, reason: refused === null ? '' : REFUSED[refused] || 'reason ' + refused.toString(16), silent: !r.bytes.length };
        } finally { this.address = ''; if (!this.lost) { if (this.late) await this.settle(); await this.raw('ATD', 3000); await this.setup(); } }
      });
    }
    plugVolts() { return this.run(async () => { if (this.late) await this.settle(); const v = parseFloat((await this.raw('ATRV', 2000)).join('')); return v > 5 && v < 18 ? v : null; }); }

    /** Wakes the scanner and finds the car. Returns the set of standard requests the engine computer says it answers. */
    async connect() {
      await this.run(async () => {
        await this.link.write('\r'); await sleep(400);
        let id; try { id = await this.raw('ATI', 4000); } catch (e) { id = await this.raw('ATI', 4000); }
        this.name = id.join(' ');
        if (!/ELM/i.test(this.name)) throw new Error('This scanner doesn’t answer like an ELM327. Pick the black one, not the Maddox.');
        await this.setup();
      });
      let first;
      for (const p of ['6', '0']) { // US cars have used CAN since 2008, so try that before searching
        await this.run(() => this.raw('ATSP' + p, 3000)); this.protocol = p;
        try { first = await this.ask('7E0', '0100', p === '0' ? 15000 : 8000); } catch (e) { if (this.lost) throw e; first = null; }
        if (first && first.bytes[0] === 0x41) break;
      }
      if (!first || first.bytes[0] !== 0x41) throw new Error('The scanner works but the car didn’t answer. Turn the ignition on and try again.');
      const has = new Set();
      for (let base = 0, r = first; ; ) {
        r.bytes.slice(2, 6).forEach((b, i) => { for (let k = 0; k < 8; k++) if (b & 128 >> k) has.add('01' + (base + i * 8 + k + 1).toString(16).toUpperCase().padStart(2, '0')); });
        base += 32;
        const next = '01' + base.toString(16).toUpperCase();
        if (base > 0xA0 || !has.has(next)) break;
        r = await this.ask('7E0', next);
        if (r.bytes[0] !== 0x41) break;
      }
      return has;
    }
    async standard(reading) {
      const r = await this.ask('7E0', reading.request);
      const d = r.bytes.slice(2);
      return r.bytes[0] === 0x41 && r.bytes[1] === parseInt(reading.request.slice(2), 16) && d.length >= reading.bytes ? reading.decode(d) : null;
    }
    async codes() {
      const out = {};
      for (const [name, address] of [['Engine', '7E0'], ['Transmission', '7E1']]) for (const [kind, s] of [['Stored', '03'], ['Pending', '07'], ['Permanent', '0A']]) {
        try { const r = await this.ask(address, s, 5000), list = codes(r.bytes, parseInt(s, 16)); (out[name] ||= {})[kind] = list ? { list, cut: r.cut } : null; }
        catch (e) { if (this.lost) throw e; (out[name] ||= {})[kind] = null; }
      }
      return out;
    }
    /** Every self-test the car lists, as records. The lists themselves are requests 0600, 0620 and so on. */
    async tests(progress = () => {}) {
      const monitors = [], out = [];
      for (let base = 0; base <= 0xE0; base += 32) {
        const r = await this.ask('7E0', '06' + base.toString(16).toUpperCase().padStart(2, '0'), 5000);
        if (r.bytes[0] !== 0x46) break;
        r.bytes.slice(2, 6).forEach((b, i) => { for (let k = 0; k < 8; k++) if (b & 128 >> k) monitors.push(base + i * 8 + k + 1); });
        if (!monitors.includes(base + 32)) break;
      }
      const real = monitors.filter(m => m % 32);
      for (const [i, m] of real.entries()) {
        progress(i, real.length);
        try { const r = await this.ask('7E0', '06' + m.toString(16).toUpperCase().padStart(2, '0'), 5000), list = selfTests(r.bytes, m); out.push({ monitor: m, list, cut: r.cut && (r.bytes.length < 28 || r.bytes[1 + list.length * 9] === m), silent: !list.length }); }
        catch (e) { if (this.lost) throw e; out.push({ monitor: m, list: [], silent: true }); }
      }
      return out;
    }
    /** One Lexus-only read. Asks for the speed first and stops unless the car is standing still. */
    async trial(t) {
      const s = await this.ask('7E0', '010D');
      if (s.bytes[0] !== 0x41 || s.bytes[1] !== 0x0D || s.bytes[2] !== 0) throw new Error('Stopped: this needs the car parked, and its speed isn’t reading 0.');
      const r = await (t.reply ? this.askOther(t) : this.ask(t.address, t.request, 5000)), hex = r.bytes.map(b => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
      if (r.unable) return { state: 'unable', hex: r.unable };
      if (r.silent) return { state: 'silent', hex };
      if (r.refused !== null) return { state: 'refused', reason: r.reason, hex };
      const echo = split(t.request); // the answer starts with the request, with 40 added to its first byte
      if (r.bytes[0] !== echo[0] + 0x40 || echo.slice(1).some((x, i) => r.bytes[i + 1] !== x)) return { state: 'odd', hex };
      // The whole reply has to be there before any of it is shown as a reading. The raw bytes are kept either way.
      if (r.bytes.length < t.bytes) return { state: 'cut', cut: true, got: r.bytes.length, hex };
      const d = r.bytes.slice(echo.length, t.bytes);
      let rows; try { rows = t.read(d); } catch (e) { rows = []; }
      const broken = !rows.length || rows.some(x => x.value === undefined || Number.isNaN(x.value));
      return { state: broken ? 'odd' : rows.some(x => x.bad) ? 'doubt' : 'answered', rows: broken ? [] : rows, cut: false, hex };
    }
  }

  // Bluetooth LE. Works in Chrome on Android, Mac and Windows, on a secure (https) address.
  const SERVICES = [0xfff0, 0xffe0, 0x18f0, 0xffb0, 0xae30, 0xfee7, 'e7810a71-73ae-499d-8c15-faa9aef0c3f2', '49535343-fe7d-4ae5-8fa9-9fafd205e455', '6e400001-b5a3-f393-e0a9-e50e24dcca9e'];
  const NO_BLUETOOTH = 'This browser can’t use Bluetooth. Open this page in the Chrome app on Android, or in Chrome on a Mac. iPhones can’t do it.';
  /** Browsers report several different problems under the same error name. Each one needs its own next step on screen. */
  function whyNot(e, picked) {
    const m = String(e && e.message || e);
    if (picked) return e.name === 'NotFoundError' ? 'Connected, but this device has no scanner channel. Pick a different one from the list.' : 'Found the scanner, but it wouldn’t connect. Unplug it for 10 seconds, plug it back in, and try again. (' + m + ')';
    if (/adapter/i.test(m)) return 'Bluetooth looks turned off. Turn it on, then tap Connect again.';
    if (/globally disabled|permissions? policy|permission/i.test(m) || e.name === 'SecurityError' || e.name === 'NotAllowedError') return 'Bluetooth is blocked for this page. Allow Nearby devices for Chrome in your phone’s settings, then try again. (' + m + ')';
    if (e.name === 'NotFoundError') return 'No scanner was picked. If it wasn’t in the list, open “Scanner not in the list?” below.';
    return m;
  }
  class Bluetooth {
    async open() {
      if (!navigator.bluetooth) throw new Error(NO_BLUETOOTH);
      try { this.device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES }); } catch (e) { throw new Error(whyNot(e, false)); }
      let services;
      try { services = await (await this.join()).getPrimaryServices(); } catch (e) { throw new Error(whyNot(e, true)); }
      this.device.addEventListener('gattserverdisconnected', () => this.onClose && this.onClose());
      for (const s of services) {
        const cs = await s.getCharacteristics(), rx = cs.find(c => c.properties.notify || c.properties.indicate), tx = cs.find(c => c.properties.write || c.properties.writeWithoutResponse);
        if (rx && tx) { this.rx = rx; this.tx = tx; break; }
      }
      if (!this.rx) throw new Error('Connected, but this device has no data channel. It may not be the scanner.');
      const text = new TextDecoder();
      this.rx.addEventListener('characteristicvaluechanged', e => this.onData && this.onData(text.decode(e.target.value)));
      await this.rx.startNotifications(); await sleep(300);
    }
    /** The first try often fails on Android, so this tries twice. A try that hangs is dropped after 15 seconds. */
    async join() {
      const once = () => { let timer; return Promise.race([this.device.gatt.connect(), new Promise((_, no) => { timer = setTimeout(() => no(new Error('no answer in 15 seconds')), 15000); })]).finally(() => clearTimeout(timer)); };
      try { return await once(); } catch (e) { this.device.gatt.disconnect(); await sleep(800); return once(); }
    }
    async write(s) {
      const b = new TextEncoder().encode(s);
      for (let i = 0; i < b.length; i += 20) { 
        const part = b.slice(i, i + 20), fast = this.fast || !this.tx.properties.write;
        const sent = (fast ? this.tx.writeValueWithoutResponse(part) : this.tx.writeValueWithResponse(part)).then(() => true);
        // Some clones never confirm a write. After one like that, stop waiting for confirmations.
        if (!await Promise.race([sent, sleep(2000).then(() => false)]) && this.tx.properties.writeWithoutResponse) this.fast = true;
      }
    }
    close() { this.device && this.device.gatt.connected && this.device.gatt.disconnect(); }
  }

  // Pretend car. Standard readings are made up. The Lexus-only replies are ones logged from other IS cars (OBDb, CC BY-SA 4.0).
  const LOGGED = { '7E0 21C1': '61C1555345333023203255524753450880417A0100', '7E1 2182': '61825C80', '7E0 2151': '6151000002AE0103FF804973734444081E181401E300167EA38D938193804C0000', '7E0 2137': '61376968827D7FA07FA807AD006F2917008400', '7E0 2125': '61250000008000020400', '7E0 2145': '614501000000000001000000000102380000AE0080', '7E0 2141': '61412E6829522500002BED295225762522000E09AC',
    '7C0 2113': '611386', '7C0 2141': '614114', '7C0 2129': '612940', '7C4 2121': '61217C', '7C4 214B': '614B9D', '7C4 2153': '61534D', '7B0 221006': '6210066A00', '750 222021': '6220210301040200', '750 221005': '62100500A100A300A3009E0000', '750 221004': '6210043D3D3D3E00' };
  class Demo {
    constructor() { this.start = Date.now(); this.running = true; }
    async open() {}
    write(s) { const c = s.trim(); if (c) this.timer = setTimeout(() => this.onData && this.onData(this.reply(c) + '\r\r>'), 25); }
    close() { this.onClose && this.onClose(); }
    data(pid) {
      const on = this.running, t = on ? (Date.now() - this.start) / 1000 : 0, warm = Math.min(1, t / 240), wob = (n, p) => n * Math.sin(t / p), c = x => Math.round(x + 40);
      const two = n => [n >> 8 & 255, n & 255], n = Math.round;
      return { '0C': two(on ? n((1250 - 600 * warm + wob(12, 1.7)) * 4) : 0), '0D': [0], '04': [n(70 + wob(5, 4))], '05': [c(52 + 38 * warm)], '0F': [c(33)], '46': [c(14)], '0E': [n((10 + wob(2, 3) + 64) * 2)], '03': [on ? (t > 20 ? 2 : 1) : 0, 0],
        '06': [n(128 + wob(4, 5))], '07': [130], '08': [n(128 + wob(3, 6))], '09': [129], '10': two(on ? n(620 + wob(30, 3)) : 0), '11': [37], '23': two(n(400 + wob(10, 4))), '2F': [200], '42': two(n((on ? 13650 : 12150) + wob(40, 7))), '43': two(36), '44': two(32768),
        '34': [...two(n(32700 + wob(200, 2))), 128, 0], '38': [...two(n(32750 + wob(200, 2.4))), 128, 0], '3C': two(n((430 + 90 * warm + 40) * 10)), '3D': two(n((431 + 90 * warm + 40) * 10)), '3E': two(n((230 + 200 * warm + 40) * 10)), '3F': two(n((232 + 200 * warm + 40) * 10)),
        '62': [on ? 133 : 125], '63': two(667), '8E': [134], '15': [n(130 + wob(12, 5)), 255], '19': [n(128 + wob(12, 6)), 255], '33': [97], '1F': two(n(t)), '4E': two(24000), '21': two(0), '31': two(20000), '30': [255], 'A6': [0, 3, 13, 64], '9D': on ? [0, 19, 0, 19] : [0, 0, 0, 0], '9E': two(on ? 96 : 0), '53': two(19390) }[pid];
    }
    reply(c) {
      if (c === 'ATI') return 'ELM327 v1.5'; if (c === 'ATRV') return '13.4V'; if (c.startsWith('ATSH')) { this.to = c.slice(4); return 'OK'; } if (c.startsWith('AT')) return 'OK';
      const hex = b => b.map(x => x.toString(16).toUpperCase().padStart(2, '0')).join('');
      if (/^01[02468A]0$/.test(c)) {
        const base = parseInt(c.slice(2), 16), bits = [0, 0, 0, 0];
        for (let i = 0; i < 32; i++) { const pid = (base + i + 1).toString(16).toUpperCase().padStart(2, '0'); if (this.data(pid) || (i === 31 && base < 0xA0)) bits[i >> 3] |= 128 >> (i & 7); }
        return '41' + c.slice(2) + hex(bits);
      }
      if (c.startsWith('01')) { const d = this.data(c.slice(2)); return d && this.to === '7E0' ? '41' + c.slice(2) + hex(d) : 'NO DATA'; }
      if (/^(03|07|0A)$/.test(c)) return { '03': '4300', '07': '4700', '0A': '4A00' }[c];
      const lists = { '0600': '460080000001', '0620': '462080000001', '0640': '464000000001', '0660': '466000000001', '0680': '468000000001', '06A0': '46A07F800000' };
      if (lists[c]) return lists[c];
      if (c === '0601') return this.long('4601810B00780000FFFF');
      if (c === '0621') return this.long('462180840010000000FF');
      if (/^06A[2-9]$/.test(c)) return this.long('46' + c.slice(2) + '0B2400000000FFFF' + c.slice(2) + '0C2400000000FFFF');
      const l = LOGGED[this.to + ' ' + c]; return l ? this.long(l) : 'NO DATA';
    }
    /** Prints long answers the way the black clone does: in pieces, saying 27 bytes when there are more, and never more than 34. */
    long(h) {
      if (h.length <= 14) return h;
      const n = Math.min(27, h.length / 2); h = h.slice(0, 68);
      const out = [n.toString(16).toUpperCase().padStart(3, '0'), '0:' + h.slice(0, 12)];
      for (let i = 12, k = 1; i < h.length; i += 14, k++) out.push((k % 16).toString(16).toUpperCase() + ':' + h.slice(i, i + 14).padEnd(14, '0'));
      return out.join('\r');
    }
  }

  root.SCAN = { NO_BLUETOOTH, whyNot, Guard, Scanner, Bluetooth, Demo, parse, codes, selfTests, sleep };
})(typeof window === 'undefined' ? globalThis : window);
