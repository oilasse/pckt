// Shared by the app and the push server: aircraft normalization, sight-line math and
// the notable-aircraft rules. No DOM or Worker APIs in here.

export const FT = 0.3048;
export const NM = 1852;
export const MI = 1609.344;
const R_EARTH = 6371e3;
const R_EFF = R_EARTH * 4 / 3;            // standard refraction
const rad = d => d * Math.PI / 180;
const deg = r => r * 180 / Math.PI;

// Approximate length or wingspan (whichever is larger) in metres, plus a display name.
// Types marked rare count as "rare/big" sightings.
export const TYPES = {
  // big and rare
  C5M: ['C-5M Super Galaxy', 75, 1], B52: ['B-52H Stratofortress', 56, 1], B1: ['B-1B Lancer', 44, 1],
  B2: ['B-2 Spirit', 52, 1], A124: ['An-124 Ruslan', 73, 1], AN22: ['An-22 Antei', 64, 1],
  BLCF: ['747 Dreamlifter', 71, 1], A3ST: ['A300 Beluga', 56, 1], A337: ['A330 BelugaXL', 63, 1],
  A388: ['A380-800', 73, 1], B741: ['747-100', 70, 1], B742: ['747-200', 70, 1], B743: ['747-300', 70, 1],
  B744: ['747-400', 71, 1], B748: ['747-8', 76, 1], B74S: ['747SP', 60, 1], B74R: ['747SR', 70, 1],
  E3TF: ['E-3 Sentry', 46, 1], E3CF: ['E-3 Sentry', 46, 1], E6: ['E-6B Mercury', 46, 1], E4: ['E-4B Nightwatch', 70, 1],
  U2: ['U-2 Dragon Lady', 31, 1], IL76: ['Il-76', 47, 1], IL62: ['Il-62', 53, 1], AN12: ['An-12', 38, 1],
  AN26: ['An-26', 29, 1], MD11: ['MD-11', 61, 1], DC10: ['DC-10', 55, 1], L101: ['L-1011 TriStar', 54, 1],
  B703: ['707-300', 46, 1], B721: ['727-100', 41, 1], B722: ['727-200', 47, 1], B732: ['737-200', 30, 1],
  E767: ['E-767 AWACS', 49, 1], R135: ['RC-135', 41, 1], C2: ['C-2 Greyhound', 25, 1], E2: ['E-2 Hawkeye', 25, 1],
  // warbirds and vintage
  B17: ['B-17 Flying Fortress', 32, 1], B25: ['B-25 Mitchell', 21, 1], B29: ['B-29 Superfortress', 43, 1],
  P51: ['P-51 Mustang', 11, 1], P38: ['P-38 Lightning', 16, 1], F4U: ['F4U Corsair', 12, 1], SPIT: ['Spitfire', 11, 1],
  DC3: ['DC-3', 29, 1], C47: ['C-47 Skytrain', 29, 1], CONI: ['Constellation', 38, 1], L049: ['Constellation', 38, 1],
  PBY: ['PBY Catalina', 32, 1], B24: ['B-24 Liberator', 33, 1], F86: ['F-86 Sabre', 11, 1], MG15: ['MiG-15', 10, 1],
  // military, common enough not to be "rare" on type alone
  C17: ['C-17 Globemaster III', 53], C130: ['C-130 Hercules', 40], C30J: ['C-130J Super Hercules', 40],
  K35R: ['KC-135R Stratotanker', 41], KC10: ['KC-10 Extender', 55], KC46: ['KC-46 Pegasus', 50], K35E: ['KC-135E', 41],
  P8: ['P-8 Poseidon', 38], C40: ['C-40 Clipper', 34], C32: ['C-32', 47], C12: ['C-12 Huron', 17], C26: ['C-26', 17],
  T38: ['T-38 Talon', 14], T6: ['T-6 Texan II', 10], T45: ['T-45 Goshawk', 12], T7: ['T-7 Red Hawk', 14],
  F16: ['F-16 Fighting Falcon', 15], F15: ['F-15 Eagle', 19], F18: ['F/A-18 Hornet', 17], F18S: ['F/A-18E/F Super Hornet', 18],
  F22: ['F-22 Raptor', 19], F35: ['F-35 Lightning II', 16], A10: ['A-10 Thunderbolt II', 17], EA18: ['EA-18G Growler', 18],
  V22: ['V-22 Osprey', 18], H60: ['UH-60 Black Hawk', 20], H47: ['CH-47 Chinook', 30], H64: ['AH-64 Apache', 18],
  UH72: ['UH-72 Lakota', 13], H53: ['CH-53', 30], H53S: ['CH-53E', 30], AS65: ['MH-65 Dolphin', 14],
  // common civil (for sizes)
  A319: ['A319', 36], A320: ['A320', 38], A321: ['A321', 45], A20N: ['A320neo', 38], A21N: ['A321neo', 45],
  B737: ['737-700', 36], B738: ['737-800', 40], B739: ['737-900', 42], B38M: ['737 MAX 8', 40], B39M: ['737 MAX 9', 42],
  B752: ['757-200', 47], B753: ['757-300', 54], B762: ['767-200', 49], B763: ['767-300', 55], B764: ['767-400', 61],
  B772: ['777-200', 64], B77L: ['777-200LR', 64], B77W: ['777-300ER', 74], B788: ['787-8', 60], B789: ['787-9', 63], B78X: ['787-10', 68],
  A332: ['A330-200', 60], A333: ['A330-300', 64], A339: ['A330-900', 64], A359: ['A350-900', 67], A35K: ['A350-1000', 74],
  E170: ['E170', 30], E75L: ['E175', 32], E75S: ['E175', 32], E190: ['E190', 36], CRJ2: ['CRJ200', 27], CRJ7: ['CRJ700', 33],
  CRJ9: ['CRJ900', 36], BCS1: ['A220-100', 35], BCS3: ['A220-300', 39], MD88: ['MD-88', 46], DH8D: ['Dash 8-400', 33],
  C172: ['Cessna 172', 11], C182: ['Cessna 182', 11], SR22: ['Cirrus SR22', 12], PA28: ['Piper Cherokee', 11], BE20: ['King Air 200', 17],
  PC12: ['Pilatus PC-12', 16], C208: ['Cessna Caravan', 16], GLF5: ['Gulfstream V', 29], GLF6: ['G650', 30], GLEX: ['Global Express', 30],
  EC35: ['EC135', 12], EC45: ['EC145', 13], AS50: ['AS350 A-Star', 13], B407: ['Bell 407', 13], R44: ['Robinson R44', 11],
};

