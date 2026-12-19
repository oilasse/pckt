// SKY, LOG and SET views, plus search.
import { planes, find, feed } from './data.js?v=202612191728';
import { app, info, ident, esc, ago, tagHtml } from './app.js?v=202612191728';
import { settings, saveSettings, log, addLog, clearLog } from './store.js?v=202612191728';
import { compass, MI, NM, DEFAULT_RARE, DEFAULT_RULES, TYPES, horizonAt, distM, fmtAlt, spotsFor, HOME_RADIUS_M, spotLabel, HZ_N } from './sky.js?v=202612191728';
import { openTrace } from './trace.js?v=202612191728';
import { openCamera } from './ar.js?v=202612191728';
import * as push from './push.js?v=202612191728';
import { setBasemap } from './scope.js?v=202612191728';

const $ = id => document.getElementById(id);

// ------------------------------------------------------------------ SKY
let heading = null;          // degrees the phone faces, when the compass is on
let skyPts = [];

export function initSky() {
  const c = $('skyc');
  c.addEventListener('click', e => {
    const r = c.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    let best = null, bd = 28 * 28;
    for (const [hex, px, py] of skyPts) { const d = (px - x) ** 2 + (py - y) ** 2; if (d < bd) { bd = d; best = hex; } }
    if (best) app.hooks.select(best);
  });
  $('btnCam').onclick = () => openCamera();
  $('btnCompass').onclick = async () => {
    if (heading != null) { heading = null; $('btnCompass').textContent = 'USE COMPASS'; $('skyHead').textContent = 'North up'; return; }
    try {
      if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) {
        if ((await DeviceOrientationEvent.requestPermission()) !== 'granted') throw new Error('Compass access was not allowed');
      }
      heading = 0;
      const on = e => {
        if (heading == null) return;
        if (e.webkitCompassHeading != null) heading = e.webkitCompassHeading;
        else if (e.absolute && e.alpha != null) heading = (360 - e.alpha) % 360;
      };
      window.addEventListener('deviceorientationabsolute', on);
      window.addEventListener('deviceorientation', on);
      $('btnCompass').textContent = 'NORTH UP';
    } catch (err) { app.hooks.toast(err.message); }
  };
  setInterval(() => { if (app.view === 'sky') drawSky(); }, 200);
}

