const toC = f => (f - 32) * 5 / 9, toF = c => c * 9 / 5 + 32;
const convert = (v, from, to) => from === to ? v : to === 'C' ? toC(v) : toF(v);
// 'C' or 'F' from things like '°C', 'f' or 'F'; undefined for anything else
const unitOf = s => /^°?([CF])$/i.exec(String(s ?? '').trim())?.[1].toUpperCase();

// Per-unit defaults: comfort zone, and the padding and rounding of the temperature axis.
const UNITS = {
  F: { zone: [68, 76], pad: 1, snap: 2, muggy: 60 },
  C: { zone: [20, 24], pad: 0.5, snap: 1, muggy: toC(60) },
};

// Dew point (Magnus formula), in and out in the given unit
const dew = (t, RH, unit) => {
  const T = convert(t, unit, 'C'), g = Math.log(RH / 100) + 17.62 * T / (243.12 + T);
  return convert(243.12 * g / (17.62 - g), 'C', unit);
};
// Relative humidity at temperature t that gives dew point d (both in `unit`), by inverting Magnus.
const rhAt = (t, d, unit) => {
  const T = convert(t, unit, 'C'), D = convert(d, unit, 'C');
  return 100 * Math.exp(17.62 * D / (243.12 + D) - 17.62 * T / (243.12 + T));
};
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

const COLS = [['name', 'Area'], ['t', 'Temp'], ['dt', 'Δ'], ['rh', 'RH'], ['dp', 'Dew pt']];

// ---- label placement -------------------------------------------------------
// Boxes are {x0, y0, x1, y1}; segments are [x1, y1, x2, y2].
const overlap = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) *
                          Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const side = (ax, ay, bx, by, px, py) => (bx - ax) * (py - ay) - (by - ay) * (px - ax);
const crosses = (s, t) => !!s && !!t &&
  side(...s, t[0], t[1]) * side(...s, t[2], t[3]) < 0 && side(...t, s[0], s[1]) * side(...t, s[2], s[3]) < 0;
const segHitsBox = (s, b) => {
  if (!s) return false;
  for (let i = 0; i <= 12; i++) {
    const x = s[0] + (s[2] - s[0]) * i / 12, y = s[1] + (s[3] - s[1]) * i / 12;
    if (x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1) return true;
  }
  return false;
};

// Every spot a label could go: 16 directions at increasing distance from its dot.
const LABEL_H = 15, NEAR = 10;
function candidates(p) {
  const out = [];
  for (const r of [NEAR, 18, 28, 40, 54, 70, 90]) for (let i = 0; i < 16; i++) {
    const a = i * Math.PI / 8, dx = Math.cos(a), dy = Math.sin(a);
    const sx = Math.abs(dx) < 0.3 ? 0 : Math.sign(dx);
    const cx = p.x + dx * r + sx * p.w / 2, cy = p.y + dy * r + dy * LABEL_H / 2;
    const box = { x0: cx - p.w / 2, x1: cx + p.w / 2, y0: cy - LABEL_H / 2, y1: cy + LABEL_H / 2 };
    let line = null;
    if (r > NEAR) {                       // far labels get a leader line
      const ex = clamp(p.x, box.x0, box.x1), ey = clamp(p.y, box.y0 + 3, box.y1 - 3);
      const d = Math.hypot(ex - p.x, ey - p.y) || 1;
      line = [p.x + (ex - p.x) / d * 5, p.y + (ey - p.y) / d * 5, ex, ey];
    }
    out.push({ id: `${r}/${i}`, box, line, base: r - NEAR + (1 - dx) * 4 });   // prefer close, then right
  }
  return out;
}

// points: [{key, x, y, w}]; prev: Map of key -> where its label sat last time ({ id, dx, dy }:
// the spot, and the label's center relative to its dot). Labels hold their place: a spot costs
// more the further it is from the last one, the search starts from the last layout, and a label
// moves only for a clearly better spot. So noisy readings don't flip labels back and forth.
const STICK = 1.5, MARGIN = 25;
function placeLabels(points, bounds, blocked, prev) {
  const dots = points.map(p => ({ x0: p.x - 6, x1: p.x + 6, y0: p.y - 6, y1: p.y + 6 }));
  const cands = points.map((p, i) => candidates(p).map(c => {
    const b = c.box, was = prev.get(p.key);
    let cost = c.base;
    if (was) cost += Math.hypot((b.x0 + b.x1) / 2 - p.x - was.dx, (b.y0 + b.y1) / 2 - p.y - was.dy) * STICK;
    if (b.x0 < bounds.x0 || b.x1 > bounds.x1 || b.y0 < bounds.y0 || b.y1 > bounds.y1) cost += 5000;
    for (const o of blocked) cost += overlap(b, o) * 3 + (segHitsBox(c.line, o) ? 40 : 0);
    dots.forEach((d, j) => { if (j !== i) cost += overlap(b, d) * 4 + (segHitsBox(c.line, d) ? 30 : 0); });
    return { ...c, cost };
  }));
  const pair = (a, b) => overlap(a.box, b.box) * 5 + (crosses(a.line, b.line) ? 80 : 0) +
    (segHitsBox(a.line, b.box) ? 80 : 0) + (segHitsBox(b.line, a.box) ? 80 : 0);
  const total = (i, c) => { let cost = c.cost; for (let j = 0; j < pick.length; j++) if (j !== i && pick[j]) cost += pair(c, pick[j]); return cost; };
  const pick = points.map((p, i) => cands[i].find(c => c.id === prev.get(p.key)?.id) || null);
  for (let pass = 0; pass < 12; pass++) { // settle each label against the others until stable
    let changed = false;
    cands.forEach((cs, i) => {
      // Holding on only counts while the label is clear of the others.
      const cur = pick[i] ? total(i, pick[i]) : Infinity;
      const clear = pick[i] && pick.every((o, j) => j === i || !o || overlap(pick[i].box, o.box) === 0);
      let best = null, bestCost = cur - (clear ? MARGIN : 0);
      for (const c of cs) {
        let cost = c.cost;
        for (let j = 0; j < pick.length && cost < bestCost; j++) if (j !== i && pick[j]) cost += pair(c, pick[j]);
        if (cost < bestCost) { best = c; bestCost = cost; }
      }
      if (best && best !== pick[i]) { pick[i] = best; changed = true; }
    });
    if (!changed) break;
  }
  points.forEach((p, i) => {
    const b = pick[i].box;
    prev.set(p.key, { id: pick[i].id, dx: (b.x0 + b.x1) / 2 - p.x, dy: (b.y0 + b.y1) / 2 - p.y });
  });
  return pick;
}

// Fit an axis to the readings (plus padding) and the comfort zone, rounded outward to
// a multiple of `snap` so it doesn't shift with every small change. min/max from YAML win.
function axis(values, zone, pad, snap, min, max) {
  const lo = min ?? Math.floor(Math.min(zone[0], ...values.map(v => v - pad)) / snap) * snap;
  const hi = max ?? Math.ceil(Math.max(zone[1], ...values.map(v => v + pad)) / snap) * snap;
  const span = hi - lo, step = [1, 2, 5, 10, 20].find(s => span / s <= 8) || 50, ticks = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);
  return { lo, hi, ticks };
}

// Axis for a zoomed-in room: fit the values with some room around them, but never span less
// than `minSpan`, so a steady room isn't magnified into noise.
function zoomAxis(values, minSpan) {
  const lo0 = Math.min(...values), hi0 = Math.max(...values), mid = (lo0 + hi0) / 2;
  const span = Math.max(hi0 - lo0, minSpan) * 1.3;
  const step = [0.1, 0.2, 0.5, 1, 2, 5, 10].find(s => span / s <= 6) || 20, dec = step < 1 ? 1 : 0;
  const lo = Math.floor((mid - span / 2) / step) * step, hi = Math.ceil((mid + span / 2) / step) * step, ticks = [];
  for (let k = Math.ceil(lo / step); k * step <= hi + 1e-9; k++) ticks.push(+(k * step).toFixed(dec));
  return { lo, hi, ticks, dec };
}

