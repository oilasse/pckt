// Horizon tracing: stand in a spot, aim the camera along the tops of trees and roofs,
// and tap MARK at each high point. Heading and tilt come from the phone's sensors.
import { compass, spotLabel } from './sky.js?v=202612191654';


// marks [{az, el}] -> n numbers (every 360/n degrees from north): the highest mark in each slice,
// gaps filled by interpolating around the circle between the nearest marked slices.
export function sectorsFrom(marks, n = 36) {
  const step = 360 / n;
  const v = Array(n).fill(null);
  for (const m of marks) {
    const k = Math.round((((m.az % 360) + 360) % 360) / step) % n;
    v[k] = Math.max(v[k] ?? 0, m.el);
  }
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
    <video playsinline muted autoplay></video>
    <div class="cross"></div><div class="crossv"></div>
    <div class="hud"><div>TRACING: <b>${spotLabel(spot)}</b></div><div class="read" id="tRead">waiting for sensors</div>
      <div class="note" id="tHint">Hold the phone upright and put the line on the top of the trees or roof, then tap MARK. Turn a little and mark again, all the way around. Mark gaps between trees too.</div></div>
    <div class="foot"><canvas id="tPlot"></canvas><div id="tVals" class="note" style="text-align:center"></div>
      <button class="mark" id="tMark">MARK</button>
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
  const plot = () => {
    const c = $('tPlot'), dpr = Math.min(2, devicePixelRatio || 1), w = 160;
    c.width = w * dpr; c.height = w * dpr;
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cx = w / 2, R = w / 2 - 12, h = sectorsFrom(marks), n = h.length;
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
    const done = new Set(marks.map(m => Math.round((((m.az % 360) + 360) % 360) / 10) % 36));
    $('tVals').textContent = `${marks.length} marks · ${Math.round(done.size / 36 * 100)}% of the way around (every 10°)`;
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

  const close = () => {
    clearInterval(tick);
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
  $('tUndo').onclick = () => { marks.pop(); };
  $('tCancel').onclick = close;
  $('tSave').onclick = () => {
    if (!marks.length) { close(); return; }
    const h = sectorsFrom(marks);
    close();
    onSave(h);
  };
}