export function drawSky() {
  const c = $('skyc');
  const w = c.clientWidth, h = c.clientHeight;
  if (!w) return;
  const dpr = Math.min(2, devicePixelRatio || 1);
  if (c.width !== w * dpr) { c.width = w * dpr; c.height = h * dpr; }
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const cx = w / 2, cy = h / 2, R = Math.min(w, h) / 2 - 20;
  const rot = heading || 0;
  if (heading != null) $('skyHead').textContent = `Facing ${compass(heading)} ${Math.round(heading)}°`;

  g.strokeStyle = '#0f3a22'; g.lineWidth = 1;
  for (const el of [0, 30, 60]) { g.beginPath(); g.arc(cx, cy, R * (90 - el) / 90, 0, Math.PI * 2); g.stroke(); }
  g.strokeStyle = '#1f7a47';
  g.beginPath(); g.arc(cx, cy, R * (90 - 4) / 90, 0, Math.PI * 2); g.setLineDash([3, 4]); g.stroke(); g.setLineDash([]);
  g.font = '11px Scope, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const [d, lab] of [[0, 'N'], [45, 'NE'], [90, 'E'], [135, 'SE'], [180, 'S'], [225, 'SW'], [270, 'W'], [315, 'NW']]) {
    const a = (d - rot) * Math.PI / 180;
    g.fillStyle = d === 0 ? '#d8ffe8' : '#1f7a47';
    g.fillText(lab, cx + Math.sin(a) * (R + 11), cy - Math.cos(a) * (R + 11));
    g.strokeStyle = '#0f3a22';
    g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.sin(a) * R, cy - Math.cos(a) * R); g.stroke();
  }
  // horizon mask: shade what trees and buildings block
  const spots = spotsFor(settings.rules, app.obs);
  const blockedAt = d => Math.min(...spots.map(sp => horizonAt(sp.h, d)));
  if (spots && spots.some(sp => sp.h.some(v => +v > 4))) {
    g.beginPath();
    g.arc(cx, cy, R, 0, Math.PI * 2);
    for (let d = 360; d >= 0; d -= 5) {
      const a = (d - rot) * Math.PI / 180, r = R * (90 - blockedAt(d)) / 90;
      const x = cx + Math.sin(a) * r, y = cy - Math.cos(a) * r;
      d === 360 ? g.moveTo(x, y) : g.lineTo(x, y);
    }
    g.closePath();
    g.fillStyle = 'rgba(70,255,150,0.08)';
    g.fill('evenodd');
  }
  g.fillStyle = '#1f7a47'; g.textAlign = 'left';
  g.fillText('30°', cx + 3, cy - R * 60 / 90 + 8); g.fillText('60°', cx + 3, cy - R * 30 / 90 + 8);

  skyPts = [];
  if (!app.obs) {
    g.fillStyle = '#ffc04d'; g.textAlign = 'center';
    g.fillText('Waiting for your location', cx, cy);
    $('skyList').innerHTML = '<div class="empty">The sky view needs your location. Allow location access for Picket.</div>';
    return;
  }
  const rows = [], soon = [];
  g.textBaseline = 'alphabetic';
  for (const p of planes.values()) {
    if (p.live === false) continue;
    const i = info(p);
    if (!i.lk || i.lk.elev == null || i.lk.elev < 0 || i.lk.distM > 60 * NM) continue;
    const r = R * (90 - Math.min(90, i.lk.elev)) / 90;
    const a = (i.lk.az - rot) * Math.PI / 180;
    const x = cx + Math.sin(a) * r, y = cy - Math.cos(a) * r;
    const isSel = p.ac.hex === app.sel;
    const col = isSel ? '#ffffff' : i.urgent ? '#ff4d4d' : i.notable ? '#3fe6ff' : '#46ff96';
    g.globalAlpha = i.lk.visible || isSel ? 1 : 0.3;
    g.fillStyle = col;
    g.beginPath(); g.arc(x, y, i.lk.visible ? 4 : 2.5, 0, Math.PI * 2); g.fill();
    if (i.lk.visible || isSel) { g.font = '10px Scope, monospace'; g.textAlign = 'left'; g.fillText(ident(p.ac), x + 7, y + 3); }
    g.globalAlpha = 1;
    skyPts.push([p.ac.hex, x, y]);
    if (i.lk.visible) rows.push([p, i]);
  }
  for (const p of planes.values()) {
    if (p.live === false) continue;
    const i = info(p);
    if (i.soon) soon.push([p, i]);
  }
  soon.sort((a, b) => a[1].soon.s - b[1].soon.s);
  rows.sort((a, b) => b[1].lk.elev - a[1].lk.elev);
  const soonHtml = soon.map(([p, i]) => `<div class="it" data-hex="${p.ac.hex}"><div class="a"><div class="t1">${esc(ident(p.ac))} ${tagHtml(i.why, i.watched)}</div><div class="t2">${esc(i.name)}${i.op ? ' · ' + esc(i.op) : ''}</div></div>
    <div class="r">in ~${Math.max(1, Math.round(i.soon.s / 60))} min<br>${compass(i.soon.lk.az)} ${Math.round(i.soon.lk.elev)}°</div></div>`).join('');
  const html = rows.map(([p, i]) => `<div class="it" data-hex="${p.ac.hex}"><div class="a"><div class="t1">${esc(ident(p.ac))} ${tagHtml(i.why, i.watched)}</div><div class="t2">${esc(i.name)}${i.op ? ' · ' + esc(i.op) : ''}</div></div>
    <div class="r">${compass(i.lk.az)} ${Math.round(i.lk.elev)}°<br>${(i.lk.distM / MI).toFixed(1)} mi</div></div>`).join('');
  const list = $('skyList');
  const out = (soonHtml ? `<div class="bar"><span>COMING INTO VIEW</span></div>${soonHtml}<div class="bar"><span>VISIBLE NOW</span></div>` : '')
    + (html || '<div class="empty">Nothing close enough to see right now. Dim dots are above the horizon but too far away or behind your horizon.</div>');
  if (list._last !== out) {
    list.innerHTML = out;
    list._last = out;
    list.querySelectorAll('.it').forEach(el => { el.onclick = () => app.hooks.select(el.dataset.hex); });
  }
}

// ------------------------------------------------------------------ LOG
export function initLog() {
  $('btnSync').onclick = () => syncLog(true);
}

export async function syncLog(manual) {
  if (!settings.key) { if (manual) app.hooks.toast('Turn on push in SET to sync alerts'); return; }
  try {
    const { log: srv } = await push.serverLog();
    const n = addLog((srv || []).map(e => ({ ...e, src: 'push' })));
    if (manual) app.hooks.toast(n ? `${n} new from alerts` : 'Up to date');
    if (app.view === 'log') renderLog();
  } catch (e) { if (manual) app.hooks.toast(`Sync failed: ${e.message}`); }
}

