/**
 * Encrypts Google tokens before they are stored. AES-256-GCM with a key derived (HKDF) from
 * TOKEN_ENCRYPTION_KEY, or from the project's service key when that isn't set.
 * Format: "v1." + base64url(12-byte IV + ciphertext).
 */
import { env, optEnv } from './env.ts';

let keyP: Promise<CryptoKey> | null = null;
function key(): Promise<CryptoKey> {
  if (!keyP) keyP = (async () => {
    const secret = optEnv('TOKEN_ENCRYPTION_KEY') ?? env('SUPABASE_SERVICE_ROLE_KEY');
    const ikm = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'HKDF', false, ['deriveKey']);
    // The salt keeps the app's original name on purpose: changing it would make every stored Google connection unreadable.
    return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new TextEncoder().encode('kestrel-google-tokens'), info: new TextEncoder().encode('v1') },
      ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  })();
  return keyP;
}
export function resetKeyForTests() { keyP = null; }

const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));

export async function seal(plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(), new TextEncoder().encode(plain)));
  const out = new Uint8Array(iv.length + ct.length); out.set(iv); out.set(ct, iv.length);
  return 'v1.' + b64u(out);
}

export async function open(sealed: string): Promise<string> {
  if (!sealed.startsWith('v1.')) throw new Error('Unknown token format');
  const raw = unb64u(sealed.slice(3));
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, await key(), raw.slice(12));
  return new TextDecoder().decode(pt);
}

export function randomToken(bytes = 32): string { return b64u(crypto.getRandomValues(new Uint8Array(bytes))); }
