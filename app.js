// The pages. All text from the car or a saved file goes in as text, never as HTML.
(() => {
  const V = VEHICLE, FIRST = window.FIRST_SCAN, $ = s => document.querySelector(s);
  const el = (tag, props, ...kids) => { const [t, ...c] = tag.split('.'), e = document.createElement(t || 'div'); if (c.length) e.className = c.join(' '); Object.entries(props || {}).forEach(([k, v]) => k in e ? e[k] = v : e.setAttribute(k, v)); e.append(...kids.flat().filter(x => x !== null && x !== undefined && x !== false)); return e; };
  const byId = Object.fromEntries(V.STANDARD.map(r => [r.id, r]));
  const S = { scanner: null, demo: false, has: new Set(), now: {}, codes: null, busy: null, scans: [], trials: {}, rec: null, polling: false };
  const time = t => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const say = (text, info) => { const n = $('#notice'); n.textContent = text || ''; n.className = info ? 'info' : ''; n.hidden = !text; };
  const need = () => el('.row', {}, el('button.go', { onclick: () => connect(false) }, 'Connect the black scanner'), el('button', { onclick: () => connect(true) }, 'Try the demo car'), missing());
  const chrome = () => /Android/.test(navigator.userAgent) && el('p', {}, el('a', { href: 'intent://' + location.host + location.pathname + '#Intent;scheme=https;package=com.android.chrome;end' }, 'Open this page in Chrome'));
  const missing = () => el('details.scan.help', {}, el('summary', {}, el('b', {}, 'Scanner not in the list?')), el('ol', {}, [
    'Open KDT and tap Disconnect. The scanner talks to one app at a time and hides from the others, and KDT reconnects by itself when it opens.',
    'Unplug the scanner for 10 seconds, then plug it back in. Its light should come on.',
    'Turn Bluetooth on, but don’t pair the scanner in the phone’s Bluetooth settings.',
    'On the phone, open Settings, Apps, Chrome, Permissions, and allow Nearby devices. On Android 11 or older, allow Location and turn it on.',
    'Come back here in Chrome and tap Connect. Wait 15 seconds for the list to fill. It should have the same name KDT shows.'].map(x => el('li', {}, x))), chrome());

  // ---------- saved data: scans and recordings, in this browser only ----------
  const db = new Promise((ok, bad) => { const r = indexedDB.open('lexusscan', 1); r.onupgradeneeded = () => { r.result.createObjectStore('scans', { keyPath: 'at' }); r.result.createObjectStore('recordings', { keyPath: 'at' }); r.result.createObjectStore('parts', { autoIncrement: true }).createIndex('rec', 'rec'); }; r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error); });
  const store = async (name, mode, job) => { const d = await db; return new Promise((ok, bad) => { const t = d.transaction(name, mode), r = job(t.objectStore(name)); t.oncomplete = () => ok(r && r.result); t.onerror = t.onabort = () => bad(t.error); }); };
  const save = async (name, x) => { try { await store(name, 'readwrite', s => s.put(x)); return true; } catch (e) { say('This phone couldn’t save the data: ' + (e && e.message || e)); return false; } };
  const download = (name, text, type) => { const a = el('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
  const stamp = t => { const d = new Date(t), p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '_' + p(d.getHours()) + '-' + p(d.getMinutes()); };

  async function keep() { // every few seconds, so a crash loses seconds and not the recording
    const r = S.rec; if (!r || !r.fresh.length) return;
    const rows = r.fresh; r.fresh = []; r.count += rows.length;
    if (await save('parts', { rec: r.at, rows })) await save('recordings', { at: r.at, demo: r.demo, end: Date.now(), count: r.count });
  }
  setInterval(keep, 5000); addEventListener('pagehide', keep);

  // ---------- connection ----------
  async function connect(demo) {
    if (S.scanner || S.connecting) return;
    say(''); S.connecting = true; status('Connecting');
    // The demo talks to no car, so it may show the Lexus-only reads. A real scanner gets only the ones Ken approved.
    const link = demo ? new SCAN.Demo() : new SCAN.Bluetooth();
    const guard = new SCAN.Guard(demo ? V.TRIALS.map(t => ({ ...t, approved: true })) : V.TRIALS);
    try {
      await link.open();
      const sc = new SCAN.Scanner(link, guard);
      sc.onLost = () => { if (S.scanner === sc) { drop(); say('The scanner disconnected. The recording up to here is saved.'); } };
      S.link = link; S.has = await sc.connect(); S.scanner = sc; S.demo = demo; S.now = {}; S.trials = {}; S.codes = null;
      S.rec = { at: Date.now(), demo, fresh: [], count: 0 };
      try { S.lock = await navigator.wakeLock.request('screen'); } catch (e) {}
      const t = S.has.has('0163') ? await sc.ask('7E0', '0163') : null;
      if (t && t.bytes[0] === 0x41 && t.bytes.length >= 4) { const nm = t.bytes[2] * 256 + t.bytes[3]; if (nm !== V.referenceTorque) say('This may not be the Lexus. It stores a reference torque of ' + nm + ' N·m, and an IS 500 stores ' + V.referenceTorque + '.'); }
      status(demo ? 'Demo car, made-up numbers' : 'Connected, recording'); poll();
    } catch (e) { link.onClose = null; link.close(); S.scanner = null; S.connecting = false; say(e.message); status('Not connected'); } // the flag goes first, or the Connect button stays dead
    S.connecting = false; draw();
  }
  function drop() { keep(); S.rec = null; S.scanner = null; S.busy = null; S.lock && S.lock.release().catch(() => {}); status('Not connected'); draw(); }
  function disconnect() { const l = S.link; S.scanner = null; l.onClose = null; l.close(); drop(); }
  const status = t => { $('#status').textContent = t; const b = $('#connect'); b.textContent = S.scanner ? 'Disconnect' : 'Connect'; b.disabled = !!S.connecting && !S.scanner; };
  $('#connect').onclick = () => S.scanner ? disconnect() : connect(false);

  /** Reads whichever gauge is most overdue. Waits while a scan has the scanner. */
  async function poll() {
    const sc = S.scanner, list = V.STANDARD.filter(r => S.has.has(r.request)), last = {};
    while (S.scanner === sc && sc) {
      if (S.busy || !list.length) { await SCAN.sleep(200); continue; }
      const t = Date.now(), r = list.reduce((a, b) => (t - (last[b.id] || 0)) / b.every > (t - (last[a.id] || 0)) / a.every ? b : a);
      last[r.id] = t;
      try { const v = await sc.standard(r); if (v !== null && S.scanner === sc) { S.now[r.id] = { v, t: Date.now() }; S.rec.fresh.push([Date.now() - S.rec.at, r.id, Math.round(v * 1000) / 1000]); } }
      catch (e) { if (sc.lost || S.scanner !== sc) return; await SCAN.sleep(300); }
      if (location.hash === '#live') gauges();
    }
  }
  async function exclusive(name, job) { if (S.busy) return; S.busy = name; say(''); draw(); try { await job(S.scanner); } catch (e) { say(e.message); } S.busy = null; draw(); }

  // ---------- pages ----------
  const rows = (list, tag, cls) => el('ul.list', {}, list.map(([a, b]) => el('li', {}, el('b', {}, a), tag && el('span.tag.' + cls, {}, tag), el('p', {}, b))));
  const text = x => x.id === 'fuel_mode' ? V.FUEL_MODE[x.v] || x.v : x.v.toFixed(byId[x.id].decimals);

  const pages = {
    home() {
      const done = id => S.scans.some(s => s.state === id && !s.demo), approved = V.TRIALS.some(t => t.approved);
      const step = (n, d, state) => el('li', {}, el('b', {}, n), el('span.tag.' + (state === 'Done' ? 'ok' : state === 'Next' ? 'next' : 'dim'), {}, state), el('p', {}, d));
      return [el('h1', {}, V.name), el('p.dim', {}, V.engine), !S.scanner && need(),
        el('h2', {}, 'Where we are'), el('ul.list', {},
          step('Scan every system with the Maddox', 'The Maddox knows how to reach all the modules. The black scanner doesn’t.', FIRST ? 'Done' : 'Kept private'),
          step('Mass scan with the black scanner', 'Everything the engine computer lists, with the key on, just started and at warm idle.', done('off') && done('warm') ? 'Done' : 'Next'),
          step('Lexus-only reads', V.TRIALS.filter(t => t.approved).length + ' are approved and unlocked.' + (V.TRIALS.some(t => !t.approved) ? ' ' + V.TRIALS.filter(t => !t.approved).length + ' more wait for Ken’s OK.' : '') + ' A mass scan reads the approved ones too.', approved ? 'Unlocked' : 'Needs your OK'),
          step('Record a normal drive', 'Standard readings only. Start it parked and leave the phone alone.', 'Later'),
          step('Give KDT a Lexus button', 'Only with readings proven on this car.', 'Later')),
        FIRST && [el('h2', {}, 'What the Maddox found'), el('p.dim', {}, FIRST.when + '. ' + FIRST.how + '.'),
          el('h3', {}, 'Looks normal'), rows(FIRST.normal, 'Normal', 'ok'), el('h2', {}, 'Worth a look'), rows(FIRST.check, 'Check', 'warn'),
          el('h2', {}, 'Still unknown'), rows(FIRST.unknown, 'Unknown', 'dim'), el('h2', {}, 'What the odd results taught us'), rows(FIRST.learned)]];
    },
    live() {
      const list = V.STANDARD.filter(r => S.has.has(r.request)), groups = [...new Set(list.map(r => r.group))];
      const ticks = [0, 1, 2, 3, 4, 5, 6, 7, 8].map(k => { const a = Math.PI * (1.15 - k / 8 * 1.3); return `<text x="${200 + 142 * Math.cos(a)}" y="${206 - 142 * Math.sin(a)}">${k}</text>`; }).join('');
      const dial = el('.tach'); // fixed drawing, no outside text
      dial.innerHTML = `<svg viewBox="0 0 400 290" aria-hidden="true"><g fill="none" stroke-width="16"><path id="track" stroke="var(--track)"/><path id="needle" stroke="var(--blue)"/></g><g font-family="BC" font-size="20" fill="var(--dim)" text-anchor="middle" dominant-baseline="middle">${ticks}</g></svg><b class="num" id="rpm">–</b><small>rpm</small>`;
      setTimeout(gauges);
      return [el('h1', {}, 'Live'), !S.scanner ? [el('p', {}, 'Connect to see every reading the car offers. Recording starts by itself.'), need()] : [dial,
        el('p.dim', {}, S.busy ? 'Paused while the scan runs.' : list.length + ' readings, recording by itself. Keep this page open, because a phone stops it when the screen locks.'),
        groups.map(g => [el('h2', {}, g), el('.gauges', {}, list.filter(r => r.group === g && r.id !== 'rpm').map(r => el('.gauge', { id: 'g-' + r.id, title: r.source }, el('span', {}, r.name), el('b.num', {}, '–'), el('em', {}, r.unit))))])]];
    },
    scans() {
      const last = Object.fromEntries(S.scans.map(s => [s.state, s]));
      return [el('h1', {}, 'Mass scans'), el('p', {}, 'Each scan reads everything the engine computer offers, plus codes and self-tests, with the car in one known state. Comparing two scans shows what moves, which is how the Dakota’s hidden readings were named.'),
        !S.scanner && need(),
        S.busy === 'scan' && el('.scan', { role: 'status' }, el('h3', {}, 'Scanning'), el('p', { id: 'doing' }, 'Starting'), el('progress', { id: 'bar', max: 1, value: 0 }), el('.row', {}, el('button', { onclick: () => { S.stop = true; } }, 'Stop'))),
        SCANS.STATES.map(s => el('details.scan', { open: S.open === s.id, ontoggle: e => { if (e.target.open) S.open = s.id; else if (S.open === s.id) S.open = null; } }, el('summary', {}, el('h3', {}, s.name), el('span.tag.' + (last[s.id] ? 'ok' : 'dim'), {}, last[s.id] ? (last[s.id].demo ? 'Demo, ' : 'Scanned ') + time(last[s.id].at) : 'Not scanned')),
          el('p', {}, s.why), el('ol', {}, s.steps.map(x => el('li', {}, x))), el('small', {}, 'Takes ' + s.minutes + '.'),
          el('.row', {}, el('button.go', { disabled: !S.scanner || !!S.busy, onclick: () => scan(s) }, 'Start scan')))),
        S.scans.length > 0 && results()];
    },
    codes() {
      const c = S.codes;
      return [el('h1', {}, 'Codes'), el('p', {}, 'The black scanner reads engine and transmission codes. ABS, airbag, tire and body codes still need the Maddox. Nothing here can clear a code.'), !S.scanner ? need() : el('.row', {}, el('button.go', { disabled: !!S.busy, onclick: () => exclusive('codes', async sc => { S.codes = await sc.codes(); }) }, S.busy === 'codes' ? 'Reading' : 'Read codes')),
        c && codeTable(c), c && known(c),
        el('h2', {}, 'Known for this model'), el('p.dim', {}, 'From published bulletins. A bulletin covers a model. It doesn’t mean this car has the problem.'),
        el('ul.list', {}, V.KNOWN.map(k => el('li', {}, el('b', {}, k.name), el('span.tag.dim', {}, k.codes.join(', ') || 'No code'), el('p', {}, k.text + ' ', el('a', { href: k.url }, 'Source'), '.'))))];
    },
    more() {
      const have = id => S.has.has(byId[id].request);
      const waiting = V.TRIALS.some(t => !t.approved), ready = t => S.demo || t.approved;
      const group = ok => el('ul.list', {}, V.TRIALS.filter(t => t.approved === ok).map(t => { const r = S.trials[t.id];
        return el('li', {}, el('b', {}, t.name), el('span.tag.' + (ok ? 'ok' : 'warn'), {}, ok ? 'Approved' : 'Needs your OK'), el('p', {}, t.why), el('p', {}, 'How we check it: ' + t.check), el('p', {}, el('code', {}, t.request + ' at ' + t.address), '. Logged IS cars gave: ' + t.logged + '.'),
          r && el('p', {}, outcome(r)), S.scanner && ready(t) && el('.row', {}, el('button', { disabled: !!S.busy, onclick: () => exclusive('trial', async sc => { S.trials[t.id] = await sc.trial(t); }) }, S.demo ? 'Try on the demo car' : 'Read it'))); }));
      return [el('h1', {}, 'More data'), el('p', {}, 'Requests the Maddox can’t send. They come from a public log of other Lexus IS cars. One of those cars names itself USE30 2URGSE with 8 cylinders, which is the IS 500.'),
        S.scanner && el('.row', {}, el('button.go', { disabled: !!S.busy, onclick: () => exclusive('trial', async sc => { for (const t of V.TRIALS.filter(ready)) { try { S.trials[t.id] = await sc.trial(t); } catch (e) { if (sc.lost || /^Stopped/.test(e.message)) throw e; S.trials[t.id] = { state: 'silent', hex: '' }; } draw(); } }) }, S.busy === 'trial' ? 'Reading' : 'Read all approved')),
        el('h2', {}, 'Approved'), el('p.dim', {}, 'Ken approved these on Dec 27 and 29. They only read, one at a time, with the car parked. None has been proven on this car yet. For the tires, brakes, A/C and dash, the scanner changes its own settings and then resets them. Nothing in the car changes.'), group(true),
        waiting && [el('h2', {}, 'Waiting for your OK'), el('p.dim', {}, 'The scanner code refuses these until Ken approves them. Most sit in other computers, so the scanner has to change its own settings to hear them. Nothing in the car changes.'), group(false)],
        el('h2', {}, 'Standard readings'), el('p.dim', {}, (FIRST ? 'The Maddox column is what it showed on Dec 26. ' : '') + 'The black scanner column fills in when you connect.'),
        el('.wide', {}, el('table', {}, el('thead', {}, el('tr', {}, ['Reading', ...(FIRST ? ['Maddox'] : []), 'Black scanner'].map(h => el('th', {}, h)))), el('tbody', {}, V.STANDARD.map(r => el('tr', {}, el('td', {}, r.name), FIRST && el('td', {}, FIRST.readings.includes(r.id) ? 'Shown' : 'Not seen'), el('td', {}, !S.scanner || S.demo ? 'Not tried' : have(r.id) ? 'Offered' : 'Not offered')))))),
        el('p.dim', {}, 'Request data: ', el('a', { href: V.source.url }, V.source.name), ', ' + V.source.license + '.')];
    },
    logs() {
      const box = el('div'); drawLogs(box);
      return [el('h1', {}, 'Logs'), el('p', {}, 'Saved in this browser only. Nothing is uploaded. Download a file and attach it in the Claude app. The VIN is never asked for.'), box];
    },
  };
  const outcome = r => ({ unable: 'This scanner doesn’t know the setting ' + r.hex + ', so it can’t reach that computer.', cut: 'The scanner only passed on ' + r.got + ' bytes of the reply, so no reading is shown. Raw: ' + r.hex + '.', silent: 'No answer. That means unknown, not broken.', refused: 'The car said no: ' + r.reason + '.', odd: 'It answered, but not in the expected form. Raw: ' + r.hex })[r.state] || (r.state === 'doubt' ? 'It answered, but this doesn’t look right, so don’t trust it: ' : 'Answered: ') + r.rows.map(x => x.name + ' ' + (typeof x.value === 'number' ? x.value.toFixed(x.decimals || 0) : x.value) + (x.unit ? ' ' + x.unit : '')).join(', ') + '.';
  const known = c => { const got = Object.values(c).flatMap(k => Object.values(k).flatMap(x => x ? x.list : [])); return V.KNOWN.filter(k => k.codes.some(x => got.includes(x))).map(k => el('p.tag.warn', {}, 'This matches bulletin ' + k.id + '. Show it to the dealer before any work.')); };
  const codeTable = c => el('.wide', {}, el('table', {}, el('thead', {}, el('tr', {}, ['Computer', 'Stored', 'Pending', 'Permanent'].map(h => el('th', {}, h)))), el('tbody', {}, Object.entries(c).map(([n, k]) => el('tr', {}, el('td', {}, n), ['Stored', 'Pending', 'Permanent'].map(x => el('td', {}, !k[x] ? 'No answer (unknown)' : (k[x].list.join(', ') || 'None') + (k[x].cut ? ' (list cut short)' : ''))))))));

  function results() {
    const pick = (key, i) => { const s = el('select', { 'aria-label': key === 'a' ? 'First scan' : 'Second scan', onchange: e => { S[key] = +e.target.value; draw(); } }, S.scans.map(x => el('option', { value: x.at }, (x.demo ? 'Demo: ' : '') + x.stateName + ', ' + time(x.at)))); s.value = S.scans.some(x => x.at === S[key]) ? S[key] : S.scans[i].at; return s; };
    const n = S.scans.length, a = pick('a', Math.max(0, n - 2)), b = pick('b', n - 1), get = s => S.scans.find(x => x.at === +s.value), A = get(a), B = get(b), list = SCANS.compare(A, B), same = A === B;
    const failed = B.tests.flatMap(t => t.list.filter(x => (x.value || x.min || x.max) && (x.value < x.min || x.value > x.max)).map(x => 'monitor ' + t.monitor.toString(16).toUpperCase() + ' test ' + x.test.toString(16).toUpperCase()));
    const lost = B.tests.filter(t => t.cut || t.silent).length;
    const ran = B.tests.reduce((k, t) => k + t.list.filter(x => x.value || x.min || x.max).length, 0);
    const mis = B.tests.filter(t => t.monitor >= 0xA2 && t.monitor <= 0xA9).map(t => [t.monitor - 0xA1, t.list.find(x => x.test === 0x0C)]);
    return [el('h2', {}, same ? 'Results' : 'What changed'), el('.row', {}, a, b), A.demo !== B.demo && el('p.tag.warn', {}, 'One of these is the demo car, so this comparison means nothing.'),
      el('p', {}, same ? list.length + ' readings.' : list.filter(x => x.changed).length + ' of ' + list.length + ' readings changed.', ' Self-tests: ' + ran + ' have run, ' + (failed.length ? 'outside their limits: ' + failed.join(', ') : 'all inside the car’s own limits') + '.', lost > 0 && ' ' + lost + ' more were cut short or didn’t answer, so those are unknown.'),
      mis.length > 0 && el('p', {}, 'Misfires last trip: ' + mis.map(([c, x]) => 'cylinder ' + c + ': ' + (x ? x.value : 'unknown')).join(', ') + '.'),
      codeTable(B.codes),
      el('.wide', {}, el('table', {}, el('thead', {}, el('tr', {}, (same ? ['Reading', 'Value'] : ['Reading', 'First', 'Second']).map(h => el('th', {}, h)))), el('tbody', {}, list.map(x => el('tr', { style: same || x.changed ? '' : 'color:var(--dim)' }, el('td', {}, x.name), !same && el('td.num', {}, x.before), el('td.num', {}, x.after)))))),
      el('.row', {}, el('button', { onclick: () => download('lexus-scans_' + stamp(Date.now()) + '.json', JSON.stringify({ format: 'lexusscan-scans-1', car: V.name, scans: S.scans }, null, 1), 'application/json') }, 'Download all scans'))];
  }
  const scan = s => { S.stop = false; return exclusive('scan', async sc => {
    if (S.demo) { S.link.running = s.running; S.link.start = Date.now() - (s.warm ? 3e5 : 0); }
    try {
      const r = await SCANS.run(sc, s, S.has, V, (what, i, n) => { const d = $('#doing'); if (d) { d.textContent = what; $('#bar').max = n; $('#bar').value = i; } }, () => S.stop);
      r.demo = S.demo; S.scans.push(r); S.a = S.scans.length > 1 ? S.scans[S.scans.length - 2].at : r.at; S.b = r.at; S.open = null; await save('scans', r);
    } finally { if (S.demo && S.link) S.link.running = true; }
  }); };

  function gauges() {
    const x = S.now.rpm, t = Date.now(), arc = to => { const p = f => { const a = Math.PI * (1.15 - f * 1.3); return [200 + 175 * Math.cos(a), 206 - 175 * Math.sin(a)]; }, [a, b] = p(0), [c, d] = p(to); return `M${a} ${b}A175 175 0 ${to > 1 / 1.3 ? 1 : 0} 1 ${c} ${d}`; };
    if (!$('#rpm')) return;
    $('#track').setAttribute('d', arc(1)); $('#needle').setAttribute('d', arc(Math.max(0.002, Math.min(1, (x ? x.v : 0) / 8000)))); $('#rpm').textContent = x ? Math.round(x.v) : '–';
    for (const [id, n] of Object.entries(S.now)) { const g = $('#g-' + id); if (g) { g.querySelector('.num').textContent = text({ id, ...n }); g.classList.toggle('old', t - n.t > Math.max(6000, byId[id].every * 4)); } }
  }
  async function drawLogs(box) {
    await keep(); let list = []; try { list = (await store('recordings', 'readonly', s => s.getAll())).reverse(); } catch (e) {}
    box.replaceChildren(list.length ? el('ul.list', {}, list.map(r => el('li', {}, el('b', {}, (r.demo ? 'Demo: ' : '') + time(r.at)), el('span.tag', {}, Math.max(1, Math.round((r.end - r.at) / 60000)) + ' min'), el('p', {}, r.count + ' readings'), el('.row', {}, el('button', { onclick: () => csv(r) }, 'Download CSV'))))) : el('p.dim', {}, 'No recordings yet. One starts every time you connect.'));
  }
  /** One row per second. A blank cell means no new reading in that second, never a repeated old one. */
  async function csv(r) {
    const parts = await store('parts', 'readonly', s => s.index('rec').getAll(r.at)), all = parts.flatMap(p => p.rows), cols = V.STANDARD.filter(x => all.some(y => y[1] === x.id)), sec = new Map();
    for (const [t, id, v] of all) { const s = Math.floor(t / 1000); if (!sec.has(s)) sec.set(s, {}); sec.get(s)[id] = id === 'fuel_mode' ? V.FUEL_MODE[v] || v : v; }
    const q = s => /[",\n]/.test(s) ? '"' + String(s).replace(/"/g, '""') + '"' : s;
    download((r.demo ? 'demo_' : '') + 'lexus_' + stamp(r.at) + '.csv', [['Seconds', ...cols.map(c => c.name + (c.unit ? ' (' + c.unit + ')' : ''))], ...[...sec].map(([s, o]) => [s, ...cols.map(c => o[c.id] ?? '')])].map(l => l.map(q).join(',')).join('\n'), 'text/csv');
  }

  const draw = () => { const h = location.hash.slice(1) || 'home', p = pages[h] ? h : 'home'; $('#page').replaceChildren(...[pages[p]()].flat(9).filter(x => x)); document.querySelectorAll('nav a').forEach(a => a.hash === '#' + p ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')); };
  addEventListener('hashchange', () => { draw(); scrollTo(0, 0); });
  document.addEventListener('visibilitychange', async () => { if (!document.hidden && S.scanner) try { S.lock = await navigator.wakeLock.request('screen'); } catch (e) {} });
  store('scans', 'readonly', s => s.getAll()).then(x => { S.scans = x; draw(); }).catch(() => say('This browser won’t save scans or recordings here. A private window can cause that.'));
  draw();
  if (!navigator.bluetooth) say(SCAN.NO_BLUETOOTH);
})();