const when = t => new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function entryHtml(e) {
  const why = (e.why || []).map(k => `<span class="tag ${k}">${k}</span>`).join('');
  const dir = e.az != null && e.elev != null ? `${compass(e.az)} ${e.elev}°` : '';
  return `<div class="it" data-hex="${esc(e.hex)}"><div class="a"><div class="t1">${esc(e.flight || e.reg || (e.hex || '').toUpperCase())} ${why}</div>
    <div class="t2">${esc(e.name || e.type || '')}${e.op ? ' · ' + esc(e.op) : ''}</div>
    <div class="t2">${when(e.t)} · ${e.src === 'push' ? 'ALERT' : 'LOGGED'}${e.text ? ' · ' + esc(e.text) : ''}</div></div>
    <div class="r">${e.mi != null ? e.mi + ' mi' : ''}<br>${dir}</div></div>`;
}

export function renderLog() {
  const hexes = new Set(log.map(e => e.hex));
  const types = new Set(log.map(e => e.type || e.name).filter(Boolean));
  const kind = k => new Set(log.filter(e => (e.why || []).includes(k)).map(e => e.hex)).size;
  const cells = [['AIRFRAMES', hexes.size], ['TYPES', types.size], ['MIL', kind('MIL')], ['GOV', kind('GOV') + kind('POL')],
    ['RARE', kind('RARE')], ['ODD', kind('ODD')], ['ALERTS', log.filter(e => e.src === 'push').length], ['LOGGED', log.filter(e => e.src === 'manual').length]];
  $('tally').innerHTML = cells.map(([k, v]) => `<div><b>${v}</b><small>${k}</small></div>`).join('');

  const seen = new Set();
  const rare = log.filter(e => (e.why || []).some(k => k === 'RARE' || k === 'ODD') && !seen.has(e.hex) && seen.add(e.hex)).slice(0, 50);
  $('rareList').innerHTML = rare.map(entryHtml).join('') || '<div class="empty">No rare catches yet.</div>';
  $('logList').innerHTML = log.slice(0, 300).map(entryHtml).join('') || '<div class="empty">Nothing logged yet. Alerts land here after SYNC, and LOG SIGHTING on any aircraft adds it.</div>';
  document.querySelectorAll('#v-log .it').forEach(el => {
    el.onclick = () => { if (planes.has(el.dataset.hex)) app.hooks.select(el.dataset.hex, true); else app.hooks.toast('Not in range right now'); };
  });
}

// ------------------------------------------------------------------ WATCH
const watchState = new Map();   // q -> { t, ac: [...] }

export function initWatch() {
  const add = () => {
    const raw = $('wQ').value.toUpperCase().replace(/[^A-Z0-9-]/g, '');
    if (!raw) return;
    const q = raw.replace(/-/g, '');
    const list = settings.rules.watch || (settings.rules.watch = []);
    if (list.some(w => w.q === q)) { app.hooks.toast('Already on the list'); return; }
    list.push({ q, label: raw });
    $('wQ').value = '';
    syncSoon();
    renderWatch(true);
  };
  $('wAdd').onclick = add;
  $('wQ').onkeydown = e => { if (e.key === 'Enter') add(); };
  $('wMi').onchange = () => {
    settings.rules.watchMi = Math.min(300, Math.max(5, Math.round(+$('wMi').value || 100)));
    $('wMi').value = settings.rules.watchMi;
    syncSoon();
  };
  $('wRefresh').onclick = () => renderWatch(true);
  setInterval(() => { if (app.view === 'watch') renderWatch(false); }, 60e3);
}

export async function renderWatch(force) {
  const list = settings.rules.watch || [];
  $('wMi').value = settings.rules.watchMi || 100;
  const draw = () => {
    $('wList').innerHTML = list.map(w => {
      const st = watchState.get(w.q);
      let status = 'Checking...', r = '';
      if (st && st.ac) {
        if (!st.ac.length) status = 'Not flying (not on the feed)';
        else {
          const ac = st.ac.map(a => ({ a, d: app.obs ? distM(app.obs.lat, app.obs.lon, a.lat, a.lon) : null })).sort((x, y) => (x.d ?? 0) - (y.d ?? 0))[0];
          status = `Flying${st.ac.length > 1 ? ` (${st.ac.length} matches)` : ''}: ${esc(ident(ac.a))} · ${fmtAlt(ac.a)}`;
          if (ac.d != null) r = `${Math.round(ac.d / MI)} mi<br>${compass(bearingTo(ac.a))}`;
          st.near = ac.a;
        }
      } else if (st && st.err) status = 'Could not check';
      return `<div class="it" data-q="${esc(w.q)}"><div class="a"><div class="t1">${esc(w.label || w.q)}</div><div class="t2">${esc(w.q)} · ${status}</div></div><div class="r">${r}</div><button class="x" data-del="${esc(w.q)}">X</button></div>`;
    }).join('') || '<div class="empty">Nothing on the watchlist. Add a registration, callsign, hex code or type above, or tap WATCH on any aircraft.</div>';
    $('wList').querySelectorAll('[data-del]').forEach(b => {
      b.onclick = e => {
        e.stopPropagation();
        settings.rules.watch = (settings.rules.watch || []).filter(w => w.q !== b.dataset.del);
        syncSoon();
        renderWatch(false);
      };
    });
    $('wList').querySelectorAll('.it[data-q]').forEach(el => {
      el.onclick = () => {
        const st = watchState.get(el.dataset.q);
        const ac = st && st.near;
        if (!ac) return;
        if (!planes.has(ac.hex)) planes.set(ac.hex, { ac, trail: [], firstT: Date.now(), lastLive: Date.now(), live: true });
        app.hooks.select(ac.hex, true);
      };
    });
  };
  draw();
  for (const w of list) {
    const st = watchState.get(w.q);
    if (!force && st && Date.now() - st.t < 60e3) continue;
    try { watchState.set(w.q, { t: Date.now(), ac: await find(w.q) }); }
    catch { watchState.set(w.q, { t: Date.now(), err: true }); }
    draw();
  }
}

