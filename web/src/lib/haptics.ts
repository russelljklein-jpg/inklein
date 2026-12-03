/**
 * A small tap you can feel on phones. Android: the vibration API. iPhone (iOS 18+): Safari has no vibration API,
 * but toggling a native switch plays the system's light tap, so a hidden one is toggled. Computers: nothing.
 * Only call from a tap or click; browsers ignore it otherwise. Off in You > Look > Vibration.
 */
import { profile } from '../data/store';

type Kind = 'tap' | 'success' | 'warn';
const IOS = typeof navigator !== 'undefined' && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
const PATTERN: Record<Kind, number | number[]> = { tap: 8, success: [10, 50, 16], warn: [24, 70, 24] };
let label: HTMLLabelElement | null = null;

export const hapticsOn = () => (profile.value?.prefs as { haptics?: boolean } | undefined)?.haptics !== false;

export function haptic(kind: Kind = 'tap') {
  if (!hapticsOn() || matchMedia('(prefers-reduced-motion: reduce)').matches && kind === 'tap') return;
  if (typeof navigator.vibrate === 'function') { try { navigator.vibrate(PATTERN[kind]); } catch { /* not allowed here */ } return; }
  if (!IOS) return;
  if (!label) {
    label = document.createElement('label');
    label.setAttribute('aria-hidden', 'true');
    label.style.cssText = 'position:fixed;left:-200px;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none';
    const sw = document.createElement('input');
    sw.type = 'checkbox'; sw.setAttribute('switch', ''); sw.tabIndex = -1;
    label.appendChild(sw); document.body.appendChild(label);
  }
  label.click();
}