// Value of a reading history ([[ms, value], ...], oldest first) at time `at`, interpolating
// between reports and holding the newest one; undefined before the first report.
function valueAt(hist, at) {
  const i = indexAt(hist, at);
  if (i < 0) return undefined;
  const [t0, v0] = hist[i], next = hist[i + 1];
  return next ? v0 + (next[1] - v0) * (at - t0) / (next[0] - t0) : v0;
}
// hvac_action values that tint a trail, and the color option they take (heat_color, ...).
const KIND = { heating: 'heat', preheating: 'heat', cooling: 'cool', fan: 'fan' };
// A thermostat's compressed history ({ s, a, lu }, attributes only when they change) as
// [[ms, hvac_action], ...].
function actsOf(list) {
  let a = {};
  return (list || []).map(e => [e.lu * 1000, (a = e.a || a).hvac_action ?? null]);
}
// How fast a temperature changes while the system runs and while it's idle, over [from, to].
// `list` is [[ms, value], ...], `acts` the thermostat's [[ms, hvac_action], ...], and `kind`
// 'heat' or 'cool'. Fan-only time gets its own rate (`fan`), apart from idle. Rooms respond a few minutes after the system starts (and keep going a few
// after it stops), so each minute is judged by the system's state `lag` minutes earlier, with
// the lag (0-20 min) that best separates the two rates. Summing minute-by-minute changes makes
// coarse 0.1° readings average out. With `out` (an outdoor [[ms, value], ...]), also the
// average indoor-outdoor difference while idle. Rates are per hour; null without enough data.
function rates(list, acts, from, to, kind, out, maxLag = 20) {
  const N = Math.floor((to - from) / 60000);
  if (N < 60 || !list?.length) return null;
  const T = new Float64Array(N + 1), S = new Uint8Array(N);
  // Hold each reading until the next (history only records changes): drawing a straight line
  // between two readings ten minutes apart would smear a rise into the idle minutes before it.
  for (let k = 0; k <= N; k++) { const i = indexAt(list, from + k * 60000); T[k] = i < 0 ? NaN : list[i][1]; }
  for (let k = 0; k < N; k++) {
    const a = KIND[acts[indexAt(acts, from + k * 60000)]?.[1]];
    // 1 running, 0 idle, 3 fan only (it moves air around, so it gets its own rate), 2 the other
    // system (ignored)
    S[k] = a === kind ? 1 : a === 'fan' ? 3 : a === 'heat' || a === 'cool' ? 2 : 0;
  }
  // Thermostats report their state every few minutes, so each start and stop is a little off.
  // Count only minutes at least `M` from a change, where the state is certain.
  const M = 2, Q = new Uint8Array(N);
  for (let k = 0; k < N; k++) {
    let same = true;
    for (let j = Math.max(0, k - M); j <= Math.min(N - 1, k + M) && same; j++) same = S[j] === S[k];
    Q[k] = same ? S[k] : 2;
  }
  const fits = [];
  for (let L = 0; L <= maxLag; L++) {
    let on = 0, onN = 0, off = 0, offN = 0, fan = 0, fanN = 0;
    for (let k = L; k < N; k++) {
      const d = T[k + 1] - T[k];
      if (isNaN(d)) continue;
      const q = Q[k - L];
      if (q === 1) { on += d; onN++; } else if (q === 0) { off += d; offN++; } else if (q === 3) { fan += d; fanN++; }
    }
    if (onN < 10 || offN < 10) continue;
    const ron = on / onN * 60, roff = off / offN * 60, score = kind === 'heat' ? ron - roff : roff - ron;
    fits.push({ score, lag: L, on: ron, off: roff, fan: fanN >= 10 ? fan / fanN * 60 : undefined });
  }
  if (!fits.length) return null;
  // Fairly regular cycles make a lag one cycle longer fit almost as well, so prefer a clearly
  // shorter lag (by 8 min or more) when it fits nearly as well as the best one.
  let best = fits.reduce((a, f) => f.score > a.score ? f : a);
  const alt = fits.find(f => f.lag <= best.lag - 8 && f.score >= best.score - Math.abs(best.score) * 0.05);
  if (alt) best = alt;
  let on = 0;
  for (let k = 0; k < N; k++) if (S[k] === 1) on++;
  best.duty = on / N;
  if (out?.length) {
    let sum = 0, n = 0;
    for (let k = best.lag; k < N; k++) {
      if (Q[k - best.lag] !== 0) continue;
      const o = valueAt(out, from + k * 60000);
      if (o !== undefined && !isNaN(T[k])) { sum += T[k] - o; n++; }
    }
    if (n >= 10) best.gap = sum / n;
  }
  return best;
}
// Index of the last entry at or before `at` in a list sorted by time ([[ms, ...], ...]), or -1.
function indexAt(list, at) {
  let lo = 0, hi = list.length - 1, i = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (list[m][0] <= at) { i = m; lo = m + 1; } else hi = m - 1; }
  return i;
}
// 'YYYY-MM-DD' and 'YYYY-MM-DDTHH:MM' in local time, for date and datetime-local inputs.
const pad2 = n => String(n).padStart(2, '0');
const localDay = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const localStamp = ms => { const d = new Date(ms); return `${localDay(ms)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
const midnight = ms => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
const CLOCK = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
const PLAY = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M8 5.5v13l10.5-6.5z"/></svg>';
const PAUSE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><rect x="6.5" y="5.5" width="4" height="13" rx="1"/><rect x="13.5" y="5.5" width="4" height="13" rx="1"/></svg>';
const FILM = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 19h14"/></svg>';
const FUNNEL = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16l-6 7.5V18l-4 2v-7.5z"/></svg>';
const CMP = [[0, 'Off'], [1, '1 d'], [2, '2 d'], [3, '3 d'], [7, '7 d']];
const PRESETS = [[360, '6 h'], [720, '12 h'], [1440, '24 h'], [4320, '3 d'], [10080, '7 d']];

// Chart geometry, in SVG units.
const W = 600, H = 300, M = { l: 44, r: 12, t: 12, b: 30 };

// Evenly spaced ticks for any range, at most `max` of them; used while the chart animates.
function niceTicks(lo, hi, max) {
  const span = hi - lo, step = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20].find(s => span / s <= max) || 50;
  const dec = step < 1 ? 1 : 0, ticks = [];
  for (let k = Math.ceil(lo / step - 1e-9); k * step <= hi + 1e-9; k++) ticks.push(+(k * step).toFixed(dec));
  return { ticks, dec };
}
const lerp = (a, b, e) => a + (b - a) * e;
const ease = p => p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;   // cubic in-out

// ---- MP4 -------------------------------------------------------------------
// A plain MP4 around one H.264 track: `samples` are [bytes, isKey], `avcC` the encoder's
// decoder description. Layout: ftyp, mdat (every sample, in order), moov (the index).
function mp4(samples, avcC, width, height, fps) {
  const enc = new TextEncoder();
  const u = (n, b) => { const a = new Uint8Array(b); for (let i = b - 1; i >= 0; i--) { a[i] = n & 255; n = Math.floor(n / 256); } return a; };
  const cat = parts => { const n = parts.reduce((s, p) => s + p.length, 0), o = new Uint8Array(n); let i = 0; for (const p of parts) { o.set(p, i); i += p.length; } return o; };
  const box = (type, ...parts) => { const body = cat(parts); return cat([u(body.length + 8, 4), enc.encode(type), body]); };
  const full = (type, flags, ...parts) => box(type, u(flags, 4), ...parts);   // version 0
  const zeros = n => new Uint8Array(n);
  const matrix = cat([0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].map(v => u(v, 4)));
  const scale = fps * 100, delta = 100, dur = samples.length * delta;
  const ftyp = box('ftyp', enc.encode('isom'), u(512, 4), enc.encode('isomiso2avc1mp41'));
  const size = samples.reduce((s, [d]) => s + d.length, 0);
  const mdatHead = cat([u(size + 8, 4), enc.encode('mdat')]);
  const keys = samples.map(([, k], i) => k ? i + 1 : 0).filter(Boolean);
  const avc1 = box('avc1', zeros(6), u(1, 2), zeros(16), u(width, 2), u(height, 2), u(0x480000, 4), u(0x480000, 4),
    zeros(4), u(1, 2), zeros(32), u(0x18, 2), u(0xffff, 2), box('avcC', new Uint8Array(avcC)));
  const stbl = box('stbl',
    full('stsd', 0, u(1, 4), avc1),
    full('stts', 0, u(1, 4), u(samples.length, 4), u(delta, 4)),
    full('stss', 0, u(keys.length, 4), ...keys.map(k => u(k, 4))),
    full('stsc', 0, u(1, 4), u(1, 4), u(samples.length, 4), u(1, 4)),
    full('stsz', 0, u(0, 4), u(samples.length, 4), ...samples.map(([d]) => u(d.length, 4))),
    full('stco', 0, u(1, 4), u(ftyp.length + mdatHead.length, 4)));
  const moov = box('moov',
    full('mvhd', 0, zeros(8), u(scale, 4), u(dur, 4), u(0x10000, 4), u(0x100, 2), zeros(10), matrix, zeros(24), u(2, 4)),
    box('trak',
      full('tkhd', 3, zeros(8), u(1, 4), zeros(4), u(dur, 4), zeros(8), zeros(8), matrix, u(width * 65536, 4), u(height * 65536, 4)),
      box('mdia',
        full('mdhd', 0, zeros(8), u(scale, 4), u(dur, 4), u(0x55c4, 2), zeros(2)),
        full('hdlr', 0, zeros(4), enc.encode('vide'), zeros(12), enc.encode('Climate matrix\0')),
        box('minf', full('vmhd', 1, zeros(8)), box('dinf', full('dref', 0, u(1, 4), full('url ', 1))), stbl))));
  return new Blob([ftyp, mdatHead, ...samples.map(([d]) => d), moov], { type: 'video/mp4' });
}

// The chart's own styles: in the card, and in each frame of an exported video.
const CHART_CSS = `
  .chart text{font-size:13px;paint-order:stroke;stroke:var(--card-background-color);stroke-width:4px;stroke-linejoin:round}
  .grid{stroke:var(--divider-color)} .ax{fill:var(--secondary-text-color)}
  .lead{stroke-width:1;stroke-opacity:.65} .dot{stroke:var(--card-background-color);stroke-width:1}
  .halo{fill-opacity:0;pointer-events:none;transition:fill-opacity .15s} .halo.hot{fill-opacity:.45}
  .setpoint{stroke-width:1.5;stroke-dasharray:5 4;stroke-opacity:.6} .setpoint.on{stroke-dasharray:none;stroke-opacity:1}
  .trail{stroke-linecap:round;stroke-opacity:var(--o);pointer-events:none;transition:stroke-opacity .15s} .trail.hot{stroke-opacity:calc(var(--o) * 1.6 + .1)}
  .trail-hover .trail:not(.hot){stroke-opacity:0}
  .act{fill:none;stroke-linecap:round;stroke-linejoin:round;stroke-opacity:calc(var(--o) * .7);pointer-events:none;transition:stroke-opacity .15s}
  .act.hot{stroke-opacity:calc(var(--o) * .9 + .1)} .zoomed .act{stroke-opacity:min(.7, calc(var(--o) * .7 + .25))}
  .trail-hover .act:not(.hot){stroke-opacity:0}
  .dewl{fill:none;stroke:var(--secondary-text-color);stroke-opacity:.2;stroke-width:1;pointer-events:none}
  .dewl.muggy{stroke:var(--error-color);stroke-opacity:.4;stroke-dasharray:4 3}
  .chart text.dewl-lbl{font-size:10px;fill:var(--secondary-text-color);fill-opacity:.8;pointer-events:none} .chart text.dewl-lbl.muggy{fill:var(--error-color)}
  .ghost{fill:none;stroke-width:1.5;stroke-dasharray:3 3;stroke-opacity:.4;stroke-linejoin:round;pointer-events:none;transition:stroke-opacity .15s}
  .ghost.hot{stroke-opacity:.8} .zoomed .ghost{stroke-opacity:.6} .trail-hover .ghost:not(.hot){stroke-opacity:0}
  .ghost-link{stroke-width:1;stroke-dasharray:1 3;stroke-linecap:round;stroke-opacity:.45;pointer-events:none} .ghost-link.hot{stroke-opacity:.9}
  .ghost-dot{fill:var(--card-background-color);stroke-width:1.5;stroke-opacity:.75;pointer-events:none} .ghost-dot.hot{stroke-opacity:1}
  .lead{pointer-events:none} .lead.hot{stroke-opacity:1;stroke-width:1.5}
  .mark{pointer-events:none} svg text.mark-lbl{font-size:11px;fill:var(--secondary-text-color);pointer-events:none}
  .zoomed .trail{stroke-opacity:calc(var(--o) * 1.2 + .25)}`;

class ClimateMatrixCard extends HTMLElement {
  setConfig(c) {
    if (!Array.isArray(c.rooms)) throw new Error('rooms: list required');
    if (c.unit != null && !unitOf(c.unit)) throw new Error('unit: must be C or F');
    // trail: on | off | hover. Some YAML parsers read unquoted on/off as true/false.
    const tr = c.trail ?? 'on';
    this._trailMode = tr === true ? 'on' : tr === false ? 'off' : String(tr).toLowerCase();
    if (!['on', 'off', 'hover'].includes(this._trailMode)) throw new Error('trail: must be on, off or hover');
    this._trailMins = Math.max(1, Number(c.trail_minutes ?? 60) || 60);
    if (c.table != null && typeof c.table !== 'boolean') throw new Error('table: must be true or false');
    if (c.outdoor != null && typeof c.outdoor !== 'string') throw new Error('outdoor: must be a temperature entity');
    if (c.dew_lines != null && typeof c.dew_lines !== 'boolean') throw new Error('dew_lines: must be true or false');
    this._speed = Number(c.playback_speed ?? 1);
    if (!(this._speed > 0 && this._speed <= 10)) throw new Error('playback_speed: must be a number above 0, such as 0.5 for half speed');
    this._showTable = c.table !== false;
    // groups: { Bedrooms: [Master, Bedroom 1], ... } (or a list of { name, rooms }), by room name.
    const byName = new Map(c.rooms.map(r => [r.name, r.temperature]));
    const groups = Array.isArray(c.groups) ? c.groups.map(g => [g?.name, g?.rooms]) : Object.entries(c.groups || {});
    if (c.groups != null && typeof c.groups !== 'object') throw new Error('groups: must map group names to lists of room names');
    this._groups = groups.map(([name, list]) => {
      if (!name || !Array.isArray(list) || !list.length) throw new Error(`groups: ${name || 'each group'} needs a list of room names`);
      return [String(name), new Set(list.map(n => {
        if (!byName.has(n)) throw new Error(`groups: ${name} lists "${n}", which isn't the name of a room`);
        return byName.get(n);
      }))];
    });
    // The rooms picked to show (by temperature entity), or null for all. Kept per device.
    this._filterKey = `climate-matrix-card:filter:${c.title ?? ''}:${c.rooms.map(r => r.temperature).join(',')}`;
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(this._filterKey)); } catch (e) { /* none, or storage is off */ }
    const ids = new Set(c.rooms.map(r => r.temperature)), kept = Array.isArray(saved) ? saved.filter(id => ids.has(id)) : [];
    this._only = kept.length && kept.length < ids.size ? new Set(kept) : null;
    this.c = { title: 'Climate matrix', zone_color: '#9b5cff', highlight_color: '#c2a36b',
               heat_color: '#e5534b', cool_color: '#4a90e2', fan_color: '#9e9e9e', ...c };
    this._k = null;                       // config changed: force a redraw
    this._hist = new Map();               // entity -> [[ms, value], ...] for the trails
    this._acts = [];                      // thermostat's [[ms, hvac_action], ...], for the trails
    this._histLoaded = false; this._histDone = false; this._histReady = null;
    clearTimeout(this._prefetch); this._prefetch = null;
    this._spots = new Map();
    this._sort = this._sort || { col: null, dir: 1 };
    this._when = null;                    // null: live; { at } a moment; { from, to } a range (ms)
    this._past = null; this._pastJob = null; this._pop = null;
    this._cmp = 0; this._ghost = null; this._ghostJob = null;   // compare: days earlier, and its history
    this._stopPlay(); this._play = null;  // playing a range back: { at, playing }
    if (!this.shadowRoot) {
      this.attachShadow({ mode: 'open' });
      this.shadowRoot.addEventListener('click', e => {
        if (e.target.closest('[data-export]')) return this._exportClick();
        if (this._export && !this._export.blob && !this._export.error) return;   // exporting: the chart is busy
        if (e.target.closest('[data-live]')) { this._closePop(); return this._setWhen(null); }
        if (e.target.closest('[data-uncmp]')) { this._closePop(); return this._setCompare(0); }
        if (e.target.closest('[data-unfilter]')) { this._closePop(); return this._setFilter(null); }
        if (e.target.closest('[data-filter]')) return this._pop?.kind === 'filter' ? this._closePop() : (this._closePop(), this._openPop('filter'));
        if (e.target.closest('[data-pop]')) return this._pop?.kind === 'time' ? this._closePop() : (this._closePop(), this._openPop());
        if (e.target.closest('.pop')) return this._popClick(e);
        if (this._pop) return this._closePop();   // a click elsewhere just closes the popover
        if (e.target.closest('[data-play]')) return this._togglePlay();
        const b = e.target.closest('button[data-col]');
        if (b) return this._cycleSort(b.dataset.col);
        if (e.target.closest('[data-zoomout]')) return this._pausePlay(), this._zoom(null);
        const room = e.target.closest('[data-room]')?.dataset.room;
        if (room && this._rows?.some(r => r.temperature === room)) this._pausePlay(), this._zoom(this._focus === room ? null : room);
        else if (e.target.closest('svg.chart') && this._focus) this._pausePlay(), this._zoom(null);   // empty chart area
      });
      this.shadowRoot.addEventListener('mouseover', e => this._hover(e.target.closest('[data-room]')?.dataset.room));
      this.addEventListener('mouseleave', () => this._hover());
      this.shadowRoot.addEventListener('input', e => this._popInput(e));
      this.shadowRoot.addEventListener('change', e => this._popInput(e));
      this.shadowRoot.addEventListener('keydown', e => { if (e.key === 'Escape' && this._pop) this._closePop(true); });
      this._docClick = e => { if (this._pop && !e.composedPath().includes(this)) this._closePop(); };
    }
  }
  connectedCallback() {
    // Trails age even when no reading changes, so redraw every minute (the past stays put).
    this._tick = setInterval(() => { if (this._rows && !this._when && (this._minutes() || this._focus)) this._render(); }, 60000);
    document.addEventListener('click', this._docClick);
  }
  disconnectedCallback() { if (this._export) this._export.cancel = true; clearInterval(this._tick); this._stopAnim(); this._pausePlay(); document.removeEventListener('click', this._docClick); }
  // The time the chart shows (now, unless looking at the past), and how many minutes of trail
  // lead up to it: a range's whole length, or the trail setting (always on when zoomed in).
  _now() { return this._play ? this._play.at : this._when ? this._when.to ?? this._when.at : Date.now(); }
  _isRange() { return this._when?.to != null; }
  _span(zoomed) {
    if (this._isRange()) return Math.max(1, Math.round((this._now() - this._when.from) / 60000));
    return zoomed ? this._trailMins : this._minutes();
  }
  _mode() { return this._isRange() ? 'on' : this._trailMode; }
  _src() { return this._when ? this._past?.hist || new Map() : this._hist; }
  _actSrc() { return this._when ? this._past?.acts || [] : this._acts; }
  _stopAnim() {
    cancelAnimationFrame(this._anim); clearTimeout(this._animGuard);
    this._anim = null; this._curView = null;
  }
  _minutes() { return this._trailMode === 'off' ? 0 : this._trailMins; }
  // Zoom the chart to one room (by its temperature entity), or back out with null.
  _zoom(room) {
    this._focus = room;
    const token = this._waiting = {};
    if (room && !this._histLoaded && this._hass) this._loadHistory(this._hass);
    const go = () => {
      if (this._waiting !== token) return;   // another click took over while we waited
      this._waiting = null;
      const still = !this._view || !this.shadowRoot.querySelector('svg.chart') || matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (still) this._render(); else this._animate(this._drawn ?? null, room);
    };
    // Without history yet the zoomed axes can't fit the trail, so the camera would aim at the
    // wrong range and jump when it arrives. Update the header and table now, and start the
    // move once the history is in (or after 1.5 s, whichever comes first).
    if (room && !this._when && this._histReady && !this._histDone) {
      this.shadowRoot.querySelector('h2').innerHTML = this._header(this._layout(room));
      this._renderTable();
      Promise.race([this._histReady, new Promise(res => setTimeout(res, 1500))]).then(go);
    } else go();
  }
  // Glide the axes from the current view to the new one while rooms fade out or in, then
  // draw the finished chart, whose trail and markers sweep in (zooming in) or labels fade in.
  _animate(prev, room) {
    const from = this._curView || this._view;
    this._stopAnim();
    this._drawn = room;
    const to = this._layout(room), now = this._now(), span = this._span(true);
    const goal = { tx: [to.tx.lo, to.tx.hi], hy: [to.hy.lo, to.hy.hi] };
    // Whether a room's trail shows in the overview: always with trails on, and in hover mode
    // for the room under the pointer (usually the one just clicked).
    // Table-only rooms have no overview dot or trail: they appear only when zoomed in on.
    const mode = this._mode();
    const shows = r => !r.tableOnly && (mode === 'on' || (mode === 'hover' && this._hot === r.temperature)) ? 1 : 0;
    const here = r => !r.tableOnly ? 1 : 0;
    // Each room's dot and trail visibility before (0) and after (1), and how zoomed-in its
    // trail looks (zoomed trails are brighter). A trail that wasn't showing draws itself in,
    // oldest end first, during the move; one that was showing just stays.
    const ghostSrc = this._cmp ? this._ghostData() : null;
    const rooms = this._rows.filter(r => !r.tableOnly || r.temperature === room || r.temperature === prev).map(r => {
      const k = r.temperature;
      const sweep = k === room && !(!prev && shows(r));
      const trail = k === room ? [1, 1] : k === prev ? [1, room ? 0 : shows(r)] : [prev ? 0 : shows(r), room ? 0 : shows(r)];
      return { r, path: this._path(r, span, now), ghost: ghostSrc ? this._path(r, span, now, ghostSrc) : [], sweep, trail,
               dot: [k === prev || !prev && here(r) ? 1 : 0, k === room || !room && here(r) ? 1 : 0],
               zoomed: [k === prev ? 1 : 0, k === room ? 1 : 0] };
    });
    // Markers fade in (or out) in place: the new room's, and the old room's when leaving it.
    const marks = [];
    if (room) marks.push({ list: this._markers(to), a: [0, 1] });
    if (prev) marks.push({ list: this._markers(this._layout(prev)), a: [1, 0] });
    this.shadowRoot.querySelector('h2').innerHTML = this._header(to);
    this._renderTable();
    const svg = this.shadowRoot.querySelector('svg.chart'), t0 = performance.now(), dur = 650;
    svg.setAttribute('class', 'chart anim');
    const step = ts => {
      const e = ease(Math.min(1, (ts - t0) / dur));
      const view = { tx: [lerp(from.tx[0], goal.tx[0], e), lerp(from.tx[1], goal.tx[1], e)],
                     hy: [lerp(from.hy[0], goal.hy[0], e), lerp(from.hy[1], goal.hy[1], e)] };
      // Zoomed-in axes use at most 6 ticks and the overview 8; blend so the last frame matches.
      const maxTicks = lerp(prev ? 6 : 8, room ? 6 : 8, e);
      this._curView = view;
      svg.innerHTML = this._frame(view, rooms, marks, e, maxTicks, [prev ? 0 : 1, room ? 0 : 1]);
      if (e < 1) this._anim = requestAnimationFrame(step); else finish();
    };
    const finish = () => {
      this._stopAnim();
      this._enter = room ? 'in' : 'out';
      this._render();
      this._enter = null;
    };
    this._anim = requestAnimationFrame(step);
    // Browsers pause animation frames in background tabs: finish anyway, so the card never
    // stays stuck mid-zoom and ignoring updates.
    this._animGuard = setTimeout(finish, dur + 500);
  }
  // One frame of the zoom animation: grid, comfort zone, setpoints, trails and dots, no labels.
  _frame(view, rooms, marks, e, maxTicks, zoneLabel) {
    const c = this.c, [tlo, thi] = view.tx, [hlo, hhi] = view.hy;
    const X = v => M.l + (v - tlo) / (thi - tlo) * (W - M.l - M.r);
    const Y = v => H - M.b - (v - hlo) / (hhi - hlo) * (H - M.t - M.b);
    const tt = niceTicks(tlo, thi, maxTicks), ht = niceTicks(hlo, hhi, maxTicks), z = this._zone;
    let g = `<rect x="${M.l}" y="${M.t}" width="${W - M.l - M.r}" height="${H - M.t - M.b}" fill="none" class="grid"/>
      <clipPath id="plot"><rect x="${M.l}" y="${M.t}" width="${W - M.l - M.r}" height="${H - M.t - M.b}"/></clipPath>`;
    for (const v of tt.ticks) g += `<line x1="${X(v)}" x2="${X(v)}" y1="${M.t}" y2="${H - M.b}" class="grid"/><text x="${X(v)}" y="${H - 8}" text-anchor="${X(v) > W - M.r - 16 ? 'end' : 'middle'}" class="ax">${v.toFixed(tt.dec)}°</text>`;
    for (const v of ht.ticks) g += `<line x1="${M.l}" x2="${W - M.r}" y1="${Y(v)}" y2="${Y(v)}" class="grid"/><text x="${M.l - 6}" y="${Y(v) + 4}" text-anchor="end" class="ax">${v.toFixed(ht.dec)}%</text>`;
    g += `<g clip-path="url(#plot)"><rect x="${X(z.t[0])}" y="${Y(z.h[1])}" width="${X(z.t[1]) - X(z.t[0])}" height="${Y(z.h[0]) - Y(z.h[1])}"
           fill="${c.zone_color}" fill-opacity=".12" stroke="${c.zone_color}" stroke-dasharray="4 3"/>`;
    const za = lerp(zoneLabel[0], zoneLabel[1], e);
    g += this._dewLines(view.tx, view.hy, X, Y, za > 0.01 ? [{ x0: X(z.t[1]) - 6 - this._textWidth('comfort zone'), x1: X(z.t[1]) - 6, y0: Y(z.h[1]) + 4, y1: Y(z.h[1]) + 20 }] : []).svg;
    if (za > 0.01) g += `<text x="${X(z.t[1]) - 6}" y="${Y(z.h[1]) + 16}" text-anchor="end" fill="${c.zone_color}" opacity="${za}">comfort zone</text>`;
    for (const p of this._setpointList)
      g += `<line x1="${X(p.t)}" x2="${X(p.t)}" y1="${M.t}" y2="${H - M.b}" stroke="${c[p.kind + '_color']}" class="setpoint ${p.kind} ${p.on ? 'on' : ''}"/>`;
    for (const { r, ghost, dot, zoomed } of rooms) {   // ghosts come and go with their room's dot
      const a = lerp(dot[0], dot[1], e), col = r.color || 'var(--primary-color)';
      if (a < 0.01 || !ghost.length) continue;
      const end = ghost.at(-1), la = a * (1 - lerp(zoomed[0], zoomed[1], e));   // the link fades out zooming in
      if (la > 0.01) g += `<line x1="${X(end[0])}" y1="${Y(end[1])}" x2="${X(r.t)}" y2="${Y(r.rh)}" stroke="${col}" class="ghost-link" opacity="${la.toFixed(3)}"/>`;
      if (ghost.length > 1) g += `<polyline points="${ghost.map(p => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(' ')}" stroke="${col}" class="ghost" opacity="${a.toFixed(3)}"/>`;
      g += `<circle cx="${X(end[0])}" cy="${Y(end[1])}" r="4" stroke="${col}" class="ghost-dot" opacity="${a.toFixed(3)}"/>`;
    }
    for (const { r, path, trail, sweep, zoomed } of rooms) {
      const a = lerp(trail[0], trail[1], e), z = lerp(zoomed[0], zoomed[1], e), col = r.color || 'var(--primary-color)';
      if (a < 0.01) continue;
      for (const { kind, pts } of this._runs(sweep ? path.filter(p => p[2] <= e) : path)) {
        if (pts.length < 2) continue;
        const age = pts.reduce((n, p) => n + p[2], 0) / pts.length, o = this._fade(age);
        g += `<polyline points="${pts.map(p => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(' ')}" stroke="${c[kind + '_color']}"
          stroke-width="${(6 + 2.6 * age).toFixed(2)}" class="act" style="stroke-opacity:${(lerp(o * .7, Math.min(.7, o * .7 + .25), z) * a).toFixed(3)}"/>`;
      }
      for (let i = 1; i < path.length; i++) {
        const [t1, h1, a1] = path[i - 1], [t2, h2, a2] = path[i], age = (a1 + a2) / 2;
        if (sweep && a2 > e) break;      // drawn so far: from the oldest end up to the move's progress
        const o = this._fade(age), op = lerp(o, Math.min(1, o * 1.2 + 0.25), z) * a;
        g += `<line x1="${X(t1)}" y1="${Y(h1)}" x2="${X(t2)}" y2="${Y(h2)}" stroke="${col}" stroke-linecap="round"
          stroke-width="${(0.6 + 2.6 * age).toFixed(2)}" stroke-opacity="${op.toFixed(3)}"/>`;
      }
    }
    for (const { list, a } of marks) {
      const op = lerp(a[0], a[1], e).toFixed(3);
      for (const k of list) {
        const x = X(k.t), y = Y(k.rh);
        g += `<circle cx="${x}" cy="${y}" r="3" fill="var(--card-background-color)" stroke="${k.col}" stroke-width="1.5" opacity="${op}"/>`;
        if (k.label) g += `<text x="${x + k.label[0]}" y="${y + k.label[1] + 4}" text-anchor="middle" class="mark-lbl" opacity="${op}">${k.text}</text>`;
      }
    }
    for (const { r, dot } of rooms) {
      const a = lerp(dot[0], dot[1], e);
      if (a > 0.01) g += `<circle cx="${X(r.t)}" cy="${Y(r.rh)}" r="${4.5 * (0.4 + 0.6 * a)}" fill="${r.color || 'var(--primary-color)'}" opacity="${a}" class="dot"/>`;
    }
    return g + '</g>';
  }
  // Load the last `trail_minutes` of every room's readings once, then extend them from live updates.
  _loadHistory(h) {
    this._histLoaded = true;
    this._histReady = this._fetchHistory(h).finally(() => { this._histDone = true; });
    return this._histReady;
  }
  async _fetchHistory(h) {
    const ids = [...new Set(this.c.rooms.flatMap(r => [r.temperature, r.humidity]))].filter(Boolean);
    if (!h.callWS || !ids.length) return;
    const q = { type: 'history/history_during_period', significant_changes_only: false,
                start_time: new Date(Date.now() - this._trailMins * 60000).toISOString() };
    try {
      const [res, tres] = await Promise.all([
        h.callWS({ ...q, entity_ids: ids, minimal_response: true, no_attributes: true }),
        // The thermostat with its attributes, for when it was heating or cooling.
        this.c.thermostat ? h.callWS({ ...q, entity_ids: [this.c.thermostat] }).catch(() => ({})) : {}]);
      const past = actsOf(tres?.[this.c.thermostat]);
      this._acts = [...past, ...this._acts.filter(([t]) => t > (past.at(-1)?.[0] ?? 0))];
      for (const [id, list] of Object.entries(res || {})) {
        const past = list.map(e => [e.lu * 1000, parseFloat(e.s)]).filter(([, v]) => !isNaN(v));
        const live = (this._hist.get(id) || []).filter(([t]) => t > (past.at(-1)?.[0] ?? 0));
        this._hist.set(id, [...past, ...live]);
      }
      this._k = null;
      if (this._hass) this.hass = this._hass;
    } catch (e) { /* no history access: no trails */ }
  }
  _record(h) {
    const cutoff = Date.now() - this._trailMins * 60000 - 3600000;   // keep an hour before the window
    for (const id of new Set(this.c.rooms.flatMap(r => [r.temperature, r.humidity]))) {
      const s = h.states[id], v = parseFloat(s?.state);
      if (!s || isNaN(v)) continue;
      const at = Date.parse(s.last_updated) || Date.now(), list = this._hist.get(id) || [];
      if (!list.length || at > list.at(-1)[0]) list.push([at, v]);
      while (list.length > 2 && list[1][0] < cutoff) list.shift();
      this._hist.set(id, list);
    }
    const s = h.states[this.c.thermostat];
    if (s) {
      const act = s.attributes?.hvac_action ?? null, at = Date.parse(s.last_updated) || Date.now(), list = this._acts;
      if (!list.length || (at > list.at(-1)[0] && act !== list.at(-1)[1])) list.push([at, act]);
      while (list.length > 2 && list[1][0] < cutoff) list.shift();
    }
  }
  // ---- the past -------------------------------------------------------------
  // Show a moment ({ at }), a range ({ from, to }) or live (null).
  _setWhen(w) {
    if (this._export?.blob || this._export?.error) this._export = null;   // a finished video was for the old range
    cancelAnimationFrame(this._whenFrame); this._whenFrame = null;   // a pending slider move is stale now
    this._stopPlay(); this._play = null;
    this._when = w;
    this._k = null;
    this._update();
  }
  // ---- playing a range back ------------------------------------------------
  // About a second per hour of range, from 8 to 30 seconds;
  // playback_speed scales it: 0.5 takes twice as long.
  _playDur() { const w = this._when; return Math.min(30000, Math.max(8000, (w.to - w.from) / 3600)) / this._speed; }
  _togglePlay() {
    if (!this._isRange()) return;
    if (this._play?.playing) return this._pausePlay();
    const w = this._when, at = this._play && this._play.at < w.to ? this._play.at : w.from;   // from the start once it ended
    this._play = { at, playing: true };
    let t0 = null, a0 = at, last = 0;
    const step = ts => {
      if (!this._play?.playing) return;
      t0 ??= ts;
      const at = Math.min(w.to, a0 + (ts - t0) / this._playDur() * (w.to - w.from));
      this._play.at = at;
      // A frame can take a while with long trails: draw at most ~30 times a second.
      if (at >= w.to) { this._stopPlay(); this._play = null; this._k = null; this._update(); return this._renderPlayer(); }
      if (ts - last > 30 && !this._anim) { last = ts; this._k = null; this._update(); this._renderPlayer(); }
      this._playFrame = requestAnimationFrame(step);
    };
    this._playFrame = requestAnimationFrame(step);
    this._k = null; this._update(); this._renderPlayer();
  }
  _stopPlay() { cancelAnimationFrame(this._playFrame); this._playFrame = null; if (this._play) this._play.playing = false; }
  _pausePlay() { if (this._play?.playing) { this._stopPlay(); this._renderPlayer(); } }
  // Jump to a point in the range (0..1), paused.
  _seek(f) {
    if (!this._isRange()) return;
    const w = this._when;
    this._stopPlay();
    this._play = { at: w.from + (w.to - w.from) * Math.min(1, Math.max(0, f)), playing: false };
    this._seekFrame ||= requestAnimationFrame(() => { this._seekFrame = null; this._k = null; this._update(); this._renderPlayer(); });
  }
  // The play bar under the chart, for ranges: built once per range, then only its parts change.
  _renderPlayer() {
    const el = this.shadowRoot.querySelector('.player');
    if (!el) return;
    if (!this._isRange()) { el.hidden = true; el.innerHTML = ''; el._w = null; return; }
    const w = this._when, p = this._play, at = p ? p.at : w.to;
    if (el._w !== w) {
      el._w = w;
      el.innerHTML = `<button data-play aria-label="Play"></button><input type="range" data-k="seek" min="0" max="1000" aria-label="Playback position"><span class="ptime"></span><button data-export class="export"></button>`;
    }
    el.hidden = false;
    const b = el.querySelector('[data-play]'), playing = !!p?.playing;
    b.innerHTML = playing ? PAUSE : PLAY;
    b.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    const seek = el.querySelector('[data-k="seek"]');
    if (this.shadowRoot.activeElement !== seek || playing) seek.value = String(Math.round((at - w.from) / (w.to - w.from) * 1000));
    seek.style.setProperty('--p', `${(at - w.from) / (w.to - w.from) * 100}%`);
    const o = w.to - w.from > 86400000 ? { weekday: 'short', hour: 'numeric', minute: '2-digit' } : { hour: 'numeric', minute: '2-digit' };
    const x = this._export, xb = el.querySelector('[data-export]');
    el.querySelector('.ptime').textContent = !x ? this._fmt(at, o) : x.error ? 'Export failed' : x.blob ? 'Video ready' : `Exporting ${Math.floor(x.p * 100)}%`;
    el.classList.toggle('busy', !!x);
    b.disabled = seek.disabled = !!x;
    const [icon, tip] = !x || x.error ? [FILM, 'Export video'] : x.blob ? ['Save video', 'Save video'] : ['✕', 'Stop exporting'];
    if (xb.dataset.icon !== tip) { xb.dataset.icon = tip; xb.innerHTML = icon; xb.setAttribute('aria-label', tip); xb.title = tip; }
    xb.classList.toggle('save', !!x?.blob);
  }
  // ---- exporting a range as video -------------------------------------------
  // Plays the range frame by frame (not in real time), draws each frame of the chart at
  // 1920×1080 with a header of title, time and what the system is doing, and encodes an
  // MP4 with WebCodecs, or records WebM in real time where WebCodecs can't encode H.264.
  _exportClick() {
    const x = this._export;
    if (!x) return this._exportVideo();
    if (x.blob) return this._saveVideo();
    x.cancel = true;                      // exporting: stop
  }
  async _exportVideo() {
    if (!this._isRange() || this._export) return;
    this._closePop(); this._pausePlay(); this._hover();
    const x = this._export = { p: 0, cancel: false }, w = this._when, keep = this._play;
    this._renderPlayer();
    try {
      // Wait for the range's history (and the comparison's) and for a zoom to finish.
      for (let i = 0; !this._pastData() || (this._cmp && !this._ghostData()) || this._anim || this._waiting; i++) {
        if (i > 150 || x.cancel) throw new Error(x.cancel ? 'cancelled' : 'history not loaded');
        await new Promise(r => setTimeout(r, 200));
      }
      const VW = 1920, VH = 1080, TOP = VH - VW * H / W, fps = 30;
      const n = Math.max(2, Math.round(this._playDur() / 1000 * fps)), hold = 2 * fps;   // then 2 s on the last frame
      const cv = document.createElement('canvas'); cv.width = VW; cv.height = VH;
      const ctx = cv.getContext('2d'), look = this._videoLook();
      const draw = async at => {
        this._play = { at, playing: false }; this._k = null; this._update();
        const img = new Image(), url = URL.createObjectURL(new Blob([this._frameSvg(look, VW, VW * H / W)], { type: 'image/svg+xml' }));
        img.src = url;
        try { await img.decode(); } finally { URL.revokeObjectURL(url); }
        ctx.fillStyle = look.bg; ctx.fillRect(0, 0, VW, VH);
        this._videoHeader(ctx, look, at, VW, TOP);
        ctx.drawImage(img, 0, TOP, VW, VH - TOP);
      };
      const frames = n + hold, atOf = i => w.from + (w.to - w.from) * Math.min(1, i / (n - 1));
      const name = `climate-${localStamp(w.from).replace(/[T:]/g, '-')}`;
      const out = await this._encodeMp4(cv, frames, fps, atOf, draw, x).catch(e => { if (e.message === 'no-codec') return null; throw e; })
        ?? await this._recordWebm(cv, frames, fps, atOf, draw, x);
      x.blob = out; x.name = `${name}.${out.type.includes('mp4') ? 'mp4' : 'webm'}`;
      // A download needs a recent click on touch devices (the share sheet does): there, ask.
      if (!(navigator.maxTouchPoints > 0 && navigator.canShare)) this._saveVideo();
    } catch (e) {
      if (e.message !== 'cancelled') { console.error('climate-matrix-card: video export failed', e); x.error = true; }
      if (!x.error) this._export = null;
    } finally {
      this._play = keep; this._k = null; this._update(); this._renderPlayer();
      if (x.error) setTimeout(() => { if (this._export === x) { this._export = null; this._renderPlayer(); } }, 4000);
    }
  }
  async _saveVideo() {
    const x = this._export;
    if (!x?.blob) return;
    this._export = null; this._renderPlayer();
    const file = new File([x.blob], x.name, { type: x.blob.type });
    if (navigator.maxTouchPoints > 0 && navigator.canShare?.({ files: [file] })) {
      try { return await navigator.share({ files: [file] }); } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a'), url = URL.createObjectURL(file);
    a.href = url; a.download = x.name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  async _encodeMp4(cv, frames, fps, atOf, draw, x) {
    if (typeof VideoEncoder === 'undefined') throw new Error('no-codec');
    const base = { width: cv.width, height: cv.height, bitrate: 10e6, framerate: fps, avc: { format: 'avc' } };
    let cfg = null;
    for (const codec of ['avc1.640028', 'avc1.4d0028', 'avc1.420028'])
      if ((await VideoEncoder.isConfigSupported({ ...base, codec }).catch(() => ({})))?.supported) { cfg = { ...base, codec }; break; }
    if (!cfg) throw new Error('no-codec');
    const samples = [];
    let avcC = null, fail = null, last = null;
    const enc = new VideoEncoder({
      output: (chunk, meta) => {
        if (meta?.decoderConfig?.description) avcC ??= meta.decoderConfig.description;
        const d = new Uint8Array(chunk.byteLength); chunk.copyTo(d); samples.push([d, chunk.type === 'key']);
      },
      error: e => { fail = e; },
    });
    enc.configure(cfg);
    try {
      for (let i = 0; i < frames; i++) {
        if (x.cancel) throw new Error('cancelled');
        if (fail) throw fail;
        if (atOf(i) !== last) await draw(last = atOf(i));   // the closing hold repeats the last frame
        const f = new VideoFrame(cv, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });
        enc.encode(f, { keyFrame: i % (fps * 2) === 0 });
        f.close();
        while (enc.encodeQueueSize > 4) await new Promise(r => setTimeout(r, 5));
        x.p = (i + 1) / frames; this._renderPlayer();
      }
      await enc.flush();
    } finally { if (enc.state !== 'closed') enc.close(); }
    if (fail) throw fail;
    if (!avcC) throw new Error('no-codec');
    const desc = avcC instanceof ArrayBuffer ? avcC : avcC.buffer.slice(avcC.byteOffset, avcC.byteOffset + avcC.byteLength);
    return mp4(samples, desc, cv.width, cv.height, fps);
  }
  // Without WebCodecs: record the canvas while drawing frames at their real pace.
  async _recordWebm(cv, frames, fps, atOf, draw, x) {
    if (!cv.captureStream || typeof MediaRecorder === 'undefined') throw new Error('video export not supported here');
    const type = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
    const stream = cv.captureStream(0), track = stream.getVideoTracks()[0];
    const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 10e6 }), parts = [];
    rec.ondataavailable = e => e.data.size && parts.push(e.data);
    const done = new Promise(r => { rec.onstop = r; });
    await draw(atOf(0)); rec.start();
    const t0 = performance.now();
    try {
      for (let i = 0; i < frames; i++) {
        if (x.cancel) throw new Error('cancelled');
        if (i && atOf(i) !== atOf(i - 1)) await draw(atOf(i));
        else if (i) {                     // the closing hold: a recorder drops frames that don't change
          const ctx = cv.getContext('2d'); ctx.fillStyle = i % 2 ? 'rgba(128,128,128,.02)' : 'rgba(0,0,0,.02)'; ctx.fillRect(0, cv.height - 1, 1, 1);
        }
        track.requestFrame?.();
        x.p = (i + 1) / frames; this._renderPlayer();
        const wait = t0 + (i + 1) * 1000 / fps - performance.now();
        if (wait > 0) await new Promise(r => setTimeout(r, wait));
      }
    } finally { rec.stop(); await done; track.stop(); }
    return new Blob(parts, { type: rec.mimeType || type });
  }
  // The card's theme, resolved, for drawing outside it.
  _videoLook() {
    const card = this.shadowRoot.querySelector('ha-card') || this, cs = getComputedStyle(card);
    const v = (name, d) => cs.getPropertyValue(name).trim() || d;
    let bg = cs.backgroundColor;
    if (!bg || /rgba\(.*,\s*0\)$|transparent/.test(bg)) bg = v('--card-background-color', '#1c1c1c');
    return {
      bg, font: cs.fontFamily || 'Roboto, sans-serif',
      vars: { '--card-background-color': bg, '--primary-color': v('--primary-color', '#03a9f4'), '--divider-color': v('--divider-color', 'rgba(127,127,127,.25)'),
              '--secondary-text-color': v('--secondary-text-color', '#9b9b9b'), '--primary-text-color': v('--primary-text-color', '#e1e1e1'), '--error-color': v('--error-color', '#db4437') },
    };
  }
  // The chart as it is now, as a standalone SVG document of the given pixel size.
  _frameSvg(look, pw, ph) {
    const svg = this.shadowRoot.querySelector('svg.chart').cloneNode(true);
    svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    svg.setAttribute('width', pw); svg.setAttribute('height', ph);
    svg.setAttribute('class', svg.getAttribute('class').replace(/\benter-\w+/g, ''));
    svg.setAttribute('style', Object.entries(look.vars).map(([k, val]) => `${k}:${val}`).join(';') + `;font-family:${look.font}`);
    svg.querySelectorAll('.hot').forEach(el => el.classList.remove('hot'));
    const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = CHART_CSS;
    svg.prepend(style);
    return new XMLSerializer().serializeToString(svg);
  }
  _videoHeader(ctx, look, at, VW, TOP) {
    const L = look.vars, w = this._when, pad = 56, c = this.c;
    const focus = this._rows?.find(r => r.temperature === this._focus);
    const title = [c.title, focus?.name].filter(Boolean).join(' · ');
    const sub = [this._whenLabel(), this._filterLabel(), this._cmp ? `dashed: ${this._cmp} ${this._cmp === 1 ? 'day' : 'days'} earlier` : ''].filter(Boolean).join(' · ');
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillStyle = L['--primary-text-color']; ctx.font = `500 40px ${look.font}`;
    ctx.fillText(title || sub, pad, 62);
    if (title) { ctx.fillStyle = L['--secondary-text-color']; ctx.font = `26px ${look.font}`; ctx.fillText(sub, pad, 100); }
    // The time, large, and what the system is doing then.
    ctx.textAlign = 'right';
    const o = w.to - w.from > 86400000 ? { weekday: 'short', hour: 'numeric', minute: '2-digit' } : { hour: 'numeric', minute: '2-digit' };
    ctx.fillStyle = L['--primary-text-color']; ctx.font = `500 56px ${look.font}`;
    const time = this._fmt(at, o), tw = ctx.measureText(time).width;
    ctx.fillText(time, VW - pad, 82);
    const acts = this._actSrc(), kind = KIND[acts[indexAt(acts, at)]?.[1]];
    const label = { heat: 'Heating', cool: 'Cooling', fan: 'Fan' }[kind] || 'Idle';
    const col = kind ? c[kind + '_color'] : L['--secondary-text-color'];
    ctx.font = `30px ${look.font}`;
    const right = VW - pad - tw - 40, lw = ctx.measureText(label).width;
    ctx.fillStyle = col; ctx.fillText(label, right, 78);
    ctx.beginPath(); ctx.arc(right - lw - 20, 68, 10, 0, 7); ctx.fill();
    // How far through the range.
    const f = (at - w.from) / (w.to - w.from), y = TOP - 10, x0 = pad, x1 = VW - pad;
    ctx.fillStyle = L['--divider-color']; ctx.fillRect(x0, y, x1 - x0, 4);
    ctx.fillStyle = L['--primary-color']; ctx.fillRect(x0, y, (x1 - x0) * f, 4);
  }
  // Compare with the same view `days` earlier (0: off).
  _setCompare(days) {
    this._cmp = days;
    this._k = null;
    this._update();
    this._renderPop();
  }
  // The history behind the comparison's ghost trails, or null while it loads (or when off).
  // Live, it loads a few hours ahead, so the ghosts can follow the clock without refetching.
  _ghostData() {
    if (!this._cmp) return null;
    const off = this._cmp * 86400000, w = this._when, mins = this._trailMins;
    const need = this._isRange() ? [w.from - off, w.to - off] : [this._now() - off - mins * 60000, this._now() - off];
    const covers = p => p && p.off === off && p.from <= need[0] && p.to >= need[1];
    if (covers(this._ghost)) return this._ghost;
    if (covers(this._ghostJob)) return null;
    const end = Math.min(Date.now(), need[1] + (this._isRange() ? 0 : w ? 86400000 : 6 * 3600000));
    const from = w && !this._isRange() ? Math.min(need[0], midnight(need[1]) - mins * 60000) : need[0];
    const job = this._ghostJob = { off, from, to: end };
    this._fetchPast(from, end).then(p => {
      if (this._ghostJob !== job) return;
      this._ghostJob = null; this._ghost = { ...p, off }; this._k = null; this._update();
    });
    return null;
  }
  // History covering what the chart shows in the past, or null while it loads. A moment loads
  // its whole day at once, so scrubbing through the day doesn't wait on the server.
  _pastData() {
    const w = this._when, need = this._isRange() ? [w.from, w.to] : [w.at - this._trailMins * 60000, w.at];
    const covers = p => p && p.from <= need[0] && p.to >= need[1];
    if (covers(this._past)) return this._past;
    if (covers(this._pastJob)) return null;
    const win = this._isRange() ? need
      : [midnight(w.at) - this._trailMins * 60000, Math.min(midnight(w.at) + 86400000, Date.now())];
    const job = this._pastJob = { from: win[0], to: Math.max(win[1], need[1]) };
    this._fetchPast(job.from, job.to).then(p => {
      if (this._pastJob !== job) return;   // a newer request took over
      this._pastJob = null; this._past = p; this._k = null; this._update();
    });
    return null;
  }
  async _fetchPast(from, to) {
    const h = this._hass, c = this.c, out = { from, to, hist: new Map(), therm: [] };
    const ids = [...new Set([...c.rooms.flatMap(r => [r.temperature, r.humidity]), c.outdoor])].filter(Boolean);
    if (!h?.callWS) return out;
    const q = { type: 'history/history_during_period', start_time: new Date(from).toISOString(),
                end_time: new Date(to).toISOString(), significant_changes_only: false };
    try {
      const [res, tres] = await Promise.all([
        ids.length ? h.callWS({ ...q, entity_ids: ids, minimal_response: true, no_attributes: true }) : {},
        // The thermostat with its attributes, for its setpoints and its own reading.
        c.thermostat ? h.callWS({ ...q, entity_ids: [c.thermostat] }) : {}]);
      for (const [id, list] of Object.entries(res || {}))
        out.hist.set(id, list.map(e => [e.lu * 1000, parseFloat(e.s)]).filter(([, v]) => !isNaN(v)));
      let a = {};
      out.therm = (tres?.[c.thermostat] || []).map(e => [e.lu * 1000, { state: e.s, attributes: a = e.a || a }]);
      out.acts = out.therm.map(([t, st]) => [t, st.attributes.hvac_action ?? null]);
    } catch (e) { /* no history access: nothing to show */ }
    return out;
  }
  _lang() { return this._hass?.locale?.language || this._hass?.language; }
  // Times follow the user's Home Assistant profile: 12 or 24 hour, the language's habit, or the
  // device's. A bare hour gets its minutes in 24 hour time ("06:00", not "06").
  _timeOpts(o) {
    if (!o.hour) return o;
    let f = this._hass?.locale?.time_format;
    if (f === 'system') f = /h1[12]/.test(new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hourCycle) ? '12' : '24';
    if (f === '12') return { ...o, hourCycle: 'h12' };
    if (f === '24') return { ...o, minute: o.minute || '2-digit', hourCycle: 'h23' };
    return o;
  }
  _fmt(ms, o) { return new Date(ms).toLocaleString(this._lang(), this._timeOpts(o)); }
  _whenLabel() {
    const w = this._when, o = { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
    if (!this._isRange()) return this._fmt(w.at, o);
    const f = new Intl.DateTimeFormat(this._lang(), this._timeOpts(o));
    return f.formatRange ? f.formatRange(w.from, w.to) : `${f.format(w.from)} – ${f.format(w.to)}`;
  }
  // ---- picking rooms ---------------------------------------------------------
  _shows(r) { return !this._only || this._only.has(r.temperature); }
  // Show only these rooms (temperature entities), or every room (null).
  _setFilter(ids) {
    const all = this.c.rooms.map(r => r.temperature);
    this._only = ids && ids.size && ids.size < all.length ? new Set(ids) : null;
    try {
      if (this._only) localStorage.setItem(this._filterKey, JSON.stringify([...this._only]));
      else localStorage.removeItem(this._filterKey);
    } catch (e) { /* storage is off: the filter lasts until reload */ }
    if (this._focus && this._only && !this._only.has(this._focus)) { this._focus = null; this._drawn = null; }
    this._k = null; this._update();
    if (this._pop?.kind === 'filter') this._renderPop();
  }
  // What the filter shows, in a word or two: a group's name, a room's, or how many rooms.
  _filterLabel() {
    const o = this._only;
    if (!o) return '';
    const g = this._groups.find(([, set]) => set.size === o.size && [...set].every(id => o.has(id)));
    if (g) return g[0];
    return o.size === 1 ? this.c.rooms.find(r => o.has(r.temperature))?.name : `${o.size} of ${this.c.rooms.length} rooms`;
  }
  _renderFilter(el) {
    const o = this._only, label = this._filterLabel();
    el.style.colorScheme = this._hass?.themes?.darkMode ? 'dark' : 'light';
    const groups = this._groups.length ? `<div class="presets groups">
        <button data-group="" class="${o ? '' : 'on'}">All</button>${this._groups.map(([name], i) =>
        `<button data-group="${i + 1}" class="${label === name ? 'on' : ''}">${esc(name)}</button>`).join('')}</div>` : '';
    const n = o ? o.size : this.c.rooms.length;
    el.innerHTML = `${groups}<div class="picks" role="group" aria-label="Rooms">${this.c.rooms.map(r => {
      const on = this._shows(r);
      return `<label><input type="checkbox" data-pick="${esc(r.temperature)}" ${on ? 'checked' : ''} ${on && n === 1 ? 'disabled' : ''}>
        <span class="sw" style="background:${esc(r.color || 'var(--primary-color)')}"></span>${esc(r.name)}</label>`;
    }).join('')}</div>${o ? '<button class="live" data-unfilter>Show all rooms</button>' : ''}`;
    el.hidden = false;
  }
  // ---- the time popover -----------------------------------------------------
  _openPop(kind = 'time') {
    this._pop = { kind, tab: this._isRange() ? 'range' : 'at' };
    this._renderPop();
    const el = this.shadowRoot.querySelector('.pop');
    el?.classList.add('opening');
    el?.addEventListener('animationend', () => el.classList.remove('opening'), { once: true });
    if (this._skel) this.shadowRoot.querySelector(kind === 'filter' ? '[data-filter]' : '[data-pop]')?.setAttribute('aria-expanded', 'true');
  }
  _closePop(refocus) {
    if (!this._pop) return;
    const sel = this._pop.kind === 'filter' ? '[data-filter]' : '[data-pop]';
    this._pop = null;
    const el = this.shadowRoot.querySelector('.pop');
    if (el) { el.hidden = true; el.innerHTML = ''; }
    this.shadowRoot.querySelectorAll('[aria-expanded]').forEach(b => b.setAttribute('aria-expanded', 'false'));
    if (refocus) this.shadowRoot.querySelector(sel)?.focus();
  }
  _renderPop() {
    const el = this.shadowRoot.querySelector('.pop');
    if (!el || !this._pop) return;
    if (this._pop.kind === 'filter') return this._renderFilter(el);
    const w = this._when, now = Date.now(), tab = this._pop.tab;
    const at = w && !this._isRange() ? w.at : now;
    const [from, to] = this._isRange() ? [w.from, w.to] : [now - 86400000, now];
    const span = this._isRange() ? Math.round((to - from) / 60000) : null;
    el.style.colorScheme = this._hass?.themes?.darkMode ? 'dark' : 'light';
    el.innerHTML = `
      <div class="seg" role="tablist">${[['at', 'Moment'], ['range', 'Range']].map(([k, l]) =>
        `<button role="tab" data-tab="${k}" aria-selected="${tab === k}" class="${tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      ${tab === 'at' ? `
        <label>Day <input type="date" data-k="day" value="${localDay(at)}" max="${localDay(now)}"></label>
        <input type="range" data-k="tod" aria-label="Time of day" min="0" step="5" ${this._todAttrs(at)}>
        <div class="tod">${this._fmt(at, { hour: 'numeric', minute: '2-digit' })}</div>` : `
        <div class="presets">${PRESETS.map(([m, l]) =>
          `<button data-preset="${m}" class="${span === m && now - to < 120000 ? 'on' : ''}">${l}</button>`).join('')}</div>
        <label>From <input type="datetime-local" data-k="from" value="${localStamp(from)}" max="${localStamp(now)}"></label>
        <label>To <input type="datetime-local" data-k="to" value="${localStamp(to)}" max="${localStamp(now)}"></label>`}
      <div class="sub">Compare with earlier</div>
      <div class="presets">${CMP.map(([d, l]) => `<button data-cmp="${d}" class="${this._cmp === d ? 'on' : ''}">${l}</button>`).join('')}</div>
      ${w ? '<button class="live" data-live>Back to live</button>' : ''}`;
    el.hidden = false;
  }
  // The time-of-day slider for the day of `at`, which ends at the current time today.
  _todAttrs(at) {
    const day = midnight(at), max = Math.min(1435, Math.floor((Date.now() - day) / 300000) * 5);
    return `max="${max}" value="${Math.min(max, Math.round((at - day) / 300000) * 5)}"`;
  }
  _popClick(e) {
    const grp = e.target.closest('[data-group]')?.dataset.group;
    if (grp != null) return this._setFilter(grp ? this._groups[grp - 1][1] : null);
    const tab = e.target.closest('[data-tab]')?.dataset.tab;
    if (tab) { this._pop.tab = tab; return this._renderPop(); }
    const cmp = e.target.closest('[data-cmp]')?.dataset.cmp;
    if (cmp != null) return this._setCompare(+cmp);
    const m = +e.target.closest('[data-preset]')?.dataset.preset;
    if (m) { const now = Date.now(); this._setWhen({ from: now - m * 60000, to: now }); this._renderPop(); }
  }
  _popInput(e) {
    if (e.target.dataset?.k === 'seek') return this._seek(+e.target.value / 1000);
    const pick = e.target.dataset?.pick;
    if (pick) {
      if (e.type !== 'change') return;
      const ids = new Set(this._only || this.c.rooms.map(r => r.temperature));
      if (e.target.checked) ids.add(pick); else ids.delete(pick);
      return this._setFilter(ids);
    }
    const k = e.target.dataset?.k;
    if (!k || !this._pop) return;
    const pop = this.shadowRoot.querySelector('.pop'), val = n => pop.querySelector(`[data-k="${n}"]`)?.value;
    if (k === 'day' || k === 'tod') {
      const [y, mo, d] = (val('day') || '').split('-').map(Number);
      if (!y) return;
      const day = new Date(y, mo - 1, d).getTime(), tod = pop.querySelector('[data-k="tod"]');
      if (k === 'day') tod.outerHTML = `<input type="range" data-k="tod" aria-label="Time of day" min="0" step="5" ${this._todAttrs(day + (+tod.value) * 60000)}>`;
      const at = Math.min(Date.now(), day + (+val('tod')) * 60000);
      pop.querySelector('.tod').textContent = this._fmt(at, { hour: 'numeric', minute: '2-digit' });
      // While dragging, redraw at most once a frame.
      this._nextWhen = { at };
      this._whenFrame ||= requestAnimationFrame(() => this._setWhen(this._nextWhen));
      if (!pop.querySelector('.live')) pop.insertAdjacentHTML('beforeend', '<button class="live" data-live>Back to live</button>');
    } else if (e.type === 'change') {         // from / to: once a value is picked
      const from = Date.parse(val('from')), to = Math.min(Date.now(), Date.parse(val('to')));
      if (from < to) { this._setWhen({ from, to }); this._renderPop(); }
    }
  }
  set hass(h) {
    const c = this.c;
    this._hass = h;
    this._record(h);
    if (!this._histLoaded) {
      // With trails showing, load history right away. Otherwise preload it shortly after the
      // card appears, so that zooming in, which always shows a trail, is ready to go.
      if (this._minutes()) this._loadHistory(h);
      else this._prefetch ||= setTimeout(() => { if (!this._histLoaded && this._hass) this._loadHistory(this._hass); }, 3000);
    }
    this._update();
  }
  // Work out every room's reading at the time shown (live, or from the past's history) and
  // redraw if anything changed.
  _update() {
    const h = this._hass, c = this.c;
    if (!h) return;
    const unit = unitOf(c.unit) || unitOf(h.config?.unit_system?.temperature) || 'F';
    let read, therm;
    if (this._when) {
      const past = this._pastData();
      if (!past) {                        // still loading: just say so in the header
        if (this._skel) this.shadowRoot.querySelector('h2').innerHTML = this._header({ focus: this._rows?.find(r => r.temperature === this._focus) });
        return;
      }
      const at = this._now();
      read = id => valueAt(past.hist.get(id) || [], at) ?? NaN;
      const i = indexAt(past.therm, at);
      therm = i < 0 ? null : past.therm[i][1];
    } else {
      read = id => parseFloat(h.states[id]?.state);
      therm = h.states[c.thermostat];
    }
    const rows = c.rooms.map(r => {
      const tu = unitOf(h.states[r.temperature]?.attributes?.unit_of_measurement) || unit;
      const t = convert(read(r.temperature), tu, unit), rh = read(r.humidity);
      return { ...r, tableOnly: !!r.table_only, t, rh, dp: dew(t, rh, unit), tUnit: tu };
    }).filter(r => this._shows(r) && !isNaN(r.t) && !isNaN(r.rh));
    const setpoints = this._setpoints(therm, unit);
    // Each room's difference from the thermostat's own reading (NaN without a thermostat).
    const tt = convert(parseFloat(therm?.attributes?.current_temperature),
      unitOf(h.config?.unit_system?.temperature) || unit, unit);
    for (const r of rows) r.dt = r.t - tt;
    this._stats = this._isRange() ? this._rangeStats(unit) : null;
    for (const r of rows) {
      const st = this._stats?.rooms.get(r.temperature);
      r.hr = st ? st.on : NaN; r.ir = st ? st.off : NaN; r.fr = st?.fan ?? NaN; r.rate = st;
    }
    const ghost = this._ghostData();
    // Comparing: each room's readings at the time compared, for the table's changes.
    if (ghost) for (const r of rows) {
      const at = this._now() - ghost.off, tv = valueAt(ghost.hist.get(r.temperature) || [], at), rh = valueAt(ghost.hist.get(r.humidity) || [], at);
      if (tv !== undefined && rh !== undefined) { const t = convert(tv, r.tUnit, unit); r.then = { t, rh, dp: dew(t, rh, unit) }; }
    }
    const key = JSON.stringify([unit, this._when, this._cmp, !!ghost, setpoints, tt, rows.map(r => [r.name, r.t, r.rh])]);
    if (key === this._k) return;          // only redraw when a reading changes
    this._k = key;
    this._rows = rows;
    this._setpointList = setpoints;
    this._hasDelta = !isNaN(tt);
    this._unit = UNITS[unit];
    this._unitKey = unit;
    this._zone = { t: this._unit.zone, h: [40, 60], ...c.zone };
    this._render();
  }
  // Heating (or cooling) and idle rates for every room and the thermostat over the range shown,
  // worked out once per range: { mode, duty, therm, rooms: Map(temperature entity -> rates) }.
  // Null when the system barely ran.
  _rangeStats(unit) {
    const past = this._past, w = this._when, c = this.c, h = this._hass;
    if (!past || !past.acts) return null;
    if (this._statsFor?.past === past && this._statsFor.unit === unit && this._statsFor.w === w) return this._statsFor.stats;
    const from = Math.max(w.from, past.from), to = Math.min(w.to, past.to);
    let heat = 0, cool = 0;
    for (let i = 0; i < past.acts.length; i++) {
      const a = KIND[past.acts[i][1]], t0 = Math.max(from, past.acts[i][0]), t1 = Math.min(to, past.acts[i + 1]?.[0] ?? to);
      if (t1 > t0) { if (a === 'heat') heat += t1 - t0; else if (a === 'cool') cool += t1 - t0; }
    }
    let stats = null;
    if (Math.max(heat, cool) >= 600000) {
      const mode = cool > heat ? 'cool' : 'heat';
      const inUnit = (list, u) => !list ? list : u === unit ? list : list.map(([t, v]) => [t, convert(v, u, unit)]);
      const haUnit = unitOf(h.config?.unit_system?.temperature) || unit;
      const ou = unitOf(h.states[c.outdoor]?.attributes?.unit_of_measurement) || haUnit;
      const outdoor = c.outdoor ? inUnit(past.hist.get(c.outdoor), ou) : null;
      const therm = rates(past.therm.map(([t, s]) => [t, convert(parseFloat(s.attributes.current_temperature), haUnit, unit)])
        .filter(([, v]) => !isNaN(v)), past.acts, from, to, mode, outdoor);
      const rooms = new Map();
      for (const r of c.rooms) {
        if (!r.temperature || r.temperature === c.outdoor) continue;
        const tu = unitOf(h.states[r.temperature]?.attributes?.unit_of_measurement) || unit;
        const st = rates(inUnit(past.hist.get(r.temperature), tu), past.acts, from, to, mode, outdoor);
        if (st) { if (therm && Math.abs(therm.on) > 0.05) st.ratio = st.on / therm.on; rooms.set(r.temperature, st); }
      }
      const hasFan = [...rooms.values()].some(x => x.fan !== undefined);
      stats = { mode, duty: (mode === 'heat' ? heat : cool) / (to - from), therm, rooms, hasFan };
    }
    this._statsFor = { past, unit, w, stats };
    return stats;
  }
  // One line under the chart about the range's rates: the zoomed-in room's, or the house's.
  _statsLine(focus) {
    const st = this._stats;
    if (!st) return '';
    const u = '°/h', f = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1) + u;
    const sys = st.mode === 'heat' ? 'heat' : 'AC', ing = st.mode === 'heat' ? 'heating' : 'cooling';
    const ran = `the ${sys} ran ${Math.round(st.duty * 100)}% of the time`, fan = x => x.fan !== undefined ? ` · fan only ${f(x.fan)}` : '';
    const idle = x => x.gap != null && Math.abs(x.gap) >= 3
      ? `idle ${f(x.off)} (${f(x.off / Math.abs(x.gap) * 10)} per 10° ${x.gap > 0 ? 'warmer than' : 'cooler than'} outside)` : `idle ${f(x.off)}`;
    if (focus) {
      const x = st.rooms.get(focus.temperature);
      if (!x) return `<b>${esc(focus.name)}</b> · not enough readings for rates · ${ran}`;
      const lag = x.lag ? `responds after ~${x.lag} min` : 'responds right away';
      return `<b>${esc(focus.name)}</b> · ${ing} ${f(x.on)}${x.ratio != null ? ` (${x.ratio.toFixed(1)}× the thermostat)` : ''} · ${idle(x)}${fan(x)} · ${lag} · ${ran}`;
    }
    const t = st.therm;
    return t ? `Thermostat · ${ing} ${f(t.on)} · ${idle(t)}${fan(t)} · ${ran}` : ran[0].toUpperCase() + ran.slice(1);
  }
  // The thermostat's active setpoints, in the card's unit: [{ kind: 'heat' | 'cool', t, on }]
  _setpoints(s, unit) {
    if (!s) return [];
    const a = s.attributes || {}, from = unitOf(this._hass.config?.unit_system?.temperature) || unit;
    const pick = (kind, v) => isNaN(parseFloat(v)) ? [] :
      [{ kind, t: convert(parseFloat(v), from, unit), on: a.hvac_action === (kind === 'heat' ? 'heating' : 'cooling') }];
    if (s.state === 'heat') return pick('heat', a.temperature);
    if (s.state === 'cool') return pick('cool', a.temperature);
    if (s.state === 'heat_cool' || s.state === 'auto')
      return [...pick('heat', a.target_temp_low), ...pick('cool', a.target_temp_high)];
    return [];                            // off, fan only, dry
  }
  _isOut(r) {
    const z = this._zone;
    return !r.tableOnly && !(r.t >= z.t[0] && r.t <= z.t[1] && r.rh >= z.h[0] && r.rh <= z.h[1]);
  }
  // ascending -> descending -> YAML order
  _cycleSort(col) {
    const s = this._sort;
    if (s.col !== col) this._sort = { col, dir: 1 };
    else if (s.dir === 1) this._sort = { col, dir: -1 };
    else this._sort = { col: null, dir: 1 };
    this._renderTable(col);
  }
  _sorted() {
    const { col, dir } = this._sort;
    if (!col || ['hr', 'ir', 'fr'].includes(col) && !this._stats) return this._rows;   // rate columns come and go
    return [...this._rows].sort((a, b) => col === 'name'
      ? dir * String(a.name).localeCompare(String(b.name), undefined, { numeric: true })
      : isNaN(a[col]) || isNaN(b[col]) ? isNaN(a[col]) - isNaN(b[col]) : dir * (a[col] - b[col]));   // blanks last
  }
  _textWidth(s) {
    const ctx = this._ctx || (this._ctx = document.createElement('canvas').getContext('2d'));
    ctx.font = `13px ${getComputedStyle(this).fontFamily || 'Roboto, sans-serif'}`;
    return ctx.measureText(s).width + 4;
  }
  // Light up a room's dot, label, leader line and table row together.
  _hover(room) {
    if (this._export && room) return;
    this._hot = room;
    this.shadowRoot.querySelectorAll('[data-room]').forEach(el => el.classList.toggle('hot', el.dataset.room === room));
  }
  _renderTable(focusCol) {
    const s = this._sort;
    const root = this.shadowRoot.querySelector('table');
    if (!root) return;
    // A range where the system ran gets each room's heating (or cooling) and idle rates.
    const st = this._stats, cols = COLS.filter(([k]) => k !== 'dt' || this._hasDelta);
    if (st) cols.splice(cols.findIndex(([k]) => k === 'rh'), 0,
      ['hr', st.mode === 'heat' ? 'Heating' : 'Cooling', `°/h while the ${st.mode === 'heat' ? 'heat' : 'AC'} runs (allowing for the room's delay), and in small print compared with the thermostat's spot`],
      ['ir', 'Idle', `°/h while the ${st.mode === 'heat' ? 'heat' : 'AC'} and fan are off`],
      ...st.hasFan ? [['fr', 'Fan', '°/h while only the fan runs, moving air between rooms']] : []);
    const rate = v => isNaN(v) ? '—' : Math.abs(v) < 0.05 ? '0.0' : (v > 0 ? '+' : '−') + Math.abs(v).toFixed(1);
    const cell = {
      name: r => `<td>${esc(r.name)}</td>`,
      t: r => `<td>${r.t.toFixed(1)}°${chg(r, 't')}</td>`,
      dt: r => delta(r),
      hr: r => `<td>${rate(r.hr)}${r.rate?.ratio != null ? `<span class="chg">${r.rate.ratio.toFixed(1)}×</span>` : ''}</td>`,
      ir: r => `<td>${rate(r.ir)}</td>`,
      fr: r => `<td>${rate(r.fr)}</td>`,
      rh: r => `<td>${r.rh.toFixed(1)}%${chg(r, 'rh')}</td>`,
      dp: r => `<td class="${r.dp > this._unit.muggy ? 'warn' : ''}">${r.dp.toFixed(1)}°${chg(r, 'dp')}</td>`,
    };
    // Rooms 2 °F (1 °C) or more off the thermostat get the heat or cool color.
    const far = this._unitKey === 'C' ? 1 : 2;
    const delta = r => `<td class="dt" style="${Math.abs(r.dt) >= far ? `color:${r.dt > 0 ? this.c.heat_color : this.c.cool_color}` : ''}">${
      Math.abs(r.dt) < 0.05 ? '0.0' : (r.dt > 0 ? '+' : '−') + Math.abs(r.dt).toFixed(1)}°</td>`;
    // Comparing: how far each reading moved since the time compared, in small print.
    const chg = (r, k) => {
      if (!r.then) return '';
      const d = r[k] - r.then[k];
      return `<span class="chg">${Math.abs(d) < 0.05 ? '±0' : (d > 0 ? '+' : '−') + Math.abs(d).toFixed(1)}</span>`;
    };
    root.innerHTML = `<thead><tr>${cols.map(([k, label, tip]) => {
      const on = s.col === k;
      return `<th aria-sort="${on ? (s.dir === 1 ? 'ascending' : 'descending') : 'none'}"><button data-col="${k}" class="${on ? 'on' : ''}"${tip ? ` title="${tip}"` : ''}>${label}<span class="arr">${on ? (s.dir === 1 ? '▲' : '▼') : ''}</span></button></th>`;
    }).join('')}</tr></thead><tbody>
      ${this._sorted().map(r => `<tr class="${this._isOut(r) ? 'out' : ''} ${r.temperature === this._focus ? 'focus' : ''} zoomable" data-room="${esc(r.temperature)}">${cols.map(([k]) => cell[k](r)).join('')}</tr>`).join('')}${
      !this._rows.length && this._when ? `<tr class="empty"><td colspan="${cols.length}">No readings recorded at this time</td></tr>` : ''}</tbody>`;
    // With small print in many cells (rates, comparing) a narrow card can't fit it all on one
    // line: stack the small print under each value instead.
    root.classList.remove('stack');
    if (root.querySelector('.chg')) {
      const box = root.parentElement, cs = getComputedStyle(box);
      const room = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      if (room > 0 && root.offsetWidth > room + 1) root.classList.add('stack');
    }
    if (focusCol) root.querySelector(`button[data-col="${focusCol}"]`)?.focus();
    if (this._hot) this._hover(this._hot);   // keep the glow when a reading updates mid-hover
  }
  // A room's trail over the `mins` minutes up to `now`: [[t, rh, age 0..1], ...]. Sampled every
  // minute, or more sparsely for long ranges, so a week is still a few hundred segments.
  _path(r, mins, now, ghost) {
    const src = ghost ? ghost.hist : this._src(), th = src.get(r.temperature), hh = src.get(r.humidity), path = [];
    if (!th || !hh || !mins) return path;
    if (ghost) now -= ghost.off;
    const acts = ghost ? [] : this._actSrc(), act = at => KIND[acts[indexAt(acts, at)]?.[1]] || null;
    // Sample on a grid fixed to the clock, not counted back from `now`, so as time moves (live,
    // or playing a range back) the points stay put and only the newest stretch grows. A range
    // keeps one spacing for its whole length, so it doesn't change partway through playback.
    const w = this._when, full = this._isRange() ? (w.to - w.from) / 60000 : mins;
    const step = Math.max(1, Math.ceil(full / 300)) * 60000;
    // A range's trails start exactly at its start (shifted, for a ghost), not at a rounded span.
    const start = this._isRange() && mins === this._span(true) ? w.from - (ghost?.off || 0) : now - mins * 60000, len = now - start || 1;
    for (let at = Math.ceil(start / step) * step; at < now; at += step) {
      const t = valueAt(th, at), rh = valueAt(hh, at);
      if (t !== undefined && rh !== undefined) path.push([convert(t, r.tUnit, this._unitKey), rh, (at - start) / len, act(at)]);
    }
    if (ghost) {                          // a ghost ends where the room was at the time compared
      const t = valueAt(th, now), rh = valueAt(hh, now);
      if (t !== undefined && rh !== undefined) path.push([convert(t, r.tUnit, this._unitKey), rh, 1, null]);
    } else if (path.length) path.push([r.t, r.rh, 1, act(now)]);   // always end at the dot
    return path;
  }
  // Stretches of a trail while the system ran: [{ kind, pts }], each a polyline so its glow is
  // even (overlapping round-capped segments would bead). A segment counts from its start point.
  _runs(path) {
    const runs = [];
    let cur = null;
    for (let i = 1; i < path.length; i++) {
      const k = path[i - 1][3];
      if (!k) { cur = null; continue; }
      if (!cur || cur.kind !== k) runs.push(cur = { kind: k, pts: [path[i - 1]] });
      cur.pts.push(path[i]);
    }
    return runs;
  }
  // Curves of equal dew point across the plot, so rooms sharing the same air line up along one.
  // Spaced to give a handful in view, plus the muggy threshold in the warning color. Each is
  // labeled where it enters the plot at the top or left edge, unless that spot is taken.
  // Returns { svg, boxes } (the label boxes, for the room labels to steer around).
  _dewLines(tx, hy, X, Y, blocked = [], op = 1) {
    if (this.c.dew_lines === false) return { svg: '', boxes: [] };
    const u = this._unitKey, [tlo, thi] = tx, [hlo, hhi] = hy;
    const dlo = dew(tlo, Math.max(1, hlo), u), dhi = dew(thi, Math.min(100, hhi), u);
    const step = (u === 'F' ? [1, 2, 5, 10, 20] : [0.5, 1, 2, 5, 10]).find(s => (dhi - dlo) / s <= 7) || 20;
    const lines = [];
    for (let d = Math.ceil(dlo / step) * step; d < dhi; d += step) lines.push({ d, muggy: false });
    const mug = this._unit.muggy;
    if (mug > dlo && mug < dhi) {
      const near = lines.find(l => Math.abs(l.d - mug) < 1e-6);
      if (near) near.muggy = true; else lines.push({ d: mug, muggy: true });
    }
    let svg = '';
    const boxes = [], N = 48;
    for (const { d, muggy } of lines) {
      const pts = [];
      for (let i = 0; i <= N; i++) {
        const t = tlo + (thi - tlo) * i / N, rh = rhAt(t, d, u);
        if (rh <= 100) pts.push([t, rh]);
      }
      if (pts.length < 2) continue;
      svg += `<polyline points="${pts.map(([t, rh]) => `${X(t).toFixed(1)},${Y(Math.min(rh, hhi + (hhi - hlo))).toFixed(1)}`).join(' ')}" class="dewl ${muggy ? 'muggy' : ''}"${op < 1 ? ` opacity="${op.toFixed(3)}"` : ''}/>`;
      // Where it enters the plot: the left edge if it's already below the top there, else the top.
      const rl = rhAt(tlo, d, u);
      let x, y;
      if (rl <= hhi && rl >= hlo) { x = X(tlo) + 3; y = Y(rl) + 11; }
      else if (rl > hhi) {
        // solve rhAt(t) = hhi for t: the dew point d at humidity hhi has temperature t
        const D = convert(d, u, 'C'), g = 17.62 * D / (243.12 + D) - Math.log(hhi / 100), t = convert(243.12 * g / (17.62 - g), 'C', u);
        if (t >= thi) continue;
        x = X(t) + 3; y = M.t + 11;
      } else continue;
      const text = `${+d.toFixed(1)}°`, w = this._textWidth(text) * 10 / 13;
      const box = { x0: x, x1: x + w, y0: y - 9, y1: y + 2 };
      if (box.x1 > W - M.r || box.y1 > H - M.b || [...blocked, ...boxes].some(b => overlap(box, b) > 0)) continue;
      boxes.push(box);
      svg += `<text x="${x}" y="${y}" class="dewl-lbl ${muggy ? 'muggy' : ''}"${op < 1 ? ` opacity="${op.toFixed(3)}"` : ''}>${text}</text>`;
    }
    return { svg, boxes };
  }
  // A trail's opacity by age (0 oldest, 1 newest). A range keeps its oldest end visible.
  _fade(age) { return (this._isRange() ? 0.16 : 0.08) + (this._isRange() ? 0.47 : 0.55) * age * age; }
  // What the chart shows for a zoomed-in room (by temperature entity) or the overview (null).
  _layout(focusKey) {
    const c = this.c, now = this._now();
    // Table-only rooms (crawlspace, attic, outdoors) stay off the chart entirely.
    const fit = this._rows.filter(r => !r.tableOnly);
    // Zoomed in: only that room (table-only ones too), with its trail always on and the axes
    // fitted to the trail.
    const focus = focusKey && this._rows.find(r => r.temperature === focusKey);
    const shown = focus ? [focus] : fit, mins = this._span(!!focus);
    const paths = new Map();
    for (const r of shown) { const p = this._path(r, mins, now); if (p.length) paths.set(r, p); }
    // Comparing: each room's ghost trail, the same stretch of time some days earlier.
    const g = this._cmp ? this._ghostData() : null, ghosts = new Map();
    if (g) for (const r of shown) { const p = this._path(r, mins, now, g); if (p.length) ghosts.set(r, p); }
    let tx, hy;
    if (focus) {
      const path = [...(paths.get(focus) || [[focus.t, focus.rh]]), ...(ghosts.get(focus) || [])];
      tx = zoomAxis(path.map(p => p[0]), this._unitKey === 'F' ? 2 : 1);
      hy = zoomAxis(path.map(p => p[1]), 4);
    } else {
      const sp = this._setpointList.map(p => p.t), zt = this._zone.t;
      // A range fits its trails too: where the rooms went is the point of looking at one.
      const pts = fit.map(r => [r.t, r.rh]);
      if (this._isRange()) for (const p of [...paths.values(), ...ghosts.values()]) pts.push(...p);
      else for (const p of ghosts.values()) pts.push(p.at(-1));   // where each ghost ends
      tx = axis(pts.map(p => p[0]), [Math.min(zt[0], ...sp), Math.max(zt[1], ...sp)], this._unit.pad, this._unit.snap, c.t_min, c.t_max);
      hy = axis(pts.map(p => Math.min(98, Math.max(2, p[1]))), this._zone.h, 2, 5, c.h_min, c.h_max);
    }
    // Playing back: keep the axes fitted to the whole range, so they don't creep as trails grow.
    if (this._play) {
      const k = JSON.stringify([this._when, focusKey, this._cmp, !!this._ghost, this._unitKey, this._only && [...this._only]]);
      if (this._fit?.k !== k) {
        const p = this._play;
        this._play = null;
        try { const full = this._layout(focusKey); this._fit = { k, tx: full.tx, hy: full.hy }; } finally { this._play = p; }
      }
      ({ tx, hy } = this._fit);
    }
    return { now, fit, focus, shown, mins, paths, ghosts, tx, hy };
  }
  // A zoomed-in room's markers every 15 minutes (or wider, for long trails), so you can tell
  // which way it moved: [{ t, rh, text, col, label: [dx, dy] offset of its text, or null }].
  // Markers on top of the dot or the previous marker are skipped, and labels go wherever they
  // don't collide, or are dropped.
  _markers(L) {
    const { focus, paths, mins, now, tx, hy } = L, out = [];
    if (!focus || !paths.has(focus)) return out;
    const X = v => M.l + (v - tx.lo) / (tx.hi - tx.lo) * (W - M.l - M.r);
    const Y = v => H - M.b - (v - hy.lo) / (hy.hi - hy.lo) * (H - M.t - M.b);
    const px = X(focus.t), py = Y(focus.rh), col = focus.color || 'var(--primary-color)';
    // where the room's own label goes, without disturbing the remembered label spots
    const [spot] = placeLabels([{ key: focus.temperature, x: px, y: py, w: this._textWidth(focus.name) }],
      { x0: M.l, x1: W - 2, y0: 2, y1: H - M.b }, [], new Map(this._spots));
    const src = this._src(), th = src.get(focus.temperature), hh = src.get(focus.humidity);
    const every = [15, 30, 60, 120, 240, 360, 720, 1440].find(s => mins / s <= 6) || 2880, step = every * 60000;
    // Live, markers count back from now ("15 min"). In the past they sit on the clock ("6:30 AM",
    // or "Tue 6 AM" across days), which says more about a night than "3 h" before its end.
    const times = [];
    if (!this._when) for (let n = every; n <= mins; n += every) times.push([now - n * 60000, n < 60 ? `${n} min` : `${n / 60} h`]);
    else {
      const o = mins > 1440 ? { weekday: 'short', hour: 'numeric' } : { hour: 'numeric', minute: every < 60 ? '2-digit' : undefined };
      const day = midnight(now);
      for (let at = day + Math.floor((now - day) / step) * step; at >= now - mins * 60000; at -= step)
        if (at < now - 60000) times.push([at, this._fmt(at, o)]);
    }
    const taken = [spot.box, { x0: px - 7, x1: px + 7, y0: py - 7, y1: py + 7 }];
    let last = [px, py];
    for (const [at, text] of times) {
      const tv = valueAt(th, at), rh = valueAt(hh, at);
      if (tv === undefined || rh === undefined) continue;
      const t = convert(tv, focus.tUnit, this._unitKey), x = X(t), y = Y(rh);
      if (x < M.l || x > W - M.r || y < M.t || y > H - M.b || Math.hypot(x - last[0], y - last[1]) < 8) continue;
      last = [x, y];
      const w = this._textWidth(text) * 11 / 13, hgt = 12;
      let label = null;
      for (const [dx, dy] of [[1, -1], [1, 1], [-1, -1], [-1, 1], [1, 0], [-1, 0]]) {
        const cx = x + dx * (7 + w / 2), cy = y + dy * 9;
        const box = { x0: cx - w / 2, x1: cx + w / 2, y0: cy - hgt / 2, y1: cy + hgt / 2 };
        if (box.x0 < M.l || box.x1 > W - M.r || box.y0 < M.t || box.y1 > H - M.b) continue;
        if (taken.some(o => overlap(box, o) > 0)) continue;
        taken.push(box, { x0: x - 4, x1: x + 4, y0: y - 4, y1: y + 4 });
        label = [cx - x, cy - y];
        break;
      }
      out.push({ t, rh, text, col, label });
    }
    return out;
  }
  _header(L) {
    const w = this._when, f = L.focus, open = this._pop?.kind === 'time' ? 'true' : 'false', fopen = this._pop?.kind === 'filter' ? 'true' : 'false';
    let right = f ? `<button class="zoom" data-zoomout>${esc(f.name)}${w ? '' : ` · last ${L.mins} min`} ✕</button>` : '';
    right += this._only
      ? `<span class="flt"><button data-filter aria-expanded="${fopen}" aria-label="Change rooms shown">${FUNNEL}${esc(this._filterLabel())}</button><button data-unfilter aria-label="Show all rooms">✕</button></span>`
      : `<button class="clock" data-filter aria-expanded="${fopen}" aria-label="Pick rooms to show" title="Pick rooms to show">${FUNNEL}</button>`;
    if (this._cmp) right += `<span class="cmp"><button data-pop aria-label="Change comparison" title="Compared with ${this._cmp} ${this._cmp === 1 ? 'day' : 'days'} earlier">vs −${this._cmp} ${this._cmp === 1 ? 'day' : 'days'}${this._ghostJob ? ' …' : ''}</button><button data-uncmp aria-label="Stop comparing">✕</button></span>`;
    right += w
      ? `<span class="when"><button data-pop aria-expanded="${open}" aria-label="Change time">${CLOCK}${esc(this._whenLabel())}${this._pastJob ? ' …' : ''}</button><button data-live aria-label="Back to live">✕</button></span>`
      : `<button class="clock" data-pop aria-expanded="${open}" aria-label="Look back in time" title="Look back in time">${CLOCK}</button>`;
    return `<span>${esc(this.c.title ?? "")}</span><span class="right">${right}</span>`;
  }
  _render() {
    // Mid-zoom, or waiting to start one: the zoom draws the finished chart when it ends.
    if (this._anim || this._waiting) return;
    const c = this.c, m = M, L = this._layout(this._focus);
    const { now, focus, shown, mins, paths, tx, hy } = L;
    this._drawn = focus ? focus.temperature : null;
    this._view = { tx: [tx.lo, tx.hi], hy: [hy.lo, hy.hi] };
    const X = v => m.l + (v - tx.lo) / (tx.hi - tx.lo) * (W - m.l - m.r);
    const Y = v => H - m.b - (v - hy.lo) / (hy.hi - hy.lo) * (H - m.t - m.b);
    let g = '';
    g += `<rect x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}" fill="none" class="grid"/>`;
    for (const v of tx.ticks)
      g += `<line x1="${X(v)}" x2="${X(v)}" y1="${m.t}" y2="${H - m.b}" class="grid"/><text x="${X(v)}" y="${H - 8}" text-anchor="${X(v) > W - m.r - 16 ? 'end' : 'middle'}" class="ax">${v.toFixed(tx.dec || 0)}°</text>`;
    for (const v of hy.ticks)
      g += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" class="grid"/><text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end" class="ax">${v.toFixed(hy.dec || 0)}%</text>`;
    const z = this._zone;
    g += `<clipPath id="plot"><rect x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}"/></clipPath>
          <rect x="${X(z.t[0])}" y="${Y(z.h[1])}" width="${X(z.t[1]) - X(z.t[0])}" height="${Y(z.h[0]) - Y(z.h[1])}" clip-path="url(#plot)"
           fill="${c.zone_color}" fill-opacity=".12" stroke="${c.zone_color}" stroke-dasharray="4 3"/>`;
    if (!focus) g += `<text x="${X(z.t[1]) - 6}" y="${Y(z.h[1]) + 16}" text-anchor="end" fill="${c.zone_color}">comfort zone</text>`;
    g += '<!--dew-->';                    // filled in once the room labels are placed
    // Thermostat setpoints: solid while that system is running, dashed while idle.
    for (const p of this._setpointList) if (p.t >= tx.lo && p.t <= tx.hi)
      g += `<line x1="${X(p.t)}" x2="${X(p.t)}" y1="${m.t}" y2="${H - m.b}" stroke="${c[p.kind + '_color']}"
             class="setpoint ${p.kind} ${p.on ? 'on' : ''}"/>`;

    // Readings beyond the axis range fall off the chart, so they take no part in label layout.
    // Trails fade and thin with age, and are clipped to the plot area.
    const trails = [], glows = [], ghosts = [];
    for (const [r, data] of L.ghosts) {
      const col = r.color || 'var(--primary-color)', end = data.at(-1), key = esc(r.temperature);
      if (data.length > 1) ghosts.push(`<polyline points="${data.map(p => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(' ')}" stroke="${col}" class="ghost" data-room="${key}"/>`);
      // A faint link from where the room was to where it is, so each ghost finds its room.
      // Zoomed in on one room there's no doubt which room it is, so no link.
      const now = paths.get(r)?.at(-1) || [r.t, r.rh];
      if (!focus) ghosts.push(`<line x1="${X(end[0])}" y1="${Y(end[1])}" x2="${X(now[0])}" y2="${Y(now[1])}" stroke="${col}" class="ghost-link" data-room="${key}"/>`);
      ghosts.push(`<circle cx="${X(end[0])}" cy="${Y(end[1])}" r="4" stroke="${col}" class="ghost-dot" data-room="${key}"/>`);
    }
    for (const [r, data] of paths) {
      for (const { kind, pts } of this._runs(data)) {
        const a = pts.reduce((n, p) => n + p[2], 0) / pts.length;
        glows.push(`<polyline points="${pts.map(p => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(' ')}" stroke="${c[kind + '_color']}"
          stroke-width="${(6 + 2.6 * a).toFixed(2)}" style="--o:${this._fade(a).toFixed(3)}" class="act" data-room="${esc(r.temperature)}"/>`);
      }
      const path = data.map(([t, rh, a]) => [X(t), Y(rh), a]), col = r.color || 'var(--primary-color)';
      for (let i = 1; i < path.length; i++) {
        const [x1, y1, a1] = path[i - 1], [x2, y2, a2] = path[i];
        if (Math.hypot(x2 - x1, y2 - y1) < 0.05) continue;
        const a = (a1 + a2) / 2;
        trails.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${col}" stroke-width="${(0.6 + 2.6 * a).toFixed(2)}"
          style="--o:${this._fade(a).toFixed(3)}" class="trail" data-room="${esc(r.temperature)}"/>`);
      }
    }
    g += `<g clip-path="url(#plot)">${ghosts.join('')}${glows.join('')}${trails.join('')}</g>`;

    const pts = shown.filter(r => r.t >= tx.lo && r.t <= tx.hi && r.rh >= hy.lo && r.rh <= hy.hi)
      .map(r => ({ key: r.temperature, name: r.name, x: X(r.t), y: Y(r.rh), w: this._textWidth(r.name), col: r.color || 'var(--primary-color)' }));
    const zx = X(z.t[1]) - 6, zy = Y(z.h[1]);
    const spots = placeLabels(pts, { x0: m.l, x1: W - 2, y0: 2, y1: H - m.b },
      focus ? [] : [{ x0: zx - this._textWidth('comfort zone'), x1: zx, y0: zy + 4, y1: zy + 20 }], this._spots);
    // Dew point curves go under everything, and their labels give way to the rooms'.
    const zoneBox = focus ? [] : [{ x0: zx - this._textWidth('comfort zone'), x1: zx, y0: zy + 4, y1: zy + 20 }];
    const dl = this._dewLines([tx.lo, tx.hi], [hy.lo, hy.hi], X, Y,
      [...zoneBox, ...spots.map(sp => sp.box), ...pts.map(p => ({ x0: p.x - 6, x1: p.x + 6, y0: p.y - 6, y1: p.y + 6 }))]);
    g = g.replace('<!--dew-->', `<g clip-path="url(#plot)">${dl.svg}</g>`);
    const lines = pts.map((p, i) => spots[i].line
      ? `<line x1="${spots[i].line[0]}" y1="${spots[i].line[1]}" x2="${spots[i].line[2]}" y2="${spots[i].line[3]}" stroke="${p.col}" class="lead" data-room="${esc(p.key)}"/>` : '');
    // Halos (visible on hover only), then hover targets, then dots, so a neighbor's
    // halo or hover target never covers a dot.
    const ring = (p, r, attrs) => `<circle cx="${p.x}" cy="${p.y}" r="${r}" data-room="${esc(p.key)}" ${attrs}/>`;
    const dots = [...pts.map(p => ring(p, 9, `fill="${p.col}" class="halo"`)),
                  ...pts.map(p => ring(p, 9, 'fill="transparent" class="hit"')),
                  ...pts.map(p => ring(p, 4.5, `fill="${p.col}" class="dot"`))];
    const labels = pts.map((p, i) => `<text x="${(spots[i].box.x0 + spots[i].box.x1) / 2}" y="${(spots[i].box.y0 + spots[i].box.y1) / 2 + 4.5}" text-anchor="middle" fill="${p.col}" style="--c:${esc(p.col)}" class="lbl" data-room="${esc(p.key)}">${esc(p.name)}</text>`);
    let marks = '';
    for (const k of this._markers(L)) {
      const x = X(k.t), y = Y(k.rh);
      marks += `<circle cx="${x}" cy="${y}" r="3" fill="var(--card-background-color)" stroke="${k.col}" stroke-width="1.5" class="mark"/>`;
      if (k.label) marks += `<text x="${x + k.label[0]}" y="${y + k.label[1] + 4}" text-anchor="middle" class="mark-lbl">${k.text}</text>`;
    }
    g += lines.join('') + marks + dots.join('') + labels.join('');

    const focusCol = this.shadowRoot.activeElement?.dataset.col;
    // The card is built once per config and then updated in place, so the time popover
    // survives redraws (dragging its slider redraws the chart many times a second).
    if (this._skel !== this.c) {
      this.shadowRoot.innerHTML = `<style>
      ha-card{padding:16px;position:relative}
      h2{margin:0 0 8px;font-size:18px;display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;min-height:26px}
      .right{margin-left:auto;display:flex;align-items:center;gap:10px;font-size:13px;font-weight:400}
      .zoom{all:unset;cursor:pointer;color:var(--secondary-text-color)}
      .clock{all:unset;cursor:pointer;display:inline-flex;padding:4px;border-radius:50%;color:var(--secondary-text-color);opacity:.6;transition:opacity .15s}
      .clock:hover,.clock[aria-expanded=true]{opacity:1} .clock:focus-visible,.when button:focus-visible{outline:2px solid var(--primary-color);outline-offset:1px}
      .when{display:inline-flex;align-items:center;border-radius:14px;background:color-mix(in srgb, var(--primary-color) 16%, transparent);color:var(--primary-text-color)}
      .when button{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:6px;padding:3px 4px 3px 9px;border-radius:14px}
      .when button[data-live]{padding:3px 9px 3px 5px;color:var(--secondary-text-color)} .when button[data-live]:hover{color:var(--primary-text-color)}
      .when svg{color:var(--primary-color)}
      .pop{position:absolute;top:48px;right:16px;z-index:3;width:264px;box-sizing:border-box;display:grid;gap:10px;padding:12px;font-size:13px;
        background:var(--card-background-color);border:1px solid var(--divider-color);border-radius:12px;box-shadow:0 8px 28px rgba(0,0,0,.35);
} .pop.opening{animation:cm-pop .14s ease-out} .pop[hidden]{display:none}
      @keyframes cm-pop{from{opacity:0;transform:translateY(-4px)}}
      .seg{display:grid;grid-template-columns:1fr 1fr;padding:2px;border-radius:8px;background:color-mix(in srgb, var(--primary-text-color) 8%, transparent)}
      .seg button{all:unset;cursor:pointer;text-align:center;padding:4px 0;border-radius:6px;color:var(--secondary-text-color)}
      .seg button.on{background:var(--card-background-color);color:var(--primary-text-color);box-shadow:0 1px 3px rgba(0,0,0,.25)}
      .pop label{display:grid;grid-template-columns:40px 1fr;align-items:center;gap:8px;color:var(--secondary-text-color)}
      .pop input[type=date],.pop input[type=datetime-local]{min-width:0;font:inherit;color:var(--primary-text-color);background:transparent;
        border:1px solid var(--divider-color);border-radius:6px;padding:4px 6px}
      .pop input[type=range]{width:100%;margin:0;accent-color:var(--primary-color)}
      .tod{text-align:center;font-size:16px;color:var(--primary-text-color);font-variant-numeric:tabular-nums;margin-top:-4px}
      .presets{display:flex;gap:6px} .presets button{all:unset;cursor:pointer;flex:1;text-align:center;padding:3px 0;border-radius:12px;border:1px solid var(--divider-color);color:var(--secondary-text-color)}
      .presets button:hover{color:var(--primary-text-color)} .presets button.on{border-color:var(--primary-color);color:var(--primary-color)}
      .pop .live{all:unset;cursor:pointer;justify-self:end;color:var(--primary-color)}
      .pop button:focus-visible{outline:2px solid var(--primary-color);outline-offset:1px}
      .empty td{text-align:center;color:var(--secondary-text-color);padding:12px}
      .zoom:hover{color:var(--primary-text-color)} .zoom:focus-visible{outline:2px solid var(--primary-color);outline-offset:2px}
      svg.chart{width:100%;height:auto;display:block} ${CHART_CSS}
      .lbl,.hit{cursor:pointer} tr.zoomable{cursor:pointer}
      .lbl{transition:stroke .15s} .lbl.hot{stroke:color-mix(in srgb, var(--c) 40%, var(--card-background-color))}
      .stats{margin:6px 2px 0;font-size:12px;line-height:1.5;color:var(--secondary-text-color)} .stats[hidden]{display:none} .stats b{font-weight:500;color:var(--primary-text-color)}
      .player{display:flex;align-items:center;gap:10px;margin:6px 0 2px;font-size:13px;color:var(--secondary-text-color)} .player[hidden]{display:none}
      .player button{all:unset;cursor:pointer;display:inline-flex;padding:3px;border-radius:50%;color:var(--primary-color)}
      .player button:hover{background:color-mix(in srgb, var(--primary-color) 14%, transparent)} .player button:focus-visible{outline:2px solid var(--primary-color);outline-offset:1px}
      .player input{flex:1;min-width:0;margin:0;height:4px;appearance:none;-webkit-appearance:none;border-radius:2px;cursor:pointer;
        background:linear-gradient(to right, var(--primary-color) var(--p, 100%), var(--divider-color) var(--p, 100%))}
      .player input::-webkit-slider-thumb{-webkit-appearance:none;width:12px;height:12px;border-radius:50%;background:var(--primary-color);border:none}
      .player input::-moz-range-thumb{width:12px;height:12px;border-radius:50%;background:var(--primary-color);border:none}
      .player input:focus-visible{outline:2px solid var(--primary-color);outline-offset:4px}
      .player .export{color:var(--secondary-text-color);font-size:13px} .player .export:hover{color:var(--primary-text-color)}
      .player .export.save{padding:3px 10px;border-radius:12px;color:var(--primary-color);border:1px solid var(--primary-color)}
      .player button:disabled,.player input:disabled{opacity:.4;cursor:default} .player.busy .ptime{min-width:7.5em}
      .ptime{min-width:5.5em;text-align:right;font-variant-numeric:tabular-nums;color:var(--primary-text-color)}
      .right>*{white-space:nowrap} .cmp{display:inline-flex;align-items:center;border-radius:14px;border:1px dashed var(--divider-color);color:var(--secondary-text-color)}
      .cmp button{all:unset;cursor:pointer;padding:2px 4px 2px 9px} .cmp button[data-uncmp]{padding:2px 9px 2px 4px}
      .cmp button:hover{color:var(--primary-text-color)} .cmp button:focus-visible{outline:2px solid var(--primary-color);outline-offset:1px}
      .flt{display:inline-flex;align-items:center;border-radius:14px;background:color-mix(in srgb, var(--primary-text-color) 9%, transparent);color:var(--primary-text-color)}
      .flt button{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:5px;padding:3px 4px 3px 9px;border-radius:14px} .flt svg{color:var(--secondary-text-color)}
      .flt button[data-unfilter]{padding:3px 9px 3px 4px;color:var(--secondary-text-color)} .flt button:hover{color:var(--primary-text-color)} .flt button:focus-visible{outline:2px solid var(--primary-color);outline-offset:1px}
      .presets.groups{flex-wrap:wrap} .presets.groups button{flex:0 1 auto;padding:3px 10px}
      .picks{display:grid;gap:2px;max-height:300px;overflow:auto;margin:0 -4px;padding:0 4px}
      .pop .picks label{display:flex;align-items:center;gap:8px;padding:3px 2px;color:var(--primary-text-color);cursor:pointer;border-radius:6px}
      .pop .picks label:hover{background:color-mix(in srgb, var(--primary-text-color) 6%, transparent)}
      .picks input{margin:0;accent-color:var(--primary-color)} .picks input:disabled+.sw{opacity:.6}
      .sw{width:10px;height:10px;border-radius:50%;flex:none}
      .pop .sub{color:var(--secondary-text-color);margin:2px 0 -4px;padding-top:8px;border-top:1px solid var(--divider-color)}
      table{width:100%;border-collapse:collapse;font-size:14px;margin-top:8px} th{font-weight:400;color:var(--secondary-text-color)}
      th,td{text-align:right;padding:4px 6px;border-bottom:1px solid var(--divider-color);white-space:nowrap} th:first-child,td:first-child{text-align:left}
      th button{all:unset;cursor:pointer;padding:2px 0} th button:hover,th button.on{color:var(--primary-text-color)}
      th button:focus-visible{outline:2px solid var(--primary-color);outline-offset:2px;border-radius:2px}
      .arr{font-size:9px;margin-left:4px;vertical-align:1px} .arr:empty{display:none}
      tr.out td{background:color-mix(in srgb, ${c.highlight_color} 13%, transparent)}
      tbody td{transition:background-color .15s}
      .chg{display:inline-block;min-width:3.2em;margin-left:5px;font-size:11px;color:var(--secondary-text-color);font-variant-numeric:tabular-nums}
      table.stack .chg{display:block;min-width:0;margin:-2px 0 0;line-height:1.2}
      tr.hot td{background:color-mix(in srgb, var(--primary-text-color) 9%, transparent)}
      tr.out.hot td{background:color-mix(in srgb, ${c.highlight_color} 28%, transparent)}
      tr.out td:first-child{box-shadow:inset 3px 0 0 ${c.highlight_color}} td:first-child,th:first-child{padding-left:10px}
      tr.focus td,tr.out.focus td{background:color-mix(in srgb, var(--primary-color) 18%, transparent)}
      tr.focus td:first-child{box-shadow:inset 3px 0 0 var(--primary-color)}
      .anim{pointer-events:none}
      @keyframes cm-in{from{opacity:0}}
      .enter-in .lbl,.enter-in .lead,.enter-out .lbl,.enter-out .lead{animation:cm-in .3s ease-out backwards}
      .warn{color:var(--error-color)}</style>
      <ha-card><h2></h2><svg class="chart" viewBox="0 0 ${W} ${H}"></svg><div class="stats" hidden></div><div class="player" hidden></div>${this._showTable ? '<table></table>' : ''}<div class="pop" role="dialog" aria-label="Time" hidden></div></ha-card>`;
      this._skel = this.c;
    }
    const root = this.shadowRoot;
    root.querySelector('h2').innerHTML = this._header(L);
    const svg = root.querySelector('svg.chart');
    svg.setAttribute('class', `chart trail-${focus ? 'on zoomed' : this._mode()}${this._enter ? ` enter-${this._enter}` : ''}`);
    svg.innerHTML = g;
    this._renderTable(focusCol);
    this._renderPlayer();
    const sl = root.querySelector('.stats'), line = this._statsLine(focus);
    if (sl.innerHTML !== line) sl.innerHTML = line;
    sl.hidden = !line;
  }
  getCardSize() { return this._showTable ? 8 : 5; }
  // Starter config for the card picker: devices that report both temperature and humidity.
  static getStubConfig(hass) {
    const devices = {};
    for (const [id, s] of Object.entries(hass?.states || {})) {
      const kind = s.attributes?.device_class, dev = hass.entities?.[id]?.device_id;
      if (!dev || !id.startsWith('sensor.') || (kind !== 'temperature' && kind !== 'humidity')) continue;
      (devices[dev] ||= {})[kind] ||= id;
    }
    const rooms = Object.entries(devices).filter(([, d]) => d.temperature && d.humidity).slice(0, 6)
      .map(([dev, d]) => ({ name: hass.devices?.[dev]?.name_by_user || hass.devices?.[dev]?.name || d.temperature,
                            temperature: d.temperature, humidity: d.humidity }));
    return { rooms };
  }
}
customElements.define('climate-matrix-card', ClimateMatrixCard);

window.customCards = window.customCards || [];
window.customCards.push({
  type: 'climate-matrix-card',
  name: 'Climate Matrix',
  description: 'Temperature and humidity for every room on one chart, with a comfort zone.',
  preview: true,
});