function bearingTo(ac) {
  if (!app.obs) return 0;
  const p1 = app.obs.lat * Math.PI / 180, p2 = ac.lat * Math.PI / 180, dl = (ac.lon - app.obs.lon) * Math.PI / 180;
  return (Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)) * 180 / Math.PI + 360) % 360;
}

// ------------------------------------------------------------------ SET
let syncTimer;
export function syncSoon() {
  app.optsV++;
  saveSettings();
  clearTimeout(syncTimer);
  if (settings.key) syncTimer = setTimeout(() => push.sync().catch(e => app.hooks.toast(`Server: ${e.message}`)), 800);
}

export async function renderSet() {
  const s = settings;
  const sup = push.support();
  const sub = sup === 'ok' ? await push.subscription().catch(() => null) : null;
  const on = !!(sub && s.key);
  const r = s.rules;
  const tog = (k, label) => `<label class="row"><input type="checkbox" data-rule="${k}" ${r[k] ? 'checked' : ''}> ${label}</label>`;
  const supText = { install: 'On iPhone, push needs Picket on the Home Screen: Share > Add to Home Screen, then open it from there.', unsupported: 'This browser does not support web push.', noserver: 'No push server set. Add it under Server below.' }[sup];
  const shortcut = s.key ? push.shortcutUrl() : '';
  $('setBody').innerHTML = `<div class="set">
  <h3>PUSH ALERTS</h3>
  ${supText ? `<p class="note">${supText}</p>` : ''}
  <p>${on ? 'On for this device.' : 'Off.'}</p>
  <div class="btns">${sup === 'ok' ? `<button id="sPush" class="${on ? 'on' : ''}">${on ? 'TURN OFF' : 'TURN ON'}</button>` : ''}${on ? '<button id="sTest">TEST PUSH</button>' : ''}</div>
  <p class="note" id="sStatus"></p>

  <h3>ALERT ON</h3>
  ${tog('mil', 'Military')}
  ${tog('gov', 'Government')}
  ${tog('pol', 'Police')}
  ${tog('rare', 'Rare and big types, historic aircraft')}
  ${tog('odd', 'Odd behavior: emergency squawks, low passes, circling')}
  <p>Sight limit</p>
  <div class="seg">${['strict', 'normal', 'generous'].map(v => `<button data-sight="${v}" class="${r.sight === v ? 'on' : ''}">${v.toUpperCase()}</button>`).join('')}</div>
  <p class="note">Alerts only fire for aircraft you could actually see: at least 4° above the horizon and big enough at that distance. Normal puts a 747 at about 37 mi, an A320 at 20 mi, an F-16 at 8 mi and a Cessna at 6 mi. Strict cuts those by a third, generous stretches them by about 60%.</p>
  <p>Rare types (ICAO codes)</p>
  <textarea id="sRare" autocapitalize="characters" spellcheck="false">${esc((r.rareTypes || DEFAULT_RARE).join(' '))}</textarea>
  <div class="btns"><button id="sRareSave">SAVE TYPES</button><button id="sRareReset">RESET</button></div>
  <label class="row"><input type="checkbox" data-rule="soon" ${r.soon !== false ? 'checked' : ''}> Heads-up about 3 minutes before a notable plane comes into view, then the normal alert once it's up</label>
  <p class="note">After sunset, lit aircraft count as visible about twice as far out, and Picket turns dim red to keep your night vision.</p>
  <p class="note">Military, government and police aircraft are matched by airframe from plane-alert-db and the feed's own military flag, so they don't need to be listed here.</p>

  <h3>YOUR HORIZON</h3>
  <p>Where you watch from at home, and how high trees and houses block the view from each spot. A plane counts as visible if any spot can see it, and alerts say which spot to go to.</p>
  ${(r.horizons || []).map((sp, k) => `<div class="spot">
    <div class="row"><input type="text" list="yards" data-spyard="${k}" value="${esc(sp.yard || '')}" placeholder="Yard" style="width:6.5em"><input type="text" data-spname="${k}" value="${esc(sp.name)}" placeholder="Spot" style="flex:1;min-width:0"></div>
    <div class="row"><canvas class="hzprev" data-spprev="${k}" width="120" height="120"></canvas><div style="flex:1">
      <div class="btns"><button data-sptrace="${k}">TRACE</button><button data-spedit="${k}">EDIT</button><button data-spdel="${k}">X</button></div>
      <p class="note">${sp.h.some(v => +v > 0) ? `Blocked up to ${Math.max(...sp.h)}°, lowest ${Math.min(...sp.h)}°.` : 'Not traced yet.'}</p></div></div>
    <div class="horizon36 hidden" data-spgrid="${k}">${Array.from({ length: HZ_N }, (_, j) => `<label>${j * 10}°<input type="number" inputmode="numeric" min="0" max="60" step="1" data-sp="${k}" data-hz="${j}" value="${Math.round(hzRaw(sp.h, j * 10))}"></label>`).join('')}</div>
  </div>`).join('')}
  <datalist id="yards"><option value="Front"><option value="Back"><option value="Side"></datalist>
  <div class="btns">${(r.horizons || []).length < 8 ? '<button id="sSpotAdd">ADD SPOT</button>' : ''}<button id="sHome">SET HOME HERE</button></div>
  <p class="note">${r.home ? `Home: ${r.home.lat.toFixed(4)}, ${r.home.lon.toFixed(4)}. ${app.obs ? (distM(app.obs.lat, app.obs.lon, r.home.lat, r.home.lon) <= HOME_RADIUS_M ? 'You are at home, so these horizons apply.' : 'You are away from home, so only the 4° minimum applies.') : ''}` : 'No home set yet. TRACE or SET HOME HERE sets it to where you are now.'} Up to 8 spots, grouped by yard. TRACE: stand in that spot, aim the camera along the tops of the trees and roofs all the way around, and tap MARK as you turn. EDIT shows the blocked height every 10° (0° is north, 90° east). Below 4° always counts as blocked.</p>

  <h3>QUIET HOURS</h3>
  <label class="row wrap"><input type="checkbox" id="sQuiet" ${s.quiet.on ? 'checked' : ''}> Hold alerts from <input type="time" id="sQs" value="${esc(s.quiet.start)}"> to <input type="time" id="sQe" value="${esc(s.quiet.end)}"></label>
  <p class="note">Emergency squawks still come through.</p>

  <h3>LOCATION</h3>
  <p id="sLoc">${app.obs ? `This device: ${app.obs.lat.toFixed(4)}, ${app.obs.lon.toFixed(4)} (${ago(app.obs.t)})` : 'No location yet.'}</p>
  <p class="note" id="sSrvLoc"></p>
  ${on ? '<div class="btns"><button id="sSendLoc">SEND MY LOCATION NOW</button></div>' : ''}

  <h3>FOLLOW ME WITH OWNTRACKS</h3>
  ${on ? `<p>The most battery-friendly way to keep the server's location current: the free OwnTracks app reports your position in the background whenever you've actually moved.</p>
  <ol>
    <li>Install <b>OwnTracks</b> from the App Store and allow location access <b>Always</b>.</li>
    <li>In OwnTracks, tap the (i) button > <b>Settings</b>. Set <b>Mode</b> to <b>HTTP</b>.</li>
    <li>Set <b>URL</b> to the address below. Leave authentication off.</li>
    <li>Back on the map, tap the monitoring button (top left) until it says <b>Significant</b>.</li>
  </ol>
  <code>${esc(push.owntracksUrl())}</code>
  <div class="btns"><button id="sCopyOt">COPY ADDRESS</button></div>
  <p class="note">Significant mode lets iOS wake OwnTracks only after real movement (around 500 m), so it uses almost no battery. Move mode reports more often but drains more. The address includes this device's private key. Don't share it.</p>` : '<p class="note">Turn on push first. This section then shows the address for OwnTracks.</p>'}

  <h3>FOLLOW ME WITH SHORTCUTS</h3>
  ${on ? `<p>The push server watches the last location it got. Picket sends it whenever the app is open. To keep it current while the app is closed, add an automation in the Shortcuts app:</p>
  <ol>
    <li>Shortcuts > Automation > New Automation. Pick a trigger: Leave or Arrive at a place, Bluetooth (your headphones connecting), CarPlay, Time of Day (add a few), or App (when you open Maps). Set it to Run Immediately.</li>
    <li>Add the action <b>Get Current Location</b>.</li>
    <li>Add <b>Get Contents of URL</b> and paste the address below.</li>
    <li>In that address, replace <b>LAT</b> with the Latitude of Current Location and <b>LON</b> with its Longitude (tap the word, then pick the variable and choose Latitude or Longitude).</li>
  </ol>
  <code id="sUrl">${esc(shortcut)}</code>
  <div class="btns"><button id="sCopy">COPY ADDRESS</button></div>
  <p class="note">The address includes this device's private key. Don't share it.</p>` : '<p class="note">Turn on push first. This section then shows the address for the Shortcut.</p>'}

  <h3>SCOPE</h3>
  <label class="row"><input type="checkbox" data-opt="labels" ${s.labels ? 'checked' : ''}> Data blocks (callsign, altitude, speed)</label>
  <label class="row"><input type="checkbox" data-opt="rings" ${s.rings ? 'checked' : ''}> Range rings</label>
  <label class="row"><input type="checkbox" data-opt="sweep" ${s.sweep ? 'checked' : ''}> Sweep</label>
  <p>Mapbox token</p>
  <label class="row wrap"><input type="text" id="sMapbox" style="flex:1" placeholder="pk...." autocapitalize="off" autocomplete="off" spellcheck="false" value="${esc(s.mapboxToken)}"><button id="sMapboxSave">SAVE</button></label>
  <p class="note">A public token from your Mapbox account (Tokens page, starts with pk.). Without one, the map uses OpenStreetMap's free public tiles.</p>

  <h3>SERVER</h3>
  <label class="row wrap"><input type="url" id="sServer" style="flex:1" value="${esc(s.pushServer || push.serverUrl())}"><button id="sServerSave">SAVE</button></label>
  <p class="note">Feed: ${esc(feed.src || '--')} (${feed.mode === 'proxy' ? 'through the push server' : 'direct'})</p>

  <h3>APP</h3>
  <p>Version ${esc(app.version || '')}</p>
  <div class="btns"><button id="sUpdate">CHECK FOR UPDATE</button></div>
  <p class="note">Picket checks on its own when it opens and every 30 minutes. This fetches the newest copy and reloads now.</p>

  <h3>LOG</h3>
  <div class="btns"><button id="sClear">CLEAR LOG</button></div>

  <h3>DATA</h3>
  <p class="note">Aircraft positions: FlyItalyADSB (CC BY-SA 4.0), adsb.lol (ODbL 1.0) and adsb.fi community feeds, non-commercial use. Notable aircraft: plane-alert-db by SDR-Enthusiasts and contributors, Open Database License. Routes: adsb.lol. Photos: planespotters.net. Map: OpenStreetMap contributors (Mapbox when a token is set). Elevation: Open-Meteo.</p>
  </div>`;

  const b = id => document.getElementById(id);
  b('sPush') && (b('sPush').onclick = async () => {
    try {
      if (on) { await push.disable(); app.hooks.toast('Push off'); }
      else { await push.enable(); app.hooks.toast('Push on'); syncLog(false); }
    } catch (e) { app.hooks.toast(e.message); }
    renderSet();
  });
  b('sTest') && (b('sTest').onclick = async () => {
    try { const r = await push.test(); app.hooks.toast(r.status < 300 ? 'Test sent' : `Push service said ${r.status} ${r.reason || ''}`); }
    catch (e) { app.hooks.toast(e.message); }
  });
  document.querySelectorAll('[data-rule]').forEach(el => { el.onchange = () => { r[el.dataset.rule] = el.checked; syncSoon(); }; });
  const setHome = () => { if (app.obs && !r.home) r.home = { lat: app.obs.lat, lon: app.obs.lon }; };
  document.querySelectorAll('[data-hz]').forEach(el => {
    el.onchange = () => {
      const sp = r.horizons[+el.dataset.sp];
      if (sp.h.length !== HZ_N) sp.h = Array.from({ length: HZ_N }, (_, j) => Math.round(hzRaw(sp.h, j * 10)));
      sp.h[+el.dataset.hz] = Math.min(60, Math.max(0, Math.round(+el.value || 0)));
      el.value = sp.h[+el.dataset.hz];
      const cv = document.querySelector(`[data-spprev="${el.dataset.sp}"]`);
      if (cv) drawHz(cv, sp.h);
      setHome();
      syncSoon();
    };
  });
  document.querySelectorAll('[data-spyard]').forEach(el => { el.onchange = () => { r.horizons[+el.dataset.spyard].yard = el.value.trim().slice(0, 16); syncSoon(); }; });
  document.querySelectorAll('[data-spedit]').forEach(el => { el.onclick = () => document.querySelector(`[data-spgrid="${el.dataset.spedit}"]`).classList.toggle('hidden'); });
  document.querySelectorAll('[data-spprev]').forEach(c => drawHz(c, r.horizons[+c.dataset.spprev].h));(el => { el.onchange = () => { r.horizons[+el.dataset.spname].name = el.value.trim().slice(0, 24) || `Spot ${+el.dataset.spname + 1}`; syncSoon(); }; });
  document.querySelectorAll('[data-spdel]').forEach(el => { el.onclick = () => { if (confirm(`Delete ${spotLabel(r.horizons[+el.dataset.spdel])}?`)) { r.horizons.splice(+el.dataset.spdel, 1); syncSoon(); renderSet(); } }; });
  document.querySelectorAll('[data-sptrace]').forEach(el => {
    el.onclick = () => openTrace(r.horizons[+el.dataset.sptrace], h => {
      r.horizons[+el.dataset.sptrace].h = h;
      if (app.obs) r.home = { lat: app.obs.lat, lon: app.obs.lon };
      syncSoon(); renderSet();
    });
  });
  b('sSpotAdd') && (b('sSpotAdd').onclick = () => {
    r.horizons = r.horizons || [];
    const front = r.horizons.filter(x => x.yard === 'Front').length, back = r.horizons.filter(x => x.yard === 'Back').length;
    const yard = front <= back ? 'Front' : 'Back';
    r.horizons.push({ yard, name: `Spot ${(yard === 'Front' ? front : back) + 1}`, h: Array(HZ_N).fill(0) });
    setHome(); syncSoon(); renderSet();
  });
  b('sHome').onclick = () => {
    if (!app.obs) { app.hooks.toast('No location yet'); return; }
    r.home = { lat: app.obs.lat, lon: app.obs.lon }; syncSoon(); app.hooks.toast('Home set'); renderSet();
  };
  document.querySelectorAll('[data-sight]').forEach(el => { el.onclick = () => { r.sight = el.dataset.sight; syncSoon(); renderSet(); }; });
  b('sRareSave').onclick = () => {
    r.rareTypes = b('sRare').value.toUpperCase().split(/[\s,]+/).filter(x => /^[A-Z0-9]{1,5}$/.test(x));
    syncSoon(); app.hooks.toast(`${r.rareTypes.length} types saved`);
  };
  b('sRareReset').onclick = () => { r.rareTypes = [...DEFAULT_RARE]; syncSoon(); renderSet(); };
  const q = () => { s.quiet = { on: b('sQuiet').checked, start: b('sQs').value || '23:00', end: b('sQe').value || '07:00' }; syncSoon(); };
  b('sQuiet').onchange = q; b('sQs').onchange = q; b('sQe').onchange = q;
  document.querySelectorAll('[data-opt]').forEach(el => { el.onchange = () => { s[el.dataset.opt] = el.checked; saveSettings(); }; });
  b('sMapboxSave').onclick = () => { s.mapboxToken = b('sMapbox').value.trim(); saveSettings(); setBasemap(); app.hooks.toast(s.mapboxToken ? 'Mapbox on' : 'Back to OpenStreetMap'); };
  b('sServerSave').onclick = () => { s.pushServer = b('sServer').value.trim(); saveSettings(); app.hooks.toast('Saved'); renderSet(); };
  b('sUpdate').onclick = () => { app.hooks.toast('Checking for updates'); app.hooks.checkUpdate(true); };
  b('sClear').onclick = () => { if (confirm('Clear the whole spotting log on this device?')) { clearLog(); app.hooks.toast('Log cleared'); } };
  b('sSendLoc') && (b('sSendLoc').onclick = async () => {
    if (!app.obs) { app.hooks.toast('No location yet'); return; }
    try { await push.sendLocation(app.obs.lat, app.obs.lon); app.hooks.toast('Location sent'); renderSet(); } catch (e) { app.hooks.toast(e.message); }
  });
  b('sCopyOt') && (b('sCopyOt').onclick = async () => {
    try { await navigator.clipboard.writeText(push.owntracksUrl()); app.hooks.toast('Copied'); } catch { app.hooks.toast('Copy failed; press and hold the address instead'); }
  });
  b('sCopy') && (b('sCopy').onclick = async () => {
    try { await navigator.clipboard.writeText(shortcut); app.hooks.toast('Copied'); } catch { app.hooks.toast('Copy failed; press and hold the address instead'); }
  });
  if (on) {
    push.status().then(st => {
      const el = b('sSrvLoc');
      if (!el) return;
      el.textContent = st.lat != null
        ? `Server is watching ${st.lat.toFixed(4)}, ${st.lon.toFixed(4)}, from ${({ shortcut: 'Shortcuts', owntracks: 'OwnTracks' })[st.locSrc] || 'the app'} ${ago(st.locAt)}. Last sky check ${st.lastTick ? ago(st.lastTick) : 'not yet'}.`
        : 'Server has no location for this device yet.';
    }).catch(() => {});
  }
}

