// Live ADS-B data from the free community feeds. airplanes.live first, adsb.lol as backup.
// Both serve the same readsb JSON: { ac: [...], now, total, ... }.

const UA = 'Picket (github.com/oilasse/pckt)';
const SOURCES = ['https://api.airplanes.live/v2', 'https://api.adsb.lol/v2'];

async function getJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

// path like "point/30.5/-97.8/40" or "callsign/AAL123"
export async function feedPath(path) {
  let err;
  for (const base of SOURCES) {
    try {
      const j = await getJson(`${base}/${path}`);
      return { ac: j.ac || j.aircraft || [], now: j.now || Date.now(), src: new URL(base).hostname };
    } catch (e) { err = e; }
  }
  throw err;
}

export async function fetchFeed(lat, lon, nm) {
  const r = Math.min(250, Math.max(1, Math.round(nm)));
  return (await feedPath(`point/${lat.toFixed(4)}/${lon.toFixed(4)}/${r}`)).ac;
}
