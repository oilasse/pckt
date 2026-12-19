// Live aircraft: polling, per-aircraft trails, the notable-aircraft database, routes and photos.
import { norm, distM, NM } from './sky.js?v=202612191612';
import { serverUrl } from './push.js?v=202612191612';

export const planes = new Map();       // hex -> { ac, trail: [{t, lat, lon, alt, gs}], firstT }
export let DB = {};
export const feed = { ok: false, src: '', at: 0, err: '', count: 0, mode: 'proxy' };
const listeners = new Set();
export const onUpdate = fn => listeners.add(fn);

// Used only when no push server is set or it fails: the browser asks the feeds itself.
const DIRECT = [
  { host: 'adsb.lol', point: (la, lo, nm) => `https://api.adsb.lol/v2/point/${la}/${lo}/${nm}`, base: 'https://api.adsb.lol/v2' },
  { host: 'adsb.fi', point: (la, lo, nm) => `https://opendata.adsb.fi/api/v3/lat/${la}/lon/${lo}/dist/${nm}`, base: 'https://opendata.adsb.fi/api/v2' },
];
const TRAIL_MS = 2 * 3600e3;

export async function loadDb() {
  try {
    const r = await fetch('data/alertdb.json');
    DB = (await r.json()).a || {};
  } catch { DB = {}; }
}

async function getJson(url, timeout = 8000) {
  const ctl = new AbortController();
  const tm = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally { clearTimeout(tm); }
}

// Through the push server (it holds the feed keys); straight from the browser if that fails.
async function fetchPoint(lat, lon, nm) {
  const la = lat.toFixed(4), lo = lon.toFixed(4);
  if (serverUrl()) {
    try {
      const j = await getJson(`${serverUrl()}/air?lat=${la}&lon=${lo}&r=${nm}`);
      feed.mode = 'proxy';
      feed.src = j.src || 'server';
      return j.ac || [];
    } catch { /* try direct */ }
  }
  for (const d of DIRECT) {
    try {
      const j = await getJson(d.point(la, lo, nm));
      feed.mode = 'direct';
      feed.src = d.host;
      return j.ac || j.aircraft || [];
    } catch { /* next */ }
  }
  throw new Error('no feed answered');
}

let busy = false;
export async function poll(lat, lon, nm) {
  if (busy) return;
  busy = true;
  const now = Date.now();
  try {
    const list = await fetchPoint(lat, lon, Math.min(250, Math.max(5, Math.round(nm))));
    const live = new Set();
    for (const raw of list) {
      const ac = norm(raw, now);
      if (!ac || !ac.hex) continue;
      live.add(ac.hex);
      let p = planes.get(ac.hex);
      if (!p) { p = { ac, trail: [], firstT: now }; planes.set(ac.hex, p); }
      p.ac = ac;
      p.lastLive = now;
      const last = p.trail[p.trail.length - 1];
      if (!last || ac.t - last.t > 2000) {
        if (!last || distM(last.lat, last.lon, ac.lat, ac.lon) > 30 || ac.t - last.t > 30e3) {
          p.trail.push({ t: ac.t, lat: ac.lat, lon: ac.lon, alt: ac.ground ? 0 : (ac.altBaro ?? ac.altGeom), gs: ac.gs });
        }
      }
      while (p.trail.length && now - p.trail[0].t > TRAIL_MS) p.trail.shift();
    }
    // keep aircraft that dropped out of range for a while so their trails survive a pan
    for (const [hex, p] of planes) {
      p.live = live.has(hex);
      if (!p.live && now - (p.lastLive || 0) > 10 * 60e3) planes.delete(hex);
    }
    Object.assign(feed, { ok: true, at: now, err: '', count: live.size });
  } catch (e) {
    Object.assign(feed, { ok: false, err: e.name === 'AbortError' ? 'timeout' : (e.message || 'error') });
  } finally {
    busy = false;
    listeners.forEach(fn => fn());
  }
}

// Position now, dead-reckoned from the last report (at most 20 s ahead).
export function posNow(ac, now = Date.now()) {
  const dt = Math.min(20, Math.max(0, (now - ac.t) / 1000));
  if (!ac.gs || ac.track == null || ac.ground || dt === 0) return [ac.lat, ac.lon];
  const d = ac.gs * NM / 3600 * dt;
  const th = ac.track * Math.PI / 180;
  const dLat = d * Math.cos(th) / 111320;
  const dLon = d * Math.sin(th) / (111320 * Math.cos(ac.lat * Math.PI / 180));
  return [ac.lat + dLat, ac.lon + dLon];
}

// search the live feed anywhere (needs the push server or direct access)
export async function find(q) {
  q = q.trim().toUpperCase().replace(/\s+/g, '');
  if (!q) return [];
  if (serverUrl()) {
    try { return ((await getJson(`${serverUrl()}/find?q=${encodeURIComponent(q)}`)).ac || []).map(a => norm(a)).filter(Boolean); }
    catch { /* fall through */ }
  }
  const tries = [];
  if (/^[0-9A-F]{6}$/.test(q)) tries.push(`hex/${q.toLowerCase()}`);
  tries.push(`callsign/${q}`, `reg/${q}`);
  if (q.length <= 4) tries.push(`type/${q}`);
  for (const t of tries) {
    for (const d of DIRECT) {
      try {
        const ac = (await getJson(`${d.base}/${t}`)).ac || [];
        if (ac.length) return ac.map(a => norm(a)).filter(Boolean);
        break;
      } catch { /* next */ }
    }
  }
  return [];
}

const routeCache = new Map();
export async function route(ac) {
  const cs = ac.flight;
  if (!cs || !/^[A-Z0-9]{2,8}$/.test(cs)) return { known: false };
  if (routeCache.has(cs)) return routeCache.get(cs);
  let r = { known: false };
  if (serverUrl()) {
    try { r = await getJson(`${serverUrl()}/route?cs=${cs}&lat=${ac.lat.toFixed(3)}&lon=${ac.lon.toFixed(3)}`); } catch { /* unknown */ }
  }
  routeCache.set(cs, r);
  return r;
}

const photoCache = new Map();
export async function photo(ac) {
  if (photoCache.has(ac.hex)) return photoCache.get(ac.hex);
  let r = { src: null };
  try {
    const p = (await getJson(`https://api.planespotters.net/pub/photos/hex/${ac.hex}`)).photos?.[0];
    if (p) r = { src: p.thumbnail_large?.src || p.thumbnail?.src, link: p.link, by: p.photographer };
  } catch {
    if (serverUrl()) {
      try {
        const j = await getJson(`${serverUrl()}/photo?hex=${ac.hex}&reg=${encodeURIComponent(ac.reg || '')}`);
        if (j.src) r = { src: j.large || j.src, link: j.link, by: j.by };
      } catch { /* none */ }
    }
  }
  photoCache.set(ac.hex, r);
  return r;
}
