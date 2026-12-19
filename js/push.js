// Browser side of push notifications and the server's copy of this device's settings.
import { PUSH_URL } from './config.js?v=202612191654';
import { settings, saveSettings } from './store.js?v=202612191654';

export const serverUrl = () => (settings.pushServer || PUSH_URL || '').replace(/\/+$/, '');

const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

// 'ok' | 'install' (iPhone, not added to Home Screen) | 'unsupported' | 'noserver'
export function support() {
  const api = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (!api) return isIOS() && !standalone() ? 'install' : 'unsupported';
  if (isIOS() && !standalone()) return 'install';
  if (!serverUrl()) return 'noserver';
  return 'ok';
}

function keyBytes(b64) {
  const s = b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64.length % 4)) % 4);
  return Uint8Array.from(atob(s), c => c.charCodeAt(0));
}

export async function post(path, body) {
  const r = await fetch(serverUrl() + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `server ${r.status}`);
  return j;
}

export async function getJson(path) {
  const r = await fetch(serverUrl() + path);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `server ${r.status}`);
  return j;
}

export async function subscription() {
  if (!('serviceWorker' in navigator)) return null;
  return (await navigator.serviceWorker.ready).pushManager.getSubscription();
}

const tz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return 'UTC'; } };

function body(extra = {}) {
  const o = settings.obs;
  return { key: settings.key || undefined, rules: settings.rules, quiet: settings.quiet, tz: tz(), ...(o ? { lat: o.lat, lon: o.lon } : {}), ...extra };
}

// Must be called straight from a tap: iOS only shows the permission prompt for user actions.
export async function enable() {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications were not allowed');
  const { key } = await getJson('/vapid');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
  const r = await post('/subscribe', body({ subscription: sub.toJSON() }));
  settings.key = r.key;
  saveSettings();
  return r;
}

// Re-send subscription, rules and location (on app open and after settings change).
export async function sync() {
  const sub = await subscription();
  if (!sub) return null;
  const r = await post('/subscribe', body({ subscription: sub.toJSON() }));
  if (r.key && r.key !== settings.key) { settings.key = r.key; saveSettings(); }
  return r;
}

export async function disable() {
  const sub = await subscription();
  if (settings.key) await post('/unsubscribe', { key: settings.key }).catch(() => {});
  if (sub) await sub.unsubscribe();
  settings.key = '';
  saveSettings();
}

export async function sendLocation(lat, lon) {
  if (!settings.key) return null;
  return getJson(`/loc?k=${encodeURIComponent(settings.key)}&lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&src=app`);
}

export const test = () => post('/test', { key: settings.key });
export const status = () => getJson(`/status?k=${encodeURIComponent(settings.key)}`);
export const serverLog = () => getJson(`/log?k=${encodeURIComponent(settings.key)}`);
export const owntracksUrl = () => `${serverUrl()}/owntracks?k=${encodeURIComponent(settings.key)}`;
export const shortcutUrl = () => `${serverUrl()}/loc?k=${encodeURIComponent(settings.key)}&lat=LAT&lon=LON`;