const CAT_SIZE = { A1: 12, A2: 20, A3: 38, A4: 47, A5: 65, A6: 16, A7: 14, B1: 15, B2: 20, B4: 9, B6: 12 };

export const DEFAULT_RARE = Object.keys(TYPES).filter(k => TYPES[k][2]);

// readsb / tar1090 JSON (airplanes.live, adsb.lol) -> flat record
export function norm(a, now = Date.now()) {
  if (a.lat == null || a.lon == null) return null;
  const ground = a.alt_baro === 'ground';
  const baro = ground ? 0 : (typeof a.alt_baro === 'number' ? a.alt_baro : null);
  return {
    hex: (a.hex || '').replace(/^~/, '').toLowerCase(),
    flight: (a.flight || '').trim(),
    reg: (a.r || '').trim(),
    type: (a.t || '').trim().toUpperCase(),
    desc: a.desc || '',
    op: a.ownOp || '',
    year: a.year || '',
    lat: a.lat, lon: a.lon,
    ground,
    altBaro: baro,
    altGeom: typeof a.alt_geom === 'number' ? a.alt_geom : null,
    gs: a.gs ?? null,
    track: a.track ?? a.true_heading ?? a.mag_heading ?? null,
    vr: a.baro_rate ?? a.geom_rate ?? null,
    squawk: a.squawk || '',
    emergency: a.emergency && a.emergency !== 'none' ? a.emergency : '',
    cat: a.category || '',
    mil: !!(a.dbFlags & 1),
    seen: a.seen_pos ?? a.seen ?? 0,
    t: now - (a.seen_pos ?? a.seen ?? 0) * 1000,
  };
}

