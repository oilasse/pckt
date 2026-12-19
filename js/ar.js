// Camera mode: live camera with labels over the aircraft, placed from the phone's compass and
// tilt. Compasses drift, so dragging the view shifts the labels and the correction is kept.
import { planes, posNow } from './data.js?v=202612191728';
import { app, info, ident, sightOpts } from './app.js?v=202612191728';
import { settings, saveSettings } from './store.js?v=202612191728';
import { look, sizeOf, spotsFor, horizonAt, compass, MI, NM, fmtAlt } from './sky.js?v=202612191728';

export const CAM_VFOV = 63;              // iPhone main camera, long side of the frame, degrees
const wrap = d => ((d + 540) % 360) - 180;

export async function openCamera() {
  let permErr = '';
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) {
      if ((await DeviceOrientationEvent.requestPermission()) !== 'granted') permErr = 'Motion and orientation access was not allowed.';
    }
  } catch (e) { permErr = e.message; }

  const el = document.createElement('div');
  el.id = 'ar';
  el.innerHTML = `
    <video playsinline muted autoplay></video>
    <canvas id="arC"></canvas>
    <div class="hud"><span id="arRead">${permErr || 'Waiting for compass and tilt...'}</span><button id="arClose">CLOSE</button></div>
    <div class="foot"><span class="note" id="arNote">Drag to line the labels up with the real planes. Tap a label for details.</span><button id="arReset">RESET ALIGN</button></div>`;
  document.body.appendChild(el);
  const $ = id => el.querySelector('#' + id);
  const video = el.querySelector('video');
  const cv = $('arC'), g = cv.getContext('2d');

  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    video.srcObject = stream;
  } catch { $('arNote').textContent = 'No camera. Labels still follow where the phone points.'; }

  // sensors, smoothed (heading on the circle)
  let hd = null, pitch = null, roll = 0, sx = 0, sy = 0;
  const onOri = e => {
    let h = null;
    if (e.webkitCompassHeading != null) h = e.webkitCompassHeading;
    else if (e.absolute && e.alpha != null) h = (360 - e.alpha) % 360;
    if (h != null) {
      const r = h * Math.PI / 180;
      sx = sx * 0.8 + Math.sin(r) * 0.2; sy = sy * 0.8 + Math.cos(r) * 0.2;
      hd = (Math.atan2(sx, sy) * 180 / Math.PI + 360) % 360;
    }
    if (e.beta != null) pitch = pitch == null ? e.beta - 90 : pitch * 0.8 + (e.beta - 90) * 0.2;
    if (e.gamma != null) roll = roll * 0.8 + e.gamma * 0.2;
  };
  window.addEventListener('deviceorientation', onOri);
  window.addEventListener('deviceorientationabsolute', onOri);

  const off = settings.arOffset || (settings.arOffset = { az: 0, el: 0 });
  let hits = [];
  let raf = 0, alive = true;

  // drag to align
  let drag = null, moved = false;
  cv.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, az: off.az, el: off.el }; moved = false; });
  cv.addEventListener('pointermove', e => {
    if (!drag) return;
    const f = focal();
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 8) moved = true;
    if (!moved || !f) return;
    off.az = wrap(drag.az - Math.atan(dx / f) * 180 / Math.PI);
    off.el = Math.max(-20, Math.min(20, drag.el + Math.atan(dy / f) * 180 / Math.PI));
  });
  cv.addEventListener('pointerup', e => {
    if (drag && moved) saveSettings();
    else {
      let best = null, bd = 40 * 40;
      for (const [hex, x, y] of hits) { const d = (x - e.clientX) ** 2 + (y - e.clientY) ** 2; if (d < bd) { bd = d; best = hex; } }
      if (best) { close(); app.hooks.select(best, true); }
    }
    drag = null;
  });
  $('arReset').onclick = () => { off.az = 0; off.el = 0; saveSettings(); };

  function focal() {
    const W = cv.clientWidth, H = cv.clientHeight;
    const vw = video.videoWidth || 1080, vh = video.videoHeight || 1920;
    const sc = Math.max(W / vw, H / vh);
    return (vh * sc / 2) / Math.tan(CAM_VFOV / 2 * Math.PI / 180);
  }

  function frame() {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    const W = cv.clientWidth, H = cv.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
    if (cv.width !== W * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    hits = [];
    if (hd == null || pitch == null || !app.obs) {
      if (!app.obs) $('arRead').textContent = 'Waiting for your location...';
      return;
    }
    const head = (hd + off.az + 360) % 360, tilt = pitch + off.el;
    $('arRead').textContent = `${compass(head)} ${String(Math.round(head)).padStart(3, '0')}° · ${Math.round(tilt)}° up`;
    const f = focal(), cx = W / 2, cy = H / 2;
    const rr = -roll * Math.PI / 180, cr = Math.cos(rr), sr = Math.sin(rr);
    const proj = (az, elv) => {
      const da = wrap(az - head), de = elv - tilt;
      if (Math.abs(da) > 80 || Math.abs(de) > 80) return null;
      const x0 = f * Math.tan(da * Math.PI / 180), y0 = -f * Math.tan(de * Math.PI / 180);
      return [cx + x0 * cr - y0 * sr, cy + x0 * sr + y0 * cr];
    };

    // horizon (0°) and, at home, the traced tree/roof line
    g.lineWidth = 1;
    const spots = spotsFor(settings.rules, app.obs);
    for (const [fn, col, dash] of [[() => 0, 'rgba(70,255,150,0.45)', [6, 6]], ...(spots ? [[a => Math.min(...spots.map(sp => horizonAt(sp.h, a))), 'rgba(63,230,255,0.6)', []]] : [])]) {
      g.strokeStyle = col; g.setLineDash(dash); g.beginPath();
      let pen = false;
      for (let a = -70; a <= 70; a += 2) {
        const p = proj(head + a, fn(head + a));
        if (!p) { pen = false; continue; }
        pen ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]); pen = true;
      }
      g.stroke();
    }
    g.setLineDash([]);

    // aircraft
    const now = Date.now();
    const edge = [];
    g.font = '12px Scope, monospace';
    for (const p of planes.values()) {
      if (p.live === false) continue;
      const i = info(p);
      const [la, lo] = posNow(p.ac, now);
      const lk = look(app.obs, { ...p.ac, lat: la, lon: lo }, sizeOf(p.ac, i.row), settings.rules.sight, sightOpts());
      if (lk.elev == null || lk.elev < -2 || lk.distM > 60 * NM) continue;
      const col = i.urgent ? '#ff4d4d' : i.watched ? '#ffc04d' : i.notable ? '#3fe6ff' : '#46ff96';
      const pt = proj(lk.az, lk.elev);
      const onScreen = pt && pt[0] > -20 && pt[0] < W + 20 && pt[1] > -20 && pt[1] < H + 20;
      if (!onScreen) { if (i.notable || i.watched) edge.push([wrap(lk.az - head), ident(p.ac), col]); continue; }
      const [x, y] = pt;
      g.globalAlpha = lk.visible ? 1 : 0.45;
      g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 2;
      g.beginPath(); g.arc(x, y, lk.visible ? 14 : 9, 0, Math.PI * 2); g.stroke();
      const l1 = ident(p.ac), l2 = `${i.name}`, l3 = `${(lk.distM / MI).toFixed(1)} mi · ${fmtAlt(p.ac)}`;
      g.fillStyle = 'rgba(2,8,5,0.6)';
      const tw = Math.max(g.measureText(l1).width, g.measureText(l2).width, g.measureText(l3).width) + 8;
      const bx = x + 18 + tw > W ? x - 18 - tw : x + 18;      // flip to the left near the right edge
      g.fillRect(bx, y - 18, tw, 46);
      g.fillStyle = col;
      g.fillText(l1, bx + 4, y - 4); g.fillText(l2, bx + 4, y + 10); g.fillText(l3, bx + 4, y + 24);
      g.globalAlpha = 1;
      hits.push([p.ac.hex, x, y]);
    }
    // notable aircraft off screen: arrows at the side they're on
    edge.sort((a, b) => Math.abs(a[0]) - Math.abs(b[0]));
    let yl = 90, yr = 90;
    for (const [da, name, col] of edge.slice(0, 6)) {
      const left = da < 0, y = left ? (yl += 26) : (yr += 26);
      g.fillStyle = col; g.textAlign = left ? 'left' : 'right';
      g.fillText(`${left ? '◀ ' : ''}${name} ${Math.round(Math.abs(da))}°${left ? '' : ' ▶'}`, left ? 8 : W - 8, y);
      g.textAlign = 'left';
    }
    // center mark
    g.strokeStyle = 'rgba(216,255,232,0.6)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(cx - 10, cy); g.lineTo(cx + 10, cy); g.moveTo(cx, cy - 10); g.lineTo(cx, cy + 10); g.stroke();
  }
  frame();

  function close() {
    alive = false;
    cancelAnimationFrame(raf);
    window.removeEventListener('deviceorientation', onOri);
    window.removeEventListener('deviceorientationabsolute', onOri);
    if (stream) stream.getTracks().forEach(t => t.stop());
    el.remove();
  }
  $('arClose').onclick = close;
}
