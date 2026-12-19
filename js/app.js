// Shared app state and per-aircraft facts used by every view.
import { settings } from './store.js?v=202612191654';
import { DB, planes } from './data.js?v=202612191654';
import { look, sizeOf, reasons, typeName, operator, altFt, FT, soonVisible, watchMatch, spotsFor } from './sky.js?v=202612191654';

export const app = {
  obs: settings.obs,      // {lat, lon, elevM, t}
  sel: null,              // selected hex
  follow: false,
  view: 'scope',
  hooks: {},              // filled in by main.js: select(hex), toast(msg), show(view)
  night: false,           // after sunset at the observer (or map center)
  optsV: 0,               // bumped when night mode or settings that change sight checks change
};
export const sightOpts = () => ({ night: app.night, horizons: spotsFor(settings.rules, app.obs) });

// Facts for one aircraft, recomputed when its report or the observer changes.
const memo = new WeakMap();
export function info(p) {
  const ac = p.ac;
  const o = app.obs;
  const m = memo.get(ac);
  if (m && m.obsT === (o ? o.t : 0) && m.v === app.optsV) return m;
  const row = DB[ac.hex];
  const size = sizeOf(ac, row);
  const lk = o ? look(o, ac, size, settings.rules.sight, sightOpts()) : null;
  const a = altFt(ac);
  const aglFt = o && a != null && lk && lk.distM < 30 * 1852 ? a - (o.elevM || 0) / FT : null;
  const why = reasons(ac, row, settings.rules, { aglFt });
  const watched = watchMatch(ac, settings.rules.watch);
  const soon = o && why.length && lk && !lk.visible && lk.distM < 45 * 1852 ? soonVisible(o, ac, size, settings.rules.sight, sightOpts(), 180) : null;
  const out = {
    row, lk, why, watched, soon, v: app.optsV,
    notable: why.length > 0,
    urgent: why.some(w => w.urgent),
    name: typeName(ac, row),
    op: operator(ac, row),
    obsT: o ? o.t : 0,
  };
  memo.set(ac, out);
  return out;
}

export function ident(ac) {
  return ac.flight || ac.reg || ac.hex.toUpperCase();
}

export function passes(p) {
  const f = settings.filters;
  const ac = p.ac;
  const i = info(p);
  if (f.mode === 'notable' && !i.notable) return false;
  if (f.mode === 'mil' && !(ac.mil || (i.row && i.row[0] === 'M'))) return false;
  if (f.hideGround && ac.ground) return false;
  const a = ac.ground ? 0 : (ac.altBaro ?? ac.altGeom);
  if (f.altMin !== '' && f.altMin != null && (a == null || a < +f.altMin)) return false;
  if (f.altMax !== '' && f.altMax != null && (a == null || a > +f.altMax)) return false;
  if (f.type) {
    const q = String(f.type).toUpperCase();
    const hay = `${ac.type} ${i.name} ${i.op} ${ac.flight} ${ac.reg}`.toUpperCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

export function visibleList() {
  const out = [];
  for (const p of planes.values()) if (p.live !== false && passes(p)) out.push(p);
  return out;
}

export const tagHtml = (why, watched) => {
  const seen = new Set();
  return (watched ? '<span class="tag WATCH">WATCHED</span>' : '') + why.filter(w => !seen.has(w.text) && seen.add(w.text))
    .map(w => `<span class="tag ${w.urgent ? 'EMRG' : w.k}">${esc(w.text.toUpperCase())}</span>`).join('');
};

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function ago(t) {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return `${Math.round(s)}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}
