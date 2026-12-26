/**
 * Web Push: notifications on phones and computers, sent through the browser maker's own service. The message is
 * encrypted to the device (RFC 8291), so that service can't read it, and signed with Inklein's key (RFC 8292).
 */
import type { Sql } from './db.ts';
import { open, seal } from './crypto.ts';

const enc = new TextEncoder();
export const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const join = (...parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
const CURVE = { namedCurve: 'P-256' };

export interface Device { endpoint: string; p256dh: string; auth: string }

/** The push services browsers use. An address from anywhere else is refused, so nobody can point the server at another site. */
export function pushHost(endpoint: string): boolean {
  let u: URL;
  try { u = new URL(endpoint); } catch { return false; }
  return u.protocol === 'https:' && !u.port && !u.username && /^(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/.test(u.hostname);
}
/** Whether what a browser sent is a usable device: a known service and keys of the right size. */
export function validDevice(d: Partial<Device> | null | undefined): d is Device {
  try { return !!d && typeof d.endpoint === 'string' && d.endpoint.length <= 1000 && pushHost(d.endpoint) && unb64u(d.p256dh!).length === 65 && unb64u(d.auth!).length === 16; } catch { return false; }
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number) {
  const k = await crypto.subtle.importKey('raw', ikm as BufferSource, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: salt as BufferSource, info: info as BufferSource }, k, bytes * 8));
}

/** The encrypted body for one device. `fixed` is for the standard's own test. */
export async function encrypt(d: Device, text: string, fixed?: { salt: Uint8Array; pair: CryptoKeyPair }): Promise<Uint8Array> {
  const theirs = unb64u(d.p256dh), salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const pair = fixed?.pair ?? await crypto.subtle.generateKey({ name: 'ECDH', ...CURVE }, true, ['deriveBits']) as CryptoKeyPair;
  const ours = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const pub = await crypto.subtle.importKey('raw', theirs as BufferSource, { name: 'ECDH', ...CURVE }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, pair.privateKey, 256));
  const ikm = await hkdf(unb64u(d.auth), shared, join(enc.encode('WebPush: info\0'), theirs, ours), 32);
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16) as BufferSource, 'AES-GCM', false, ['encrypt']);
  const iv = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, join(enc.encode(text), new Uint8Array([2])) as BufferSource));
  return join(salt, new Uint8Array([0, 0, 16, 0, ours.length]), ours, sealed);
}

interface Keys { pub: string; sign: CryptoKey }
/** Inklein's key pair, made once and kept in the database. */
export async function pushKeys(sql: Sql): Promise<Keys> {
  let [row] = await sql`select public_key, private_enc from push_key`;
  if (!row) {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', ...CURVE }, true, ['sign', 'verify']) as CryptoKeyPair;
    const pub = b64u(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)));
    await sql`insert into push_key (public_key, private_enc) values (${pub}, ${await seal(JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey)))}) on conflict do nothing`;
    [row] = await sql`select public_key, private_enc from push_key`;   // another request may have made it first
  }
  const sign = await crypto.subtle.importKey('jwk', JSON.parse(await open(row.private_enc)), { name: 'ECDSA', ...CURVE }, false, ['sign']);
  return { pub: row.public_key, sign };
}

async function signature(k: Keys, endpoint: string, now: number) {
  const part = (x: unknown) => b64u(enc.encode(JSON.stringify(x)));
  const head = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: 'mailto:support@inklein.app' });
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k.sign, enc.encode(head)));
  return `vapid t=${head}.${b64u(sig)}, k=${k.pub}`;
}

export interface Alert { title: string; body: string; url: string; tag: string }
/** Send to every device the student turned on. A device that's gone (app removed, permission taken back) is forgotten. */
export async function pushTo(sql: Sql, userId: string, a: Alert, fetchImpl: typeof fetch = fetch, only?: string): Promise<number> {
  const list = await sql`select id, endpoint, p256dh, auth from push_devices where user_id = ${userId} ${only ? sql`and endpoint = ${only}` : sql``}`;
  if (!list.length) return 0;
  const k = await pushKeys(sql);
  let sent = 0;
  for (const d of list as unknown as (Device & { id: string })[]) {
    if (!pushHost(d.endpoint)) continue;
    try {
      const r = await fetchImpl(d.endpoint, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10_000), body: await encrypt(d, JSON.stringify(a)) as BodyInit,
        headers: { authorization: await signature(k, d.endpoint, Date.now()), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '86400', urgency: 'normal' } });
      await r.body?.cancel().catch(() => {});
      if (r.status === 404 || r.status === 410) await sql`delete from push_devices where id = ${d.id}`;
      else if (r.ok) { sent++; await sql`update push_devices set last_ok_at = now() where id = ${d.id}`; }
    } catch { /* the service didn't answer: the update is still in the app */ }
  }
  return sent;
}
