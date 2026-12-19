// The Watch Durable Object: one instance holds every subscription and does the per-minute
// sky check. SQLite-backed (free plan). Storage keys:
//   vapid            server VAPID key pair (made on first use)
//   subs             array of subscription keys
//   ep:<id>          subscription key for a push endpoint hash
//   sub:<key>        { subscription, lat, lon, elevM, locAt, locSrc, rules, quiet, tz, created }
//   seen:<key>       { hex: { t, kinds } }  last alert per aircraft (written only when alerting)
//   log:<key>        array of alerts sent, newest first (max 300)
//   hist             { hex: [{t, lat, lon, gs}] }  short position history for circling checks

import { generateVapid, sendPush } from './webpush.js';
import { fetchFeed } from './feed.js';
import { norm, look, sizeOf, reasons, loitering, pushText, typeName, operator, altFt, distM, FT, MI, NM, DEFAULT_RULES } from '../../js/sky.js';
import alertdb from '../../data/alertdb.json';

const SUBJECT = 'https://github.com/oilasse/pckt';
const RADIUS_NM = 45;             // far enough for a jumbo near the sight limit
const HIST_NM = 25;
const REALERT_MS = 6 * 3600e3;
const LOG_MAX = 300;

const DB = alertdb.a;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

function randKey() {
  const b = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].slice(0, 16).map(b => b.toString(16).padStart(2, '0')).join('');
}

