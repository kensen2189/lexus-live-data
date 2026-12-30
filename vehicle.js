// Everything LexusScan knows about the car: what it may ask, how to read the answers, and how sure we are.
// To add or correct a reading, edit this file. Nothing else needs to change.
(function (root) {
  const F = c => c * 1.8 + 32, PSI = 0.145038, MI = 0.621371;
  const w = (d, i = 0) => d[i] * 256 + d[i + 1];
  const pct = d => d[0] * 100 / 255, trim = d => (d[0] - 128) * 100 / 128, temp = d => F(d[0] - 40);
  const cat = d => F(w(d) / 10 - 40), lambda = d => w(d) / 32768;

  // Standard OBD2 readings, the same on every car. [request, id, name, unit, decimals, group, seconds between reads, bytes, decode, source]
  const STANDARD = [
    ['010C', 'rpm', 'Engine speed', 'rpm', 0, 'Engine', 0.5, 2, d => w(d) / 4],
    ['010D', 'speed', 'Vehicle speed', 'mph', 0, 'Engine', 0.5, 1, d => d[0] * MI],
    ['0104', 'load', 'Engine load', '%', 0, 'Engine', 1.5, 1, pct],
    ['0143', 'load_abs', 'Absolute load', '%', 1, 'Engine', 3, 2, d => w(d) * 100 / 255],
    ['010E', 'timing', 'Ignition timing', '°', 1, 'Engine', 1.5, 1, d => d[0] / 2 - 64],
    ['011F', 'run_time', 'Time since start', 's', 0, 'Engine', 10, 2, d => w(d)],
    ['0162', 'torque', 'Actual torque', '%', 0, 'Engine', 1.5, 1, d => d[0] - 125, 'Percent of the reference torque'],
    ['018E', 'friction', 'Engine friction', '%', 0, 'Engine', 10, 1, d => d[0] - 125, 'Torque the engine uses to turn itself'],
    ['0163', 'torque_ref', 'Reference torque', 'lb-ft', 0, 'Engine', 60, 2, d => w(d) * 0.737562, 'A fixed number stored in the engine computer. An IS 500 stores 667 N·m, which is 492 lb-ft'],
    ['0105', 'coolant', 'Coolant temp', '°F', 0, 'Temperatures', 3, 1, temp],
    ['010F', 'intake', 'Intake air temp', '°F', 0, 'Temperatures', 5, 1, temp],
    ['0146', 'outside', 'Outside air temp', '°F', 0, 'Temperatures', 30, 1, temp],
    ['013C', 'cat11', 'Catalyst temp, bank 1 front', '°F', 0, 'Temperatures', 5, 2, cat],
    ['013D', 'cat21', 'Catalyst temp, bank 2 front', '°F', 0, 'Temperatures', 5, 2, cat],
    ['013E', 'cat12', 'Catalyst temp, bank 1 rear', '°F', 0, 'Temperatures', 5, 2, cat],
    ['013F', 'cat22', 'Catalyst temp, bank 2 rear', '°F', 0, 'Temperatures', 5, 2, cat],
    ['0103', 'fuel_mode', 'Fuel control', '', 0, 'Fuel', 5, 2, d => d[0], 'Closed loop means the engine is correcting its fuel from the oxygen sensors'],
    ['0106', 'stft1', 'Short fuel trim, bank 1', '%', 1, 'Fuel', 1.5, 1, trim],
    ['0107', 'ltft1', 'Long fuel trim, bank 1', '%', 1, 'Fuel', 5, 1, trim],
    ['0108', 'stft2', 'Short fuel trim, bank 2', '%', 1, 'Fuel', 1.5, 1, trim],
    ['0109', 'ltft2', 'Long fuel trim, bank 2', '%', 1, 'Fuel', 5, 1, trim],
    ['0123', 'rail', 'Fuel rail pressure', 'psi', 0, 'Fuel', 1.5, 2, d => w(d) * 10 * PSI],
    ['0144', 'lambda_cmd', 'Commanded air/fuel', 'λ', 2, 'Fuel', 3, 2, lambda],
    ['012F', 'fuel_level', 'Fuel level', '%', 0, 'Fuel', 30, 1, pct],
    ['019D', 'fuel_rate', 'Fuel use', 'g/s', 2, 'Fuel', 3, 4, d => w(d) / 50],
    ['0110', 'maf', 'Air flow', 'g/s', 1, 'Air and throttle', 1, 2, d => w(d) / 100],
    ['0111', 'throttle', 'Throttle', '%', 0, 'Air and throttle', 1, 1, pct],
    ['0145', 'throttle_rel', 'Relative throttle', '%', 0, 'Air and throttle', 3, 1, pct],
    ['0147', 'throttle_b', 'Throttle sensor B', '%', 0, 'Air and throttle', 3, 1, pct],
    ['014C', 'throttle_cmd', 'Commanded throttle', '%', 0, 'Air and throttle', 3, 1, pct],
    ['0149', 'pedal_d', 'Gas pedal sensor D', '%', 0, 'Air and throttle', 3, 1, pct],
    ['014A', 'pedal_e', 'Gas pedal sensor E', '%', 0, 'Air and throttle', 3, 1, pct],
    ['0133', 'baro', 'Outside air pressure', 'kPa', 0, 'Air and throttle', 30, 1, d => d[0]],
    ['0134', 'afr1', 'Front air/fuel sensor, bank 1', 'λ', 2, 'Oxygen sensors', 2, 4, lambda],
    ['0138', 'afr2', 'Front air/fuel sensor, bank 2', 'λ', 2, 'Oxygen sensors', 2, 4, lambda],
    ['0124', 'afrv1', 'Front air/fuel sensor, bank 1 (by voltage)', 'λ', 2, 'Oxygen sensors', 4, 4, lambda],
    ['0128', 'afrv2', 'Front air/fuel sensor, bank 2 (by voltage)', 'λ', 2, 'Oxygen sensors', 4, 4, lambda],
    ['0115', 'o2b1', 'Rear oxygen sensor, bank 1', 'V', 2, 'Oxygen sensors', 2, 2, d => d[0] / 200],
    ['0119', 'o2b2', 'Rear oxygen sensor, bank 2', 'V', 2, 'Oxygen sensors', 2, 2, d => d[0] / 200],
    ['0142', 'volts', 'Voltage at the engine computer', 'V', 2, 'Electrical', 1.5, 2, d => w(d) / 1000],
    ['012E', 'purge', 'Fuel vapor purge', '%', 0, 'Emissions', 5, 1, pct],
    ['0153', 'tank', 'Fuel tank vapor pressure', 'kPa', 1, 'Emissions', 10, 2, d => w(d) / 200],
    ['019E', 'exhaust', 'Exhaust flow', 'kg/h', 1, 'Emissions', 3, 2, d => w(d) / 5],
    ['0121', 'mil_miles', 'Miles with check engine light on', 'mi', 0, 'Emissions', 60, 2, d => w(d) * MI],
    ['0131', 'clear_miles', 'Miles since codes were cleared', 'mi', 0, 'Emissions', 60, 2, d => w(d) * MI],
    ['014E', 'clear_time', 'Engine hours since codes were cleared', 'h', 1, 'Emissions', 60, 2, d => w(d) / 60],
    ['0130', 'warmups', 'Warm-ups since codes were cleared', '', 0, 'Emissions', 60, 1, d => d[0]],
    ['01A6', 'odometer', 'Odometer', 'mi', 0, 'Emissions', 60, 4, d => (d[0] * 16777216 + d[1] * 65536 + w(d, 2)) / 10 * MI],
  ].map(([request, id, name, unit, decimals, group, every, bytes, decode, source]) => ({ request, id, name, unit, decimals, group, every: every * 1000, bytes, decode, source: source || 'Standard OBD2 reading' }));

  const FUEL_MODE = { 0: 'Off', 1: 'Open loop', 2: 'Closed loop', 4: 'Open loop, load', 8: 'Open loop, fault', 16: 'Closed loop, fault' };


  // Lexus-only reads. "approved" is Ken's OK, given in the project chat and then set here. Until it is true, the scanner code
  // refuses to send the request. "logged" is what the public log holds.
  // "bytes" is the length of the whole reply, counting the two that repeat the request.
  const range = (n, a, b) => n >= a && n <= b;
  const TRIALS = [
    { id: 'engine_id', approved: true, address: '7E0', request: '21C1', bytes: 21, name: 'Engine and chassis name', why: 'Proves which engine this is, straight from its own computer.',
      check: 'Should say USE30, 2URGSE and 8 cylinders.', logged: 'USE30 2URGSE, 8 cylinders',
      read: d => { const t = String.fromCharCode(...d.slice(0, 13).map(c => c > 32 && c < 127 ? c : 32)); return [{ name: 'Chassis and engine', value: t.replace('#', '').replace(/\s+/g, ' ').trim() }, { name: 'Cylinders', value: d[13], bad: d[13] !== 8 }]; } },
    { id: 'trans_temp', approved: true, address: '7E1', request: '2182', bytes: 4, name: 'Transmission fluid temperature', why: 'The Maddox can show this once. This records it live, for a whole drive.',
      check: 'Compare with the Maddox service check, taken a minute apart.', logged: '55 to 223 °F',
      read: d => [{ name: 'Transmission fluid', value: F(w(d) / 256 - 40), unit: '°F', decimals: 1, bad: !range(F(w(d) / 256 - 40), -40, 300) }] },
    { id: 'oil_temp', approved: true, address: '7E0', request: '2151', bytes: 33, name: 'Engine oil temperature', why: 'Not on the Maddox list. Shows when the V8 is warm enough to be driven hard. The same reply holds the cam timing oil temperature.',
      check: 'After a night parked it should match the outside air. It then warms more slowly than the coolant.', logged: '54 to 207 °F',
      read: d => [{ name: 'Engine oil', value: F(d[9] - 40), unit: '°F', decimals: 0, bad: !range(d[9] - 40, -39, 150) }, { name: 'Cam timing oil', value: F(d[7] - 40), unit: '°F', decimals: 0, bad: !range(d[7] - 40, -39, 150) }] },
    { id: 'knock', approved: true, address: '7E0', request: '2137', bytes: 19, name: 'Knock learning and battery history', why: 'Shows whether the engine has learned to back off its timing, which can be an early sign of poor fuel or carbon. It also shows how far the car has gone since its battery was last disconnected.',
      check: 'Start temperatures should match the outside air after a night parked. The rest has no check yet.', logged: 'a learned value of 19.9 to 24.6°',
      read: d => [{ name: 'Knock learned value', value: w(d, 2) / 32 - 1024, unit: '°', decimals: 1, bad: !range(w(d, 2) / 32 - 1024, 0, 40) },
        { name: 'Knock correction right now', value: w(d, 6) * 2048 / 65535 - 1024, unit: '°', decimals: 1, bad: !range(w(d, 6) * 2048 / 65535 - 1024, -20, 5) },
        { name: 'Coolant at last start', value: F(d[0] * 531 / 850 - 40), unit: '°F', decimals: 0 }, { name: 'Air at last start', value: F(d[1] * 0.625 - 40), unit: '°F', decimals: 0 },
        { name: 'Miles since battery was disconnected', value: w(d, 12) * MI, unit: 'mi', decimals: 0 }] },
    { id: 'gear', approved: true, address: '7E0', request: '2125', bytes: 10, name: 'Shift lever and brake pedal', why: 'Tells Park from a red light, so a recording can label itself.',
      check: 'In Park it must say Park. Press the brake and only the brake line should change.', logged: 'Park, Neutral and Drive, with the brake on and off',
      read: d => { const g = [['Park', 128], ['Reverse', 64], ['Neutral', 32], ['Drive', 16]].filter(x => d[3] & x[1]).map(x => x[0]); return [{ name: 'Lever', value: g.length === 1 ? g[0] : 'Unclear', bad: g.length !== 1 }, { name: 'Brake pedal', value: d[0] & 4 ? 'Pressed' : 'Released' }]; } },
    // The published layout has four cylinders. The V8's reply is longer. Eight slots and then a total fit two logged replies, but the cylinder order is not proven.
    { id: 'misfires', approved: true, address: '7E0', request: '2145', bytes: 21, name: 'Misfire counts, Lexus version', why: 'The black scanner can cut the standard misfire test short, which leaves some cylinders unknown. This reply is short enough to fit whole.',
      check: 'Compare with the standard misfire test for the cylinders that did come through. Until that matches, nobody knows which slot is which cylinder.', logged: '0 in most slots and a total of 0 to 3',
      read: d => [...[...d.slice(3, 11)].map((n, i) => ({ name: 'Slot ' + (i + 1), value: n })), { name: 'Likely total', value: d[11] }] },
    { id: 'throttle', approved: true, address: '7E0', request: '2141', bytes: 21, name: 'Throttle motor and position', why: 'Lexus has a bulletin about this throttle body. This shows if the throttle goes where it is told.',
      check: 'At idle the two position readings should stay within a few hundredths of a volt.', logged: 'told and actual the same or within 0.02 V, and 0.1 to 1.0 amps',
      read: d => [{ name: 'Throttle told to go to', value: d[4] * 5 / 256, unit: 'V', decimals: 2 }, { name: 'Throttle is at', value: d[11] * 5 / 256, unit: 'V', decimals: 2 }, { name: 'Throttle motor current', value: d[17] * 5 / 64, unit: 'A', decimals: 2 }] },

    // Other computers. "reply" is the address each one answers from, and "ext" the extra address byte the tire computer wants.
    // Logged on 2023 to 2025 IS cars. Not proven on an IS 500.
    { id: 'dash_volts', approved: true, address: '7C0', reply: '7C8', request: '2113', bytes: 3, name: 'Battery voltage at the dash', why: 'The simplest test that the scanner can reach another computer.',
      check: 'Should be within about half a volt of the engine computer’s voltage.', logged: '11.6 to 13.7 V',
      read: d => [{ name: 'Voltage at the dash', value: d[0] / 10, unit: 'V', decimals: 1, bad: !range(d[0] / 10, 8, 16) }] },
    { id: 'oil_reset', approved: true, address: '7C0', reply: '7C8', request: '2141', bytes: 3, name: 'Miles since the oil reminder was reset', why: 'Service history the Maddox does not show.',
      check: 'Compare with the last oil change sticker or receipt.', logged: '300 to 2,700 miles',
      read: d => [{ name: 'Since the oil reminder was reset', value: d[0] * 100, unit: 'mi', decimals: 0 }] },
    { id: 'fuel_gallons', approved: true, address: '7C0', reply: '7C8', request: '2129', bytes: 3, name: 'Fuel in gallons', why: 'Finer than the percent reading.',
      check: 'Compare with the fuel gauge.', logged: '0 to 17.3 gallons',
      read: d => [{ name: 'Fuel', value: d[0] * 500 / 3785, unit: 'gal', decimals: 1, bad: d[0] * 500 / 3785 > 21 }] },
    { id: 'cabin', approved: true, address: '7C4', reply: '7CC', request: '2121', bytes: 3, name: 'Cabin temperature', why: 'What the climate control thinks the cabin is at.',
      check: 'Compare with how the cabin feels, or a thermometer.', logged: '69 to 100 °F',
      read: d => [{ name: 'Cabin', value: F(d[0] / 4 - 6.5), unit: '°F', decimals: 0 }] },
    { id: 'ac_cold', approved: true, address: '7C4', reply: '7CC', request: '214B', bytes: 3, name: 'A/C evaporator temperature', why: 'Shows how cold the A/C gets inside the dash.',
      check: 'Should fall within a few minutes of turning the A/C on.', logged: '31 to 100 °F',
      read: d => [{ name: 'A/C evaporator', value: F(d[0] * 0.35 - 29.7), unit: '°F', decimals: 0 }] },
    { id: 'ac_pressure', approved: true, address: '7C4', reply: '7CC', request: '2153', bytes: 3, name: 'A/C refrigerant pressure', why: 'Shows if the A/C is building pressure.',
      check: 'Should rise when the A/C comes on. We have no trusted normal range yet.', logged: '79 to 222 psi',
      read: d => [{ name: 'A/C refrigerant', value: (d[0] * 14.71 - 456.68) * PSI, unit: 'psi', decimals: 0 }] },
    { id: 'brake_temp', approved: true, address: '7B0', reply: '7B8', request: '221006', bytes: 5, name: 'Brake master cylinder temperature', why: 'A temperature from the brake computer. It is not the temperature of the brake pads.',
      check: 'After a night parked it should match the outside air.', logged: '70 to 160 °F',
      read: d => [{ name: 'Brake master cylinder', value: F(d[0] - 80), unit: '°F', decimals: 0, bad: !range(d[0] - 80, -20, 100) }] },
    { id: 'tire_places', approved: true, address: '750', reply: '758', ext: '2A', request: '222021', bytes: 8, name: 'Which tire sensor is where', why: 'The sensors are numbered, and the order differs from car to car.',
      check: 'Let a little air out of one tire and see which number drops.', logged: 'a different order on two cars',
      read: d => [0, 1, 2, 3].map(i => ({ name: 'Sensor ' + (i + 1), value: ['', 'Front left', 'Front right', 'Rear left', 'Rear right'][d[i]] || 'Unknown' })) },
    { id: 'tire_pressure', approved: true, address: '750', reply: '758', ext: '2A', request: '221005', bytes: 13, name: 'Tire pressures', why: 'The Maddox can’t always show these.',
      check: 'Compare with a tire gauge.', logged: '33 to 41 psi',
      read: d => [1, 3, 5, 7].map((k, i) => ({ name: 'Sensor ' + (i + 1), ...(d[k] ? { value: d[k] / 4.125 - 5.697, unit: 'psi', decimals: 1 } : { value: 'No signal yet' }) })) },
    { id: 'tire_temps', approved: true, address: '750', reply: '758', ext: '2A', request: '221004', bytes: 8, name: 'Tire temperatures', why: 'Not on the Maddox list.',
      check: 'After a night parked, all four should be close to the outside air.', logged: '54 to 88 °F',
      read: d => [0, 1, 2, 3].map(i => ({ name: 'Sensor ' + (i + 1), ...(d[i] ? { value: F(d[i] - 40), unit: '°F', decimals: 0 } : { value: 'No signal yet' }) })) },
  ].map(t => ({ approved: false, ...t }));

  // Published service bulletins for this model. Not findings about any one car.
  const KNOWN = [
    { id: 'L-SB-0032-25', name: 'Throttle body and vent hoses updated', codes: ['P0505', 'P2111'], text: 'Covers some 2022 to 2025 IS 500 cars. The check engine light may come on. Lexus changed the throttle body and two hoses.', url: 'https://www.vehicleservicepros.com/tsbs/article/55421226/mitchell-1-lexus-2ur-gse-p0505-and-p2111-throttle-body-update' },
  ];

  root.VEHICLE = { KNOWN, name: '2024 Lexus IS 500', engine: '5.0L V8 (2UR-GSE), 8-speed automatic', referenceTorque: 667, STANDARD, FUEL_MODE, TRIALS,
    source: { name: 'OBDb Lexus-IS', url: 'https://github.com/OBDb/Lexus-IS', license: 'CC BY-SA 4.0' } };
})(typeof window === 'undefined' ? globalThis : window);
