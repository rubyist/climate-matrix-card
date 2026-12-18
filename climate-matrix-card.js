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

// points: [{key, x, y, w}]; prev: Map of key -> last candidate id, so that
// labels don't hop around when a reading moves slightly.
function placeLabels(points, bounds, blocked, prev) {
  const dots = points.map(p => ({ x0: p.x - 6, x1: p.x + 6, y0: p.y - 6, y1: p.y + 6 }));
  const cands = points.map((p, i) => candidates(p).map(c => {
    const b = c.box;
    let cost = c.base - (prev.get(p.key) === c.id ? 6 : 0);
    if (b.x0 < bounds.x0 || b.x1 > bounds.x1 || b.y0 < bounds.y0 || b.y1 > bounds.y1) cost += 5000;
    for (const o of blocked) cost += overlap(b, o) * 3 + (segHitsBox(c.line, o) ? 40 : 0);
    dots.forEach((d, j) => { if (j !== i) cost += overlap(b, d) * 4 + (segHitsBox(c.line, d) ? 30 : 0); });
    return { ...c, cost };
  }));
  const pair = (a, b) => overlap(a.box, b.box) * 5 + (crosses(a.line, b.line) ? 80 : 0) +
    (segHitsBox(a.line, b.box) ? 80 : 0) + (segHitsBox(b.line, a.box) ? 80 : 0);
  const pick = points.map(() => null);
  for (let pass = 0; pass < 12; pass++) { // settle each label against the others until stable
    let changed = false;
    cands.forEach((cs, i) => {
      let best = null, bestCost = Infinity;
      for (const c of cs) {
        let cost = c.cost;
        for (let j = 0; j < pick.length && cost < bestCost; j++) if (j !== i && pick[j]) cost += pair(c, pick[j]);
        if (cost < bestCost) { best = c; bestCost = cost; }
      }
      if (best !== pick[i]) { pick[i] = best; changed = true; }
    });
    if (!changed) break;
  }
  points.forEach((p, i) => prev.set(p.key, pick[i].id));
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
  let i = hist.length - 1;
  while (i >= 0 && hist[i][0] > at) i--;
  if (i < 0) return undefined;
  const [t0, v0] = hist[i], next = hist[i + 1];
  return next ? v0 + (next[1] - v0) * (at - t0) / (next[0] - t0) : v0;
}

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

