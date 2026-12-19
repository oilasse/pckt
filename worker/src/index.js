// Picket push server (Cloudflare Worker).
//
// HTTP:  GET  /vapid              public VAPID key for the browser to subscribe with
//        POST /subscribe          save a push subscription, rules and location; returns {key}
//        POST /unsubscribe        {key}
//        POST /settings           {key, rules, quiet, tz}
//        POST /test               {key} send a test notification
//        GET  /loc?k=&lat=&lon=   update the watched location (used by the iOS Shortcut)
//        POST /owntracks?k=       location updates from the OwnTracks app (HTTP mode)
//        GET  /status?k=          watched location, rules and last check time
//        GET  /log?k=             alerts sent to this device
//        GET  /air?lat=&lon=&r=   live aircraft near a point (nm), cached a few seconds
//        GET  /find?q=            search the live feed by hex, callsign, registration or type
//        GET  /route?cs=&lat=&lon=  origin/destination for a callsign, when known
//        GET  /photo?hex=&reg=    airframe photo from planespotters.net
//        GET  /diag               which feeds answer, with which keys
// Cron:  every minute, the Watch Durable Object checks the sky over every watched location.

import { feed, diag, sources } from './feed.js';
export { Watch } from './watch.js';

const UA = 'Picket (github.com/oilasse/pckt)';
const stub = env => env.WATCH.get(env.WATCH.idFromName('main'));

function cors(req, env) {
  const origin = req.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || 'https://oilasse.github.io').split(',').map(s => s.trim());
  const ok = allowed.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return {
    'Access-Control-Allow-Origin': ok ? origin : allowed[0],
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin',
  };
}

const json = (data, status, headers, maxAge = 0) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-store', ...headers },
});

