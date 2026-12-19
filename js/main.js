// Picket: wiring for the views, polling, location and push.
import { settings, saveSettings } from './store.js?v=202612191654';
import { loadDb, poll, onUpdate, planes, feed, posNow } from './data.js?v=202612191654';
import { app, info } from './app.js?v=202612191654';
import { initScope, map, viewRadiusNm } from './scope.js?v=202612191654';
import { openSheet, closeSheet, refresh } from './detail.js?v=202612191654';
import { initSky, drawSky, initLog, renderLog, syncLog, renderSet, initSearch, initWatch, renderWatch, syncSoon } from './views.js?v=202612191654';
import { distM, isNight } from './sky.js?v=202612191654';
import * as push from './push.js?v=202612191654';

const $ = id => document.getElementById(id);
const POLL_MS = 6000;

// ------------------------------------------------------------------ toast
let toastTm;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTm);
  toastTm = setTimeout(() => t.classList.add('hidden'), 2600);
}

// ------------------------------------------------------------------ selection
function select(hex, center = false) {
  if (hex !== app.sel) app.follow = false;
  app.sel = hex;
  if (!hex) { closeSheet(); return; }
  if (center) {
    if (app.view !== 'scope') show('scope');
    const p = planes.get(hex);
    if (p) map.setView(posNow(p.ac), Math.max(map.getZoom(), 9), { animate: false });
  }
  openSheet(hex);
}

function centerOn(hex) {
  const p = planes.get(hex);
  if (p) map.panTo(posNow(p.ac));
}

app.hooks = { select, toast, show: v => show(v), center: centerOn, rulesChanged: () => syncSoon() };

// ------------------------------------------------------------------ views
function show(v) {
  app.view = v;
  document.querySelectorAll('.view').forEach(el => el.classList.toggle('on', el.id === `v-${v}`));
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  if ((v === 'log' || v === 'set' || v === 'watch') && app.sel) select(null);
  if (v === 'scope') setTimeout(() => map.invalidateSize(), 0);
  if (v === 'sky') drawSky();
  if (v === 'log') { renderLog(); syncLog(false); }
  if (v === 'set') renderSet();
  if (v === 'watch') renderWatch(false);
}

document.querySelectorAll('#tabs button').forEach(b => { b.onclick = () => show(b.dataset.v); });

function chips() {
  document.querySelectorAll('#chips [data-mode]').forEach(b => b.classList.toggle('on', settings.filters.mode === b.dataset.mode));
  const f = settings.filters;
  $('btnFilt').classList.toggle('on', !!(f.type || f.altMin !== '' || f.altMax !== '' || !f.hideGround));
}
document.querySelectorAll('#chips [data-mode]').forEach(b => {
  b.onclick = () => { settings.filters.mode = b.dataset.mode; saveSettings(); chips(); };
});
$('btnFilt').onclick = () => {
  const f = settings.filters;
  $('fGround').checked = f.hideGround; $('fAltMin').value = f.altMin; $('fAltMax').value = f.altMax; $('fType').value = f.type;
  $('filt').classList.toggle('hidden');
};
const readFilt = () => {
  Object.assign(settings.filters, { hideGround: $('fGround').checked, altMin: $('fAltMin').value, altMax: $('fAltMax').value, type: $('fType').value.trim() });
  saveSettings(); chips();
};
['fGround', 'fAltMin', 'fAltMax', 'fType'].forEach(id => { $(id).oninput = readFilt; $(id).onchange = readFilt; });
$('fReset').onclick = () => {
  Object.assign(settings.filters, { hideGround: true, altMin: '', altMax: '', type: '' });
  $('fGround').checked = true; $('fAltMin').value = ''; $('fAltMax').value = ''; $('fType').value = '';
  saveSettings(); chips();
};
$('fClose').onclick = () => $('filt').classList.add('hidden');
$('btnMe').onclick = () => {
  if (app.obs) { app.follow = false; map.setView([app.obs.lat, app.obs.lon], Math.max(map.getZoom(), 9)); }
  else toast('No location yet');
};

// ------------------------------------------------------------------ status line
function stat() {
  let n = 0, notable = 0;
  for (const p of planes.values()) {
    if (p.live === false) continue;
    n++;
    if (info(p).notable) notable++;
  }
  const age = feed.at ? Math.round((Date.now() - feed.at) / 1000) : null;
  $('stat').textContent = feed.ok
    ? `${n} AC · ${notable} NOTABLE · ${feed.src}${age > 15 ? ` · ${age}s old` : ''}`
    : `NO DATA${feed.err ? ' · ' + feed.err : ''}`;
}

onUpdate(() => {
  stat();
  if (app.sel) {
    if (planes.has(app.sel)) refresh();
    else select(null);
  }
});

