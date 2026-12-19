// Where the back camera points, from the phone's orientation sensors.
// The camera direction comes from the full rotation (stable when the phone is held upright,
// where the raw beta/gamma angles fall apart). Turning comes from the gyro-driven rotation,
// which is smooth; the compass only slowly corrects which way is north.

const rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI;
const wrap = d => ((d + 540) % 360) - 180;

export function startOrientation() {
  const st = { heading: null, pitch: null, roll: 0, ok: false };
  let offset = null;          // compass north minus gyro-frame heading
  let absolute = false;       // Android absolute events: no correction needed

  const onOri = e => {
    if (e.alpha == null || e.beta == null || e.gamma == null) return;
    const a = rad(e.alpha), b = rad(e.beta), g = rad(e.gamma);
    const cA = Math.cos(a), sA = Math.sin(a), cB = Math.cos(b), sB = Math.sin(b), cG = Math.cos(g), sG = Math.sin(g);
    // back camera = -Z of the device, in east/north/up
    const dE = -cA * sG - sA * sB * cG, dN = -sA * sG + cA * sB * cG, dU = -cB * cG;
    // device right edge (+X), for roll
    const xU = -cB * sG;
    const rel = (deg(Math.atan2(dE, dN)) + 360) % 360;
    const pitch = deg(Math.asin(Math.max(-1, Math.min(1, dU))));
    const roll = deg(Math.asin(Math.max(-1, Math.min(1, xU))));

    if (e.type === 'deviceorientationabsolute' || (e.absolute && e.webkitCompassHeading == null)) absolute = true;
    if (!absolute && e.webkitCompassHeading != null && e.webkitCompassAccuracy !== -1) {
      const want = wrap(e.webkitCompassHeading - rel);
      // settle fast at first, then follow the compass slowly so its noise doesn't show
      offset = offset == null ? want : offset + wrap(want - offset) * (st.ok ? 0.02 : 0.3);
      st.ok = true;
    } else if (absolute) { offset = 0; st.ok = true; }

    if (offset != null) st.heading = (rel + offset + 360) % 360;
    st.pitch = pitch;
    st.roll = roll;
  };
  window.addEventListener('deviceorientation', onOri);
  window.addEventListener('deviceorientationabsolute', onOri);
  st.stop = () => {
    window.removeEventListener('deviceorientation', onOri);
    window.removeEventListener('deviceorientationabsolute', onOri);
  };
  return st;
}

// Per-frame smoothing toward the latest sensor values (time-based, so it's the same at any frame rate).
export function smoother(tau = 0.12) {
  const s = { heading: null, pitch: null, roll: 0, t: 0 };
  s.step = (src, now = performance.now()) => {
    if (src.heading == null || src.pitch == null) return s;
    const dt = s.t ? Math.min(0.2, (now - s.t) / 1000) : 1;
    s.t = now;
    const k = 1 - Math.exp(-dt / tau);
    s.heading = s.heading == null ? src.heading : (s.heading + wrap(src.heading - s.heading) * k + 360) % 360;
    s.pitch = s.pitch == null ? src.pitch : s.pitch + (src.pitch - s.pitch) * k;
    s.roll = s.roll + (src.roll - s.roll) * k;
    return s;
  };
  return s;
}
