/** Notifications on this device (Web Push): whether it can have them, and turning them on and off. */
import { signal } from '@preact/signals';
import { backend, toast } from '../data/store';
import { installOpen, standalone, where } from '../ui/install';
import { isDesktop } from './desktop';

/** 'install': an iPhone or iPad only allows them once Inklein is on the Home Screen. 'blocked': refused in the browser. */
export type AlertState = 'no' | 'install' | 'blocked' | 'off' | 'on';
export const alerts = signal<AlertState>('no');
/** Whether the server can send email yet. */
export const emailReady = signal(false);
/** Whether this student gets the Monday email. The server keeps this one, since the email's own link can change it. */
export const emailOn = signal(true);
export const alertsBusy = signal(false);

const can = () => !isDesktop && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const worker = () => navigator.serviceWorker.getRegistration(import.meta.env.BASE_URL);

export async function checkAlerts(): Promise<void> {
  const w = where();
  if (!can()) { alerts.value = (w === 'iphone' || w === 'ipad') && !standalone() ? 'install' : 'no'; return; }
  if (Notification.permission === 'denied') { alerts.value = 'blocked'; return; }
  const sub = await worker().then(r => r?.pushManager.getSubscription()).catch(() => null);
  alerts.value = sub && Notification.permission === 'granted' ? 'on' : 'off';
}
export async function checkEmail(): Promise<void> {
  try { const r = await backend.fn<{ email?: boolean; emailOn?: boolean }>('account', '/alerts'); emailOn.value = r.emailOn !== false; emailReady.value = !!r.email; } catch { /* stays hidden */ }
}

export async function setEmail(on: boolean): Promise<void> {
  emailOn.value = on;
  try { await backend.fn('account', '/recap-email', { on }); } catch (e) { emailOn.value = !on; toast(`Couldn't change that. ${(e as Error).message}`, { tone: 'error' }); }
}

const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));

/** Call from a tap: the browser only asks then. */
export async function turnOnAlerts(): Promise<void> {
  if (alerts.value === 'install') { installOpen.value = true; return; }
  if (alertsBusy.value) return;
  alertsBusy.value = true;
  try {
    if (await Notification.requestPermission() !== 'granted') { await checkAlerts(); if (alerts.value === 'blocked') toast('Notifications are blocked. Allow them for inklein.app in your browser\'s settings.', { ms: 6000 }); return; }
    const reg = await Promise.race([navigator.serviceWorker.ready, new Promise<never>((_, no) => setTimeout(() => no(new Error('Refresh the page and try again.')), 8000))]);
    const { key } = await backend.fn<{ key: string }>('account', '/alerts');
    const had = await reg.pushManager.getSubscription();
    if (had) await had.unsubscribe().catch(() => {});   // it may belong to an older key
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) }), k = sub.toJSON().keys!;
    try { await backend.fn('account', '/alerts/on', { endpoint: sub.endpoint, p256dh: k.p256dh, auth: k.auth }); }
    catch (e) { await sub.unsubscribe().catch(() => {}); throw e; }
    alerts.value = 'on'; toast('Notifications are on for this device');
  } catch (e) { toast(`Couldn't turn on notifications. ${(e as Error).message}`, { tone: 'error', ms: 6000 }); }
  finally { alertsBusy.value = false; }
}
export async function turnOffAlerts(): Promise<void> {
  const sub = await worker().then(r => r?.pushManager.getSubscription()).catch(() => null);
  if (sub) { await backend.fn('account', '/alerts/off', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
  await checkAlerts();
}
