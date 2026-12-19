// The aircraft sheet: photo, identity, route, live numbers, altitude/speed graph.
import { planes, route, photo } from './data.js?v=202612191733';
import { app, info, ident, tagHtml, esc } from './app.js?v=202612191733';
import { addLog, settings } from './store.js?v=202612191733';
import { compass, MI, fmtAlt } from './sky.js?v=202612191733';

const sheet = () => document.getElementById('sheet');
let shown = null;            // hex the sheet was built for
let extra = { route: null, photo: null };

export function openSheet(hex) {
  const el = sheet();
  if (!hex || !planes.has(hex)) { closeSheet(); return; }
  if (shown !== hex) {
    shown = hex;
    extra = { route: null, photo: null };
    const p = planes.get(hex);
    el.innerHTML = skeleton();
    el.classList.remove('hidden');
    el.scrollTop = 0;
    el.querySelector('[data-a=close]').onclick = () => app.hooks.select(null);
    el.querySelector('[data-a=follow]').onclick = () => { app.follow = !app.follow; app.hooks.center?.(hex); refresh(); };
    el.querySelector('[data-a=log]').onclick = () => logSighting(hex);
    el.querySelector('[data-a=watch]').onclick = () => toggleWatch(hex);
    photo(p.ac).then(r => { if (shown === hex) { extra.photo = r; drawPhoto(); } });
    route(p.ac).then(r => { if (shown === hex) { extra.route = r; drawRoute(); } });
  }
  el.classList.remove('hidden');
  refresh();
}

export function closeSheet() {
  shown = null;
  sheet().classList.add('hidden');
}

function skeleton() {
  return `
  <div class="grab"><span class="cs" data-f="cs"></span><span data-f="tags"></span><span class="sp"></span><button data-a="close">CLOSE</button></div>
  <div data-f="photo"></div>
  <div class="name" data-f="name"></div>
  <div class="sub" data-f="sub"></div>
  <div class="route" data-f="route">Route: checking...</div>
  <div class="grid" data-f="grid"></div>
  <canvas class="graph" data-f="graph"></canvas>
  <div class="sub" data-f="graphnote"></div>
  <div class="btns"><button data-a="follow">FOLLOW</button><button data-a="log">LOG SIGHTING</button><button data-a="watch">WATCH</button></div>`;
}

const f = name => sheet().querySelector(`[data-f=${name}]`);

function drawPhoto() {
  const r = extra.photo;
  const box = f('photo');
  if (!box) return;
  if (!r || !r.src) { box.innerHTML = ''; return; }
  box.innerHTML = `<img class="photo" src="${esc(r.src)}" alt="">
    <div class="credit">Photo: <a href="${esc(r.link)}" target="_blank" rel="noopener">${esc(r.by || 'unknown')} / planespotters.net</a></div>`;
}

function drawRoute() {
  const r = extra.route, el = f('route');
  if (!el) return;
  if (!r || !r.known) { el.innerHTML = 'Route: unknown'; return; }
  const ap = r.airports || [];
  const txt = ap.map(a => `<b>${esc(a.iata || a.icao)}</b> ${esc(a.city || a.name || '')}`).join(' → ');
  el.innerHTML = `${txt}${r.plausible === false ? ' <span class="tag ODD">MAYBE WRONG</span>' : ''}`;
}

export function refresh() {
  if (!shown) return;
  const p = planes.get(shown);
  if (!p) return;
  const ac = p.ac, i = info(p);
  f('cs').textContent = ident(ac);
  f('tags').innerHTML = tagHtml(i.why, i.watched);
  const wb = sheet().querySelector('[data-a=watch]');
  wb.classList.toggle('on', !!i.watched);
  wb.textContent = i.watched ? 'WATCHING' : 'WATCH';
  f('name').textContent = i.op ? `${i.name} · ${i.op}` : i.name;
  f('sub').textContent = [ac.reg, ac.hex.toUpperCase(), ac.type, ac.year, p.live === false ? 'OUT OF RANGE' : ''].filter(Boolean).join(' · ');
  const lk = i.lk;
  const cells = [
    ['ALT', fmtAlt(ac)],
    ['GS', ac.gs != null ? `${Math.round(ac.gs)} kt` : '--'],
    ['V/S', ac.vr != null ? `${ac.vr > 0 ? '+' : ''}${ac.vr} fpm` : '--'],
    ['TRK', ac.track != null ? `${String(Math.round(ac.track)).padStart(3, '0')}°` : '--'],
    ['SQK', ac.squawk || '--'],
    ['DIST', lk ? `${(lk.distM / MI).toFixed(1)} mi` : '--'],
    ['LOOK', lk && lk.elev != null ? `${compass(lk.az)} ${Math.round(lk.elev)}°` : '--'],
    ['SIGHT', lk ? (lk.visible ? (lk.spots && lk.spots.length ? `FROM ${lk.spots.join(', ').toUpperCase()}` : 'VISIBLE') : lk.blocked ? 'BEHIND TREES' : lk.elev != null && lk.elev < 4 ? 'BELOW HORIZON' : 'TOO FAR') : '--'],
  ];
  f('grid').innerHTML = cells.map(([k, v]) => `<div><small>${k}</small><span>${esc(v)}</span></div>`).join('');
  const fb = sheet().querySelector('[data-a=follow]');
  fb.classList.toggle('on', app.follow);
  graph(p);
}

