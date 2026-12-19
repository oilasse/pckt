// The radar scope: Leaflet map with a canvas on top for the sweep, range rings and targets.
import { settings, saveSettings } from './store.js?v=202612191728';
import { DEFAULT_CENTER, MAPBOX_TOKEN } from './config.js?v=202612191728';
import { planes, posNow, feed } from './data.js?v=202612191728';
import { app, info, passes, ident } from './app.js?v=202612191728';
import { NM, distM } from './sky.js?v=202612191728';

export let map;
let cv, ctx, W = 0, H = 0, dpr = 1;
const SWEEP_MS = 4000;
const RINGS_NM = [5, 10, 25, 50, 100, 200];

const C = { fg: '#46ff96', dim: '#1f7a47', faint: 'rgba(70,255,150,0.16)', hi: '#d8ffe8', cy: '#3fe6ff', red: '#ff4d4d', amb: '#ffc04d', sel: '#ffffff' };

export function initScope(onTap) {
  const v = settings.view;
  map = L.map('map', { zoomControl: false, attributionControl: true, worldCopyJump: true, preferCanvas: true, zoomSnap: 0.25 })
    .setView(v ? [v.lat, v.lon] : (app.obs ? [app.obs.lat, app.obs.lon] : DEFAULT_CENTER), v ? v.z : 9);
  setBasemap();

  cv = document.createElement('canvas');
  cv.id = 'scope';
  map.getContainer().appendChild(cv);
  ctx = cv.getContext('2d');
  const resize = () => {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = map.getContainer().clientWidth; H = map.getContainer().clientHeight;
    cv.width = W * dpr; cv.height = H * dpr;
    cv.style.width = W + 'px'; cv.style.height = H + 'px';
  };
  resize();
  map.on('resize', resize);
  window.addEventListener('resize', () => map.invalidateSize());

  map.on('moveend', () => {
    const c = map.getCenter();
    settings.view = { lat: +c.lat.toFixed(4), lon: +c.lng.toFixed(4), z: map.getZoom() };
    saveSettings();
  });
  map.on('dragstart', () => { app.follow = false; });
  map.on('click', e => {
    const hit = nearest(e.containerPoint, 30);
    onTap(hit ? hit.ac.hex : null);
  });
  requestAnimationFrame(frame);
}

const AIR = 'Aircraft: <a href="https://flyitalyadsb.com">FlyItalyADSB</a>, <a href="https://adsb.lol">adsb.lol</a>, <a href="https://adsb.fi">adsb.fi</a>';
let base = null;

// Mapbox when a token is set, otherwise OpenStreetMap's public tiles (no key, credit required).
export function setBasemap() {
  if (base) map.removeLayer(base);
  const token = (settings.mapboxToken || MAPBOX_TOKEN || '').trim();
  base = token
    ? L.tileLayer(`https://api.mapbox.com/styles/v1/mapbox/dark-v11/tiles/512/{z}/{x}/{y}@2x?access_token=${encodeURIComponent(token)}`, {
      tileSize: 512, zoomOffset: -1, maxZoom: 18, className: 'tiles-dark',
      attribution: `${AIR} | &copy; <a href="https://www.mapbox.com/about/maps/">Mapbox</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> <a href="https://www.mapbox.com/map-feedback/">Improve this map</a>`,
    })
    : L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, className: 'tiles-osm',
      attribution: `${AIR} | &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors`,
    });
  base.addTo(map);
}

// radius in nm that covers the current view (for polling)
export function viewRadiusNm() {
  const b = map.getBounds(), c = map.getCenter();
  return distM(c.lat, c.lng, b.getNorth(), b.getEast()) / NM;
}

