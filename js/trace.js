// Horizon tracing: stand in a spot, aim the camera along the tops of trees and roofs,
// and tap MARK at each high point. Heading and tilt come from the phone's sensors.
import { compass, spotLabel } from './sky.js?v=202612191713';


// marks [{az, el}] -> n numbers (every 360/n degrees from north): the highest mark in each slice,
// gaps filled by interpolating around the circle between the nearest marked slices.
// auto: [{az, el}] samples from the camera sweep; each slice takes their median, and manual
// marks in a slice override it.
export function sectorsFrom(marks, n = 36, auto = []) {
  const step = 360 / n;
  const v = Array(n).fill(null);
  const bin = az => Math.round((((az % 360) + 360) % 360) / step) % n;
  const bins = Array.from({ length: n }, () => []);
  for (const a of auto) bins[bin(a.az)].push(a.el);
  bins.forEach((b, k) => { if (b.length >= 2) { b.sort((x, y) => x - y); v[k] = b[Math.floor(b.length / 2)]; } });
  const manual = Array(n).fill(null);
  for (const m of marks) { const k = bin(m.az); manual[k] = Math.max(manual[k] ?? 0, m.el); }
  manual.forEach((x, k) => { if (x != null) v[k] = x; });
  if (!v.some(x => x != null)) return Array(n).fill(0);
  return v.map((x, k) => {
    if (x != null) return Math.min(60, Math.max(0, Math.round(x)));
    let a = k, b = k, da = 0, db = 0;
    while (v[a] == null) { a = (a + n - 1) % n; da++; }
    while (v[b] == null) { b = (b + 1) % n; db++; }
    return Math.min(60, Math.max(0, Math.round((v[a] * db + v[b] * da) / (da + db))));
  });
}