function graph(p) {
  const c = f('graph');
  if (!c) return;
  const w = c.clientWidth, h = c.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
  if (!w) return;
  c.width = w * dpr; c.height = h * dpr;
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const tr = p.trail.filter(s => s.alt != null);
  const note = f('graphnote');
  if (tr.length < 2) { note.textContent = 'Altitude and speed graph fills in as Picket tracks this aircraft.'; return; }
  const t0 = tr[0].t, t1 = tr[tr.length - 1].t;
  const maxA = Math.max(1000, ...tr.map(s => s.alt)), maxS = Math.max(100, ...tr.map(s => s.gs || 0));
  const x = t => 4 + (w - 8) * ((t - t0) / Math.max(1, t1 - t0));
  const pad = 14;
  g.strokeStyle = '#0f3a22'; g.lineWidth = 1;
  for (let k = 1; k < 4; k++) { g.beginPath(); g.moveTo(0, pad + (h - 2 * pad) * k / 4); g.lineTo(w, pad + (h - 2 * pad) * k / 4); g.stroke(); }
  const line = (key, max, col) => {
    g.strokeStyle = col; g.lineWidth = 1.6; g.beginPath();
    tr.forEach((s, k) => { const y = h - pad - (h - 2 * pad) * ((s[key] || 0) / max); k ? g.lineTo(x(s.t), y) : g.moveTo(x(s.t), y); });
    g.stroke();
  };
  line('gs', maxS * 1.1, '#3fe6ff');
  line('alt', maxA * 1.1, '#46ff96');
  g.font = '10px Scope, monospace'; g.fillStyle = '#46ff96'; g.textAlign = 'left';
  g.fillText(`ALT max ${maxA.toLocaleString('en-US')} ft`, 4, 10);
  g.fillStyle = '#3fe6ff'; g.textAlign = 'right';
  g.fillText(`GS max ${Math.round(maxS)} kt`, w - 4, 10);
  const mins = Math.round((t1 - t0) / 60e3);
  note.textContent = `Last ${mins < 1 ? 'minute' : mins + ' min'} since Picket started tracking it.`;
}

// Watch this airframe: by registration when it has one, otherwise by hex.
function toggleWatch(hex) {
  const p = planes.get(hex);
  if (!p) return;
  const ac = p.ac, i = info(p);
  const list = settings.rules.watch || (settings.rules.watch = []);
  if (i.watched) {
    settings.rules.watch = list.filter(w => w !== i.watched);
    app.hooks.toast(`Stopped watching ${i.watched.label || i.watched.q}`);
  } else {
    const q = (ac.reg || ac.hex).toUpperCase().replace(/-/g, '');
    list.push({ q, label: `${ident(ac)} ${i.name}`.slice(0, 60) });
    app.hooks.toast(`Watching ${ident(ac)}`);
  }
  app.optsV++;
  app.hooks.rulesChanged();
  refresh();
}

function logSighting(hex) {
  const p = planes.get(hex);
  if (!p) return;
  const ac = p.ac, i = info(p);
  addLog([{
    t: Date.now(), hex, flight: ac.flight, reg: ac.reg, type: ac.type || i.row?.[2] || '', name: i.name, op: i.op,
    why: [...new Set(i.why.map(w => w.k))], text: [...new Set(i.why.map(w => w.text))].join(', '),
    az: i.lk ? Math.round(i.lk.az) : null, elev: i.lk && i.lk.elev != null ? Math.round(i.lk.elev) : null,
    mi: i.lk ? +(i.lk.distM / MI).toFixed(1) : null, alt: ac.altBaro, src: 'manual',
  }]);
  app.hooks.toast(`Logged ${ident(ac)}`);
}