function nearest(pt, maxPx) {
  let best = null, bd = maxPx * maxPx;
  const now = Date.now();
  for (const p of planes.values()) {
    if (p.live === false || !passes(p)) continue;
    const q = map.latLngToContainerPoint(posNow(p.ac, now));
    const d = (q.x - pt.x) ** 2 + (q.y - pt.y) ** 2;
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

function pxPerNm(lat) {
  const a = map.latLngToContainerPoint([lat, 0]);
  const b = map.latLngToContainerPoint([lat + 1 / 60, 0]);
  return Math.abs(a.y - b.y);
}

function frame() {
  requestAnimationFrame(frame);
  if (app.view !== 'scope' || !W) return;
  const now = Date.now();
  if (app.follow && app.sel && planes.has(app.sel)) {
    const [la, lo] = posNow(planes.get(app.sel).ac, now);
    const c = map.getCenter();
    if (Math.abs(c.lat - la) > 1e-4 || Math.abs(c.lng - lo) > 1e-4) map.panTo([la, lo], { animate: false });
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);

  const center = app.obs ? map.latLngToContainerPoint([app.obs.lat, app.obs.lon]) : map.latLngToContainerPoint(map.getCenter());
  const ppn = pxPerNm(app.obs ? app.obs.lat : map.getCenter().lat);
  const reach = Math.hypot(Math.max(center.x, W - center.x), Math.max(center.y, H - center.y));
  const sweepA = ((now % SWEEP_MS) / SWEEP_MS) * Math.PI * 2;   // 0 = north, clockwise

  // range rings
  if (settings.rings) {
    ctx.lineWidth = 1;
    ctx.font = '10px Scope, monospace';
    ctx.textAlign = 'center';
    for (const nm of RINGS_NM) {
      const r = nm * ppn;
      if (r < 25 || r > reach + 10) continue;
      ctx.strokeStyle = C.faint;
      ctx.beginPath(); ctx.arc(center.x, center.y, r, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = C.dim;
      ctx.fillText(`${nm}`, center.x, center.y - r - 3);
    }
    // bearing ticks every 30 degrees on the 10 nm ring (or the smallest ring drawn)
    const tr = RINGS_NM.map(n => n * ppn).find(r => r >= 60) || 60;
    ctx.strokeStyle = C.faint;
    for (let d = 0; d < 360; d += 10) {
      const a = d * Math.PI / 180, len = d % 30 === 0 ? 8 : 4;
      ctx.beginPath();
      ctx.moveTo(center.x + Math.sin(a) * tr, center.y - Math.cos(a) * tr);
      ctx.lineTo(center.x + Math.sin(a) * (tr - len), center.y - Math.cos(a) * (tr - len));
      ctx.stroke();
    }
    // center mark
    ctx.strokeStyle = app.obs ? C.hi : C.dim;
    ctx.beginPath();
    ctx.moveTo(center.x - 7, center.y); ctx.lineTo(center.x + 7, center.y);
    ctx.moveTo(center.x, center.y - 7); ctx.lineTo(center.x, center.y + 7);
    ctx.stroke();
  }

  // sweep
  if (settings.sweep) {
    const start = sweepA - Math.PI / 2;            // canvas angle (0 = east)
    if (ctx.createConicGradient) {
      const g = ctx.createConicGradient(start - 0.9, center.x, center.y);
      g.addColorStop(0, 'rgba(70,255,150,0)');
      g.addColorStop(0.9 / (Math.PI * 2), 'rgba(70,255,150,0.13)');
      g.addColorStop(0.9 / (Math.PI * 2) + 0.0001, 'rgba(70,255,150,0)');
      g.addColorStop(1, 'rgba(70,255,150,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(center.x, center.y); ctx.arc(center.x, center.y, reach, start - 0.9, start); ctx.closePath(); ctx.fill();
    } else {
      for (let i = 0; i < 24; i++) {
        ctx.strokeStyle = `rgba(70,255,150,${0.12 * (1 - i / 24)})`;
        const a = start - i * 0.035;
        ctx.beginPath(); ctx.moveTo(center.x, center.y); ctx.lineTo(center.x + Math.cos(a) * reach, center.y + Math.sin(a) * reach); ctx.stroke();
      }
    }
    ctx.strokeStyle = 'rgba(70,255,150,0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(center.x, center.y); ctx.lineTo(center.x + Math.cos(start) * reach, center.y + Math.sin(start) * reach); ctx.stroke();
  }

  // targets
  const z = map.getZoom();
  const blink = Math.floor(now / 500) % 2 === 0;
  const labelsAll = settings.labels && z >= 9;
  const sel = app.sel;
  const draw = [];
  for (const p of planes.values()) {
    if (p.live === false || !passes(p)) continue;
    const [la, lo] = posNow(p.ac, now);
    const pt = map.latLngToContainerPoint([la, lo]);
    if (pt.x < -60 || pt.y < -60 || pt.x > W + 60 || pt.y > H + 60) continue;
    draw.push([p, pt]);
  }
  // selected last so it sits on top
  draw.sort((a, b) => (a[0].ac.hex === sel) - (b[0].ac.hex === sel));

  ctx.textAlign = 'left';
  ctx.font = '10px Scope, monospace';
  for (const [p, pt] of draw) {
    const ac = p.ac, i = info(p);
    const isSel = ac.hex === sel;
    let col = i.urgent ? C.red : i.watched ? C.amb : i.notable ? C.cy : C.fg;
    if (isSel) col = C.sel;
    // afterglow from the sweep
    let glow = 1;
    if (settings.sweep) {
      const ang = (Math.atan2(pt.x - center.x, -(pt.y - center.y)) + Math.PI * 2) % (Math.PI * 2);
      const behind = ((sweepA - ang) + Math.PI * 2) % (Math.PI * 2);
      glow = 0.55 + 0.45 * Math.pow(1 - behind / (Math.PI * 2), 3);
    }
    if (i.urgent && !blink && !isSel) glow *= 0.35;

    // history dots (last few reports), full trail when selected
    const tr = p.trail;
    if (isSel && tr.length > 1) {
      ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1.5;
      ctx.beginPath();
      tr.forEach((s, k) => { const q = map.latLngToContainerPoint([s.lat, s.lon]); k ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); });
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
    } else if (tr.length > 1 && z >= 8) {
      const n = Math.min(5, tr.length - 1);
      for (let k = 1; k <= n; k++) {
        const s = tr[tr.length - 1 - k];
        const q = map.latLngToContainerPoint([s.lat, s.lon]);
        ctx.globalAlpha = glow * (0.5 - k * 0.08);
        ctx.fillStyle = col;
        ctx.fillRect(q.x - 1, q.y - 1, 2, 2);
      }
    }

    ctx.globalAlpha = glow;
    ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = isSel ? 2 : 1.4;
    symbol(ac, pt, i.notable || isSel ? 7 : 5.5);

    // velocity leader: 30 seconds ahead
    if (ac.gs && ac.track != null && !ac.ground) {
      const L1 = Math.min(36, ac.gs / 120 * ppn);
      const a = ac.track * Math.PI / 180;
      ctx.beginPath(); ctx.moveTo(pt.x + Math.sin(a) * 8, pt.y - Math.cos(a) * 8); ctx.lineTo(pt.x + Math.sin(a) * (8 + L1), pt.y - Math.cos(a) * (8 + L1)); ctx.stroke();
    }

    // data block
    if (isSel || (settings.labels && (labelsAll || i.notable || i.watched))) {
      const alt = ac.ground ? 'GND' : (ac.altBaro ?? ac.altGeom) == null ? '---' : String(Math.round((ac.altBaro ?? ac.altGeom) / 100)).padStart(3, '0');
      const vr = ac.vr > 300 ? '↑' : ac.vr < -300 ? '↓' : ' ';
      const l1 = ident(ac);
      const l2 = `${alt}${vr}${ac.gs != null ? Math.round(ac.gs) : ''}`;
      const l3 = (i.notable || isSel) ? (ac.type || (i.row && i.row[2]) || '') : '';
      const bx = pt.x + 12, by = pt.y - 14;
      ctx.globalAlpha = glow * 0.6;
      ctx.beginPath(); ctx.moveTo(pt.x + 5, pt.y - 5); ctx.lineTo(bx - 2, by + 2); ctx.stroke();
      ctx.globalAlpha = glow;
      ctx.fillStyle = col;
      ctx.fillText(l1, bx, by);
      ctx.fillText(l2, bx, by + 11);
      if (l3) ctx.fillText(l3, bx, by + 22);
    }
    ctx.globalAlpha = 1;
  }

  // feed status
  if (!feed.ok && feed.err) {
    ctx.fillStyle = C.amb; ctx.font = '11px Scope, monospace'; ctx.textAlign = 'center';
    ctx.fillText(`NO DATA: ${feed.err}`, W / 2, H / 2);
  }
}

function symbol(ac, pt, s) {
  const rot = (ac.track ?? 0) * Math.PI / 180;
  ctx.save();
  ctx.translate(pt.x, pt.y);
  if (ac.cat === 'A7') {                 // rotorcraft: circle with a cross
    ctx.beginPath(); ctx.arc(0, 0, s * 0.8, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-s, 0); ctx.lineTo(s, 0); ctx.moveTo(0, -s); ctx.lineTo(0, s); ctx.stroke();
  } else if (ac.ground) {
    ctx.strokeRect(-s * 0.6, -s * 0.6, s * 1.2, s * 1.2);
  } else {                               // chevron pointing along track
    ctx.rotate(rot);
    ctx.beginPath();
    ctx.moveTo(0, -s); ctx.lineTo(s * 0.8, s * 0.8); ctx.lineTo(0, s * 0.3); ctx.lineTo(-s * 0.8, s * 0.8); ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();
}