function inQuiet(rec, now) {
  const q = rec.quiet;
  if (!q || !q.on) return false;
  let hm;
  try {
    hm = new Intl.DateTimeFormat('en-GB', { timeZone: rec.tz || 'UTC', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(now));
  } catch { return false; }
  const mins = s => { const [h, m] = String(s).split(':').map(Number); return (h % 24) * 60 + (m || 0); };
  const t = mins(hm), a = mins(q.start || '23:00'), b = mins(q.end || '07:00');
  return a <= b ? t >= a && t < b : t >= a || t < b;
}

function cleanRules(r) {
  const out = { ...DEFAULT_RULES };
  if (!r || typeof r !== 'object') return out;
  for (const k of ['mil', 'gov', 'pol', 'rare', 'odd']) if (typeof r[k] === 'boolean') out[k] = r[k];
  if (Array.isArray(r.rareTypes)) out.rareTypes = r.rareTypes.map(s => String(s).toUpperCase().trim()).filter(s => /^[A-Z0-9]{1,5}$/.test(s)).slice(0, 300);
  if (['strict', 'normal', 'generous'].includes(r.sight)) out.sight = r.sight;
  return out;
}

async function elevation(lat, lon) {
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${lat}&longitude=${lon}`);
    const j = await r.json();
    const e = j.elevation?.[0];
    return Number.isFinite(e) ? e : null;
  } catch { return null; }
}

export class Watch {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.s = ctx.storage;
  }

  async vapid() {
    let v = await this.s.get('vapid');
    if (!v) { v = await generateVapid(); await this.s.put('vapid', v); }
    return v;
  }

  async rec(key) {
    if (!key || typeof key !== 'string') return null;
    return (await this.s.get(`sub:${key}`)) || null;
  }

  async setLoc(key, rec, lat, lon, src) {
    lat = +lat; lon = +lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return { ok: false, error: 'bad location' };
    const now = Date.now();
    const moved = rec.lat == null ? Infinity : distM(rec.lat, rec.lon, lat, lon);
    // skip writes for tiny moves so frequent Shortcut runs stay cheap
    if (moved < 150 && now - (rec.locAt || 0) < 10 * 60e3) return { ok: true, unchanged: true };
    if (rec.elevM == null || rec.elevAt == null || distM(rec.elevLat ?? lat, rec.elevLon ?? lon, lat, lon) > 1500) {
      const e = await elevation(lat, lon);
      if (e != null) { rec.elevM = e; rec.elevLat = lat; rec.elevLon = lon; rec.elevAt = now; }
    }
    Object.assign(rec, { lat, lon, locAt: now, locSrc: src });
    await this.s.put(`sub:${key}`, rec);
    return { ok: true };
  }

  async fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname;
    const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};

    if (path === '/vapid') return json({ key: (await this.vapid()).publicKey });

    if (path === '/subscribe') {
      const sub = body.subscription;
      if (!sub?.endpoint || !sub.keys?.p256dh || !sub.keys?.auth) return json({ error: 'bad subscription' }, 400);
      const id = await sha(sub.endpoint);
      let key = body.key && (await this.rec(body.key)) ? body.key : await this.s.get(`ep:${id}`);
      let rec = key ? await this.rec(key) : null;
      if (!rec) {
        key = randKey();
        rec = { created: Date.now() };
        const subs = (await this.s.get('subs')) || [];
        subs.push(key);
        await this.s.put('subs', subs);
      }
      rec.subscription = sub;
      rec.rules = cleanRules(body.rules ?? rec.rules);
      if (body.quiet) rec.quiet = { on: !!body.quiet.on, start: String(body.quiet.start || '23:00'), end: String(body.quiet.end || '07:00') };
      if (body.tz) rec.tz = String(body.tz).slice(0, 64);
      await this.s.put(`sub:${key}`, rec);
      await this.s.put(`ep:${id}`, key);
      if (body.lat != null) await this.setLoc(key, rec, body.lat, body.lon, 'app');
      return json({ key });
    }

    if (path === '/unsubscribe') {
      const rec = await this.rec(body.key);
      if (rec) await this.drop(body.key, rec);
      return json({ ok: true });
    }

    if (path === '/settings') {
      const rec = await this.rec(body.key);
      if (!rec) return json({ error: 'not subscribed' }, 404);
      if (body.rules) rec.rules = cleanRules(body.rules);
      if (body.quiet) rec.quiet = { on: !!body.quiet.on, start: String(body.quiet.start || '23:00'), end: String(body.quiet.end || '07:00') };
      if (body.tz) rec.tz = String(body.tz).slice(0, 64);
      await this.s.put(`sub:${body.key}`, rec);
      return json({ ok: true });
    }

    if (path === '/loc') {
      const key = url.searchParams.get('k') || body.key;
      const rec = await this.rec(key);
      if (!rec) return json({ error: 'unknown key' }, 404);
      const lat = url.searchParams.get('lat') ?? body.lat;
      const lon = url.searchParams.get('lon') ?? body.lon;
      const r = await this.setLoc(key, rec, lat, lon, url.searchParams.get('src') || body.src || 'shortcut');
      return json(r, r.ok ? 200 : 400);
    }

    if (path === '/status') {
      const rec = await this.rec(url.searchParams.get('k'));
      if (!rec) return json({ error: 'unknown key' }, 404);
      return json({ lat: rec.lat, lon: rec.lon, elevM: rec.elevM, locAt: rec.locAt, locSrc: rec.locSrc, rules: rec.rules, quiet: rec.quiet || null, lastTick: (await this.s.get('lastTick')) || null, feedErr: (await this.s.get('feedErr')) || null });
    }

    if (path === '/log') {
      const key = url.searchParams.get('k');
      if (!(await this.rec(key))) return json({ error: 'unknown key' }, 404);
      return json({ log: (await this.s.get(`log:${key}`)) || [] });
    }

    if (path === '/test') {
      const rec = await this.rec(body.key);
      if (!rec) return json({ error: 'not subscribed' }, 404);
      const status = await sendPush(rec.subscription, { title: 'Picket', body: 'Test notification. Push is working.', tag: 'pckt-test', url: './' }, await this.vapid(), SUBJECT, { ttl: 600 });
      return json({ status, reason: sendPush.lastReason || '' });
    }

    if (path === '/tick') {
      await this.tick();
      return json({ ok: true });
    }

    return json({ error: 'not found' }, 404);
  }

  async drop(key, rec) {
    const subs = ((await this.s.get('subs')) || []).filter(k => k !== key);
    await this.s.put('subs', subs);
    await this.s.delete([`sub:${key}`, `seen:${key}`, `log:${key}`]);
    if (rec?.subscription?.endpoint) await this.s.delete(`ep:${await sha(rec.subscription.endpoint)}`);
  }

  async tick() {
    const now = Date.now();
    const keys = (await this.s.get('subs')) || [];
    const recs = [];
    for (const k of keys) {
      const r = await this.rec(k);
      if (r && r.lat != null) recs.push([k, r]);
    }
    await this.s.put('lastTick', now);
    this.feedErr = null;
    if (!recs.length) return;

    // one feed request per ~5 km cell of watched locations
    const feeds = new Map();
    for (const [, r] of recs) {
      const cell = `${(Math.round(r.lat * 20) / 20).toFixed(2)},${(Math.round(r.lon * 20) / 20).toFixed(2)}`;
      if (!feeds.has(cell)) feeds.set(cell, { lat: r.lat, lon: r.lon, ac: null });
      r._cell = cell;
    }
    for (const f of feeds.values()) {
      try { f.ac = (await fetchFeed(this.env, f.lat, f.lon, RADIUS_NM)).map(a => norm(a, now)).filter(Boolean); }
      catch (e) { console.log('feed failed', e.message); this.feedErr = e.message; f.ac = []; }
    }

    // circling history
    const hist = (await this.s.get('hist')) || {};
    const touched = new Set();
    for (const f of feeds.values()) {
      for (const ac of f.ac) {
        if (ac.ground || ac.seen > 30 || touched.has(ac.hex)) continue;
        if (distM(f.lat, f.lon, ac.lat, ac.lon) > HIST_NM * NM) continue;
        touched.add(ac.hex);
        const h = hist[ac.hex] || (hist[ac.hex] = []);
        h.push({ t: ac.t, lat: +ac.lat.toFixed(4), lon: +ac.lon.toFixed(4), gs: Math.round(ac.gs || 0) });
        while (h.length && now - h[0].t > 12 * 60e3) h.shift();
      }
    }
    for (const hex of Object.keys(hist)) {
      if (!touched.has(hex)) {
        const h = hist[hex];
        if (!h.length || now - h[h.length - 1].t > 5 * 60e3) delete hist[hex];
      }
    }
    await this.s.put('hist', hist);
    if (this.feedErr) await this.s.put('feedErr', { t: now, err: this.feedErr }); 

    const vapid = await this.vapid();
    for (const [key, rec] of recs) {
      const f = feeds.get(rec._cell);
      const obs = { lat: rec.lat, lon: rec.lon, elevM: rec.elevM || 0 };
      const rules = rec.rules || DEFAULT_RULES;
      const quiet = inQuiet(rec, now);
      let seen = null, log = null, dropped = false;
      for (const ac of f.ac) {
        if (ac.seen > 60) continue;
        const row = DB[ac.hex];
        const lk = look(obs, ac, sizeOf(ac, row), rules.sight);
        if (!lk.visible) continue;
        const a = altFt(ac);
        const why = reasons(ac, row, rules, { aglFt: a == null ? null : a - obs.elevM / FT, loiter: loitering(hist[ac.hex]) });
        if (!why.length) continue;
        const urgent = why.some(w => w.urgent);
        if (quiet && !urgent) continue;
        seen = seen || (await this.s.get(`seen:${key}`)) || {};
        const kinds = [...new Set(why.map(w => w.text))].sort().join('|');
        const prev = seen[ac.hex];
        const had = prev ? prev.kinds.split('|') : [];
        const fresh = !prev || now - prev.t > REALERT_MS || why.some(w => w.urgent && !had.includes(w.text));
        if (!fresh) continue;
        const pt = pushText(ac, row, lk);
        const tag = why.map(w => w.text).filter((v, i, a) => a.indexOf(v) === i).join(', ');
        const ident = [ac.flight, ac.reg].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' / ');
        const payload = {
          title: pt.title,
          body: `${tag}${ident ? ` · ${ident}` : ''}\n${pt.where}\n${pt.facts}`,
          tag: `pckt-${ac.hex}`,
          url: `./#hex=${ac.hex}`,
        };
        const status = await sendPush(rec.subscription, payload, vapid, SUBJECT, { ttl: 300 });
        if (status === 404 || status === 410) { await this.drop(key, rec); dropped = true; break; }
        seen[ac.hex] = { t: now, kinds };
        log = log || (await this.s.get(`log:${key}`)) || [];
        log.unshift({
          t: now, hex: ac.hex, flight: ac.flight, reg: ac.reg, type: ac.type || row?.[2] || '',
          name: typeName(ac, row), op: operator(ac, row), why: why.map(w => w.k), text: tag,
          az: Math.round(lk.az), elev: Math.round(lk.elev), mi: +(lk.distM / MI).toFixed(1), alt: altFt(ac),
          lat: rec.lat, lon: rec.lon, src: 'push',
        });
        if (log.length > LOG_MAX) log.length = LOG_MAX;
      }
      if (dropped) continue;
      if (seen) {
        for (const h of Object.keys(seen)) if (now - seen[h].t > 24 * 3600e3) delete seen[h];
        await this.s.put(`seen:${key}`, seen);
      }
      if (log) await this.s.put(`log:${key}`, log);
    }
  }
}