class ClimateMatrixCard extends HTMLElement {
  setConfig(c) {
    if (!Array.isArray(c.rooms)) throw new Error('rooms: list required');
    if (c.unit != null && !unitOf(c.unit)) throw new Error('unit: must be C or F');
    // trail: on | off | hover. Some YAML parsers read unquoted on/off as true/false.
    const tr = c.trail ?? 'on';
    this._trailMode = tr === true ? 'on' : tr === false ? 'off' : String(tr).toLowerCase();
    if (!['on', 'off', 'hover'].includes(this._trailMode)) throw new Error('trail: must be on, off or hover');
    this._trailMins = Math.max(1, Number(c.trail_minutes ?? 60) || 60);
    this.c = { title: 'Climate matrix', zone_color: '#9b5cff', highlight_color: '#c2a36b',
               heat_color: '#e5534b', cool_color: '#4a90e2', ...c };
    this._k = null;                       // config changed: force a redraw
    this._hist = new Map();               // entity -> [[ms, value], ...] for the trails
    this._histLoaded = false; this._histDone = false; this._histReady = null;
    clearTimeout(this._prefetch); this._prefetch = null;
    this._spots = new Map();
    this._sort = this._sort || { col: null, dir: 1 };
    if (!this.shadowRoot) {
      this.attachShadow({ mode: 'open' });
      this.shadowRoot.addEventListener('click', e => {
        const b = e.target.closest('button[data-col]');
        if (b) return this._cycleSort(b.dataset.col);
        if (e.target.closest('[data-zoomout]')) return this._zoom(null);
        const room = e.target.closest('[data-room]')?.dataset.room;
        if (room && this._rows?.some(r => r.temperature === room)) this._zoom(this._focus === room ? null : room);
        else if (e.target.closest('svg') && this._focus) this._zoom(null);   // empty chart area
      });
      this.shadowRoot.addEventListener('mouseover', e => this._hover(e.target.closest('[data-room]')?.dataset.room));
      this.addEventListener('mouseleave', () => this._hover());
    }
  }
  connectedCallback() {
    // Trails age even when no reading changes, so redraw every minute.
    this._tick = setInterval(() => { if (this._rows && (this._minutes() || this._focus)) this._render(); }, 60000);
  }
  disconnectedCallback() { clearInterval(this._tick); this._stopAnim(); }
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
      const still = !this._view || !this.shadowRoot.querySelector('svg') || matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (still) this._render(); else this._animate(this._drawn ?? null, room);
    };
    // Without history yet the zoomed axes can't fit the trail, so the camera would aim at the
    // wrong range and jump when it arrives. Update the header and table now, and start the
    // move once the history is in (or after 1.5 s, whichever comes first).
    if (room && this._histReady && !this._histDone) {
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
    const to = this._layout(room), now = Date.now();
    const goal = { tx: [to.tx.lo, to.tx.hi], hy: [to.hy.lo, to.hy.hi] };
    // Whether a room's trail shows in the overview: always with trails on, and in hover mode
    // for the room under the pointer (usually the one just clicked).
    // Table-only rooms have no overview dot or trail: they appear only when zoomed in on.
    const shows = r => !r.tableOnly && (this._trailMode === 'on' || (this._trailMode === 'hover' && this._hot === r.temperature)) ? 1 : 0;
    const here = r => !r.tableOnly ? 1 : 0;
    // Each room's dot and trail visibility before (0) and after (1), and how zoomed-in its
    // trail looks (zoomed trails are brighter). A trail that wasn't showing draws itself in,
    // oldest end first, during the move; one that was showing just stays.
    const rooms = this._rows.filter(r => !r.tableOnly || r.temperature === room || r.temperature === prev).map(r => {
      const k = r.temperature;
      const sweep = k === room && !(!prev && shows(r));
      const trail = k === room ? [1, 1] : k === prev ? [1, room ? 0 : shows(r)] : [prev ? 0 : shows(r), room ? 0 : shows(r)];
      return { r, path: this._path(r, this._trailMins, now), sweep, trail,
               dot: [k === prev || !prev && here(r) ? 1 : 0, k === room || !room && here(r) ? 1 : 0],
               zoomed: [k === prev ? 1 : 0, k === room ? 1 : 0] };
    });
    // Markers fade in (or out) in place: the new room's, and the old room's when leaving it.
    const marks = [];
    if (room) marks.push({ list: this._markers(to), a: [0, 1] });
    if (prev) marks.push({ list: this._markers(this._layout(prev)), a: [1, 0] });
    this.shadowRoot.querySelector('h2').innerHTML = this._header(to);
    this._renderTable();
    const svg = this.shadowRoot.querySelector('svg'), t0 = performance.now(), dur = 650;
    svg.setAttribute('class', 'anim');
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
    if (za > 0.01) g += `<text x="${X(z.t[1]) - 6}" y="${Y(z.h[1]) + 16}" text-anchor="end" fill="${c.zone_color}" opacity="${za}">comfort zone</text>`;
    for (const p of this._setpointList)
      g += `<line x1="${X(p.t)}" x2="${X(p.t)}" y1="${M.t}" y2="${H - M.b}" stroke="${c[p.kind + '_color']}" class="setpoint ${p.kind} ${p.on ? 'on' : ''}"/>`;
    for (const { r, path, trail, sweep, zoomed } of rooms) {
      const a = lerp(trail[0], trail[1], e), z = lerp(zoomed[0], zoomed[1], e), col = r.color || 'var(--primary-color)';
      if (a < 0.01) continue;
      for (let i = 1; i < path.length; i++) {
        const [t1, h1, a1] = path[i - 1], [t2, h2, a2] = path[i], age = (a1 + a2) / 2;
        if (sweep && a2 > e) break;      // drawn so far: from the oldest end up to the move's progress
        const o = 0.08 + 0.55 * age * age, op = lerp(o, Math.min(1, o * 1.2 + 0.25), z) * a;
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
    try {
      const res = await h.callWS({ type: 'history/history_during_period', entity_ids: ids,
        start_time: new Date(Date.now() - this._trailMins * 60000).toISOString(),
        minimal_response: true, no_attributes: true, significant_changes_only: false });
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
    const unit = unitOf(c.unit) || unitOf(h.config?.unit_system?.temperature) || 'F';
    const rows = c.rooms.map(r => {
      const s = h.states[r.temperature];
      const t = convert(parseFloat(s?.state), unitOf(s?.attributes?.unit_of_measurement) || unit, unit), rh = parseFloat(h.states[r.humidity]?.state);
      return { ...r, tableOnly: !!r.table_only, t, rh, dp: dew(t, rh, unit), tUnit: unitOf(s?.attributes?.unit_of_measurement) || unit };
    }).filter(r => !isNaN(r.t) && !isNaN(r.rh));
    const setpoints = this._setpoints(h, unit);
    // Each room's difference from the thermostat's own reading (NaN without a thermostat).
    const ts = h.states[c.thermostat], tt = convert(parseFloat(ts?.attributes?.current_temperature),
      unitOf(h.config?.unit_system?.temperature) || unit, unit);
    for (const r of rows) r.dt = r.t - tt;
    const key = JSON.stringify([unit, setpoints, tt, rows.map(r => [r.name, r.t, r.rh])]);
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
  // The thermostat's active setpoints, in the card's unit: [{ kind: 'heat' | 'cool', t, on }]
  _setpoints(h, unit) {
    const s = h.states[this.c.thermostat];
    if (!s) return [];
    const a = s.attributes || {}, from = unitOf(h.config?.unit_system?.temperature) || unit;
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
    if (!col) return this._rows;
    return [...this._rows].sort((a, b) => dir * (col === 'name'
      ? String(a.name).localeCompare(String(b.name), undefined, { numeric: true }) : a[col] - b[col]));
  }
  _textWidth(s) {
    const ctx = this._ctx || (this._ctx = document.createElement('canvas').getContext('2d'));
    ctx.font = `13px ${getComputedStyle(this).fontFamily || 'Roboto, sans-serif'}`;
    return ctx.measureText(s).width + 4;
  }
  // Light up a room's dot, label, leader line and table row together.
  _hover(room) {
    this._hot = room;
    this.shadowRoot.querySelectorAll('[data-room]').forEach(el => el.classList.toggle('hot', el.dataset.room === room));
  }
  _renderTable(focusCol) {
    const s = this._sort;
    const root = this.shadowRoot.querySelector('table');
    const cols = COLS.filter(([k]) => k !== 'dt' || this._hasDelta);
    // Rooms 2 °F (1 °C) or more off the thermostat get the heat or cool color.
    const far = this._unitKey === 'C' ? 1 : 2;
    const delta = r => `<td class="dt" style="${Math.abs(r.dt) >= far ? `color:${r.dt > 0 ? this.c.heat_color : this.c.cool_color}` : ''}">${
      Math.abs(r.dt) < 0.05 ? '0.0' : (r.dt > 0 ? '+' : '−') + Math.abs(r.dt).toFixed(1)}°</td>`;
    root.innerHTML = `<thead><tr>${cols.map(([k, label]) => {
      const on = s.col === k;
      return `<th aria-sort="${on ? (s.dir === 1 ? 'ascending' : 'descending') : 'none'}"><button data-col="${k}" class="${on ? 'on' : ''}">${label}<span class="arr">${on ? (s.dir === 1 ? '▲' : '▼') : ''}</span></button></th>`;
    }).join('')}</tr></thead><tbody>
      ${this._sorted().map(r => `<tr class="${this._isOut(r) ? 'out' : ''} ${r.temperature === this._focus ? 'focus' : ''} zoomable" data-room="${esc(r.temperature)}"><td>${esc(r.name)}</td><td>${r.t.toFixed(1)}°</td>${this._hasDelta ? delta(r) : ''}<td>${r.rh.toFixed(1)}%</td>
        <td class="${r.dp > this._unit.muggy ? 'warn' : ''}">${r.dp.toFixed(1)}°</td></tr>`).join('')}</tbody>`;
    if (focusCol) root.querySelector(`button[data-col="${focusCol}"]`)?.focus();
    if (this._hot) this._hover(this._hot);   // keep the glow when a reading updates mid-hover
  }
  // A room's trail over the last `mins` minutes, sampled every minute: [[t, rh, age 0..1], ...]
  _path(r, mins, now) {
    const th = this._hist.get(r.temperature), hh = this._hist.get(r.humidity), path = [];
    if (!th || !hh || !mins) return path;
    for (let i = mins; i >= 0; i--) {
      const at = now - i * 60000, t = valueAt(th, at), rh = valueAt(hh, at);
      if (t !== undefined && rh !== undefined) path.push([convert(t, r.tUnit, this._unitKey), rh, 1 - i / mins]);
    }
    if (path.length) path.push([r.t, r.rh, 1]);   // always end at the dot
    return path;
  }
  // What the chart shows for a zoomed-in room (by temperature entity) or the overview (null).
  _layout(focusKey) {
    const c = this.c, now = Date.now();
    // Table-only rooms (crawlspace, attic, outdoors) stay off the chart entirely.
    const fit = this._rows.filter(r => !r.tableOnly);
    // Zoomed in: only that room (table-only ones too), with its trail always on and the axes
    // fitted to the trail.
    const focus = focusKey && this._rows.find(r => r.temperature === focusKey);
    const shown = focus ? [focus] : fit, mins = focus ? this._trailMins : this._minutes();
    const paths = new Map();
    for (const r of shown) { const p = this._path(r, mins, now); if (p.length) paths.set(r, p); }
    let tx, hy;
    if (focus) {
      const path = paths.get(focus) || [[focus.t, focus.rh]];
      tx = zoomAxis(path.map(p => p[0]), this._unitKey === 'F' ? 2 : 1);
      hy = zoomAxis(path.map(p => p[1]), 4);
    } else {
      const sp = this._setpointList.map(p => p.t), zt = this._zone.t;
      tx = axis(fit.map(r => r.t), [Math.min(zt[0], ...sp), Math.max(zt[1], ...sp)], this._unit.pad, this._unit.snap, c.t_min, c.t_max);
      hy = axis(fit.map(r => Math.min(98, Math.max(2, r.rh))), this._zone.h, 2, 5, c.h_min, c.h_max);
    }
    return { now, fit, focus, shown, mins, paths, tx, hy };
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
    const th = this._hist.get(focus.temperature), hh = this._hist.get(focus.humidity);
    const every = [15, 30, 60, 120].find(s => mins / s <= 6) || 240;
    const taken = [spot.box, { x0: px - 7, x1: px + 7, y0: py - 7, y1: py + 7 }];
    let last = [px, py];
    for (let n = every; n <= mins; n += every) {
      const tv = valueAt(th, now - n * 60000), rh = valueAt(hh, now - n * 60000);
      if (tv === undefined || rh === undefined) continue;
      const t = convert(tv, focus.tUnit, this._unitKey), x = X(t), y = Y(rh);
      if (x < M.l || x > W - M.r || y < M.t || y > H - M.b || Math.hypot(x - last[0], y - last[1]) < 8) continue;
      last = [x, y];
      const text = n < 60 ? `${n} min` : `${n / 60} h`, w = this._textWidth(text) * 11 / 13, hgt = 12;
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
    return esc(this.c.title) + (L.focus ? `<button class="zoom" data-zoomout>${esc(L.focus.name)} · last ${L.mins} min ✕</button>` : '');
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
    // Thermostat setpoints: solid while that system is running, dashed while idle.
    for (const p of this._setpointList) if (p.t >= tx.lo && p.t <= tx.hi)
      g += `<line x1="${X(p.t)}" x2="${X(p.t)}" y1="${m.t}" y2="${H - m.b}" stroke="${c[p.kind + '_color']}"
             class="setpoint ${p.kind} ${p.on ? 'on' : ''}"/>`;

    // Readings beyond the axis range fall off the chart, so they take no part in label layout.
    // Trails fade and thin with age, and are clipped to the plot area.
    const trails = [];
    for (const [r, data] of paths) {
      const path = data.map(([t, rh, a]) => [X(t), Y(rh), a]), col = r.color || 'var(--primary-color)';
      for (let i = 1; i < path.length; i++) {
        const [x1, y1, a1] = path[i - 1], [x2, y2, a2] = path[i];
        if (Math.hypot(x2 - x1, y2 - y1) < 0.05) continue;
        const a = (a1 + a2) / 2;
        trails.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${col}" stroke-width="${(0.6 + 2.6 * a).toFixed(2)}"
          style="--o:${(0.08 + 0.55 * a * a).toFixed(3)}" class="trail" data-room="${esc(r.temperature)}"/>`);
      }
    }
    g += `<g clip-path="url(#plot)">${trails.join('')}</g>`;

    const pts = shown.filter(r => r.t >= tx.lo && r.t <= tx.hi && r.rh >= hy.lo && r.rh <= hy.hi)
      .map(r => ({ key: r.temperature, name: r.name, x: X(r.t), y: Y(r.rh), w: this._textWidth(r.name), col: r.color || 'var(--primary-color)' }));
    const zx = X(z.t[1]) - 6, zy = Y(z.h[1]);
    const spots = placeLabels(pts, { x0: m.l, x1: W - 2, y0: 2, y1: H - m.b },
      focus ? [] : [{ x0: zx - this._textWidth('comfort zone'), x1: zx, y0: zy + 4, y1: zy + 20 }], this._spots);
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
    this.shadowRoot.innerHTML = `<style>
      ha-card{padding:16px} h2{margin:0 0 8px;font-size:18px;display:flex;align-items:baseline;gap:12px}
      .zoom{all:unset;cursor:pointer;margin-left:auto;font-size:13px;font-weight:400;color:var(--secondary-text-color)}
      .zoom:hover{color:var(--primary-text-color)} .zoom:focus-visible{outline:2px solid var(--primary-color);outline-offset:2px}
      svg{width:100%;height:auto;display:block} svg text{font-size:13px;paint-order:stroke;stroke:var(--card-background-color);stroke-width:4px;stroke-linejoin:round}
      .grid{stroke:var(--divider-color)} .ax{fill:var(--secondary-text-color)}
      .lead{stroke-width:1;stroke-opacity:.65} .dot{stroke:var(--card-background-color);stroke-width:1}
      .halo{fill-opacity:0;pointer-events:none;transition:fill-opacity .15s} .halo.hot{fill-opacity:.45}
      .lbl,.hit{cursor:pointer} tr.zoomable{cursor:pointer}
      .lbl{transition:stroke .15s} .lbl.hot{stroke:color-mix(in srgb, var(--c) 40%, var(--card-background-color))}
      .setpoint{stroke-width:1.5;stroke-dasharray:5 4;stroke-opacity:.6} .setpoint.on{stroke-dasharray:none;stroke-opacity:1}
      .trail{stroke-linecap:round;stroke-opacity:var(--o);pointer-events:none;transition:stroke-opacity .15s} .trail.hot{stroke-opacity:calc(var(--o) * 1.6 + .1)}
      .trail-hover .trail:not(.hot){stroke-opacity:0}
      .lead{pointer-events:none} .lead.hot{stroke-opacity:1;stroke-width:1.5}
      table{width:100%;border-collapse:collapse;font-size:14px;margin-top:8px} th{font-weight:400;color:var(--secondary-text-color)}
      th,td{text-align:right;padding:4px 6px;border-bottom:1px solid var(--divider-color);white-space:nowrap} th:first-child,td:first-child{text-align:left}
      th button{all:unset;cursor:pointer;padding:2px 0} th button:hover,th button.on{color:var(--primary-text-color)}
      th button:focus-visible{outline:2px solid var(--primary-color);outline-offset:2px;border-radius:2px}
      .arr{font-size:9px;margin-left:4px;vertical-align:1px} .arr:empty{display:none}
      tr.out td{background:color-mix(in srgb, ${c.highlight_color} 13%, transparent)}
      tbody td{transition:background-color .15s}
      tr.hot td{background:color-mix(in srgb, var(--primary-text-color) 9%, transparent)}
      tr.out.hot td{background:color-mix(in srgb, ${c.highlight_color} 28%, transparent)}
      tr.out td:first-child{box-shadow:inset 3px 0 0 ${c.highlight_color}} td:first-child,th:first-child{padding-left:10px}
      tr.focus td,tr.out.focus td{background:color-mix(in srgb, var(--primary-color) 18%, transparent)}
      tr.focus td:first-child{box-shadow:inset 3px 0 0 var(--primary-color)}
      .mark{pointer-events:none} svg text.mark-lbl{font-size:11px;fill:var(--secondary-text-color);pointer-events:none}
      .zoomed .trail{stroke-opacity:calc(var(--o) * 1.2 + .25)}
      .anim{pointer-events:none}
      @keyframes cm-in{from{opacity:0}}
      .enter-in .lbl,.enter-in .lead,.enter-out .lbl,.enter-out .lead{animation:cm-in .3s ease-out backwards}
      .warn{color:var(--error-color)}</style>
      <ha-card><h2>${this._header(L)}</h2>
      <svg viewBox="0 0 ${W} ${H}" class="trail-${focus ? 'on zoomed' : this._trailMode}${this._enter ? ` enter-${this._enter}` : ''}">${g}</svg>
      <table></table></ha-card>`;
    this._renderTable(focusCol);
  }
  getCardSize() { return 8; }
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