// ------------------------------------------------------------------ polling
async function tick() {
  if (document.visibilityState !== 'visible') return;
  const c = map.getCenter();
  await poll(c.lat, c.lng, viewRadiusNm() + 3);
}

// ------------------------------------------------------------------ location
let lastSent = null, elevFor = null;
async function elevation(lat, lon) {
  try {
    const j = await (await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}`)).json();
    return Number.isFinite(j.elevation?.[0]) ? j.elevation[0] : null;
  } catch { return null; }
}

function startLocation() {
  if (!('geolocation' in navigator)) return;
  navigator.geolocation.watchPosition(async pos => {
    const lat = pos.coords.latitude, lon = pos.coords.longitude;
    const first = !app.obs;
    let elevM = app.obs ? app.obs.elevM : 0;
    if (!elevFor || distM(elevFor[0], elevFor[1], lat, lon) > 1500) {
      elevFor = [lat, lon];
      const e = await elevation(lat, lon);
      if (e != null) elevM = e;
    }
    app.obs = { lat, lon, elevM, t: Date.now() };
    settings.obs = app.obs;
    saveSettings();
    if (first && !settings.view) map.setView([lat, lon], 10);
    if (settings.key && (!lastSent || distM(lastSent.lat, lastSent.lon, lat, lon) > 300 || Date.now() - lastSent.t > 5 * 60e3)) {
      lastSent = { lat, lon, t: Date.now() };
      push.sendLocation(lat, lon).catch(() => {});
    }
  }, err => {
    if (!app.obs) toast(`Location: ${err.message}`);
  }, { enableHighAccuracy: true, maximumAge: 30e3, timeout: 30e3 });
}

// ------------------------------------------------------------------ links from notifications
function openFromUrl(url) {
  const m = /#hex=([0-9a-f]{6})/i.exec(url || location.hash);
  if (!m) return;
  const hex = m[1].toLowerCase();
  history.replaceState(null, '', location.pathname);
  const go = async () => {
    if (!planes.has(hex)) {
      const { find } = await import('./data.js?v=202612191654');
      const r = await find(hex).catch(() => []);
      if (r[0]) planes.set(hex, { ac: r[0], trail: [], firstT: Date.now(), lastLive: Date.now(), live: true });
    }
    if (planes.has(hex)) select(hex, true);
    else toast('That aircraft is no longer on the feed');
  };
  go();
}

// ------------------------------------------------------------------ self-update
// Home-screen apps on iOS can keep running an old copy for a long time, so the page asks the
// server which version is current and reloads itself onto it (same as EET).
export const APP_VERSION = new URL(import.meta.url).searchParams.get('v') || 'dev';
export async function checkUpdate(force) {
  let latest = null;
  try {
    const html = await (await fetch('./index.html?check=' + Date.now(), { cache: 'no-store' })).text();
    latest = (/main\.js\?v=(\d+)/.exec(html) || [])[1] || null;
  } catch { /* offline */ }
  if (!latest) { if (force) toast('Could not reach the server to check for updates'); return; }
  if (latest === APP_VERSION && !force) return;
  // one automatic try per version so a stale CDN can't loop us
  if (!force && sessionStorage.getItem('pckt.updTried') === latest) return;
  sessionStorage.setItem('pckt.updTried', latest);
  try { for (const k of await caches.keys()) if (k.startsWith('pckt-')) await caches.delete(k); } catch { /* no cache api */ }
  try { const reg = await navigator.serviceWorker?.getRegistration(); await reg?.update(); } catch { /* ignore */ }
  location.reload();
}
app.hooks.checkUpdate = checkUpdate;
app.version = APP_VERSION;

// ------------------------------------------------------------------ night mode
// Automatic at sunset: red display, and lit aircraft count as visible farther out.
function nightCheck() {
  const c = app.obs || (map ? { lat: map.getCenter().lat, lon: map.getCenter().lng } : null);
  if (!c) return;
  const n = isNight(c.lat, c.lon);
  document.documentElement.classList.toggle('night', n);
  if (n !== app.night) { app.night = n; app.optsV++; }
}

// ------------------------------------------------------------------ start
async function start() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
      document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
    }).catch(() => {});
    navigator.serviceWorker.addEventListener('message', e => { if (e.data?.type === 'open') openFromUrl(e.data.url); });
  }
  initScope(hex => select(hex));
  initSky(); initLog(); initSearch(); initWatch();
  nightCheck();
  setInterval(nightCheck, 60e3);
  chips();
  await loadDb();
  startLocation();
  await tick();
  setInterval(tick, POLL_MS);
  setInterval(stat, 1000);
  openFromUrl(location.href);
  setTimeout(() => checkUpdate(false), 4000);
  setInterval(() => { if (!document.hidden) checkUpdate(false); }, 30 * 60e3);
  push.sync().catch(() => {});
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { tick(); push.sync().catch(() => {}); checkUpdate(false); }
  });
}

start();
