// Mass scans: ask the car for everything it will read out, once, in a known state. Then compare states to see what moves.
(function (root) {
  const STATES = [
    { id: 'off', name: 'Key on, engine off', running: false, minutes: 'about 2 minutes', why: 'Shows stored values and what every sensor reads with nothing moving. Best first thing in the morning.',
      steps: ['Park, with the parking brake on.', 'Foot off the brake. Press the start button until the dash lights up fully. The engine stays off.', 'Turn the headlights, fan and radio off.'] },
    { id: 'start', name: 'Just started', running: true, minutes: 'about 2 minutes', why: 'Catches the cold-start fuel and timing before the engine warms up.',
      steps: ['Park outside, with the parking brake on.', 'Foot on the brake and press the start button once.', 'Let go of the brake, stay in P, and tap Start scan right away.'] },
    { id: 'warm', name: 'Warm idle', running: true, warm: true, minutes: 'about 2 minutes', why: 'The baseline that matters most. Fuel trims only mean something here.',
      steps: ['Park outside, with the parking brake on.', 'Let it idle in P until the coolant is over 170 °F.', 'Turn the A/C off and keep your foot off the gas.'] },
    { id: 'load', name: 'Warm idle, everything on', running: true, warm: true, minutes: 'about 2 minutes', why: 'Compared with warm idle, it shows how the engine and charging handle extra load.',
      steps: ['Do this right after the warm idle scan.', 'Turn on the A/C, headlights, rear defroster and fan on high.', 'Stay in P, foot off the gas.'] },
    { id: 'after', name: 'Engine off after a drive', running: false, minutes: 'about 2 minutes', why: 'Counters and learned values that changed show what a drive does to them.',
      steps: ['Park, turn the engine off.', 'Foot off the brake. Press the start button until the dash lights up fully.', 'Scan before the engine cools down.'] },
  ];

  /** Runs one scan. Stops if the car isn't in the state that was picked, or starts to move. */
  async function run(scanner, state, has, V, progress = () => {}, stop = () => false) {
    const at = Date.now(), items = [];
    const value = async id => { const r = V.STANDARD.find(x => x.id === id), v = await scanner.standard(r); return v; };
    const rpm = await value('rpm'), speed = await value('speed');
    if (rpm === null || speed === null) throw new Error('The car didn’t give its engine speed and road speed, so the scan didn’t start.');
    if (speed > 0) throw new Error('Scans only run while the car is parked.');
    if (state.running && rpm < 300) throw new Error('This scan needs the engine running, and it reads 0 rpm.');
    if (!state.running && rpm > 0) throw new Error('This scan needs the engine off, and it reads ' + Math.round(rpm) + ' rpm.');
    if (state.warm) { const c = await value('coolant'); if (c !== null && c < 170) throw new Error('The coolant is only ' + Math.round(c) + ' °F. Wait until it’s over 170 °F.'); }
    const known = new Map(V.STANDARD.map(r => [r.request, r])), list = [...has].filter(r => parseInt(r.slice(2), 16) % 32).sort();
    const trials = V.TRIALS.filter(t => scanner.guard.trials.includes(t.address + ' ' + t.request));
    const total = list.length + trials.length;
    for (const [i, request] of list.entries()) {
      if (stop()) throw new Error('Scan stopped. Nothing was saved.');
      progress(known.has(request) ? known.get(request).name : 'Request ' + request, i, total);
      if (i % 10 === 9 && await value('speed') > 0) throw new Error('The car started moving, so the scan stopped.');
      const def = known.get(request);
      let r; try { r = await scanner.ask('7E0', request); } catch (e) { if (scanner.lost) throw e; r = { bytes: [], silent: true }; }
      const ok = r.bytes[0] === 0x41, d = r.bytes.slice(2), hex = d.map(b => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
      items.push({ request, id: def ? def.id : request, name: def ? def.name : 'Request ' + request, unit: def ? def.unit : '', decimals: def ? def.decimals : 0, group: def ? def.group : 'Not decoded yet', hex: ok ? hex : '', ...(r.cut && { cut: true }), value: ok && def && d.length >= def.bytes ? def.decode(d) : null });
    }
    progress('Trouble codes', total, total);
    const codes = await scanner.codes();
    const tests = await scanner.tests((i, n) => progress('Self-test ' + (i + 1) + ' of ' + n, total, total));
    // Last, so that everything standard is already in hand.
    for (const [i, t] of trials.entries()) {
      if (stop()) throw new Error('Scan stopped. Nothing was saved.');
      progress(t.name, list.length + i, total);
      let r; try { r = await scanner.trial(t); } catch (e) { if (scanner.lost || /^Stopped/.test(e.message)) throw e; r = { state: 'silent', hex: '' }; } // one missed answer doesn't end the scan
      if (!r.rows || !r.rows.length) items.push({ request: t.request, id: t.id, name: t.name, unit: '', decimals: 0, group: 'Lexus-only', hex: r.hex, value: null, note: r.state, ...(r.cut && { cut: true }) });
      else r.rows.forEach((x, k) => items.push({ request: t.request, id: t.id + k, name: x.name, unit: x.unit || '', decimals: x.decimals || 0, group: 'Lexus-only', hex: k ? '' : r.hex, value: x.value, note: r.state }));
    }
    return { at, state: state.id, stateName: state.name, items, codes, tests };
  }

  const show = x => x.value === null || x.value === undefined ? (x.hex ? x.hex + (x.cut ? ' (incomplete)' : '') : 'no answer') : typeof x.value === 'string' ? x.value : x.id === 'fuel_mode' ? root.VEHICLE.FUEL_MODE[x.value] || String(x.value) : x.value.toFixed(x.decimals) + (x.unit ? ' ' + x.unit : '');
  /** Two scans side by side: what changed first, and by how much. */
  function compare(a, b) {
    const old = new Map(a.items.map(x => [x.id, x]));
    return b.items.map(x => { const o = old.get(x.id); return { name: x.name, group: x.group, before: o ? show(o) : 'not read', after: show(x), changed: !o || show(o) !== show(x) }; }).sort((p, q) => q.changed - p.changed);
  }
  root.SCANS = { STATES, run, compare, show };
})(typeof window === 'undefined' ? globalThis : window);