export function altFt(ac) {
  if (ac.ground) return 0;
  return ac.altGeom ?? ac.altBaro;
}

export function sizeOf(ac, dbRow) {
  const code = ac.type || (dbRow && dbRow[2]) || '';
  if (TYPES[code]) return TYPES[code][1];
  return CAT_SIZE[ac.cat] || 25;
}

export function typeName(ac, dbRow) {
  if (dbRow && dbRow[3]) return dbRow[3];
  if (TYPES[ac.type]) return TYPES[ac.type][0];
  if (ac.desc) return ac.desc.replace(/\b([A-Z])([A-Z]+)\b/g, (m, a, b) => a + b.toLowerCase());
  return ac.type || 'Unknown type';
}

export function operator(ac, dbRow) {
  return (dbRow && dbRow[1]) || ac.op || '';
}

export function distM(lat1, lon1, lat2, lon2) {
  const p1 = rad(lat1), p2 = rad(lat2);
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function bearing(lat1, lon1, lat2, lon2) {
  const p1 = rad(lat1), p2 = rad(lat2), dl = rad(lon2 - lon1);
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

// Minimum apparent size (arcminutes) for a plane to count as spottable.
export const SIGHT = { strict: 6, normal: 4, generous: 2.5 };
export const MIN_ELEV = 4;                 // degrees above the horizon (trees, buildings)

// Where to look for an aircraft from an observer {lat, lon, elevM}.
// Horizon mask: degrees blocked (trees, houses) at evenly spaced directions starting at north:
// 36 values (every 10°), or 8 (every 45°) from older saves. Interpolated; never below MIN_ELEV.
export const HZ_N = 36;
export function horizonAt(horizon, az) {
  const n = Array.isArray(horizon) ? horizon.length : 0;
  if (n !== 8 && n !== 36) return MIN_ELEV;
  const x = ((((az % 360) + 360) % 360) / (360 / n));
  const i = Math.floor(x) % n, f = x - Math.floor(x);
  const v = (+horizon[i] || 0) * (1 - f) + (+horizon[(i + 1) % n] || 0) * f;
  return Math.max(MIN_ELEV, v);
}
export const spotLabel = sp => (sp.yard ? `${sp.yard} – ${sp.name}` : sp.name);

// Horizon spots (front yard, back yard...) only apply near home, where they were traced.
export const HOME_RADIUS_M = 400;
export function spotsFor(rules, obs) {
  const h = rules && rules.home;
  if (!obs || !h || !Array.isArray(rules.horizons) || !rules.horizons.length) return null;
  return distM(obs.lat, obs.lon, h.lat, h.lon) <= HOME_RADIUS_M ? rules.horizons : null;
}

// Where to look for an aircraft from an observer {lat, lon, elevM}.
// opts.night: lit aircraft count as visible about twice as far out.
// opts.horizons: [{name, h: [8]}]; a plane is visible if any spot can see it (lk.spots names which).
export function look(obs, ac, sizeM, sight = 'normal', opts = {}) {
  const d = distM(obs.lat, obs.lon, ac.lat, ac.lon);
  const a = altFt(ac);
  const h = a == null ? null : a * FT - (obs.elevM || 0);
  const az = bearing(obs.lat, obs.lon, ac.lat, ac.lon);
  if (h == null) return { distM: d, az, elev: null, slantM: d, arcmin: 0, visible: false, blocked: false };
  const drop = d * d / (2 * R_EFF);
  const elev = deg(Math.atan2(h - drop, Math.max(d, 1)));
  const slant = Math.hypot(d, h);
  const arcmin = deg(sizeM / slant) * 60;
  const need = (SIGHT[sight] || SIGHT.normal) * (opts.night ? 0.5 : 1);
  let minElev = horizonAt(opts.horizon, az), spots = null;
  if (Array.isArray(opts.horizons) && opts.horizons.length) {
    const per = opts.horizons.map(sp => ({ name: spotLabel(sp), m: horizonAt(sp.h, az) }));
    minElev = Math.min(...per.map(x => x.m));
    spots = per.filter(x => elev >= x.m).map(x => x.name);
    if (spots.length === per.length) spots = null;          // every spot sees it: no need to say where
  }
  const big = arcmin >= need;
  const visible = !ac.ground && elev >= minElev && big;
  const blocked = !ac.ground && big && elev >= MIN_ELEV && elev < minElev;
  return { distM: d, az, elev, slantM: slant, arcmin, visible, blocked, minElev, spots: visible ? spots : null };
}

// Aircraft position s seconds ahead on its current track, speed and climb.
export function ahead(ac, s) {
  if (!ac.gs || ac.track == null || ac.ground) return null;
  const d = ac.gs * NM / 3600 * s;
  const th = ac.track * Math.PI / 180;
  const lat = ac.lat + d * Math.cos(th) / 111320;
  const lon = ac.lon + d * Math.sin(th) / (111320 * Math.cos(ac.lat * Math.PI / 180));
  const alt = (ac.altBaro ?? ac.altGeom);
  const nalt = alt == null ? null : Math.max(0, alt + (ac.vr || 0) * s / 60);
  return { ...ac, lat, lon, altBaro: nalt, altGeom: ac.altGeom == null ? null : nalt };
}

// If an aircraft that isn't visible now will be within maxS seconds, when and where.
export function soonVisible(obs, ac, sizeM, sight, opts, maxS = 180) {
  for (let s = 20; s <= maxS; s += 20) {
    const f = ahead(ac, s);
    if (!f) return null;
    const lk = look(obs, f, sizeM, sight, opts);
    if (lk.visible) return { s, lk };
  }
  return null;
}

// Sun elevation in degrees (low-precision solar position, good to a fraction of a degree).
export function sunElev(lat, lon, t = Date.now()) {
  const d = t / 86400000 - 10957.5;
  const g = rad(357.529 + 0.98560028 * d);
  const q = 280.459 + 0.98564736 * d;
  const L = rad(q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g));
  const e = rad(23.439 - 0.00000036 * d);
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = (18.697374558 + 24.06570982441908 * d) * 15;
  const ha = rad(gmst + lon) - ra;
  const p = rad(lat);
  return deg(Math.asin(Math.sin(p) * Math.sin(dec) + Math.cos(p) * Math.cos(dec) * Math.cos(ha)));
}
// Night: from sunset (sun below the horizon) to sunrise.
export const isNight = (lat, lon, t) => sunElev(lat, lon, t) < -0.833;

// Watchlist entries are hex codes, callsigns, registrations or ICAO types.
export function watchMatch(ac, list) {
  if (!Array.isArray(list) || !list.length) return null;
  const keys = [ac.hex.toUpperCase(), ac.flight.toUpperCase(), ac.reg.toUpperCase().replace(/-/g, ''), ac.type.toUpperCase()];
  for (const w of list) {
    const q = String(w.q || w).toUpperCase().replace(/[\s-]/g, '');
    if (q && keys.some(k => k && k.replace(/-/g, '') === q)) return w;
  }
  return null;
}

const DIRS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const compass = d => DIRS[Math.round((((d % 360) + 360) % 360) / 22.5) % 16];
const DIRS8 = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const compass8 = d => DIRS8[Math.round((((d % 360) + 360) % 360) / 45) % 8];

export const DEFAULT_RULES = { mil: true, gov: true, pol: true, rare: true, odd: true, rareTypes: DEFAULT_RARE, sight: 'normal', soon: true, horizons: [], home: null, watch: [], watchMi: 100 };

const EMERG = { '7500': 'Hijack squawk 7500', '7600': 'Radio failure squawk 7600', '7700': 'Emergency squawk 7700' };

// Reasons an aircraft is notable under the given rules. Empty array = not notable.
// agl: height above the observer in feet (for low-pass checks), loiter: from loitering().
export function reasons(ac, dbRow, rules = DEFAULT_RULES, { aglFt = null, loiter = false } = {}) {
  const out = [];
  const c = dbRow && dbRow[0];
  if (rules.mil && (ac.mil || c === 'M')) out.push({ k: 'MIL', text: 'Military' });
  if (rules.gov && c === 'G') out.push({ k: 'GOV', text: 'Government' });
  if (rules.pol && c === 'P') out.push({ k: 'POL', text: 'Police' });
  const code = ac.type || (dbRow && dbRow[2]) || '';
  if (rules.rare && ((rules.rareTypes || DEFAULT_RARE).includes(code) || c === 'H')) out.push({ k: 'RARE', text: c === 'H' ? 'Historic aircraft' : 'Rare type' });
  if (rules.odd) {
    if (EMERG[ac.squawk]) out.push({ k: 'ODD', text: EMERG[ac.squawk], urgent: true });
    else if (ac.emergency) out.push({ k: 'ODD', text: `Emergency (${ac.emergency})`, urgent: true });
    if (!ac.ground && aglFt != null && aglFt < 800 && aglFt > 50 && ac.cat !== 'A7' && (ac.gs ?? 0) > 70 && Math.abs(ac.vr ?? 0) < 400) {
      out.push({ k: 'ODD', text: `Low pass, ${Math.round(aglFt / 50) * 50} ft up` });
    }
    if (loiter) out.push({ k: 'ODD', text: 'Circling' });
  }
  return out;
}

// samples: [{t, lat, lon, gs}] oldest first. True if it has stayed inside a small area
// for 8+ minutes while moving (orbiting or circling), not hovering or parked.
export function loitering(samples) {
  if (!samples || samples.length < 5) return false;
  const span = samples[samples.length - 1].t - samples[0].t;
  if (span < 8 * 60e3) return false;
  const lat = samples.reduce((s, p) => s + p.lat, 0) / samples.length;
  const lon = samples.reduce((s, p) => s + p.lon, 0) / samples.length;
  const maxR = Math.max(...samples.map(p => distM(lat, lon, p.lat, p.lon)));
  const gs = samples.reduce((s, p) => s + (p.gs || 0), 0) / samples.length;
  return maxR < 5000 && gs > 40;
}

export function fmtAlt(ac) {
  if (ac.ground) return 'ground';
  const a = ac.altBaro ?? ac.altGeom;
  if (a == null) return '--';
  return a >= 18000 ? `FL${Math.round(a / 100)}` : `${a.toLocaleString('en-US')} ft`;
}

// One-line push text: where to look, then distance / altitude / heading.
export function pushText(ac, dbRow, lk) {
  const name = typeName(ac, dbRow);
  const op = operator(ac, dbRow);
  const title = op ? `${name} · ${op}` : name;
  const where = `Look ${compass(lk.az)}, ${Math.max(0, Math.round(lk.elev))}° up${lk.spots && lk.spots.length ? `, from ${lk.spots.join(' or ')}` : ''}`;
  const facts = [`${(lk.distM / MI).toFixed(1)} mi`, fmtAlt(ac)];
  if (ac.track != null) facts.push(`heading ${compass8(ac.track)}`);
  return { title, where, facts: facts.join(' · ') };
}