// horizon value at an azimuth without the 4° floor (for editing and previews)
function hzRaw(h, az) {
  const n = h.length, x = ((((az % 360) + 360) % 360) / (360 / n)), i = Math.floor(x) % n, f = x - Math.floor(x);
  return (+h[i] || 0) * (1 - f) + (+h[(i + 1) % n] || 0) * f;
}

function drawHz(c, h) {
  const dpr = Math.min(2, devicePixelRatio || 1), w = 120;
  c.width = w * dpr; c.height = w * dpr; c.style.width = w + 'px'; c.style.height = w + 'px';
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const cx = w / 2, R = w / 2 - 10;
  g.strokeStyle = '#1f7a47';
  g.beginPath(); g.arc(cx, cx, R, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.arc(cx, cx, R * 60 / 90, 0, Math.PI * 2); g.stroke();
  g.beginPath();
  for (let d = 0; d <= 360; d += 5) {
    const v = hzRaw(h, d), r = R * (90 - v) / 90, a = d * Math.PI / 180;
    d ? g.lineTo(cx + Math.sin(a) * r, cx - Math.cos(a) * r) : g.moveTo(cx + Math.sin(a) * r, cx - Math.cos(a) * r);
  }
  g.arc(cx, cx, R, -Math.PI / 2, Math.PI * 1.5, false);
  g.fillStyle = 'rgba(70,255,150,0.25)';
  g.fill('evenodd');
  g.fillStyle = '#1f7a47'; g.font = '9px Scope, monospace'; g.textAlign = 'center'; g.fillText('N', cx, 8);
}

// ------------------------------------------------------------------ search
export function initSearch() {
  const ov = $('search'), input = $('q'), list = $('qList');
  let tm, seq = 0;
  $('btnSearch').onclick = () => { ov.classList.remove('hidden'); input.value = ''; list.innerHTML = ''; setTimeout(() => input.focus(), 50); };
  $('qClose').onclick = () => ov.classList.add('hidden');
  input.oninput = () => {
    clearTimeout(tm);
    tm = setTimeout(async () => {
      const q = input.value.trim().toUpperCase();
      const my = ++seq;
      if (!q) { list.innerHTML = ''; return; }
      const local = [];
      for (const p of planes.values()) {
        const i = info(p), ac = p.ac;
        if (`${ac.flight} ${ac.reg} ${ac.hex.toUpperCase()} ${ac.type} ${i.name.toUpperCase()} ${i.op.toUpperCase()}`.includes(q)) local.push(ac);
      }
      render(local, q.length >= 3 ? 'Searching everywhere...' : '');
      if (q.length < 3) return;
      const remote = await find(q).catch(() => []);
      if (my !== seq) return;
      const have = new Set(local.map(a => a.hex));
      render(local.concat(remote.filter(a => !have.has(a.hex))), '');
    }, 300);
  };
  function render(acs, note) {
    list.innerHTML = acs.slice(0, 150).map(ac => {
      const known = planes.get(ac.hex);
      const i = known ? info(known) : { name: TYPES[ac.type]?.[0] || ac.desc || ac.type, op: ac.op, why: [] };
      return `<div class="it" data-hex="${ac.hex}"><div class="a"><div class="t1">${esc(ident(ac))} ${tagHtml(i.why || [])}</div><div class="t2">${esc(i.name || '')}${i.op ? ' · ' + esc(i.op) : ''}</div></div><div class="r">${ac.type || ''}<br>${known ? 'NEARBY' : ''}</div></div>`;
    }).join('') + (note ? `<div class="empty">${note}</div>` : acs.length ? '' : '<div class="empty">No matches.</div>');
    list.querySelectorAll('.it').forEach(el => {
      el.onclick = () => {
        const ac = acs.find(a => a.hex === el.dataset.hex);
        if (!planes.has(ac.hex)) planes.set(ac.hex, { ac, trail: [], firstT: Date.now(), lastLive: Date.now(), live: true });
        ov.classList.add('hidden');
        app.hooks.select(ac.hex, true);
      };
    });
  }
}

export { DEFAULT_RULES };
