// Saved settings and the spotting log (localStorage).
import { DEFAULT_RULES } from './sky.js?v=202612191728';

const P = 'pckt:';
const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(P + k)); return v ?? d; } catch { return d; } };
const put = (k, v) => { try { localStorage.setItem(P + k, JSON.stringify(v)); } catch { /* full or private */ } };

const DEFAULTS = {
  pushServer: '',
  key: '',                 // this device's key on the push server
  rules: { ...DEFAULT_RULES },
  quiet: { on: false, start: '23:00', end: '07:00' },
  filters: { mode: 'all', hideGround: true, altMin: '', altMax: '', type: '' },
  mapboxToken: '',
  labels: true,
  rings: true,
  sweep: true,
  view: null,              // last map center/zoom
  obs: null,               // last known position {lat, lon, elevM, t}
  arOffset: { az: 0, el: 0 }, // camera mode alignment correction, degrees
};

const saved = load('settings', {});
export const settings = { ...DEFAULTS, ...saved, rules: { ...DEFAULTS.rules, ...(saved.rules || {}) }, filters: { ...DEFAULTS.filters, ...(saved.filters || {}) } };
// v1 had one horizon; it becomes the first spot, tied to the last known position as home
if (Array.isArray(settings.rules.horizon)) {
  if (settings.rules.horizon.some(v => +v > 0) && !(settings.rules.horizons || []).length) {
    settings.rules.horizons = [{ name: 'Yard', h: settings.rules.horizon }];
    if (!settings.rules.home && settings.obs) settings.rules.home = { lat: settings.obs.lat, lon: settings.obs.lon };
  }
  delete settings.rules.horizon;
}
export const saveSettings = () => put('settings', settings);

// log entries: {t, hex, flight, reg, type, name, op, why:[kinds], src:'manual'|'push', mi, elev, az, alt}
export const log = load('log', []);
export function saveLog() {
  log.sort((a, b) => b.t - a.t);
  if (log.length > 2000) log.length = 2000;
  put('log', log);
}
export function addLog(entries) {
  const have = new Set(log.map(e => `${e.t}:${e.hex}:${e.src}`));
  let n = 0;
  for (const e of entries) {
    const k = `${e.t}:${e.hex}:${e.src}`;
    if (!have.has(k)) { log.push(e); have.add(k); n++; }
  }
  if (n) saveLog();
  return n;
}
export function clearLog() { log.length = 0; saveLog(); }