// Cache API wrapper: key is a synthetic GET URL, value computed by fn() when missing.
async function cached(ctx, key, maxAge, fn) {
  const cache = caches.default;
  const req = new Request(`https://pckt-cache.local/${key}`);
  const hit = await cache.match(req);
  if (hit) return hit.json();
  const data = await fn();
  ctx.waitUntil(cache.put(req, new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${maxAge}` } })));
  return data;
}

async function route(env, cs, lat, lon) {
  const r = await fetch('https://api.adsb.lol/api/0/routeset', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': UA, ...(env.ADSBLOL_KEY ? { 'x-api-key': env.ADSBLOL_KEY } : {}) },
    body: JSON.stringify({ planes: [{ callsign: cs, lat: +lat || 0, lng: +lon || 0 }] }),
  });
  if (!r.ok) return { callsign: cs, known: false };
  const j = await r.json();
  const x = Array.isArray(j) ? j[0] : null;
  if (!x || !x._airports?.length) return { callsign: cs, known: false };
  return {
    callsign: cs,
    known: true,
    plausible: x.plausible !== 0 && x.plausible !== false,
    airports: x._airports.map(a => ({ iata: a.iata, icao: a.icao, name: a.name, city: a.location, cc: a.countryiso2, lat: a.lat, lon: a.lon })),
  };
}

async function photo(hex, reg) {
  const tries = [`https://api.planespotters.net/pub/photos/hex/${hex}`];
  if (reg) tries.push(`https://api.planespotters.net/pub/photos/reg/${encodeURIComponent(reg)}`);
  for (const u of tries) {
    try {
      const r = await fetch(u, { headers: { 'User-Agent': UA } });
      if (!r.ok) continue;
      const p = (await r.json()).photos?.[0];
      if (p) return { src: p.thumbnail?.src, large: p.thumbnail_large?.src, link: p.link, by: p.photographer };
    } catch { /* next */ }
  }
  return { src: null };
}

async function find(env, q) {
  q = q.trim().toUpperCase().replace(/\s+/g, '');
  if (!q || q.length > 10 || !/^[A-Z0-9-]+$/.test(q)) return { ac: [] };
  const tries = [];
  if (/^[0-9A-F]{6}$/.test(q)) tries.push(['hex', q.toLowerCase()]);
  tries.push(['callsign', q], ['reg', q]);
  if (q.length <= 4) tries.push(['type', q]);
  for (const [kind, arg] of tries) {
    try {
      const r = await feed(env, kind, arg);
      if (r.ac.length) return { ac: r.ac.slice(0, 200), by: kind };
    } catch { /* next */ }
  }
  return { ac: [] };
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const headers = cors(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { headers });
    try {
      const p = url.pathname;
      const q = k => url.searchParams.get(k);

      if (p === '/air') {
        const lat = +q('lat'), lon = +q('lon'), r = Math.min(250, Math.max(5, Math.round(+q('r') || 40)));
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return json({ error: 'lat/lon' }, 400, headers);
        const key = `air/${lat.toFixed(2)}/${lon.toFixed(2)}/${r}`;
        const data = await cached(ctx, key, 4, async () => {
          const f = await feed(env, 'point', lat.toFixed(4), lon.toFixed(4), r);
          return { ac: f.ac, now: f.now, src: f.src };
        });
        return json(data, 200, headers);
      }
      if (p === '/find') return json(await cached(ctx, `find/${(q('q') || '').toUpperCase()}`, 10, () => find(env, q('q') || '')), 200, headers);
      if (p === '/route') {
        const cs = (q('cs') || '').trim().toUpperCase();
        if (!/^[A-Z0-9]{2,8}$/.test(cs)) return json({ known: false }, 200, headers);
        return json(await cached(ctx, `route/${cs}`, 1800, () => route(env, cs, q('lat'), q('lon'))), 200, headers);
      }
      if (p === '/photo') {
        const hex = (q('hex') || '').toLowerCase();
        if (!/^[0-9a-f]{6}$/.test(hex)) return json({ src: null }, 200, headers);
        return json(await cached(ctx, `photo/${hex}`, 86400, () => photo(hex, q('reg'))), 200, headers);
      }

      // OwnTracks (iOS app) in HTTP mode posts {_type: 'location', lat, lon, tst, ...} and expects a JSON array back.
      // The key comes from ?k= in the URL, or from the password of HTTP Basic auth.
      if (p === '/owntracks') {
        let key = q('k');
        const auth = req.headers.get('Authorization') || '';
        if (!key && auth.startsWith('Basic ')) { try { key = atob(auth.slice(6)).split(':').slice(1).join(':'); } catch { /* bad header */ } }
        const msg = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
        if (key && msg._type === 'location' && Number.isFinite(msg.lat) && Number.isFinite(msg.lon)) {
          await stub(env).fetch(`https://do/loc?k=${encodeURIComponent(key)}&lat=${msg.lat}&lon=${msg.lon}&src=owntracks`);
        }
        return new Response('[]', { headers: { 'Content-Type': 'application/json', ...headers } });
      }

      const doPaths = ['/vapid', '/subscribe', '/unsubscribe', '/settings', '/test', '/loc', '/status', '/log'];
      if (doPaths.includes(p)) {
        const r = await stub(env).fetch(`https://do${p}${url.search}`, {
          method: req.method === 'POST' ? 'POST' : 'GET',
          body: req.method === 'POST' ? await req.text() : undefined,
          headers: { 'Content-Type': 'application/json' },
        });
        return new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
      }
      if (p === '/diag') return json({ order: sources(env).map(x => x.id), feeds: await diag(env) }, 200, headers);
      if (p === '/') return new Response('Picket push server', { headers });
      return json({ error: 'not found' }, 404, headers);
    } catch (e) {
      return json({ error: String(e.message || e) }, 502, headers);
    }
  },

  async scheduled(event, env, ctx) {
    // adsb.lol's free key allows 1,000 requests a day: without a bigger feed, check every 2 minutes
    const big = env.FLYITALY_KEY || env.AIRPLANES_KEY;
    if (!big && new Date(event.scheduledTime || Date.now()).getUTCMinutes() % 2) return;
    ctx.waitUntil(stub(env).fetch('https://do/tick', { method: 'POST', body: '{}' }));
  },
};