export async function openTrace(spot, onSave) {
  // must start from the tap: iOS only asks for motion access inside a user action
  let permErr = '';
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) {
      if ((await DeviceOrientationEvent.requestPermission()) !== 'granted') permErr = 'Motion and orientation access was not allowed.';
    }
  } catch (e) { permErr = e.message; }

  const el = document.createElement('div');
  el.id = 'trace';
  el.innerHTML = `
    <video playsinline muted autoplay></video><canvas id="tOver" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none"></canvas>
    <div class="cross"></div><div class="crossv"></div>
    <div class="hud"><div>TRACING: <b>${spotLabel(spot)}</b></div><div class="read" id="tRead">waiting for sensors</div>
      <div class="note" id="tHint">AUTO SWEEP: hold the phone upright with the sky and treetops in view and turn slowly in a full circle. Picket finds where the sky ends. Needs daylight. MARK: put the line on a treetop or roof and tap, to add or fix points by hand.</div></div>
    <div class="foot"><canvas id="tPlot"></canvas><div id="tVals" class="note" style="text-align:center"></div>
      <div class="btns" style="flex-wrap:nowrap"><button class="mark" id="tAuto" style="flex:1">AUTO SWEEP</button><button class="mark" id="tMark" style="flex:1">MARK</button></div>
      <div class="btns"><button id="tUndo">UNDO</button><button id="tCancel">CANCEL</button><button id="tSave" style="margin-left:auto">SAVE</button></div></div>`;
  document.body.appendChild(el);
  const $ = id => el.querySelector('#' + id);

  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    el.querySelector('video').srcObject = stream;
  } catch { $('tHint').textContent = 'No camera, so sight along the top edge of the phone instead. ' + $('tHint').textContent; }

  let az = null, elv = null;
  const onOri = e => {
    if (e.webkitCompassHeading != null) az = e.webkitCompassHeading;
    else if (e.absolute && e.alpha != null) az = (360 - e.alpha) % 360;
    if (e.beta != null) elv = Math.max(-10, Math.min(85, e.beta - 90));
  };
  window.addEventListener('deviceorientation', onOri);
  window.addEventListener('deviceorientationabsolute', onOri);

  const marks = [];
  const auto = [];
  let autoOn = false, lastSky = null, autoNote = '';
  const VFOV = 63;                       // iPhone main camera, long side of the frame, degrees
  const work = document.createElement('canvas');
  const wctx = work.getContext('2d', { willReadFrequently: true });
  const video = el.querySelector('video');

  // Find the skyline in the middle of the frame: start at the top (should be sky), follow the
  // sky's color down, and stop where rows turn darker, greener or busier for two rows running.
  function skyline() {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return null;
    const W = 48, H = Math.round(48 * vh / vw);
    work.width = W; work.height = H;
    wctx.drawImage(video, 0, 0, W, H);
    const px = wctx.getImageData(0, 0, W, H).data;
    const x0 = Math.floor(W * 0.38), x1 = Math.ceil(W * 0.62);
    const row = y => {
      let r = 0, g = 0, b = 0, r2 = 0, n = 0;
      for (let x = x0; x < x1; x++) {
        const i = (y * W + x) * 4, R = px[i] / 255, G = px[i + 1] / 255, B = px[i + 2] / 255;
        r += R; g += G; b += B; r2 += (R + G + B) ** 2 / 9; n++;
      }
      r /= n; g /= n; b /= n;
      const lum = (r + g + b) / 3;
      return { r, g, b, lum, sd: Math.sqrt(Math.max(0, r2 / n - lum * lum)) };
    };
    const top = row(1);
    const skyLike = t => t.lum > 0.42 && t.sd < 0.09 && t.b >= t.g * 0.92;
    if (!skyLike(top)) return { y: 0, H, dark: top.lum < 0.2 };      // blocked right to the top
    let sky = { ...top }, bad = 0;
    for (let y = 2; y < H; y++) {
      const t = row(y);
      const dist = Math.hypot(t.r - sky.r, t.g - sky.g, t.b - sky.b);
      const off = dist > 0.16 || t.sd > 0.1 || t.lum < sky.lum * 0.72;
      if (off) { if (++bad >= 2) return { y: y - 1, H }; }
      else { bad = 0; sky = { r: sky.r * 0.8 + t.r * 0.2, g: sky.g * 0.8 + t.g * 0.2, b: sky.b * 0.8 + t.b * 0.2, lum: sky.lum * 0.8 + t.lum * 0.2 }; }
    }
    return { y: H, H };                                             // sky all the way down
  }

  const autoTick = setInterval(() => {
    if (!autoOn || az == null || elv == null) return;
    const s = skyline();
    if (!s) return;
    if (s.dark) { autoNote = 'Too dark to find the sky. Use MARK, or try in daylight.'; lastSky = null; return; }
    autoNote = '';
    const f = (s.H / 2) / Math.tan(VFOV / 2 * Math.PI / 180);
    const el2 = elv + Math.atan((s.H / 2 - s.y) / f) * 180 / Math.PI;
    lastSky = { y: s.y, H: s.H };
    auto.push({ az, el: Math.max(0, Math.min(85, el2)) });
    if (auto.length > 4000) auto.shift();
  }, 120);

  // draw the detected skyline across the middle of the video
  const over = $('tOver');
  const drawOver = () => {
    const W = over.clientWidth, H = over.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
    if (over.width !== W * dpr) { over.width = W * dpr; over.height = H * dpr; }
    const g = over.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    if (!autoOn || !lastSky || !video.videoWidth) return;
    const sc = Math.max(W / video.videoWidth, H / video.videoHeight);
    const oy = (H - video.videoHeight * sc) / 2;
    const y = lastSky.y / lastSky.H * video.videoHeight * sc + oy;
    g.strokeStyle = '#3fe6ff'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(W * 0.38, y); g.lineTo(W * 0.62, y); g.stroke();
  };
  const plot = () => {
    const c = $('tPlot'), dpr = Math.min(2, devicePixelRatio || 1), w = 160;
    c.width = w * dpr; c.height = w * dpr;
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cx = w / 2, R = w / 2 - 12, h = sectorsFrom(marks, 36, auto), n = h.length;
    g.strokeStyle = '#1f7a47';
    g.beginPath(); g.arc(cx, cx, R, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.arc(cx, cx, R * 60 / 90, 0, Math.PI * 2); g.stroke();
    g.fillStyle = 'rgba(70,255,150,0.18)';
    g.beginPath();
    for (let d = 0; d <= 360; d += 5) {
      const xx = d / (360 / n), i = Math.floor(xx) % n, f = xx - Math.floor(xx);
      const v = h[i] * (1 - f) + h[(i + 1) % n] * f, r = R * (90 - v) / 90, a = d * Math.PI / 180;
      d ? g.lineTo(cx + Math.sin(a) * r, cx - Math.cos(a) * r) : g.moveTo(cx + Math.sin(a) * r, cx - Math.cos(a) * r);
    }
    g.arc(cx, cx, R, -Math.PI / 2, Math.PI * 1.5, false);
    g.fill('evenodd');
    g.fillStyle = '#d8ffe8';
    for (const m of marks) { const r = R * (90 - m.el) / 90, a = m.az * Math.PI / 180; g.fillRect(cx + Math.sin(a) * r - 1.5, cx - Math.cos(a) * r - 1.5, 3, 3); }
    if (az != null) { const a = az * Math.PI / 180; g.strokeStyle = '#46ff96'; g.beginPath(); g.moveTo(cx, cx); g.lineTo(cx + Math.sin(a) * R, cx - Math.cos(a) * R); g.stroke(); }
    g.fillStyle = '#1f7a47'; g.font = '10px Scope, monospace'; g.textAlign = 'center'; g.fillText('N', cx, 9);
    const done = new Set(marks.concat(auto).map(m => Math.round((((m.az % 360) + 360) % 360) / 10) % 36));
    $('tVals').textContent = autoNote || `${marks.length} marks, ${auto.length} sweep samples · ${Math.round(done.size / 36 * 100)}% of the way around`;
    drawOver();
  };
  let seen = false;
  const tick = setInterval(() => {
    if (az != null && elv != null) {
      seen = true;
      $('tRead').textContent = `Facing ${compass(az)} ${String(Math.round(az)).padStart(3, '0')}° · ${Math.round(elv)}° up`;
    } else if (!seen) {
      $('tRead').textContent = permErr || 'Waiting for compass and tilt...';
    }
    plot();
  }, 150);

  $('tAuto').onclick = () => {
    autoOn = !autoOn;
    $('tAuto').classList.toggle('on', autoOn);
    $('tAuto').textContent = autoOn ? 'STOP SWEEP' : 'AUTO SWEEP';
    if (!stream) { autoOn = false; $('tAuto').classList.remove('on'); $('tAuto').textContent = 'AUTO SWEEP'; autoNote = 'Auto sweep needs the camera.'; }
  };
  const close = () => {
    clearInterval(tick);
    clearInterval(autoTick);
    window.removeEventListener('deviceorientation', onOri);
    window.removeEventListener('deviceorientationabsolute', onOri);
    if (stream) stream.getTracks().forEach(t => t.stop());
    el.remove();
  };
  $('tMark').onclick = () => {
    if (az == null || elv == null) return;
    marks.push({ az, el: Math.max(0, elv) });
    if (navigator.vibrate) navigator.vibrate(15);
  };
  $('tUndo').onclick = () => { if (marks.length) marks.pop(); else auto.length = 0; };
  $('tCancel').onclick = close;
  $('tSave').onclick = () => {
    if (!marks.length && !auto.length) { close(); return; }
    const h = sectorsFrom(marks, 36, auto);
    close();
    onSave(h);
  };
}
