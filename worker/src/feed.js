// Live ADS-B data. The free feeds ration requests per IP, and a Worker shares its IP with
// everyone else on Cloudflare, so each source is used with a personal key when one is set
// (Worker secrets FLYITALY_KEY, ADSBLOL_KEY, AIRPLANES_KEY). Sources are tried in order.

const UA = 'Picket (github.com/oilasse/pckt)';

// Each source: how to build a URL for a lookup, and which header carries the key.
// kind: point (lat, lon, nm) | hex | callsign | reg | type
const SOURCES = [
  {
    id: 'airplanes.live', key: 'AIRPLANES_KEY', header: 'X-API-Key', needsKey: true,
    url: (k, a) => {
      const b = 'https://api.airplanes.live/v2';
      return { point: `${b}/point/${a[0]}/${a[1]}/${a[2]}`, hex: `${b}/hex/${a[0]}`, callsign: `${b}/callsign/${a[0]}`, reg: `${b}/reg/${a[0]}`, type: `${b}/type/${a[0]}` }[k];
    },
  },
  {
    // ADS-B Exchange v2-compatible host (same paths as ADSBx v2; radius in nm)
    id: 'FlyItalyADSB', key: 'FLYITALY_KEY', header: 'X-Api-Key', needsKey: true,
    url: (k, a) => {
      const b = 'https://api.flyitalyadsb.com/api/aircraft/v2';
      return { point: `${b}/lat/${a[0]}/lon/${a[1]}/dist/${a[2]}`, hex: `${b}/hex/${a[0]}`, callsign: `${b}/callsign/${a[0]}`, reg: `${b}/registration/${a[0]}` }[k];
    },
  },
  {
    id: 'adsb.lol', key: 'ADSBLOL_KEY', header: 'x-api-key', needsKey: false,
    url: (k, a) => {
      const b = 'https://api.adsb.lol/v2';
      return { point: `${b}/point/${a[0]}/${a[1]}/${a[2]}`, hex: `${b}/hex/${a[0]}`, callsign: `${b}/callsign/${a[0]}`, reg: `${b}/reg/${a[0]}`, type: `${b}/type/${a[0]}` }[k];
    },
  },
  {
    id: 'adsb.fi', key: null, needsKey: false,
    url: (k, a) => {
      const b = 'https://opendata.adsb.fi/api';
      return { point: `${b}/v3/lat/${a[0]}/lon/${a[1]}/dist/${a[2]}`, hex: `${b}/v2/hex/${a[0]}`, callsign: `${b}/v2/callsign/${a[0]}`, reg: `${b}/v2/registration/${a[0]}` }[k];
    },
  },
];

// Map field names used by other formats onto the readsb names the app expects.
function harmonize(a) {
  if (!a || typeof a !== 'object') return null;
  const o = { ...a };
  o.hex = o.hex ?? o.icao ?? o.icao24;
  o.flight = o.flight ?? o.callsign;
  o.r = o.r ?? o.reg ?? o.registration;
  o.t = o.t ?? o.type ?? o.icao_type;
  o.alt_baro = o.alt_baro ?? o.altitude ?? o.alt;
  o.gs = o.gs ?? o.speed ?? o.ground_speed;
  o.track = o.track ?? o.heading;
  o.lat = o.lat ?? o.latitude;
  o.lon = o.lon ?? o.lng ?? o.longitude;
  return o;
}

async function getJson(url, headers) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) { const e = new Error(`${r.status}`); e.status = r.status; throw e; }
  return r.json();
}

export function sources(env) {
  return SOURCES.filter(s => !s.needsKey || (s.key && env[s.key]));
}

// Returns { ac: [...readsb-style], src }. Throws if every source fails.
export async function feed(env, kind, ...args) {
  const errs = [];
  for (const s of sources(env)) {
    const url = s.url(kind, args);
    if (!url) continue;
    try {
      const headers = s.key && env[s.key] ? { [s.header]: env[s.key] } : {};
      const j = await getJson(url, headers);
      const list = j.ac || j.aircraft || j.data || [];
      return { ac: list.map(harmonize).filter(Boolean), src: s.id, now: j.now || Date.now() };
    } catch (e) { errs.push(`${s.id} ${e.status || e.message}`); }
  }
  throw new Error(errs.join(', ') || 'no source');
}

export async function fetchFeed(env, lat, lon, nm) {
  const r = Math.min(250, Math.max(1, Math.round(nm)));
  return (await feed(env, 'point', lat.toFixed(4), lon.toFixed(4), r)).ac;
}

export async function diag(env) {
  const out = {};
  for (const s of SOURCES) {
    const has = !!(s.key && env[s.key]);
    if (s.needsKey && !has) { out[s.id] = 'no key set'; continue; }
    const url = s.url('point', ['30.5050', '-97.8200', 25]);
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...(has ? { [s.header]: env[s.key] } : {}) }, signal: AbortSignal.timeout(8000) });
      const text = await r.text();
      let count = null, sample = null;
      try { const j = JSON.parse(text); const l = j.ac || j.aircraft || []; count = l.length; sample = l[0] ? Object.keys(l[0]).slice(0, 25).join(',') : null; } catch { /* not json */ }
      out[s.id] = { key: has, status: r.status, count, fields: sample, body: count == null ? text.slice(0, 140) : undefined };
    } catch (e) { out[s.id] = { key: has, error: String(e.message || e) }; }
  }
  return out;
}
